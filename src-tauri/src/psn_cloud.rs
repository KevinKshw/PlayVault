use crate::db::CacheDb;
use crate::models::{
    AppError, MediaItem, MediaSourceInfo, MediaType, PsnCloudStatus, ScanResult, SourceKind,
};
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use keyring::Entry;
use reqwest::header::{COOKIE, LOCATION, SET_COOKIE};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::Semaphore;
use url::Url;

const KEYRING_SERVICE: &str = "com.playvault.app";
const KEYRING_SERVICE_LEGACY: &str = "com.ps5media.library";
const KEYRING_USER_MASTER_KEY: &str = "psn_master_key_v1";
const KEYRING_USER_V2_LEGACY: &str = "psn_credentials_v2";
const KEYRING_USER_LEGACY: &str = "psn_refresh_token";
const CREDENTIALS_FILE_NAME: &str = "psn_credentials.enc";
const CREDENTIALS_MAGIC: &[u8; 4] = b"PSN1";
const NONCE_LEN: usize = 12;

// PlayStation App OAuth2 public client parameters
const PSN_CLIENT_ID: &str = "09515159-7237-4370-9b40-3806e67c0891";
const PSN_CLIENT_SECRET: &str = "ucPjka5tntB2KqsP";
const PSN_REDIRECT_URI: &str = "com.scee.psxandroid.scecompcall://redirect";
const PSN_SCOPE: &str = "psn:mobile.v2.core psn:clientapp";
const PSN_AUTH_BASE: &str = "https://ca.account.sony.com/api/authz/v3/oauth";
const PSN_GALLERY_URL: &str =
    "https://m.np.playstation.com/api/gameMediaService/v2/c2s/category/cloudMediaGallery/ugcType/all";
const PSN_PROFILE_BASE: &str = "https://m.np.playstation.com/api/userProfile/v1/internal/users";
const PSN_USER_AGENT: &str = "PlayVault/0.1.0";

const PAGE_SIZE: usize = 100;
const MAX_PAGES: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredPsnCredentials {
    pub npsso: String,
    pub access_token: String,
    pub refresh_token: String,
    pub access_expiry_ts: i64,
    pub refresh_expiry_ts: i64,
    pub online_id: Option<String>,
    pub account_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PsnCaptureRecord {
    pub id: String,
    pub game_name: String,
    pub media_type: MediaType,
    pub file_type: String,
    pub media_url: String,
    pub thumbnail_url: Option<String>,
    pub upload_date: String,
    pub file_size: u64,
    pub duration_sec: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub cached_local_path: Option<String>,
}

pub struct PsnSession {
    pub app_data_dir: PathBuf,
    pub client: Client,
    pub no_redirect_client: Client,
    pub cloudfront_cookies: HashMap<String, String>,
    pub captures: HashMap<String, PsnCaptureRecord>,
    pub last_synced_at: Option<String>,
}

impl PsnSession {
    pub fn new(app_data_dir: PathBuf) -> Self {
        let client = Client::builder()
            .user_agent(PSN_USER_AGENT)
            .build()
            .unwrap_or_else(|_| Client::new());
        let no_redirect_client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(PSN_USER_AGENT)
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            app_data_dir,
            client,
            no_redirect_client,
            cloudfront_cookies: HashMap::new(),
            captures: HashMap::new(),
            last_synced_at: None,
        }
    }
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: String,
    #[serde(default)]
    expires_in: i64,
    #[serde(default)]
    refresh_token_expires_in: i64,
}

#[derive(Debug, Deserialize)]
struct GalleryResponse {
    #[serde(default, rename = "ugcDocument")]
    ugc_document: Vec<RawUgcDocument>,
    #[serde(default, rename = "nextCursorMark")]
    next_cursor_mark: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawUgcDocument {
    #[serde(default)]
    id: String,
    #[serde(default, rename = "sceTitleName")]
    sce_title_name: Option<String>,
    #[serde(default, rename = "ugcType")]
    ugc_type: i32,
    #[serde(default, rename = "fileType")]
    file_type: Option<String>,
    #[serde(default, rename = "downloadUrl")]
    download_url: Option<String>,
    #[serde(default, rename = "screenshotUrl")]
    screenshot_url: Option<String>,
    #[serde(default, rename = "thumbnailUrl")]
    thumbnail_url: Option<String>,
    #[serde(default, rename = "largeThumbnailUrl")]
    large_thumbnail_url: Option<String>,
    #[serde(default, rename = "uploadDate")]
    upload_date: Option<String>,
    #[serde(default, rename = "videoDuration")]
    video_duration: Option<f64>,
    #[serde(default, rename = "fileSize")]
    file_size: Option<u64>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default, rename = "cloudStatus")]
    cloud_status: Option<String>,
    #[serde(default, rename = "transcodeStatus")]
    transcode_status: Option<String>,
}

