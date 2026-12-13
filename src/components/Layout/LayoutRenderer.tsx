import React, { useRef } from 'react';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { LayoutNode } from '../../types/explorer';
import { PaneContainer } from '../Pane/PaneContainer';
import { SplitResizer } from './SplitResizer';

interface LayoutRendererProps {
  node: LayoutNode;
}

export const LayoutRenderer: React.FC<LayoutRendererProps> = ({ node }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const setSplitRatio = useExplorerStore((s) => s.setSplitRatio);

  if (node.type === 'pane') {
    return <PaneContainer pane={node} />;
  }

  const isVertical = node.direction === 'vertical';
  const firstPct = `${(node.ratio * 100).toFixed(2)}%`;
  const secondPct = `${((1 - node.ratio) * 100).toFixed(2)}%`;

  return (
    <div
      ref={containerRef}
      className={`flex flex-1 min-w-0 min-h-0 ${isVertical ? 'flex-row' : 'flex-col'}`}
    >
      <div
        className="flex min-w-0 min-h-0"
        style={{ flexBasis: firstPct, flexGrow: 0, flexShrink: 0 }}
      >
        <LayoutRenderer node={node.first} />
      </div>

      <SplitResizer
        direction={node.direction}
        containerRef={containerRef}
        onResize={(ratio) => setSplitRatio(node.id, ratio)}
      />

      <div
        className="flex min-w-0 min-h-0"
        style={{ flexBasis: secondPct, flexGrow: 1, flexShrink: 1 }}
      >
        <LayoutRenderer node={node.second} />
      </div>
    </div>
  );
};
