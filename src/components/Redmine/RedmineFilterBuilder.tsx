import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Filter,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  RedmineFilterPreset,
  RedmineFilterRule,
  RedmineMetadata,
  RedmineProjectContext,
} from '../../types/explorer';
import {
  createDefaultFilters,
  createFilterRuleId,
  defaultOperatorForKind,
  getAllAvailableFilterFields,
  OPERATORS_BY_KIND,
  type RedmineFilterFieldDef,
} from '../../utils/redmineHelpers';

interface RedmineFilterBuilderProps {
  filters: RedmineFilterRule[];
  onChange: (next: RedmineFilterRule[]) => void;
  onApply: (overrideFilters?: RedmineFilterRule[]) => void;
  metadata: RedmineMetadata | null;
  projectContext: RedmineProjectContext | null;
  presets: RedmineFilterPreset[];
  onSavePreset: (name: string) => void;
  onSelectPreset: (preset: RedmineFilterPreset) => void;
  onDeletePreset: (id: string) => void;
  selectedQueryId: number | null;
  onSelectSavedQuery: (queryId: number | null) => void;
}

interface SelectOption {
  value: string;
  label: string;
}

export const RedmineFilterBuilder: React.FC<RedmineFilterBuilderProps> = ({
  filters,
  onChange,
  onApply,
  metadata,
  projectContext,
  presets,
  onSavePreset,
  onSelectPreset,
  onDeletePreset,
  selectedQueryId,
  onSelectSavedQuery,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [multiModeIds, setMultiModeIds] = useState<Record<string, boolean>>({});
  const [customCfInputOpen, setCustomCfInputOpen] = useState(false);
  const [customCfId, setCustomCfId] = useState('');
  const [customCfLabel, setCustomCfLabel] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  const allFields = useMemo(
    () => getAllAvailableFilterFields(metadata, projectContext),
    [metadata, projectContext],
  );

  const fieldMap = useMemo(() => {
    const m = new Map<string, RedmineFilterFieldDef>();
    for (const f of allFields) m.set(f.field, f);
    return m;
  }, [allFields]);

  const getFieldDef = (field: string): RedmineFilterFieldDef => {
    return (
      fieldMap.get(field) ?? {
        field,
        label: field.startsWith('cf_') ? `Custom Field #${field.slice(3)}` : field,
        kind: field.startsWith('cf_') ? 'list' : 'text',
        isCustom: field.startsWith('cf_'),
      }
    );
  };

  const getOptionsForField = (field: string): SelectOption[] => {
    switch (field) {
      case 'status_id':
        return (metadata?.statuses ?? []).map((s) => ({
          value: String(s.id),
          label: s.name,
        }));
      case 'tracker_id':
        return (metadata?.trackers ?? []).map((t) => ({
          value: String(t.id),
          label: t.name,
        }));
      case 'priority_id':
        return (metadata?.priorities ?? []).map((p) => ({
          value: String(p.id),
          label: p.name,
        }));
      case 'assigned_to_id':
      case 'author_id': {
        const list: SelectOption[] = [{ value: 'me', label: '<< me >>' }];
        for (const m of projectContext?.members ?? []) {
          list.push({ value: String(m.id), label: m.name });
        }
        return list;
      }
      case 'category_id':
        return (projectContext?.categories ?? []).map((c) => ({
          value: String(c.id),
          label: c.name,
        }));
      case 'fixed_version_id':
        return (projectContext?.versions ?? []).map((v) => ({
          value: String(v.id),
          label: v.name,
        }));
      default: {
        const def = fieldMap.get(field);
        return (def?.possibleValues ?? []).map((v) => ({ value: v, label: v }));
      }
    }
  };

  const handleAddField = (field: string) => {
    if (!field) return;
    if (field === '__custom_cf__') {
      setCustomCfInputOpen(true);
      return;
    }
    const def = getFieldDef(field);
    const defaultOp = defaultOperatorForKind(def.kind);
    const opts = getOptionsForField(field);
    const defaultVal =
      def.kind !== 'status' && defaultOp === '=' && opts.length > 0 ? [opts[0].value] : [];
    const next: RedmineFilterRule[] = [
      ...filters,
      {
        id: createFilterRuleId(),
        field,
        operator: defaultOp,
        values: defaultVal,
        enabled: true,
      },
    ];
    onChange(next);
    setExpanded(true);
  };

  const handleAddManualCf = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = customCfId.replace(/[^0-9]/g, '');
    if (!digits) return;
    const field = `cf_${digits}`;
    const next: RedmineFilterRule[] = [
      ...filters,
      {
        id: createFilterRuleId(),
        field,
        operator: '=',
        values: [''],
        enabled: true,
      },
    ];
    onChange(next);
    setCustomCfId('');
    setCustomCfLabel('');
    setCustomCfInputOpen(false);
  };

  const updateRule = (id: string, patch: Partial<RedmineFilterRule>) => {
    onChange(filters.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChange(filters.filter((r) => r.id !== id));
  };

  const enabledCount = filters.filter((f) => f.enabled).length;
  const standardFields = allFields.filter((f) => !f.isCustom);
  const customFields = allFields.filter((f) => f.isCustom);

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3 py-2">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)] hover:text-[var(--accent)] cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            <Filter className="w-3.5 h-3.5 text-pink-400" />
            <span>Filters ({enabledCount})</span>
          </button>

          {/* Saved Redmine Queries */}
          {(metadata?.queries?.length ?? 0) > 0 && (
            <select
              value={selectedQueryId ?? ''}
              onChange={(e) =>
                onSelectSavedQuery(e.target.value ? Number(e.target.value) : null)
              }
              title="Redmine Saved Queries"
              className="px-2 py-1 rounded-md text-[11px] bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
            >
              <option value="">-- Redmine Queries --</option>
              {metadata?.queries.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          )}

          {/* Local Filter Presets */}
          {presets.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                value=""
                onChange={(e) => {
                  const found = presets.find((p) => p.id === e.target.value);
                  if (found) onSelectPreset(found);
                }}
                className="px-2 py-1 rounded-md text-[11px] bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
              >
                <option value="">-- Filter Presets ({presets.length}) --</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Right side: Add filter dropdown */}
        <div className="flex items-center gap-2">
          <label className="text-[11px] text-[var(--text-secondary)]">Add filter</label>
          <select
            value=""
            onChange={(e) => handleAddField(e.target.value)}
            className="min-w-[180px] px-2 py-1 rounded-md text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            <option value="">-- Chọn trường lọc --</option>
            <optgroup label="Standard Fields">
              {standardFields.map((f) => (
                <option key={f.field} value={f.field}>
                  {f.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Custom Fields (Redmine)">
              {customFields.map((f) => (
                <option key={f.field} value={f.field}>
                  {f.label} ({f.field})
                </option>
              ))}
              <option value="__custom_cf__">+ Nhập thủ công cf_ID...</option>
            </optgroup>
          </select>
        </div>
      </div>

      {/* Manual cf_ID input */}
      {customCfInputOpen && (
        <form
          onSubmit={handleAddManualCf}
          className="mt-2 flex items-center gap-2 p-2 rounded-lg bg-[var(--bg-base)] border border-[var(--border-subtle)]"
        >
          <span className="text-[11px] text-[var(--text-secondary)]">
            Nhập số ID Custom Field (vd: 12 cho cf_12):
          </span>
          <input
            type="text"
            value={customCfId}
            onChange={(e) => setCustomCfId(e.target.value)}
            placeholder="12"
            className="w-24 px-2 py-1 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          />
          <input
            type="text"
            value={customCfLabel}
            onChange={(e) => setCustomCfLabel(e.target.value)}
            placeholder="Tên gợi nhớ (tùy chọn)"
            className="w-40 px-2 py-1 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded text-xs bg-[var(--accent)] text-white cursor-pointer"
          >
            Thêm
          </button>
          <button
            type="button"
            onClick={() => setCustomCfInputOpen(false)}
            className="px-2 py-1 rounded text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            Hủy
          </button>
        </form>
      )}

      {/* Filter Rows */}
      {expanded && (
        <div className="mt-2 space-y-1.5">
          {filters.map((rule) => {
            const def = getFieldDef(rule.field);
            const operators = OPERATORS_BY_KIND[def.kind] ?? OPERATORS_BY_KIND.text;
            const opDef = operators.find((o) => o.value === rule.operator) ?? operators[0];
            const options = getOptionsForField(rule.field);
            const isMulti = Boolean(multiModeIds[rule.id]) || rule.values.length > 1;
            const datalistId = `rm-dl-${rule.id}`;

            return (
              <div
                key={rule.id}
                className={`flex flex-wrap items-center gap-2 text-xs ${
                  rule.enabled ? '' : 'opacity-55'
                }`}
              >
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                  className="cursor-pointer"
                />

                <span className="w-36 truncate font-medium text-[var(--text-primary)]" title={def.label}>
                  {def.label}
                </span>

                <select
                  value={rule.operator}
                  onChange={(e) => {
                    const nextOp = e.target.value;
                    const nextOpDef = operators.find((o) => o.value === nextOp);
                    updateRule(rule.id, {
                      operator: nextOp,
                      values: nextOpDef?.needsValue ? rule.values : [],
                    });
                  }}
                  className="w-32 px-2 py-1 rounded-md text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                >
                  {operators.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </select>

                {/* Value control */}
                {opDef.needsValue && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {options.length > 0 && !isMulti ? (
                      def.isCustom ? (
                        <>
                          <input
                            type="text"
                            list={datalistId}
                            value={rule.values[0] ?? ''}
                            onChange={(e) =>
                              updateRule(rule.id, { values: [e.target.value] })
                            }
                            placeholder="Chọn hoặc nhập giá trị..."
                            className="w-52 px-2 py-1 rounded-md text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                          <datalist id={datalistId}>
                            {options.map((opt) => (
                              <option key={opt.value} value={opt.value} />
                            ))}
                          </datalist>
                        </>
                      ) : (
                        <select
                          value={rule.values[0] ?? ''}
                          onChange={(e) =>
                            updateRule(rule.id, { values: [e.target.value] })
                          }
                          className="w-52 px-2 py-1 rounded-md text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                        >
                          <option value="">-- Chọn giá trị --</option>
                          {options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )
                    ) : options.length > 0 && isMulti ? (
                      <div className="flex flex-wrap items-center gap-1 max-w-md">
                        {options.map((opt) => {
                          const active = rule.values.includes(opt.value);
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => {
                                const nextVals = active
                                  ? rule.values.filter((v) => v !== opt.value)
                                  : [...rule.values, opt.value];
                                updateRule(rule.id, { values: nextVals });
                              }}
                              className={`px-2 py-0.5 rounded-full text-[11px] border cursor-pointer ${
                                active
                                  ? 'bg-[var(--accent)]/20 border-[var(--accent)] text-[var(--text-primary)] font-medium'
                                  : 'bg-[var(--bg-base)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <input
                        type={def.kind === 'date' ? 'date' : 'text'}
                        value={rule.values[0] ?? ''}
                        onChange={(e) =>
                          updateRule(rule.id, { values: [e.target.value] })
                        }
                        placeholder={
                          def.kind === 'date' ? 'YYYY-MM-DD' : 'Nhập giá trị lọc...'
                        }
                        className="w-52 px-2 py-1 rounded-md text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                      />
                    )}

                    {opDef.supportsMulti && options.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setMultiModeIds((prev) => ({
                            ...prev,
                            [rule.id]: !isMulti,
                          }))
                        }
                        title="Chọn nhiều giá trị (+)"
                        className={`p-1 rounded border cursor-pointer ${
                          isMulti
                            ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => removeRule(rule.id)}
                  title="Xóa dòng filter"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}

          {/* Action bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onApply()}
                className="px-3 py-1 rounded-md text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer"
              >
                Áp dụng (Apply)
              </button>
              <button
                type="button"
                onClick={() => {
                  const def = createDefaultFilters();
                  onChange(def);
                  onApply(def);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Đặt lại
              </button>

              {!savingPreset ? (
                <button
                  type="button"
                  onClick={() => setSavingPreset(true)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <BookmarkPlus className="w-3 h-3" />
                  Lưu Preset
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Tên preset..."
                    className="w-36 px-2 py-1 rounded text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (presetName.trim()) {
                        onSavePreset(presetName.trim());
                        setPresetName('');
                        setSavingPreset(false);
                      }
                    }}
                    className="px-2 py-1 rounded text-xs bg-emerald-600 text-white cursor-pointer"
                  >
                    Lưu
                  </button>
                  <button
                    type="button"
                    onClick={() => setSavingPreset(false)}
                    className="px-2 py-1 rounded text-xs text-[var(--text-secondary)] cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {presets.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {presets.slice(0, 4).map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPreset(p)}
                      className="hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePreset(p.id)}
                      className="hover:text-rose-400 cursor-pointer"
                      title="Xóa preset"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