fn keyring_entry(user: &str) -> Result<Entry, AppError> {
    Entry::new(KEYRING_SERVICE, user).map_err(|e| AppError::Keyring(e.to_string()))
}

fn credentials_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(CREDENTIALS_FILE_NAME)
}

fn load_master_key() -> Option<[u8; 32]> {
    let encoded = keyring_entry(KEYRING_USER_MASTER_KEY)
        .ok()?
        .get_password()
        .ok()?;
    let bytes = URL_SAFE_NO_PAD.decode(encoded.trim()).ok()?;
    bytes.try_into().ok()
}

fn get_or_create_master_key() -> Result<[u8; 32], AppError> {
    if let Some(existing) = load_master_key() {
        return Ok(existing);
    }
    let key = Aes256Gcm::generate_key(OsRng);
    let key_bytes: [u8; 32] = key.into();
    let encoded = URL_SAFE_NO_PAD.encode(key_bytes);
    keyring_entry(KEYRING_USER_MASTER_KEY)?
        .set_password(&encoded)
        .map_err(|e| AppError::Keyring(e.to_string()))?;
    Ok(key_bytes)
}

fn encrypt_credentials(key_bytes: &[u8; 32], creds: &StoredPsnCredentials) -> Result<Vec<u8>, AppError> {
    let plaintext = serde_json::to_vec(creds)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key_bytes));
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let ciphertext = cipher
        .encrypt(&nonce, plaintext.as_slice())
        .map_err(|e| AppError::Keyring(format!("加密 PSN 凭证失败: {}", e)))?;

    let mut out = Vec::with_capacity(CREDENTIALS_MAGIC.len() + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(CREDENTIALS_MAGIC);
    out.extend_from_slice(nonce.as_slice());
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

fn decrypt_credentials(key_bytes: &[u8; 32], blob: &[u8]) -> Result<StoredPsnCredentials, AppError> {
    let header_len = CREDENTIALS_MAGIC.len() + NONCE_LEN;
    if blob.len() <= header_len || &blob[..CREDENTIALS_MAGIC.len()] != CREDENTIALS_MAGIC {
        return Err(AppError::Keyring("PSN 加密凭证文件格式无效".to_string()));
    }
    let nonce = Nonce::from_slice(&blob[CREDENTIALS_MAGIC.len()..header_len]);
    let ciphertext = &blob[header_len..];
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key_bytes));
    let plaintext = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| AppError::Keyring("解密 PSN 凭证失败（密钥不匹配或文件已损坏）".to_string()))?;
    Ok(serde_json::from_slice(&plaintext)?)
}

fn load_creds(app_data_dir: &Path) -> Option<StoredPsnCredentials> {
    let path = credentials_file_path(app_data_dir);
    let blob = std::fs::read(&path).ok()?;
    let key = load_master_key()?;
    decrypt_credentials(&key, &blob).ok()
}

fn save_creds(app_data_dir: &Path, creds: &StoredPsnCredentials) -> Result<(), AppError> {
    std::fs::create_dir_all(app_data_dir)?;
    let key = get_or_create_master_key()?;
    let blob = encrypt_credentials(&key, creds)?;

    let path = credentials_file_path(app_data_dir);
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, &blob)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

fn load_legacy_npsso() -> Option<String> {
    let raw = keyring_entry(KEYRING_USER_LEGACY)
        .ok()?
        .get_password()
        .ok()?;
    let trimmed = raw.trim().to_string();
    if trimmed.len() >= 16 {
        Some(trimmed)
    } else {
        None
    }
}

fn clear_legacy_entries() {
    if let Ok(entry) = keyring_entry(KEYRING_USER_V2_LEGACY) {
        let _ = entry.delete_credential();
    }
    if let Ok(entry) = keyring_entry(KEYRING_USER_LEGACY) {
        let _ = entry.delete_credential();
    }
}

pub fn extract_code_from_location(location: &str) -> Option<String> {
    let url = Url::parse(location).ok()?;
    url.query_pairs()
        .find(|(k, _)| k == "code")
        .map(|(_, v)| v.into_owned())
        .filter(|c| !c.is_empty())
}

pub fn decode_jwt_account_claims(jwt: &str) -> (Option<String>, Option<String>) {
    let mut parts = jwt.split('.');
    let _header = parts.next();
    let Some(payload_b64) = parts.next() else {
        return (None, None);
    };
    let Ok(decoded) = URL_SAFE_NO_PAD.decode(payload_b64.trim_end_matches('=')) else {
        return (None, None);
    };
    let Ok(val) = serde_json::from_slice::<Value>(&decoded) else {
        return (None, None);
    };
    let account_id = val
        .get("account_id")
        .or_else(|| val.get("accountId"))
        .or_else(|| val.get("sub"))
        .and_then(|v| {
            v.as_str()
                .map(|s| s.to_string())
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        });
    let online_id = val
        .get("online_id")
        .or_else(|| val.get("onlineId"))
        .and_then(|v| v.as_str().map(|s| s.to_string()));
    (online_id, account_id)
}

