import React, { useEffect, useState } from 'react';
import { Check, Minus, Plus, Tag, X } from 'lucide-react';
import { useExplorerStore } from '../../store/useExplorerStore';
import { getTagsForPath, TAG_COLOR_PALETTE } from '../../utils/fileTags';

interface TagPickerPopoverProps {
  x: number;
  y: number;
  paths: string[];
  onClose: () => void;
}

export const TagPickerPopover: React.FC<TagPickerPopoverProps> = ({
  x,
  y,
  paths,
  onClose,
}) => {
  const { tags, fileTags, togglePathsTag, clearPathsTags, addTag, pushToast } =
    useExplorerStore();

  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(TAG_COLOR_PALETTE[0]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const left = Math.max(8, Math.min(x, window.innerWidth - 268));
  const top = Math.max(8, Math.min(y, window.innerHeight - 360));

  const handleCreateTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = addTag(newName.trim(), newColor);
    if (created) {
      togglePathsTag(paths, created.id);
      setNewName('');
      pushToast('success', `Đã tạo và gắn tag "${created.name}"`);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 w-64 rounded-lg border shadow-xl p-2.5 text-xs space-y-2"
        style={{
          left,
          top,
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between pb-1 border-b border-[var(--border-subtle)]">
          <span className="font-semibold text-[0.6875rem] text-[var(--text-primary)] flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>
              Gắn Tag màu ({paths.length} mục)
            </span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-0.5 max-h-48 overflow-y-auto">
          {tags.map((tag, idx) => {
            const countWithTag = paths.filter((p) =>
              getTagsForPath(fileTags, p).includes(tag.id),
            ).length;
            const allChecked = paths.length > 0 && countWithTag === paths.length;
            const partialChecked = countWithTag > 0 && countWithTag < paths.length;

            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => togglePathsTag(paths, tag.id)}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3 h-3 rounded-full shrink-0 border border-black/20"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span className="truncate text-[var(--text-primary)] font-medium">
                    {tag.name}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {idx < 9 && (
                    <span className="px-1 rounded text-[0.625rem] font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                      {idx + 1}
                    </span>
                  )}
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                      allChecked || partialChecked
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] text-transparent'
                    }`}
                  >
                    {allChecked ? (
                      <Check className="w-3 h-3" />
                    ) : partialChecked ? (
                      <Minus className="w-3 h-3" />
                    ) : null}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            clearPathsTags(paths);
            onClose();
          }}
          className="w-full px-2 py-1 rounded text-[0.6875rem] text-left text-[var(--text-secondary)] hover:text-[var(--destructive)] hover:bg-[var(--destructive-soft)] cursor-pointer flex items-center justify-between"
        >
          <span>Gỡ tất cả Tag</span>
          <span className="px-1 rounded text-[0.625rem] font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)]">
            0
          </span>
        </button>

        <form
          onSubmit={handleCreateTag}
          className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5"
        >
          <div className="flex items-center gap-1 flex-wrap">
            {TAG_COLOR_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setNewColor(c)}
                title={c}
                className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                  newColor === c ? 'ring-2 ring-offset-1 ring-[var(--text-primary)] scale-110' : ''
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <div className="flex gap-1">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Tạo tag mới..."
              className="flex-1 min-w-0 px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              title="Thêm & Gắn Tag"
              className="px-2 py-1 rounded bg-[var(--accent)] text-slate-950 font-medium cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      </div>
    </>
  );
};
