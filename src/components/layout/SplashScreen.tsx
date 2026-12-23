import React, { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

interface SplashScreenProps {
  visible: boolean;
  onComplete: () => void;
}

const STRONG_EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

// Vector paths matching the uploaded PlayStation-blue smiling controller-filmstrip icon (viewBox 200x200)
const CONTROLLER_PATH =
  'M 52 78 C 44 78 39 85 38 97 L 37 110 C 37 118 42 122 48 122 C 53 122 57 116 62 114 C 66 112 72 112 76 114 C 81 116 85 122 90 122 C 96 122 101 118 101 110 L 100 97 C 99 85 94 78 86 78 C 80 78 75 81 69 81 C 63 81 58 78 52 78 Z';

const FILM_FRAME_PATH =
  'M 122 77 L 154 77 C 160 77 164 81 164 87 L 164 113 C 164 119 160 123 154 123 L 122 123 C 116 123 112 119 112 113 L 112 87 C 112 81 116 77 122 77 Z';

const TOP_ARC_PATH = 'M 63 59 Q 100 28 139 59';
const TOP_ARROW_PATH = 'M 127 59 L 139 59 L 137 47';

// Drawn right-to-left so the beam sweeps into the smiling left arrowhead
const SMILE_ARC_PATH = 'M 139 141 Q 100 174 61 141';
const SMILE_ARROW_PATH = 'M 73 141 L 61 141 L 63 153';

const GlowTracePath: React.FC<{
  d: string;
  delay: number;
  duration: number;
  strokeWidth?: number;
  isSmile?: boolean;
}> = ({ d, delay, duration, strokeWidth = 4.6, isSmile = false }) => (
  <>
    {/* Soft ambient guide line (barely visible before beam hits) */}
    <path
      d={d}
      fill="none"
      stroke="rgba(255,255,255,0.1)"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Crisp main white stroke tracing in */}
    <motion.path
      d={d}
      fill="none"
      stroke="#FFFFFF"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      pathLength={1}
      strokeDasharray="1 1"
      initial={{ strokeDashoffset: 1, opacity: 0.25 }}
      animate={{ strokeDashoffset: 0, opacity: 1 }}
      transition={{ delay, duration, ease: STRONG_EASE_OUT }}
    />
    {/* Traveling luminous comet highlight along the stroke */}
    <motion.path
      d={d}
      fill="none"
      stroke={isSmile ? '#E0F7FF' : '#B8EAFF'}
      strokeWidth={isSmile ? strokeWidth + 3.2 : strokeWidth + 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      filter="url(#ps5-splash-glow)"
      pathLength={1}
      strokeDasharray="0.2 1.2"
      initial={{ strokeDashoffset: 0.2, opacity: 0 }}
      animate={{
        strokeDashoffset: [0.2, -0.88],
        opacity: [0, 1, 0.95, 0],
      }}
      transition={{
        delay,
        duration: duration + 0.12,
        ease: STRONG_EASE_OUT,
        times: [0, 0.18, 0.82, 1],
      }}
    />
  </>
);

export const SplashScreen: React.FC<SplashScreenProps> = ({ visible, onComplete }) => {
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (!visible) return;
    const timeoutMs = prefersReduced ? 680 : 2050;
    const timer = window.setTimeout(onComplete, timeoutMs);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        onComplete();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [visible, prefersReduced, onComplete]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="ps5-splash"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: prefersReduced ? 1 : 1.03 }}
          transition={{ duration: 0.34, ease: STRONG_EASE_OUT }}
          onClick={onComplete}
          role="dialog"
          aria-label="PlayVault 启动画面"
          className="fixed inset-0 z-[100] flex cursor-pointer select-none flex-col items-center justify-center bg-[#0C0C0E]"
        >
          {/* Ambient blue backlight bloom behind the squircle */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: prefersReduced ? 0.35 : 0, scale: prefersReduced ? 1 : 0.9 }}
            animate={{
              opacity: prefersReduced ? 0.35 : [0, 0.28, 0.52, 0.36],
              scale: prefersReduced ? 1 : [0.9, 1, 1.06, 1.02],
            }}
            transition={{
              duration: prefersReduced ? 0.3 : 1.65,
              ease: STRONG_EASE_OUT,
            }}
            className="pointer-events-none absolute h-[280px] w-[280px] rounded-full bg-[#1C64F2]/40 blur-[68px]"
          />

          {/* Main squircle emblem */}
          <motion.div
            initial={{ opacity: prefersReduced ? 0 : 0.92, scale: prefersReduced ? 1 : 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.42, ease: STRONG_EASE_OUT }}
            className="relative"
          >
            {prefersReduced ? (
              <img
                src="/app-icon.png"
                alt="PlayVault"
                className="h-[156px] w-[156px] rounded-[36px] shadow-[0_24px_60px_rgba(10,60,180,0.45)]"
              />
            ) : (
              <div className="relative h-[168px] w-[168px] overflow-hidden rounded-[40px] bg-gradient-to-b from-[#2374FF] via-[#175CE6] to-[#0E43C0] shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.34),0_28px_64px_rgba(8,46,155,0.5)]">
                {/* Soft smile completion pulse */}
                <motion.div
                  aria-hidden="true"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0, 0, 0.38, 0] }}
                  transition={{
                    duration: 1.8,
                    times: [0, 0.62, 0.78, 1],
                    ease: STRONG_EASE_OUT,
                  }}
                  className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_72%,rgba(190,242,255,0.72),transparent_62%)]"
                />

                <svg viewBox="0 0 200 200" className="h-full w-full">
                  <defs>
                    <filter id="ps5-splash-glow" x="-40%" y="-40%" width="180%" height="180%">
                      <feGaussianBlur stdDeviation="3.4" result="blur1" />
                      <feGaussianBlur stdDeviation="7" result="blur2" />
                      <feMerge>
                        <feMergeNode in="blur2" />
                        <feMergeNode in="blur1" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  {/* Left Eye: Game Controller */}
                  <GlowTracePath d={CONTROLLER_PATH} delay={0.14} duration={0.56} strokeWidth={4.5} />
                  {/* Controller D-pad (+) */}
                  <motion.g
                    stroke="#FFFFFF"
                    strokeWidth="4.4"
                    strokeLinecap="round"
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    style={{ transformOrigin: '57px 98px' }}
                    transition={{ delay: 0.42, duration: 0.24, ease: STRONG_EASE_OUT }}
                  >
                    <line x1="51" y1="98" x2="63" y2="98" />
                    <line x1="57" y1="92" x2="57" y2="104" />
                  </motion.g>
                  {/* Controller action buttons */}
                  <motion.g
                    fill="#FFFFFF"
                    initial={{ opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    style={{ transformOrigin: '82px 98px' }}
                    transition={{ delay: 0.48, duration: 0.22, ease: STRONG_EASE_OUT }}
                  >
                    <circle cx="77.5" cy="101.5" r="3.2" />
                    <circle cx="86.5" cy="94.5" r="3.2" />
                  </motion.g>

                  {/* Right Eye: Filmstrip frame (60ms stagger) */}
                  <GlowTracePath d={FILM_FRAME_PATH} delay={0.2} duration={0.52} strokeWidth={4.5} />
                  {/* Filmstrip horizontal inner divider bars */}
                  <motion.g
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 0.46, duration: 0.22, ease: STRONG_EASE_OUT }}
                  >
                    <line x1="113" y1="86" x2="163" y2="86" />
                    <line x1="113" y1="114" x2="163" y2="114" />
                    <line x1="125" y1="78" x2="125" y2="86" />
                    <line x1="138" y1="78" x2="138" y2="86" />
                    <line x1="151" y1="78" x2="151" y2="86" />
                    <line x1="125" y1="114" x2="125" y2="122" />
                    <line x1="138" y1="114" x2="138" y2="122" />
                    <line x1="151" y1="114" x2="151" y2="122" />
                  </motion.g>
                  {/* Filmstrip center Play triangle */}
                  <motion.path
                    d="M 134 93 L 146 100 L 134 107 Z"
                    fill="#FFFFFF"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1 }}
                    style={{ transformOrigin: '139px 100px' }}
                    transition={{ delay: 0.52, duration: 0.22, ease: STRONG_EASE_OUT }}
                  />

                  {/* Top Arc Arrow (forehead) */}
                  <GlowTracePath d={TOP_ARC_PATH} delay={0.56} duration={0.44} strokeWidth={4.5} />
                  <GlowTracePath d={TOP_ARROW_PATH} delay={0.86} duration={0.22} strokeWidth={4.5} />

                  {/* Bottom Smile Arc Arrow (the glowing smile!) */}
                  <GlowTracePath
                    d={SMILE_ARC_PATH}
                    delay={0.78}
                    duration={0.52}
                    strokeWidth={4.8}
                    isSmile
                  />
                  <GlowTracePath
                    d={SMILE_ARROW_PATH}
                    delay={1.12}
                    duration={0.24}
                    strokeWidth={4.8}
                    isSmile
                  />

                  {/* Celebratory soft glow settle across the smiling face */}
                  <motion.path
                    d={SMILE_ARC_PATH}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="6"
                    strokeLinecap="round"
                    filter="url(#ps5-splash-glow)"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: [0, 0, 0.72, 0] }}
                    transition={{
                      duration: 1.9,
                      times: [0, 0.65, 0.78, 1],
                      ease: STRONG_EASE_OUT,
                    }}
                  />
                </svg>
              </div>
            )}
          </motion.div>

          {/* Wordmark */}
          <motion.div
            initial={{ opacity: 0, y: prefersReduced ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: prefersReduced ? 0.08 : 1.1, duration: 0.36, ease: STRONG_EASE_OUT }}
            className="mt-6 text-center"
          >
            <div className="text-[18px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
              PlayVault
            </div>
            <div className="mt-1 text-[12px] tracking-[0.02em] text-white/45">
              游影库 · 4K HDR 媒体库
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