fn parse_cloudfront_cookies(
    headers: &reqwest::header::HeaderMap,
    out: &mut HashMap<String, String>,
) {
    for val in headers.get_all(SET_COOKIE).iter() {
        let Ok(s) = val.to_str() else { continue };
        let Some(pair) = s.split(';').next() else {
            continue;
        };
        let Some((name, value)) = pair.split_once('=') else {
            continue;
        };
        let n = name.trim();
        let v = value.trim();
        if n.starts_with("CloudFront-") && !v.is_empty() {
            out.insert(n.to_string(), v.to_string());
        }
    }
}

fn build_cookie_header(cookies: &HashMap<String, String>) -> Option<String> {
    if cookies.is_empty() {
        return None;
    }
    let joined = cookies
        .iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("; ");
    Some(joined)
}

fn parse_ugc_document(doc: &RawUgcDocument) -> Option<PsnCaptureRecord> {
    if doc.id.trim().is_empty() {
        return None;
    }
    let cloud_err = doc
        .cloud_status
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("error"))
        .unwrap_or(false);
    let transcode_err = doc
        .transcode_status
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("error"))
        .unwrap_or(false);
    if cloud_err || transcode_err {
        return None;
    }

    let is_video = doc.ugc_type == 2;
    let media_url = if is_video {
        doc.download_url.clone()
    } else {
        doc.screenshot_url.clone()
    }?;
    if media_url.trim().is_empty() {
        return None;
    }

    let media_type = if is_video {
        MediaType::Video
    } else {
        MediaType::Screenshot
    };

    let file_type = doc
        .file_type
        .as_deref()
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if is_video {
                "mp4".to_string()
            } else {
                "jpg".to_string()
            }
        });

    let thumbnail_url = doc
        .large_thumbnail_url
        .clone()
        .or_else(|| doc.thumbnail_url.clone())
        .or_else(|| {
            if !is_video {
                Some(media_url.clone())
            } else {
                None
            }
        });

    let game_name = doc
        .sce_title_name
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "PS5 游戏".to_string());

    let upload_date = doc
        .upload_date
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    Some(PsnCaptureRecord {
        id: doc.id.clone(),
        game_name,
        media_type,
        file_type,
        media_url,
        thumbnail_url,
        upload_date,
        file_size: doc.file_size.unwrap_or(0),
        duration_sec: doc.video_duration,
        width: doc.width,
        height: doc.height,
        cached_local_path: None,
    })
}

