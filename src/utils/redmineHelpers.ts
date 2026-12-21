import type {
  RedmineAnalyzedScopeState,
  RedmineCustomFieldDef,
  RedmineExcelSheet,
  RedmineFilterRule,
  RedmineIssueDetail,
  RedmineIssueSummary,
  RedmineMetadata,
  RedmineProjectContext,
} from '../types/explorer';

export type RedmineFieldKind = 'status' | 'list' | 'user' | 'text' | 'date';

export interface RedmineFilterFieldDef {
  field: string;
  label: string;
  kind: RedmineFieldKind;
  isCustom?: boolean;
  possibleValues?: string[];
  discovered?: boolean;
}

export interface RedmineOperatorDef {
  value: string;
  label: string;
  needsValue: boolean;
  supportsMulti: boolean;
}

export const STANDARD_REDMINE_FILTERS: RedmineFilterFieldDef[] = [
  { field: 'status_id', label: 'Status', kind: 'status' },
  { field: 'tracker_id', label: 'Tracker', kind: 'list' },
  { field: 'priority_id', label: 'Priority', kind: 'list' },
  { field: 'assigned_to_id', label: 'Assignee', kind: 'user' },
  { field: 'author_id', label: 'Author', kind: 'user' },
  { field: 'category_id', label: 'Category', kind: 'list' },
  { field: 'fixed_version_id', label: 'Target version', kind: 'list' },
  { field: 'subject', label: 'Subject', kind: 'text' },
  { field: 'description', label: 'Description', kind: 'text' },
  { field: 'created_on', label: 'Created', kind: 'date' },
  { field: 'updated_on', label: 'Updated', kind: 'date' },
];

export const OPERATORS_BY_KIND: Record<RedmineFieldKind, RedmineOperatorDef[]> = {
  status: [
    { value: 'o', label: 'open', needsValue: false, supportsMulti: false },
    { value: '=', label: 'is', needsValue: true, supportsMulti: true },
    { value: '!', label: 'is not', needsValue: true, supportsMulti: true },
    { value: 'c', label: 'closed', needsValue: false, supportsMulti: false },
    { value: '*', label: 'any', needsValue: false, supportsMulti: false },
  ],
  list: [
    { value: '=', label: 'is', needsValue: true, supportsMulti: true },
    { value: '!', label: 'is not', needsValue: true, supportsMulti: true },
    { value: '!*', label: 'none', needsValue: false, supportsMulti: false },
    { value: '*', label: 'any', needsValue: false, supportsMulti: false },
  ],
  user: [
    { value: '=', label: 'is', needsValue: true, supportsMulti: true },
    { value: '!', label: 'is not', needsValue: true, supportsMulti: true },
    { value: '!*', label: 'none', needsValue: false, supportsMulti: false },
    { value: '*', label: 'any', needsValue: false, supportsMulti: false },
  ],
  text: [
    { value: '~', label: 'contains', needsValue: true, supportsMulti: false },
    { value: '!~', label: "doesn't contain", needsValue: true, supportsMulti: false },
    { value: '!*', label: 'none', needsValue: false, supportsMulti: false },
    { value: '*', label: 'any', needsValue: false, supportsMulti: false },
  ],
  date: [
    { value: 't', label: 'today', needsValue: false, supportsMulti: false },
    { value: 'ld', label: 'yesterday', needsValue: false, supportsMulti: false },
    { value: 'w', label: 'this week', needsValue: false, supportsMulti: false },
    { value: 'lw', label: 'last week', needsValue: false, supportsMulti: false },
    { value: 'l2w', label: 'last 2 weeks', needsValue: false, supportsMulti: false },
    { value: 'm', label: 'this month', needsValue: false, supportsMulti: false },
    { value: 'lm', label: 'last month', needsValue: false, supportsMulti: false },
    { value: '>=', label: '>= (từ ngày)', needsValue: true, supportsMulti: false },
    { value: '<=', label: '<= (đến ngày)', needsValue: true, supportsMulti: false },
    { value: '=', label: 'on (ngày)', needsValue: true, supportsMulti: false },
  ],
};

