import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface JsonTreePreviewProps {
  data: unknown;
}

interface JsonNodeProps {
  label?: string;
  value: unknown;
  depth: number;
  expandSignal: { version: number; expand: boolean } | null;
}

const JsonNode: React.FC<JsonNodeProps> = ({ label, value, depth, expandSignal }) => {
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object' && !isArray;
  const isBranch = isArray || isObject;

  const [expanded, setExpanded] = useState(depth < 2);
  const [lastSignalVersion, setLastSignalVersion] = useState<number>(0);

  if (expandSignal && expandSignal.version !== lastSignalVersion) {
    setLastSignalVersion(expandSignal.version);
    setExpanded(expandSignal.expand);
  }

  if (!isBranch) {
    let valueEl: React.ReactNode;
    if (typeof value === 'string') {
      valueEl = <span className="text-emerald-400 break-all">"{value}"</span>;
    } else if (typeof value === 'number') {
      valueEl = <span className="text-amber-400">{String(value)}</span>;
    } else if (typeof value === 'boolean') {
      valueEl = <span className="text-purple-400">{String(value)}</span>;
    } else {
      valueEl = <span className="text-[var(--text-muted)] italic">null</span>;
    }

    return (
      <div className="flex items-start gap-1.5 py-0.5 leading-snug" style={{ paddingLeft: depth * 14 }}>
        <span className="w-3.5 shrink-0" />
        {label !== undefined && (
          <span className="text-sky-400 shrink-0">
            {label}
            <span className="text-[var(--text-muted)]">:</span>
          </span>
        )}
        {valueEl}
      </div>
    );
  }

  const entries: Array<[string, unknown]> = isArray
    ? (value as unknown[]).map((v, i) => [String(i), v])
    : Object.entries(value as Record<string, unknown>);

  const summary = isArray ? `[${entries.length} items]` : `{${entries.length} keys}`;

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full text-left flex items-center gap-1.5 py-0.5 hover:bg-[var(--bg-hover)]/60 rounded cursor-pointer leading-snug"
        style={{ paddingLeft: depth * 14 }}
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]" />
        )}
        {label !== undefined && (
          <span className="text-sky-400">
            {label}
            <span className="text-[var(--text-muted)]">:</span>
          </span>
        )}
        <span className="text-[var(--text-muted)]">{summary}</span>
      </button>

      {expanded && (
        <div>
          {entries.length === 0 ? (
            <div
              className="text-[var(--text-muted)] italic py-0.5"
              style={{ paddingLeft: (depth + 1) * 14 + 20 }}
            >
              (rỗng)
            </div>
          ) : (
            entries.map(([k, v]) => (
              <JsonNode
                key={k}
                label={isArray ? `[${k}]` : k}
                value={v}
                depth={depth + 1}
                expandSignal={expandSignal}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

export const JsonTreePreview: React.FC<JsonTreePreviewProps> = ({ data }) => {
  const [expandSignal, setExpandSignal] = useState<{ version: number; expand: boolean } | null>(
    null,
  );

  const triggerExpandAll = (expand: boolean) => {
    setExpandSignal((prev) => ({ version: (prev?.version ?? 0) + 1, expand }));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => triggerExpandAll(true)}
          className="px-2 py-0.5 rounded text-[0.6875rem] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
        >
          Mở tất cả
        </button>
        <button
          type="button"
          onClick={() => triggerExpandAll(false)}
          className="px-2 py-0.5 rounded text-[0.6875rem] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
        >
          Thu gọn
        </button>
      </div>
      <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-auto max-h-[calc(100vh-170px)] font-mono-tabular text-[0.6875rem]">
        <JsonNode value={data} depth={0} expandSignal={expandSignal} />
      </div>
    </div>
  );
};