async fn fetch_online_id(
    client: &Client,
    access_token: &str,
    account_id: &str,
) -> Option<String> {
    let url = format!("{}/{}/profiles", PSN_PROFILE_BASE, account_id);
    let resp = client
        .get(&url)
        .bearer_auth(access_token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val: Value = resp.json().await.ok()?;
    val.get("onlineId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

async fn post_token_form(
    client: &Client,
    form: &[(&str, &str)],
) -> Result<TokenResponse, AppError> {
    let resp = client
        .post(format!("{}/token", PSN_AUTH_BASE))
        .basic_auth(PSN_CLIENT_ID, Some(PSN_CLIENT_SECRET))
        .form(form)
        .send()
        .await
        .map_err(|e| AppError::Message(format!("请求索尼 OAuth Token 失败: {}", e)))?;

    let status = resp.status();
    if status == StatusCode::BAD_REQUEST || status == StatusCode::UNAUTHORIZED {
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Message(format!(
            "PSN 登录凭证已失效或被拒绝（HTTP {}）：{}",
            status.as_u16(),
            body.chars().take(180).collect::<String>()
        )));
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Message(format!(
            "索尼认证服务器返回错误（HTTP {}）：{}",
            status.as_u16(),
            body.chars().take(180).collect::<String>()
        )));
    }

    resp.json::<TokenResponse>()
        .await
        .map_err(|e| AppError::Message(format!("解析索尼 OAuth 响应失败: {}", e)))
}

async fn exchange_npsso(
    app_data_dir: &Path,
    client: &Client,
    no_redirect_client: &Client,
    npsso: &str,
) -> Result<StoredPsnCredentials, AppError> {
    let trimmed = npsso.trim();
    if trimmed.len() < 16 || !trimmed.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(AppError::Message(
            "NPSSO Token 格式无效，应为纯字母数字的 64 位字符串。".to_string(),
        ));
    }

    let mut auth_url = Url::parse(&format!("{}/authorize", PSN_AUTH_BASE))
        .map_err(|e| AppError::Message(e.to_string()))?;
    auth_url
        .query_pairs_mut()
        .append_pair("access_type", "offline")
        .append_pair("client_id", PSN_CLIENT_ID)
        .append_pair("redirect_uri", PSN_REDIRECT_URI)
        .append_pair("response_type", "code")
        .append_pair("scope", PSN_SCOPE);

    let resp = no_redirect_client
        .get(auth_url)
        .header(COOKIE, format!("npsso={}", trimmed))
        .send()
        .await
        .map_err(|e| AppError::Message(format!("连接索尼认证服务器失败: {}", e)))?;

    let location = resp
        .headers()
        .get(LOCATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let code = extract_code_from_location(location).ok_or_else(|| {
        AppError::Message(
            "NPSSO Token 已被索尼拒绝或已过期，请在浏览器重新登录 PlayStation 官网后获取新的 64 位 NPSSO。"
                .to_string(),
        )
    })?;

    let token_resp = post_token_form(
        client,
        &[
            ("code", &code),
            ("redirect_uri", PSN_REDIRECT_URI),
            ("grant_type", "authorization_code"),
            ("token_format", "jwt"),
        ],
    )
    .await?;

    let now = Utc::now().timestamp();
    let (jwt_online_id, account_id) = decode_jwt_account_claims(&token_resp.access_token);
    let online_id = match (jwt_online_id, account_id.as_deref()) {
        (Some(oid), _) => Some(oid),
        (None, Some(aid)) => fetch_online_id(client, &token_resp.access_token, aid).await,
        _ => None,
    };

    let creds = StoredPsnCredentials {
        npsso: trimmed.to_string(),
        access_token: token_resp.access_token,
        refresh_token: token_resp.refresh_token,
        access_expiry_ts: now + token_resp.expires_in.saturating_sub(60),
        refresh_expiry_ts: if token_resp.refresh_token_expires_in > 0 {
            now + token_resp.refresh_token_expires_in.saturating_sub(60)
        } else {
            now + 60 * 24 * 3600
        },
        online_id,
        account_id,
    };

    save_creds(app_data_dir, &creds)?;
    clear_legacy_entries();
    Ok(creds)
}

async fn ensure_valid_tokens(session: &PsnSession) -> Result<StoredPsnCredentials, AppError> {
    let now = Utc::now().timestamp();

    if let Some(existing) = load_creds(&session.app_data_dir) {
        if !existing.access_token.is_empty() && now < existing.access_expiry_ts {
            return Ok(existing);
        }
        if !existing.refresh_token.is_empty() && now < existing.refresh_expiry_ts {
            match post_token_form(
                &session.client,
                &[
                    ("refresh_token", &existing.refresh_token),
                    ("grant_type", "refresh_token"),
                    ("scope", PSN_SCOPE),
                    ("token_format", "jwt"),
                ],
            )
            .await
            {
                Ok(tok) => {
                    let (jwt_oid, jwt_aid) = decode_jwt_account_claims(&tok.access_token);
                    let account_id = jwt_aid.or(existing.account_id);
                    let online_id = match jwt_oid.or(existing.online_id) {
                        Some(o) => Some(o),
                        None => match account_id.as_deref() {
                            Some(aid) => {
                                fetch_online_id(&session.client, &tok.access_token, aid).await
                            }
                            None => None,
                        },
                    };
                    let updated = StoredPsnCredentials {
                        npsso: existing.npsso,
                        access_token: tok.access_token,
                        refresh_token: if tok.refresh_token.is_empty() {
                            existing.refresh_token
                        } else {
                            tok.refresh_token
                        },
                        access_expiry_ts: now + tok.expires_in.saturating_sub(60),
                        refresh_expiry_ts: if tok.refresh_token_expires_in > 0 {
                            now + tok.refresh_token_expires_in.saturating_sub(60)
                        } else {
                            existing.refresh_expiry_ts
                        },
                        online_id,
                        account_id,
                    };
                    save_creds(&session.app_data_dir, &updated)?;
                    return Ok(updated);
                }
                Err(_) => {
                    // Fall through to try re-exchanging the stored NPSSO
                }
            }
        }
        if !existing.npsso.is_empty() {
            return exchange_npsso(
                &session.app_data_dir,
                &session.client,
                &session.no_redirect_client,
                &existing.npsso,
            )
            .await;
        }
    }

    if let Some(legacy_npsso) = load_legacy_npsso() {
        return exchange_npsso(
            &session.app_data_dir,
            &session.client,
            &session.no_redirect_client,
            &legacy_npsso,
        )
        .await;
    }

    Err(AppError::Message(
        "尚未连接 PSN 云端账号，请先在「偏好设置 → PSN 云端」填入 64 位 NPSSO Token。".to_string(),
    ))
}

pub async fn get_psn_status_async(session: &PsnSession) -> PsnCloudStatus {
    if let Some(creds) = load_creds(&session.app_data_dir) {
        let now = Utc::now().timestamp();
        let valid = !creds.refresh_token.is_empty() && now < creds.refresh_expiry_ts
            || !creds.access_token.is_empty() && now < creds.access_expiry_ts;
        if valid {
            let who = creds
                .online_id
                .clone()
                .or_else(|| creds.account_id.clone())
                .unwrap_or_else(|| "PSN 账号".to_string());
            return PsnCloudStatus {
                connected: true,
                online_id: creds.online_id,
                account_id: creds.account_id,
                token_stored_in_keychain: true,
                last_synced_at: session.last_synced_at.clone(),
                status_message: format!(
                    "已连接 PSN 账号「{}」（主密钥存系统钥匙串，凭证 AES-256-GCM 加密存储）。可在左侧边栏点击「PSN 云端」同步 14 天内的自动上传截图与录屏。",
                    who
                ),
            };
        }
    }

    if let Some(legacy_npsso) = load_legacy_npsso() {
        match exchange_npsso(
            &session.app_data_dir,
            &session.client,
            &session.no_redirect_client,
            &legacy_npsso,
        )
        .await
        {
            Ok(creds) => {
                let who = creds
                    .online_id
                    .clone()
                    .or_else(|| creds.account_id.clone())
                    .unwrap_or_else(|| "PSN 账号".to_string());
                return PsnCloudStatus {
                    connected: true,
                    online_id: creds.online_id,
                    account_id: creds.account_id,
                    token_stored_in_keychain: true,
                    last_synced_at: session.last_synced_at.clone(),
                    status_message: format!(
                        "已自动升级旧凭证并连接 PSN 账号「{}」。现在可以点击「同步云端媒体库」查看内容。",
                        who
                    ),
                };
            }
            Err(e) => {
                return PsnCloudStatus {
                    connected: false,
                    online_id: None,
                    account_id: None,
                    token_stored_in_keychain: true,
                    last_synced_at: None,
                    status_message: format!("钥匙串中已有旧 NPSSO，但换取登录态失败：{}", e),
                };
            }
        }
    }

    PsnCloudStatus {
        connected: false,
        online_id: None,
        account_id: None,
        token_stored_in_keychain: false,
        last_synced_at: None,
        status_message: "尚未绑定 PSN 云端账号。输入 64 位 NPSSO Token 后将换取 OAuth2 令牌并加密保存（主密钥写入系统钥匙串）。".to_string(),
    }
}

pub async fn connect_psn_npsso_async(
    session: &PsnSession,
    npsso: String,
) -> Result<PsnCloudStatus, AppError> {
    let creds = exchange_npsso(
        &session.app_data_dir,
        &session.client,
        &session.no_redirect_client,
        &npsso,
    )
    .await?;
    let who = creds
        .online_id
        .clone()
        .or_else(|| creds.account_id.clone())
        .unwrap_or_else(|| "PSN 账号".to_string());
    Ok(PsnCloudStatus {
        connected: true,
        online_id: creds.online_id,
        account_id: creds.account_id,
        token_stored_in_keychain: true,
        last_synced_at: session.last_synced_at.clone(),
        status_message: format!(
            "已成功连接 PSN 账号「{}」（凭证已 AES-256-GCM 加密保存）。现在点击「同步云端媒体库」或左侧「PSN 云端」即可浏览 14 天内自动上传的截图与录屏。",
            who
        ),
    })
}

pub async fn disconnect_psn_async(session: &mut PsnSession) -> Result<PsnCloudStatus, AppError> {
    let path = credentials_file_path(&session.app_data_dir);
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(path.with_extension("tmp"));
    if let Ok(entry) = keyring_entry(KEYRING_USER_MASTER_KEY) {
        let _ = entry.delete_credential();
    }
    if let Ok(legacy_entry) = Entry::new(KEYRING_SERVICE_LEGACY, KEYRING_USER_MASTER_KEY) {
        let _ = legacy_entry.delete_credential();
    }
    if let Ok(legacy_entry) = Entry::new(KEYRING_SERVICE_LEGACY, KEYRING_USER_V2_LEGACY) {
        let _ = legacy_entry.delete_credential();
    }
    if let Ok(legacy_entry) = Entry::new(KEYRING_SERVICE_LEGACY, KEYRING_USER_LEGACY) {
        let _ = legacy_entry.delete_credential();
    }
    clear_legacy_entries();
    session.cloudfront_cookies.clear();
    session.captures.clear();
    session.last_synced_at = None;
    Ok(PsnCloudStatus {
        connected: false,
        online_id: None,
        account_id: None,
        token_stored_in_keychain: false,
        last_synced_at: None,
        status_message: "已清除 PSN 登录凭证、密钥与本地云端会话缓存。".to_string(),
    })
}

async fn fetch_gallery_page(
    client: &Client,
    access_token: &str,
    cursor: Option<&str>,
    cookies_out: &mut HashMap<String, String>,
) -> Result<(Vec<RawUgcDocument>, Option<String>), AppError> {
    let mut url = Url::parse(PSN_GALLERY_URL).map_err(|e| AppError::Message(e.to_string()))?;
    url.query_pairs_mut()
        .append_pair("includeTokenizedUrls", "true")
        .append_pair("limit", &PAGE_SIZE.to_string());
    if let Some(c) = cursor {
        if !c.is_empty() {
            url.query_pairs_mut().append_pair("nextCursorMark", c);
        }
    }

    let resp = client
        .get(url)
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|e| AppError::Message(format!("请求 PSN 云端媒体库失败: {}", e)))?;

    let status = resp.status();
    if status == StatusCode::UNAUTHORIZED {
        return Err(AppError::Message(
            "PSN Access Token 已过期或被拒绝，请重新同步或重新登录。".to_string(),
        ));
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Message(format!(
            "PSN 云端媒体库接口返回错误（HTTP {}）：{}",
            status.as_u16(),
            body.chars().take(180).collect::<String>()
        )));
    }

    parse_cloudfront_cookies(resp.headers(), cookies_out);

    let body: GalleryResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Message(format!("解析 PSN 云端媒体列表失败: {}", e)))?;

    let next = body.next_cursor_mark.map(|v| match v {
        Value::String(s) => s,
        other => other.to_string().trim_matches('"').to_string(),
    });
    Ok((body.ugc_document, next))
}

