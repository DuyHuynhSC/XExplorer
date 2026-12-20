import { describe, expect, it } from 'vitest';
import {
  closePane,
  createPaneNode,
  createPresetLayout,
  detectLayoutPreset,
  findPane,
  getAllPanes,
  moveTabBetweenPanes,
  splitPane,
  updateSplitRatio,
} from './layoutTree';

describe('layoutTree', () => {
  it('tạo được các preset layout với đúng số lượng pane', () => {
    expect(getAllPanes(createPresetLayout('single').tree)).toHaveLength(1);
    expect(getAllPanes(createPresetLayout('dual-v').tree)).toHaveLength(2);
    expect(getAllPanes(createPresetLayout('dual-h').tree)).toHaveLength(2);
    expect(getAllPanes(createPresetLayout('triple').tree)).toHaveLength(3);
    expect(getAllPanes(createPresetLayout('quad').tree)).toHaveLength(4);
  });

  it('splitPane và closePane hoạt động chính xác', () => {
    const root = createPaneNode('C:\\');
    const { tree: splitTree, newPaneId } = splitPane(root, root.id, 'vertical', 'D:\\');
    const panes = getAllPanes(splitTree);
    expect(panes).toHaveLength(2);
    expect(findPane(splitTree, newPaneId)?.tabs[0].path).toBe('D:\\');

    const collapsed = closePane(splitTree, root.id);
    expect(collapsed?.type).toBe('pane');
    expect(collapsed && getAllPanes(collapsed)).toHaveLength(1);
    expect(collapsed && findPane(collapsed, newPaneId)).not.toBeNull();
  });

  it('updateSplitRatio giới hạn tỷ lệ trong khoảng 0.15..0.85', () => {
    const { tree } = createPresetLayout('dual-v');
    if (tree.type !== 'split') throw new Error('expected split');
    const clampedLow = updateSplitRatio(tree, tree.id, 0.02);
    expect(clampedLow.type === 'split' && clampedLow.ratio).toBe(0.15);
    const clampedHigh = updateSplitRatio(tree, tree.id, 0.99);
    expect(clampedHigh.type === 'split' && clampedHigh.ratio).toBe(0.85);
  });

  it('moveTabBetweenPanes chuyển tab sang pane khác và giữ pane nguồn hợp lệ', () => {
    const { tree } = createPresetLayout('dual-v', 'C:\\');
    const [p1, p2] = getAllPanes(tree);
    const tabId = p1.tabs[0].id;
    const moved = moveTabBetweenPanes(tree, p1.id, p2.id, tabId);
    const afterP1 = findPane(moved, p1.id)!;
    const afterP2 = findPane(moved, p2.id)!;

    expect(afterP2.tabs).toHaveLength(2);
    expect(afterP2.activeTabId).toBe(tabId);
    expect(afterP1.tabs.length).toBeGreaterThanOrEqual(1);
  });

  it('detectLayoutPreset nhận diện đúng cả 5 preset và trả về null cho bố cục tùy biến', () => {
    expect(detectLayoutPreset(createPresetLayout('single').tree)).toBe('single');
    expect(detectLayoutPreset(createPresetLayout('dual-v').tree)).toBe('dual-v');
    expect(detectLayoutPreset(createPresetLayout('dual-h').tree)).toBe('dual-h');
    expect(detectLayoutPreset(createPresetLayout('triple').tree)).toBe('triple');
    expect(detectLayoutPreset(createPresetLayout('quad').tree)).toBe('quad');

    const triple = createPresetLayout('triple').tree;
    const custom = splitPane(triple, getAllPanes(triple)[0].id, 'vertical').tree;
    expect(detectLayoutPreset(custom)).toBeNull();
  });
});
