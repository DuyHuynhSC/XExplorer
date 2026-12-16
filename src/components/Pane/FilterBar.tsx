import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  FileText,
  Filter,
  FolderSearch,
  History,
  Loader2,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  DatePreset,
  FileCategory,
  FilterCriteria,
  FilterMode,
} from '../../types/explorer';
import { TAG_COLOR_PALETTE } from '../../utils/fileTags';
import { CATEGORY_LABELS, hasActiveFilter } from '../../utils/filterEngine';
import { normalizeFilterKey } from '../../utils/filterHistory';
import { formatBytes, formatDateTime } from '../../utils/format';
import { DEFAULT_FILTER } from '../../utils/layoutTree';

interface FilterBarProps {
  paneId: string;
  criteria: FilterCriteria;
  searching: boolean;
  scannedCount: number;
  onStopSearch: () => void;
  onUpdateFilter: (partial: Partial<FilterCriteria>) => void;
}

const MODE_LABELS: Record<FilterMode, string> = {
  substring: 'Smart',
  glob: 'Glob',
  regex: 'Regex',
};

const SIZE_OPTIONS: Array<{ label: string; min: number | null; max: number | null }> = [
  { label: 'Mọi kích thước', min: null, max: null },
  { label: 'Nhỏ (< 100 KB)', min: null, max: 100 * 1024 },
  { label: 'Trung bình (100 KB - 10 MB)', min: 100 * 1024, max: 10 * 1024 * 1024 },
  { label: 'Lớn (> 10 MB)', min: 10 * 1024 * 1024, max: null },
  { label: 'Rất lớn (> 100 MB)', min: 100 * 1024 * 1024, max: null },
];

const DATE_LABELS: Record<DatePreset, string> = {
  all: 'Mọi thời gian',
  today: 'Hôm nay',
  '7d': '7 ngày qua',
  '30d': '30 ngày qua',
  '1y': '1 năm qua',
  after_today: 'Sau hôm nay (> hiện tại)',
};

