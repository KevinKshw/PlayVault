import { useEffect } from 'react';

interface ShortcutOptions {
  orderedIds: string[];
  focusedItemId: string | null;
  selectedIds: string[];
  previewItemId: string | null;
  isModalOpen: boolean;
  onOpenPreview: (id: string) => void;
  onClosePreview: () => void;
  onNavigate: (delta: number, orderedIds: string[]) => void;
  onSelectAll: (ids: string[]) => void;
  onClearSelection: () => void;
}

export function useKeyboardShortcuts({
  orderedIds,
  focusedItemId,
  selectedIds,
  previewItemId,
  isModalOpen,
  onOpenPreview,
  onClosePreview,
  onNavigate,
  onSelectAll,
  onClearSelection,
}: ShortcutOptions) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditable || isModalOpen) return;

      // Cmd/Ctrl + A => Select all filtered items
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        if (orderedIds.length > 0) {
          e.preventDefault();
          onSelectAll(orderedIds);
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (previewItemId) {
          onClosePreview();
        } else {
          const targetId = focusedItemId ?? selectedIds[0] ?? orderedIds[0];
          if (targetId) onOpenPreview(targetId);
        }
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNavigate(1, orderedIds);
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onNavigate(-1, orderedIds);
        return;
      }

      if (e.key === 'Escape') {
        if (previewItemId) {
          e.preventDefault();
          onClosePreview();
        } else if (selectedIds.length > 0) {
          e.preventDefault();
          onClearSelection();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    orderedIds,
    focusedItemId,
    selectedIds,
    previewItemId,
    isModalOpen,
    onOpenPreview,
    onClosePreview,
    onNavigate,
    onSelectAll,
    onClearSelection,
  ]);
}
