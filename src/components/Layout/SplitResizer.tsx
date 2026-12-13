import React, { useRef } from 'react';
import type { SplitDirection } from '../../types/explorer';

interface SplitResizerProps {
  direction: SplitDirection;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onResize: (ratio: number) => void;
}

export const SplitResizer: React.FC<SplitResizerProps> = ({
  direction,
  containerRef,
  onResize,
}) => {
  const draggingRef = useRef(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (direction === 'vertical') {
        const ratio = (ev.clientX - rect.left) / rect.width;
        onResize(ratio);
      } else {
        const ratio = (ev.clientY - rect.top) / rect.height;
        onResize(ratio);
      }
    };

    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const isVertical = direction === 'vertical';

  return (
    <div
      onPointerDown={handlePointerDown}
      role="separator"
      aria-orientation={isVertical ? 'vertical' : 'horizontal'}
      className={`shrink-0 transition-colors duration-150 hover:bg-[var(--accent)] ${
        isVertical
          ? 'w-1 cursor-col-resize bg-[var(--border-subtle)]'
          : 'h-1 cursor-row-resize bg-[var(--border-subtle)]'
      }`}
    />
  );
};