export function createFilterRuleId(): string {
  return `rf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultFilters(): RedmineFilterRule[] {
  return [
    {
      id: createFilterRuleId(),
      field: 'status_id',
      operator: 'o',
      values: [],
      enabled: true,
    },
  ];
}

export function mapCustomFieldKind(fieldFormat: string): RedmineFieldKind {
  switch (fieldFormat) {
    case 'user':
      return 'user';
    case 'date':
      return 'date';
    case 'list':
    case 'bool':
    case 'version':
    case 'enumeration':
      return 'list';
    default:
      return 'text';
  }
}

export function mergeCustomFieldDefs(
  metadata: RedmineMetadata | null,
  projectContext: RedmineProjectContext | null,
): RedmineCustomFieldDef[] {
  const byId = new Map<number, RedmineCustomFieldDef>();
  for (const cf of metadata?.custom_fields ?? []) {
    byId.set(cf.id, { ...cf });
  }
  for (const dcf of projectContext?.discovered_custom_fields ?? []) {
    const existing = byId.get(dcf.id);
    if (!existing) {
      byId.set(dcf.id, { ...dcf });
    } else if (existing.possible_values.length === 0 && dcf.possible_values.length > 0) {
      byId.set(dcf.id, {
        ...existing,
        possible_values: dcf.possible_values,
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.id - b.id);
}

export function getAllAvailableFilterFields(
  metadata: RedmineMetadata | null,
  projectContext: RedmineProjectContext | null,
): RedmineFilterFieldDef[] {
  const customFields = mergeCustomFieldDefs(metadata, projectContext).map<RedmineFilterFieldDef>(
    (cf) => ({
      field: `cf_${cf.id}`,
      label: cf.name || `Custom Field #${cf.id}`,
      kind: cf.possible_values.length > 0 ? 'list' : mapCustomFieldKind(cf.field_format),
      isCustom: true,
      possibleValues: cf.possible_values,
      discovered: cf.discovered,
    }),
  );
  return [...STANDARD_REDMINE_FILTERS, ...customFields];
}

export function defaultOperatorForKind(kind: RedmineFieldKind): string {
  if (kind === 'status') return 'o';
  if (kind === 'text') return '~';
  if (kind === 'date') return 'l2w';
  return '=';
}

export function classifyIssueKind(issue: Pick<RedmineIssueSummary, 'tracker' | 'subject'>): 'bug' | 'qa' | 'other' {
  const tracker = (issue.tracker?.name || '').toLowerCase();
  const subject = (issue.subject || '').toLowerCase();

  if (
    /\b(q&a|qa|question|inquiry|support|consult|ask)\b/.test(tracker) ||
    tracker.includes('hỏi') ||
    tracker.includes('tư vấn') ||
    /^\[?(q&a|qa|hỏi)\]?/i.test(subject)
  ) {
    return 'qa';
  }
  if (
    /\b(bug|defect|error|fault|incident|hotfix|crash)\b/.test(tracker) ||
    tracker.includes('lỗi') ||
    tracker.includes('sự cố')
  ) {
    return 'bug';
  }
  return 'other';
}

export function isLikelyUnansweredQa(
  issue: RedmineIssueSummary,
  detail?: RedmineIssueDetail | null,
): boolean {
  if (classifyIssueKind(issue) !== 'qa') return false;
  if (detail && detail.summary.id === issue.id) {
    const notes = detail.journals.filter((j) => j.notes.trim().length > 0);
    if (notes.length === 0) return true;
    const last = notes[notes.length - 1];
    return Boolean(issue.author?.name && last.user === issue.author.name);
  }
  return (issue.notes_count ?? 0) === 0;
}

export function buildIssueWebUrl(baseUrl: string, issueId: number): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  return `${clean}/issues/${issueId}`;
}

export function linkifyRedmineTickets(markdown: string, baseUrl: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  if (!cleanBase || !markdown) return markdown;

  // Split by fenced code blocks (```...```) and inline code (`...`) to leave code untouched
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(
        /(^|[^a-zA-Z0-9_\[\/&])#(\d{1,8})\b(?!\])/g,
        (_m, prefix: string, id: string) => `${prefix}[#${id}](${cleanBase}/issues/${id})`,
      );
    })
    .join('');
}

export function formatRedmineDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatFileBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type IssueAnalyzedStatus = 'new' | 'updated' | 'analyzed';

export function getAnalyzedScopeKey(profileId: string, projectId: string): string {
  return `${profileId}::${projectId.trim() || '__all__'}`;
}