export const FilterBar: React.FC<FilterBarProps> = ({
  paneId,
  criteria,
  searching,
  scannedCount,
  onStopSearch,
  onUpdateFilter,
}) => {
  const {
    filterPresets,
    addFilterPreset,
    deleteFilterPreset,
    filterHistory,
    recordFilterHistory,
    deleteFilterHistoryItem,
    clearFilterHistory,
    tags,
    addTag,
    updateTag,
    deleteTag,
    pushToast,
    aiConfig,
    openAiSettings,
  } = useExplorerStore();

  const [advOpen, setAdvOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [manageTagsMode, setManageTagsMode] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_COLOR_PALETTE[0]);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagName, setEditingTagName] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [presetName, setPresetName] = useState('');
  const lastRecordedKeyRef = useRef<string>('');

  const active = hasActiveFilter(criteria);

  // Tự động lưu lịch sử lọc sau khi ngừng thao tác 1500ms
  useEffect(() => {
    if (!active) return;
    const key = normalizeFilterKey(criteria);
    if (key === lastRecordedKeyRef.current) return;

    const timer = setTimeout(() => {
      lastRecordedKeyRef.current = key;
      recordFilterHistory(criteria);
    }, 1500);

    return () => clearTimeout(timer);
  }, [active, criteria, recordFilterHistory]);

  const handleAiFilter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim() || !isTauri()) return;
    if (!aiConfig.model.trim()) {
      openAiSettings();
      return;
    }
    setAiLoading(true);
    try {
      const promptText = aiPrompt.trim();
      const today = new Date().toISOString().slice(0, 10);
      const s = await tauriApi.aiNaturalFilter(aiConfig, promptText, today);
      const nextFilesOnly = Boolean(s.files_only || s.category === 'file' || criteria.filesOnly);
      const nextDeepSearch = Boolean(s.deep_search || nextFilesOnly);
      const nextPartial: Partial<FilterCriteria> = {
        query: s.query ?? '',
        mode: s.mode || 'substring',
        category: s.category || 'all',
        minSize: s.min_size ?? null,
        maxSize: s.max_size ?? null,
        datePreset: s.date_preset || 'all',
        dateFrom: s.date_from ?? null,
        dateTo: s.date_to ?? null,
        deepSearch: nextDeepSearch,
        filesOnly: nextFilesOnly,
      };
      onUpdateFilter(nextPartial);
      const fullNext = { ...DEFAULT_FILTER, ...criteria, ...nextPartial };
      lastRecordedKeyRef.current = normalizeFilterKey(fullNext);
      recordFilterHistory(fullNext, promptText);
      pushToast('success', s.explanation || 'Đã áp dụng bộ lọc AI');
      setAiOpen(false);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setAiLoading(false);
    }
  };

  const cycleMode = () => {
    const order: FilterMode[] = ['substring', 'glob', 'regex'];
    const next = order[(order.indexOf(criteria.mode) + 1) % order.length];
    onUpdateFilter({ mode: next });
  };

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    addFilterPreset(presetName.trim(), '#38BDF8', criteria);
    setPresetName('');
    pushToast('success', `Đã lưu bộ lọc "${presetName.trim()}"`);
  };

  return (
    <div
      className="shrink-0 border-b px-1.5 py-1 space-y-1 relative"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center gap-1">
        {/* Search Input */}
        <div className="relative flex-1 min-w-0 flex items-center">
          <Search className="w-3.5 h-3.5 absolute left-2 text-[var(--text-muted)] pointer-events-none" />
          <input
            data-filter-input={paneId}
            type="text"
            value={criteria.query}
            onChange={(e) => onUpdateFilter({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && active) {
                lastRecordedKeyRef.current = normalizeFilterKey(criteria);
                recordFilterHistory(criteria);
              }
            }}
            placeholder={
              criteria.mode === 'substring'
                ? 'Lọc: A;B (hoặc), !(A;B) (loại trừ), ext:ts size:>1mb (Ctrl+F)'
                : criteria.mode === 'glob'
                  ? 'Glob: *.ts, !*.test.ts'
                  : 'Regex: ^report_\\d+\\.pdf$'
            }
            className="w-full h-7 pl-7 pr-7 text-xs font-mono-tabular rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
          {criteria.query && (
            <button
              type="button"
              onClick={() => onUpdateFilter({ query: '' })}
              aria-label="Xóa từ khóa lọc"
              className="absolute right-1.5 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* AI Natural Language Filter */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setAiOpen((v) => !v);
              setAdvOpen(false);
              setPresetsOpen(false);
              setHistoryOpen(false);
              setTagsOpen(false);
            }}
            title="Lọc file bằng ngôn ngữ tự nhiên (Local AI)"
            className={`h-7 px-2 rounded text-[0.6875rem] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
              aiOpen
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--accent)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">AI</span>
          </button>

          {aiOpen && (
            <form
              onSubmit={handleAiFilter}
              className="absolute right-0 top-full mt-1 w-80 rounded-lg border shadow-xl z-50 p-3 space-y-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="text-[0.6875rem] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Lọc thông minh bằng tiếng Việt</span>
              </div>
              <textarea
                rows={2}
                autoFocus
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAiFilter(e);
                  }
                }}
                placeholder="vd: file pdf hoặc excel sửa tháng này nặng hơn 5MB trừ bản nháp"
                className="w-full p-2 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setAiOpen(false)}
                  className="px-2.5 py-1 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={aiLoading || !aiPrompt.trim()}
                  className="px-3 py-1 rounded bg-[var(--accent)] text-slate-950 font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  {aiLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Áp dụng</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Mode Switcher */}
        <button
          type="button"
          onClick={cycleMode}
          title="Chuyển chế độ lọc: Smart Query / Glob / Regex"
          className="h-7 px-2 rounded text-[0.6875rem] font-mono-tabular font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--accent)] cursor-pointer transition-colors"
        >
          {MODE_LABELS[criteria.mode]}
        </button>

        {/* Deep Search Toggle */}
        {searching ? (
          <button
            type="button"
            onClick={onStopSearch}
            title={`Đang quét ${scannedCount.toLocaleString()} mục — Nhấn để dừng`}
            className="h-7 px-2 rounded text-[0.6875rem] font-medium bg-[var(--destructive-soft)] border border-[var(--destructive)] text-[var(--destructive)] flex items-center gap-1 cursor-pointer"
          >
            <Loader2 className="w-3 h-3 animate-spin" />
            <Square className="w-2.5 h-2.5 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onUpdateFilter({ deepSearch: !criteria.deepSearch })}
            title="Tìm đệ quy cả thư mục con (Deep Search)"
            className={`h-7 px-2 rounded text-[0.6875rem] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
              criteria.deepSearch
                ? 'bg-[var(--accent-cta-soft)] border-[var(--accent-cta)] text-[var(--accent-cta)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FolderSearch className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Deep</span>
          </button>
        )}

        {/* Flat Files Only Toggle */}
        <button
          type="button"
          onClick={() => {
            const nextFilesOnly = !criteria.filesOnly;
            onUpdateFilter(
              nextFilesOnly
                ? {
                    filesOnly: true,
                    deepSearch: true,
                    ...(criteria.category === 'folder' ? { category: 'all' } : {}),
                  }
                : {
                    filesOnly: false,
                    deepSearch: false,
                  },
            );
          }}
          title="Chỉ lọc file và hiển thị phẳng toàn bộ kết quả từ thư mục con"
          className={`h-7 px-2 rounded text-[0.6875rem] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
            criteria.filesOnly
              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Chỉ file</span>
        </button>

        {/* Tag Color Filter & Manager */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setTagsOpen((v) => !v);
              setAdvOpen(false);
              setPresetsOpen(false);
              setHistoryOpen(false);
              setAiOpen(false);
            }}
            title="Lọc & Quản lý Tag màu (kiểu Thunderbird)"
            className={`h-7 px-2 rounded text-[0.6875rem] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
              tagsOpen || (criteria.tagIds?.length ?? 0) > 0
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Tag</span>
            {(criteria.tagIds?.length ?? 0) > 0 && (
              <span className="px-1 rounded-full bg-[var(--accent)] text-slate-950 text-[0.625rem] font-bold leading-tight">
                {criteria.tagIds!.length}
              </span>
            )}
          </button>

          {tagsOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-72 rounded-lg border shadow-xl z-50 p-2.5 text-xs space-y-2"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-[0.6875rem] font-semibold text-[var(--text-secondary)]">
                  {manageTagsMode ? 'Quản lý Tag màu' : 'Lọc theo Tag màu'}
                </span>
                <div className="flex items-center gap-2">
                  {!manageTagsMode && (criteria.tagIds?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => onUpdateFilter({ tagIds: [] })}
                      className="text-[0.6875rem] text-[var(--destructive)] hover:underline cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setManageTagsMode((v) => !v);
                      setEditingTagId(null);
                    }}
                    className="text-[0.6875rem] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {manageTagsMode ? 'Xong' : 'Quản lý'}
                  </button>
                </div>
              </div>

              <div className="space-y-1 max-h-52 overflow-y-auto">
                {tags.map((tag, idx) => {
                  const selected = criteria.tagIds?.includes(tag.id) ?? false;
                  const isEditing = editingTagId === tag.id;

                  if (manageTagsMode) {
                    return (
                      <div
                        key={tag.id}
                        className="flex items-center gap-1.5 px-1.5 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)]"
                      >
                        <input
                          type="color"
                          value={tag.color}
                          onChange={(e) => updateTag(tag.id, { color: e.target.value })}
                          title="Đổi màu Tag"
                          className="w-4 h-4 rounded cursor-pointer bg-transparent border-0 p-0 shrink-0"
                        />
                        {isEditing ? (
                          <input
                            autoFocus
                            type="text"
                            value={editingTagName}
                            onChange={(e) => setEditingTagName(e.target.value)}
                            onBlur={() => {
                              if (editingTagName.trim()) {
                                updateTag(tag.id, { name: editingTagName.trim() });
                              }
                              setEditingTagId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (editingTagName.trim()) {
                                  updateTag(tag.id, { name: editingTagName.trim() });
                                }
                                setEditingTagId(null);
                              }
                              if (e.key === 'Escape') setEditingTagId(null);
                            }}
                            className="flex-1 min-w-0 px-1 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--accent)] text-[var(--text-primary)] focus:outline-none"
                          />
                        ) : (
                          <span className="flex-1 truncate font-medium text-[var(--text-primary)]">
                            {tag.name}
                          </span>
                        )}
                        <button
                          type="button"
                          title="Sửa tên Tag"
                          onClick={() => {
                            setEditingTagId(tag.id);
                            setEditingTagName(tag.name);
                          }}
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Xóa Tag"
                          onClick={() => {
                            deleteTag(tag.id);
                            if (selected) {
                              onUpdateFilter({
                                tagIds: (criteria.tagIds ?? []).filter((id) => id !== tag.id),
                              });
                            }
                          }}
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--destructive)] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => {
                        const current = criteria.tagIds ?? [];
                        const next = selected
                          ? current.filter((id) => id !== tag.id)
                          : [...current, tag.id];
                        onUpdateFilter({ tagIds: next });
                      }}
                      className={`w-full flex items-center justify-between px-2 py-1.5 rounded border cursor-pointer transition-colors ${
                        selected
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                          : 'bg-[var(--bg-app)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: tag.color }}
                        />
                        <span className="truncate font-medium">{tag.name}</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {idx < 9 && (
                          <span className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)]">
                            #{idx + 1}
                          </span>
                        )}
                        {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              {manageTagsMode && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newTagName.trim()) return;
                    const created = addTag(newTagName.trim(), newTagColor);
                    if (created) {
                      setNewTagName('');
                      pushToast('success', `Đã thêm tag "${created.name}"`);
                    }
                  }}
                  className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5"
                >
                  <div className="flex items-center gap-1 flex-wrap">
                    {TAG_COLOR_PALETTE.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewTagColor(c)}
                        className={`w-4 h-4 rounded-full cursor-pointer ${
                          newTagColor === c ? 'ring-2 ring-offset-1 ring-[var(--text-primary)]' : ''
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={newTagName}
                      onChange={(e) => setNewTagName(e.target.value)}
                      placeholder="Tên tag mới..."
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="submit"
                      disabled={!newTagName.trim()}
                      title="Thêm Tag"
                      className="px-2 py-1 rounded bg-[var(--accent)] text-slate-950 font-medium cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Advanced Filter Popover Trigger */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setAdvOpen((v) => !v);
              setPresetsOpen(false);
              setHistoryOpen(false);
              setTagsOpen(false);
              setAiOpen(false);
            }}
            title="Bộ lọc nâng cao"
            className={`h-7 px-2 rounded text-[0.6875rem] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
              advOpen || criteria.category !== 'all' || criteria.minSize !== null || criteria.maxSize !== null || criteria.datePreset !== 'all' || Boolean(criteria.dateFrom || criteria.dateTo)
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>

          {advOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-72 rounded-lg border shadow-xl z-50 p-3 space-y-2.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div>
                <div className="text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
                  Loại tệp tin
                </div>
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(CATEGORY_LABELS) as FileCategory[]).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() =>
                        onUpdateFilter({
                          category: cat,
                          ...(cat === 'folder' ? { filesOnly: false } : {}),
                        })
                      }
                      className={`px-2 py-0.5 rounded text-[0.6875rem] border cursor-pointer transition-colors ${
                        criteria.category === cat
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'bg-[var(--bg-app)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
                  Kích thước
                </div>
                <div className="grid grid-cols-1 gap-1">
                  {SIZE_OPTIONS.map((opt) => {
                    const selected =
                      criteria.minSize === opt.min && criteria.maxSize === opt.max;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() =>
                          onUpdateFilter({ minSize: opt.min, maxSize: opt.max })
                        }
                        className={`text-left px-2 py-1 rounded text-[0.6875rem] border cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                            : 'bg-[var(--bg-app)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
                  Ngày sửa đổi
                </div>
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(DATE_LABELS) as DatePreset[]).map((dp) => (
                    <button
                      key={dp}
                      type="button"
                      onClick={() =>
                        onUpdateFilter({ datePreset: dp, dateFrom: null, dateTo: null })
                      }
                      className={`px-2 py-0.5 rounded text-[0.6875rem] border cursor-pointer ${
                        criteria.datePreset === dp && !criteria.dateFrom && !criteria.dateTo
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                          : 'bg-[var(--bg-app)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {DATE_LABELS[dp]}
                    </button>
                  ))}
                </div>
                <div className="mt-1.5 flex items-center gap-1">
                  <input
                    type="date"
                    value={criteria.dateFrom || ''}
                    onChange={(e) =>
                      onUpdateFilter({
                        datePreset: 'all',
                        dateFrom: e.target.value || null,
                      })
                    }
                    title="Từ ngày"
                    className="flex-1 min-w-0 px-1.5 py-0.5 rounded text-[0.6875rem] font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <span className="text-[var(--text-muted)]">~</span>
                  <input
                    type="date"
                    value={criteria.dateTo || ''}
                    onChange={(e) =>
                      onUpdateFilter({
                        datePreset: 'all',
                        dateTo: e.target.value || null,
                      })
                    }
                    title="Đến ngày"
                    className="flex-1 min-w-0 px-1.5 py-0.5 rounded text-[0.6875rem] font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={criteria.includeHidden}
                    onChange={(e) => onUpdateFilter({ includeHidden: e.target.checked })}
                  />
                  <span>Hiện file ẩn</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={criteria.includeSystem}
                    onChange={(e) => onUpdateFilter({ includeSystem: e.target.checked })}
                  />
                  <span>Hiện file hệ thống</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Filter History */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setHistoryOpen((v) => !v);
              setPresetsOpen(false);
              setAdvOpen(false);
              setTagsOpen(false);
              setAiOpen(false);
            }}
            title="Lịch sử lọc trước đó"
            className={`h-7 px-2 rounded text-[0.6875rem] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
              historyOpen
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
          </button>

          {historyOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-80 rounded-lg border shadow-xl z-50 p-2 text-xs space-y-2"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-[0.6875rem] font-semibold text-[var(--text-secondary)]">
                  Lịch sử lọc ({filterHistory.length})
                </span>
                {filterHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearFilterHistory();
                      lastRecordedKeyRef.current = '';
                      pushToast('info', 'Đã xóa toàn bộ lịch sử lọc');
                    }}
                    className="text-[0.6875rem] text-[var(--destructive)] hover:underline cursor-pointer flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Xóa tất cả</span>
                  </button>
                )}
              </div>

              {filterHistory.length === 0 ? (
                <div className="px-2 py-4 text-center text-[0.6875rem] text-[var(--text-muted)]">
                  Chưa có lịch sử lọc nào.
                </div>
              ) : (
                <div className="space-y-1 max-h-64 overflow-y-auto">
                  {filterHistory.map((item) => (
                    <div
                      key={item.id}
                      className="group flex items-start justify-between gap-1.5 px-2 py-1.5 rounded hover:bg-[var(--bg-hover)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const applied = { ...DEFAULT_FILTER, ...item.criteria };
                          lastRecordedKeyRef.current = normalizeFilterKey(applied);
                          onUpdateFilter(applied);
                          recordFilterHistory(applied, item.aiPrompt);
                          setHistoryOpen(false);
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer space-y-0.5"
                      >
                        <div className="text-[var(--text-primary)] font-medium truncate">
                          {item.summary}
                        </div>
                        {item.aiPrompt && (
                          <div className="text-[0.625rem] text-[var(--accent)] truncate">
                            AI: &ldquo;{item.aiPrompt}&rdquo;
                          </div>
                        )}
                        <div className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)]">
                          {formatDateTime(item.lastUsedAt)} • {item.useCount} lần
                        </div>
                      </button>
                      <button
                        type="button"
                        title="Xóa mục này"
                        onClick={() => deleteFilterHistoryItem(item.id)}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--destructive)] hover:bg-[var(--destructive-soft)] cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Filter Presets */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setPresetsOpen((v) => !v);
              setAdvOpen(false);
              setHistoryOpen(false);
              setTagsOpen(false);
              setAiOpen(false);
            }}
            title="Bộ lọc đã lưu (Filter Presets)"
            className="h-7 px-2 rounded text-[0.6875rem] font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
          </button>

          {presetsOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-64 rounded-lg border shadow-xl z-50 p-2 text-xs space-y-2"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="text-[0.6875rem] font-semibold text-[var(--text-secondary)] px-1">
                Filter Presets
              </div>
              <div className="space-y-0.5 max-h-48 overflow-y-auto">
                {filterPresets.map((preset) => (
                  <div
                    key={preset.id}
                    className="flex items-center justify-between px-2 py-1 rounded hover:bg-[var(--bg-hover)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateFilter({ ...preset.criteria });
                        setPresetsOpen(false);
                      }}
                      className="flex items-center gap-2 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: preset.color }}
                      />
                      <span className="truncate">{preset.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteFilterPreset(preset.id)}
                      className="p-0.5 text-[var(--text-muted)] hover:text-[var(--destructive)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleSavePreset}
                className="flex gap-1 pt-1.5 border-t border-[var(--border-subtle)]"
              >
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Lưu bộ lọc hiện tại..."
                  className="flex-1 min-w-0 px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  title="Lưu Preset"
                  className="px-2 py-1 rounded bg-[var(--accent)] text-slate-950 font-medium cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}
        </div>

        {active && (
          <button
            type="button"
            onClick={() => onUpdateFilter({ ...DEFAULT_FILTER })}
            title="Đặt lại bộ lọc"
            className="h-7 px-2 rounded text-[0.6875rem] bg-[var(--bg-muted)] hover:bg-[var(--destructive-soft)] text-[var(--text-secondary)] hover:text-[var(--destructive)] cursor-pointer transition-colors"
          >
            Reset
          </button>
        )}
      </div>

      {/* Active Filter Chips */}
      {(criteria.category !== 'all' ||
        criteria.minSize !== null ||
        criteria.maxSize !== null ||
        criteria.datePreset !== 'all' ||
        Boolean(criteria.dateFrom || criteria.dateTo) ||
        (criteria.tagIds?.length ?? 0) > 0 ||
        Boolean(criteria.filesOnly) ||
        criteria.deepSearch) && (
        <div className="flex flex-wrap items-center gap-1 text-[0.6875rem]">
          {criteria.tagIds?.map((tagId) => {
            const tag = tags.find((t) => t.id === tagId);
            if (!tag) return null;
            return (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-medium"
                style={{
                  backgroundColor: `${tag.color}20`,
                  borderColor: `${tag.color}66`,
                  color: tag.color,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                {tag.name}
                <button
                  type="button"
                  onClick={() =>
                    onUpdateFilter({
                      tagIds: (criteria.tagIds ?? []).filter((id) => id !== tag.id),
                    })
                  }
                  className="cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
          {criteria.filesOnly && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
              Chỉ file
              <button
                type="button"
                onClick={() => onUpdateFilter({ filesOnly: false })}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {criteria.deepSearch && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-cta-soft)] text-[var(--accent-cta)]">
              Deep Search
              <button
                type="button"
                onClick={() => onUpdateFilter({ deepSearch: false })}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {criteria.category !== 'all' && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]">
              Loại: {CATEGORY_LABELS[criteria.category]}
              <button
                type="button"
                onClick={() => onUpdateFilter({ category: 'all' })}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {(criteria.minSize !== null || criteria.maxSize !== null) && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]">
              Size: {criteria.minSize !== null ? `>= ${formatBytes(criteria.minSize)}` : ''}{' '}
              {criteria.maxSize !== null ? `<= ${formatBytes(criteria.maxSize)}` : ''}
              <button
                type="button"
                onClick={() => onUpdateFilter({ minSize: null, maxSize: null })}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {criteria.datePreset !== 'all' && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]">
              Ngày: {DATE_LABELS[criteria.datePreset]}
              <button
                type="button"
                onClick={() => onUpdateFilter({ datePreset: 'all' })}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {(criteria.dateFrom || criteria.dateTo) && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono-tabular">
              Ngày: {(criteria.dateFrom || '...').replace(/-/g, '/')} ~{' '}
              {(criteria.dateTo || '...').replace(/-/g, '/')}
              <button
                type="button"
                onClick={() => onUpdateFilter({ dateFrom: null, dateTo: null })}
                className="cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
        </div>
      )}
    </div>
  );
};
