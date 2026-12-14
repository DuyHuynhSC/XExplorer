import { describe, expect, it } from 'vitest';
import { computeOverviewMarkers } from './diffOverview';

describe('diffOverview utilities', () => {
  it('returns empty array for empty or unchanged input', () => {
    expect(computeOverviewMarkers([])).toEqual([]);
    expect(
      computeOverviewMarkers([
        { isChange: false, hasRemoved: false, hasAdded: false, leftLine: 1, rightLine: 1 },
        { isChange: false, hasRemoved: false, hasAdded: false, leftLine: 2, rightLine: 2 },
      ]),
    ).toEqual([]);
  });

  it('groups contiguous changes into modified, added, and removed markers', () => {
    const markers = computeOverviewMarkers([
      { isChange: false, hasRemoved: false, hasAdded: false, leftLine: 1, rightLine: 1 },
      { isChange: true, hasRemoved: true, hasAdded: true, leftLine: 2, rightLine: 2 },
      { isChange: true, hasRemoved: false, hasAdded: true, leftLine: null, rightLine: 3 },
      { isChange: false, hasRemoved: false, hasAdded: false, leftLine: 3, rightLine: 4 },
      { isChange: true, hasRemoved: false, hasAdded: true, leftLine: null, rightLine: 5 },
      { isChange: false, hasRemoved: false, hasAdded: false, leftLine: 4, rightLine: 6 },
      { isChange: true, hasRemoved: true, hasAdded: false, leftLine: 5, rightLine: null },
      { isChange: false, hasRemoved: false, hasAdded: false, leftLine: 6, rightLine: 7 },
    ]);

    expect(markers).toHaveLength(3);
    expect(markers[0]).toMatchObject({
      hunkIndex: 0,
      startIdx: 1,
      endIdx: 2,
      kind: 'modified',
      topPct: 12.5,
      heightPct: 25,
      leftStartLine: 2,
      rightStartLine: 2,
    });
    expect(markers[1]).toMatchObject({
      hunkIndex: 1,
      startIdx: 4,
      endIdx: 4,
      kind: 'added',
      topPct: 50,
      heightPct: 12.5,
      leftStartLine: null,
      rightStartLine: 5,
    });
    expect(markers[2]).toMatchObject({
      hunkIndex: 2,
      startIdx: 6,
      endIdx: 6,
      kind: 'removed',
      topPct: 75,
      heightPct: 12.5,
      leftStartLine: 5,
      rightStartLine: null,
    });
  });
});
