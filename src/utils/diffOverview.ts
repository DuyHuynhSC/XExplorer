export interface OverviewMarker {
  hunkIndex: number;
  startIdx: number;
  endIdx: number;
  topPct: number;
  heightPct: number;
  kind: 'modified' | 'added' | 'removed';
  leftStartLine: number | null;
  rightStartLine: number | null;
}

export interface OverviewRowInput {
  isChange: boolean;
  hasRemoved: boolean;
  hasAdded: boolean;
  leftLine: number | null;
  rightLine: number | null;
}

export function computeOverviewMarkers(items: OverviewRowInput[]): OverviewMarker[] {
  const total = items.length;
  if (total === 0) return [];

  const markers: OverviewMarker[] = [];
  let i = 0;
  let hunkIndex = 0;

  while (i < total) {
    if (!items[i].isChange) {
      i += 1;
      continue;
    }

    const startIdx = i;
    let hasRemoved = false;
    let hasAdded = false;
    let leftStartLine: number | null = null;
    let rightStartLine: number | null = null;

    while (i < total && items[i].isChange) {
      const cur = items[i];
      if (cur.hasRemoved) hasRemoved = true;
      if (cur.hasAdded) hasAdded = true;
      if (leftStartLine === null && cur.leftLine !== null) {
        leftStartLine = cur.leftLine;
      }
      if (rightStartLine === null && cur.rightLine !== null) {
        rightStartLine = cur.rightLine;
      }
      i += 1;
    }

    const endIdx = i - 1;
    const kind: OverviewMarker['kind'] =
      hasRemoved && hasAdded ? 'modified' : hasAdded ? 'added' : 'removed';

    markers.push({
      hunkIndex,
      startIdx,
      endIdx,
      topPct: (startIdx / total) * 100,
      heightPct: ((endIdx - startIdx + 1) / total) * 100,
      kind,
      leftStartLine,
      rightStartLine,
    });
    hunkIndex += 1;
  }

  return markers;
}