async fn download_url_to_file(
    client: &Client,
    url: &str,
    cookie_header: Option<&str>,
    dest: &Path,
) -> Result<StatusCode, AppError> {
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let mut req = client.get(url);
    if let Some(ck) = cookie_header {
        req = req.header(COOKIE, ck);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| AppError::Message(format!("下载云端媒体失败: {}", e)))?;
    let status = resp.status();
    if !status.is_success() {
        return Ok(status);
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::Message(format!("读取云端媒体数据失败: {}", e)))?;
    let tmp = dest.with_extension("tmp");
    tokio::fs::write(&tmp, &bytes).await?;
    tokio::fs::rename(&tmp, dest).await?;
    Ok(status)
}

pub async fn sync_cloud_captures(
    session_arc: &Arc<tokio::sync::Mutex<PsnSession>>,
    db: &Arc<Mutex<CacheDb>>,
    cache_dir: &Path,
) -> Result<ScanResult, AppError> {
    let (client, access_token) = {
        let session = session_arc.lock().await;
        let creds = ensure_valid_tokens(&session).await?;
        (session.client.clone(), creds.access_token)
    };

    let mut cookies = HashMap::new();
    let mut records: Vec<PsnCaptureRecord> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut cursor: Option<String> = None;

    for _ in 0..MAX_PAGES {
        let (docs, next) =
            fetch_gallery_page(&client, &access_token, cursor.as_deref(), &mut cookies).await?;
        let count = docs.len();
        for doc in docs {
            if seen_ids.contains(&doc.id) {
                continue;
            }
            if let Some(rec) = parse_ugc_document(&doc) {
                seen_ids.insert(rec.id.clone());
                records.push(rec);
            }
        }
        match next {
            Some(ref n) if !n.is_empty() && n != "-1" && Some(n.as_str()) != cursor.as_deref() && count > 0 => {
                cursor = Some(n.clone());
            }
            _ => break,
        }
    }

    let thumb_dir = cache_dir.join("psn_thumbs");
    let dl_dir = cache_dir.join("psn_downloads");
    let _ = tokio::fs::create_dir_all(&thumb_dir).await;
    let cookie_header = build_cookie_header(&cookies);

    // Concurrently download thumbnails (up to 4 at once)
    let sem = Arc::new(Semaphore::new(4));
    let mut handles = Vec::with_capacity(records.len());

    for mut rec in records {
        let thumb_path = thumb_dir.join(format!("{}.jpg", rec.id));
        let local_dl_path = dl_dir.join(format!("{}.{}", rec.id, rec.file_type));
        if local_dl_path.exists() {
            rec.cached_local_path = Some(local_dl_path.to_string_lossy().to_string());
        }

        let client_clone = client.clone();
        let sem_clone = Arc::clone(&sem);
        let ck_clone = cookie_header.clone();

        handles.push(tokio::spawn(async move {
            let mut resolved_thumb: Option<String> = None;
            if thumb_path.exists() {
                resolved_thumb = Some(thumb_path.to_string_lossy().to_string());
            } else if let Some(ref t_url) = rec.thumbnail_url {
                if let Ok(_permit) = sem_clone.acquire_owned().await {
                    if let Ok(status) =
                        download_url_to_file(&client_clone, t_url, ck_clone.as_deref(), &thumb_path)
                            .await
                    {
                        if status.is_success() && thumb_path.exists() {
                            resolved_thumb = Some(thumb_path.to_string_lossy().to_string());
                        }
                    }
                }
            }
            (rec, resolved_thumb)
        }));
    }

    let mut items: Vec<MediaItem> = Vec::with_capacity(handles.len());
    let mut session_map: HashMap<String, PsnCaptureRecord> = HashMap::new();

    for handle in handles {
        let Ok((rec, thumb_path)) = handle.await else {
            continue;
        };
        let fingerprint = format!("psn-ugc-{}", rec.id);
        let export_rec = db
            .lock()
            .ok()
            .and_then(|g| g.get_export_record(&fingerprint).ok().flatten());
        let trim_draft = db
            .lock()
            .ok()
            .and_then(|g| g.get_trim_draft(&fingerprint).ok().flatten());
        let exported_mp4_path = export_rec.map(|r| r.output_path);
        let is_exported = exported_mp4_path.is_some();
        let file_path = rec
            .cached_local_path
            .clone()
            .unwrap_or_else(|| format!("psn://{}", rec.id));
        let file_name = format!(
            "{}_{}.{}",
            rec.game_name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_"),
            rec.upload_date
                .get(0..19)
                .unwrap_or("capture")
                .replace(['-', ':', 'T'], ""),
            rec.file_type
        );
        let is_trophy_clip = rec.media_type == MediaType::Video
            && rec.duration_sec.map(|d| d > 0.0 && d <= 15.0).unwrap_or(false);

        items.push(MediaItem {
            id: format!("psn-{}", rec.id),
            fingerprint,
            source_id: "psn-cloud".to_string(),
            file_path,
            file_name,
            extension: rec.file_type.clone(),
            media_type: rec.media_type,
            game_name: rec.game_name.clone(),
            captured_at: rec.upload_date.clone(),
            file_size: rec.file_size,
            width: rec.width,
            height: rec.height,
            duration_sec: rec.duration_sec,
            fps: None,
            is_hdr: false,
            codec: None,
            is_trophy_clip,
            is_duplicate: false,
            duplicate_of_id: None,
            is_exported,
            exported_mp4_path,
            thumbnail_path: thumb_path,
            sprite_sheet_path: None,
            trim_start: trim_draft.map(|(s, _)| s),
            trim_end: trim_draft.map(|(_, e)| e),
        });

        session_map.insert(rec.id.clone(), rec);
    }

    items.sort_by(|a, b| b.captured_at.cmp(&a.captured_at));
    let games: Vec<String> = items
        .iter()
        .map(|i| i.game_name.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let scanned_at = Utc::now().to_rfc3339();
    let item_count = items.len() as u32;

    {
        let mut session = session_arc.lock().await;
        session.cloudfront_cookies = cookies;
        session.captures = session_map;
        session.last_synced_at = Some(scanned_at.clone());
    }

    Ok(ScanResult {
        source: MediaSourceInfo {
            id: "psn-cloud".to_string(),
            name: "PSN 云端 (14天)".to_string(),
            kind: SourceKind::PsnCloud,
            root_path: "psn://cloud/captures".to_string(),
            has_ps5_structure: true,
            total_bytes: 0,
            available_bytes: 0,
            is_removable: false,
            item_count: Some(item_count),
        },
        items,
        games,
        duplicate_count: 0,
        scanned_at,
    })
}

fn normalize_capture_id(raw: &str) -> String {
    raw.trim()
        .trim_start_matches("psn://")
        .trim_start_matches("psn-")
        .to_string()
}

pub async fn download_capture_to_cache(
    session_arc: &Arc<tokio::sync::Mutex<PsnSession>>,
    cache_dir: &Path,
    media_id: &str,
) -> Result<PathBuf, AppError> {
    let capture_id = normalize_capture_id(media_id);
    let (client, rec, initial_cookie_hdr) = {
        let session = session_arc.lock().await;
        let rec = session
            .captures
            .get(&capture_id)
            .cloned()
            .ok_or_else(|| AppError::NotFound(format!("未找到云端媒体项 {}，请先同步 PSN 云端。", capture_id)))?;
        (
            session.client.clone(),
            rec,
            build_cookie_header(&session.cloudfront_cookies),
        )
    };

    let dest = cache_dir
        .join("psn_downloads")
        .join(format!("{}.{}", rec.id, rec.file_type));

    if let Ok(meta) = tokio::fs::metadata(&dest).await {
        if meta.len() > 0 {
            return Ok(dest);
        }
    }

    let status = download_url_to_file(&client, &rec.media_url, initial_cookie_hdr.as_deref(), &dest)
        .await?;

    if status.is_success() {
        let mut session = session_arc.lock().await;
        if let Some(entry) = session.captures.get_mut(&capture_id) {
            entry.cached_local_path = Some(dest.to_string_lossy().to_string());
        }
        return Ok(dest);
    }

    if status == StatusCode::FORBIDDEN {
        // Refresh CloudFront cookies once and retry
        let access_token = {
            let session = session_arc.lock().await;
            ensure_valid_tokens(&session).await?.access_token
        };
        let mut new_cookies = HashMap::new();
        let _ = fetch_gallery_page(&client, &access_token, None, &mut new_cookies).await?;
        let new_hdr = build_cookie_header(&new_cookies);
        {
            let mut session = session_arc.lock().await;
            session.cloudfront_cookies.extend(new_cookies);
        }
        let retry_status =
            download_url_to_file(&client, &rec.media_url, new_hdr.as_deref(), &dest).await?;
        if retry_status.is_success() {
            let mut session = session_arc.lock().await;
            if let Some(entry) = session.captures.get_mut(&capture_id) {
                entry.cached_local_path = Some(dest.to_string_lossy().to_string());
            }
            return Ok(dest);
        }
        return Err(AppError::Message(format!(
            "下载 PSN 云端媒体失败（刷新 Cookie 后仍返回 HTTP {}）。",
            retry_status.as_u16()
        )));
    }

    Err(AppError::Message(format!(
        "下载 PSN 云端媒体失败（HTTP {}）。",
        status.as_u16()
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_code_from_redirect_location() {
        let loc = "com.scee.psxandroid.scecompcall://redirect/?code=v3.ABCDEF123&cid=xyz";
        assert_eq!(
            extract_code_from_location(loc).as_deref(),
            Some("v3.ABCDEF123")
        );
        assert_eq!(extract_code_from_location("https://example.com/no-code"), None);
    }

    #[test]
    fn test_decode_jwt_account_claims() {
        let payload = r#"{"account_id":"1234567890","online_id":"TestHunter"}"#;
        let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
        let jwt = format!("hdr.{}.sig", encoded);
        let (online, account) = decode_jwt_account_claims(&jwt);
        assert_eq!(online.as_deref(), Some("TestHunter"));
        assert_eq!(account.as_deref(), Some("1234567890"));
    }

    #[test]
    fn test_parse_ugc_document_and_cookies() {
        let doc = RawUgcDocument {
            id: "ugc-1".into(),
            sce_title_name: Some("ASTRO BOT".into()),
            ugc_type: 2,
            file_type: Some("mp4".into()),
            download_url: Some("https://cdn.example.com/video.mp4".into()),
            screenshot_url: None,
            thumbnail_url: Some("https://cdn.example.com/thumb.jpg".into()),
            large_thumbnail_url: None,
            upload_date: Some("2026-12-20T10:00:00Z".into()),
            video_duration: Some(12.5),
            file_size: Some(2048),
            width: Some(1920),
            height: Some(1080),
            cloud_status: Some("uploaded".into()),
            transcode_status: Some("completed".into()),
        };
        let parsed = parse_ugc_document(&doc).expect("valid capture");
        assert_eq!(parsed.game_name, "ASTRO BOT");
        assert_eq!(parsed.media_type, MediaType::Video);
        assert_eq!(parsed.thumbnail_url.as_deref(), Some("https://cdn.example.com/thumb.jpg"));

        let mut headers = reqwest::header::HeaderMap::new();
        headers.append(
            SET_COOKIE,
            "CloudFront-Policy=abc123; Path=/; Secure".parse().unwrap(),
        );
        headers.append(SET_COOKIE, "OtherCookie=ignore; Path=/".parse().unwrap());
        let mut cookies = HashMap::new();
        parse_cloudfront_cookies(&headers, &mut cookies);
        assert_eq!(cookies.len(), 1);
        assert_eq!(cookies.get("CloudFront-Policy").map(String::as_str), Some("abc123"));
    }

    #[test]
    fn test_aes_gcm_credentials_roundtrip_and_tamper_detection() {
        let key: [u8; 32] = Aes256Gcm::generate_key(OsRng).into();
        let encoded_key = URL_SAFE_NO_PAD.encode(key);
        assert_eq!(encoded_key.len(), 43); // well below Windows 2560-byte UTF-16 limit

        let creds = StoredPsnCredentials {
            npsso: "a".repeat(64),
            access_token: "j".repeat(2200),
            refresh_token: "r".repeat(1800),
            access_expiry_ts: 2_000_000_000,
            refresh_expiry_ts: 2_005_000_000,
            online_id: Some("TestHunter".into()),
            account_id: Some("1234567890".into()),
        };

        let mut blob = encrypt_credentials(&key, &creds).expect("encrypt large jwt creds");
        let restored = decrypt_credentials(&key, &blob).expect("decrypt creds");
        assert_eq!(restored.access_token.len(), 2200);
        assert_eq!(restored.refresh_token.len(), 1800);
        assert_eq!(restored.online_id.as_deref(), Some("TestHunter"));

        // Tamper with ciphertext and verify decryption fails
        let last = blob.len() - 1;
        blob[last] ^= 0xFF;
        assert!(decrypt_credentials(&key, &blob).is_err());

        // Wrong key must fail
        let other_key: [u8; 32] = Aes256Gcm::generate_key(OsRng).into();
        let fresh_blob = encrypt_credentials(&key, &creds).expect("encrypt");
        assert!(decrypt_credentials(&other_key, &fresh_blob).is_err());
    }
}
