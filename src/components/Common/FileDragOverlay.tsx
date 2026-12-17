import React, { useEffect, useRef, useState } from 'react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import { getBaseName } from '../../utils/format';

export const FileDragOverlay: React.FC = () => {
  const {
    draggingFiles,
    dragDropTargetDir,
    setDraggingFiles,
    setDragDropTargetDir,
    performFileDrop,
  } = useExplorerStore();

  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const nativeHandedOffRef = useRef(false);

  useEffect(() => {
    if (!draggingFiles) {
      setPos(null);
      setCtrlHeld(false);
      nativeHandedOffRef.current = false;
      return;
    }

    const onPointerMove = (e: PointerEvent) => {
      if (nativeHandedOffRef.current) return;
      setPos({ x: e.clientX, y: e.clientY });
      setCtrlHeld(e.ctrlKey);

      const nearEdgeOrOutside =
        e.clientX <= 6 ||
        e.clientY <= 6 ||
        e.clientX >= window.innerWidth - 6 ||
        e.clientY >= window.innerHeight - 6;

      if (nearEdgeOrOutside && (e.buttons & 1) !== 0 && isTauri()) {
        nativeHandedOffRef.current = true;
        const pathsToCopy = draggingFiles.paths;
        setDraggingFiles(null);
        tauriApi.startNativeFileDrag(pathsToCopy).catch(() => {});
        return;
      }

      const el = document.elementFromPoint(e.clientX, e.clientY);
      const dropHolder = el?.closest<HTMLElement>('[data-drop-dir]');
      let dir = dropHolder?.getAttribute('data-drop-dir') || null;
      if (dir && draggingFiles.paths.includes(dir)) {
        dir = null;
      }
      setDragDropTargetDir(dir);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (nativeHandedOffRef.current) return;
      const target = useExplorerStore.getState().dragDropTargetDir;
      if (target) {
        performFileDrop(target, e.ctrlKey ? 'copy' : 'move');
      } else {
        setDraggingFiles(null);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraggingFiles(null);
      } else if (e.key === 'Control') {
        setCtrlHeld(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control') {
        setCtrlHeld(false);
      }
    };

    const onBlur = () => {
      if (!nativeHandedOffRef.current) {
        setDraggingFiles(null);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [draggingFiles, setDraggingFiles, setDragDropTargetDir, performFileDrop]);

  if (!draggingFiles || !pos) return null;

  const isSameAsSource =
    dragDropTargetDir !== null &&
    dragDropTargetDir.toLowerCase() === draggingFiles.sourceDir.toLowerCase();
  const displayTarget =
    dragDropTargetDir && !isSameAsSource ? getBaseName(dragDropTargetDir) : null;

  return (
    <div
      style={{ left: pos.x + 14, top: pos.y + 14 }}
      className="fixed z-[100] pointer-events-none px-2.5 py-1.5 rounded-lg border border-[var(--accent)] bg-[var(--bg-surface)]/95 shadow-xl text-xs text-[var(--text-primary)] space-y-0.5 select-none"
    >
      <div className="font-medium flex items-center gap-1.5">
        <span>{ctrlHeld ? '📋 Sao chép' : '✂ Di chuyển'}</span>
        <span className="font-semibold text-[var(--accent)]">
          {draggingFiles.paths.length} mục
        </span>
        {displayTarget && (
          <>
            <span>→</span>
            <span className="text-[var(--accent-cta)] font-semibold">{displayTarget}</span>
          </>
        )}
      </div>
      <div className="text-[10px] text-[var(--text-muted)]">
        {ctrlHeld
          ? 'Thả để Copy • Kéo ra ngoài cửa sổ để Copy sang app khác'
          : 'Thả để Cut & Paste • Giữ Ctrl hoặc kéo ra ngoài để Copy'}
      </div>
    </div>
  );
};