export function getIssueAnalyzedStatus(
  issue: Pick<RedmineIssueSummary, 'id' | 'updated_on'>,
  scopeState?: RedmineAnalyzedScopeState | null,
): IssueAnalyzedStatus {
  const rec = scopeState?.issues?.[String(issue.id)];
  if (!rec) return 'new';
  if (issue.updated_on && rec.updated_on && issue.updated_on !== rec.updated_on) {
    return 'updated';
  }
  return 'analyzed';
}

export function partitionAnalyzedIssues(
  issues: RedmineIssueSummary[],
  scopeState?: RedmineAnalyzedScopeState | null,
): {
  pendingIssues: RedmineIssueSummary[];
  newCount: number;
  updatedCount: number;
  analyzedCount: number;
} {
  const pendingIssues: RedmineIssueSummary[] = [];
  let newCount = 0;
  let updatedCount = 0;
  let analyzedCount = 0;

  for (const it of issues) {
    const status = getIssueAnalyzedStatus(it, scopeState);
    if (status === 'analyzed') {
      analyzedCount += 1;
    } else {
      pendingIssues.push(it);
      if (status === 'updated') updatedCount += 1;
      else newCount += 1;
    }
  }

  return { pendingIssues, newCount, updatedCount, analyzedCount };
}

export function stripMarkdownFormatting(cell: string): string {
  return cell
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/gi, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function parseMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => stripMarkdownFormatting(c));
}

function isMarkdownSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  return /^[\|\s:\-]+$/.test(trimmed);
}

export function extractClassificationSheets(markdown: string): RedmineExcelSheet[] {
  if (!markdown.trim()) return [];
  const lines = markdown.split(/\r?\n/);

  let inClassificationSection = false;
  let inGroupSection = false;
  let currentGroupName = '';

  let classificationSheet: RedmineExcelSheet | null = null;
  let fallbackClassificationSheet: RedmineExcelSheet | null = null;
  const detailRows: string[][] = [];
  let detailHeaders: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const h2Match = /^##\s+(.+)$/.exec(line);
    if (h2Match) {
      const heading = h2Match[1].toLowerCase();
      inClassificationSection = heading.includes('phân loại bản chất');
      inGroupSection = heading.includes('nhóm lỗi') || heading.includes('nhóm');
      currentGroupName = '';
      i++;
      continue;
    }

    const h3Match = /^###\s+(.+)$/.exec(line);
    if (h3Match && inGroupSection) {
      currentGroupName = stripMarkdownFormatting(h3Match[1]);
      i++;
      continue;
    }

    if (
      line.startsWith('|') &&
      i + 1 < lines.length &&
      isMarkdownSeparatorRow(lines[i + 1])
    ) {
      const headers = parseMarkdownTableRow(line);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length) {
        const rLine = lines[j].trim();
        if (!rLine.startsWith('|')) break;
        if (!isMarkdownSeparatorRow(rLine)) {
          const parsed = parseMarkdownTableRow(rLine);
          if (parsed.some((c) => c.length > 0)) {
            rows.push(parsed);
          }
        }
        j++;
      }

      if (inClassificationSection && !classificationSheet && rows.length > 0) {
        classificationSheet = {
          name: 'Phân loại bản chất',
          headers,
          rows,
        };
      } else if (inGroupSection && rows.length > 0) {
        if (detailHeaders.length === 0) {
          detailHeaders = ['Nhóm', ...headers];
        }
        for (const r of rows) {
          detailRows.push([currentGroupName || '-', ...r]);
        }
      } else if (
        !fallbackClassificationSheet &&
        headers.some((h) => h.toLowerCase().includes('phân loại')) &&
        rows.length > 0
      ) {
        fallbackClassificationSheet = {
          name: 'Phân loại bản chất',
          headers,
          rows,
        };
      }

      i = j;
      continue;
    }

    i++;
  }

  const sheets: RedmineExcelSheet[] = [];
  const mainSheet = classificationSheet ?? fallbackClassificationSheet;
  if (mainSheet) sheets.push(mainSheet);
  if (detailRows.length > 0) {
    sheets.push({
      name: 'Chi tiết theo Nhóm',
      headers: detailHeaders,
      rows: detailRows,
    });
  }
  return sheets;
}
