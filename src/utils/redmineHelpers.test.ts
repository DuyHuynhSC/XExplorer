import { describe, expect, it } from 'vitest';
import type { RedmineIssueDetail, RedmineIssueSummary, RedmineMetadata, RedmineProjectContext } from '../types/explorer';
import {
  buildIssueWebUrl,
  classifyIssueKind,
  createDefaultFilters,
  defaultOperatorForKind,
  extractClassificationSheets,
  getAllAvailableFilterFields,
  getAnalyzedScopeKey,
  getIssueAnalyzedStatus,
  isLikelyUnansweredQa,
  linkifyRedmineTickets,
  mergeCustomFieldDefs,
  partitionAnalyzedIssues,
} from './redmineHelpers';

function makeIssue(overrides: Partial<RedmineIssueSummary> = {}): RedmineIssueSummary {
  return {
    id: 101,
    project: { id: 1, name: 'Core' },
    tracker: { id: 1, name: 'Bug' },
    status: { id: 1, name: 'New' },
    priority: { id: 2, name: 'Normal' },
    author: { id: 10, name: 'Alice' },
    assigned_to: { id: 11, name: 'Bob' },
    category: null,
    fixed_version: null,
    subject: 'Crash on login',
    description: '',
    done_ratio: 0,
    created_on: '2026-12-20T08:00:00Z',
    updated_on: '2026-12-21T08:00:00Z',
    custom_fields: [],
    notes_count: 0,
    ...overrides,
  };
}

describe('redmineHelpers', () => {
  it('createDefaultFilters returns enabled open status filter', () => {
    const filters = createDefaultFilters();
    expect(filters).toHaveLength(1);
    expect(filters[0].field).toBe('status_id');
    expect(filters[0].operator).toBe('o');
    expect(filters[0].enabled).toBe(true);
  });

  it('merges official custom fields with discovered project values', () => {
    const meta: RedmineMetadata = {
      projects: [],
      trackers: [],
      statuses: [],
      priorities: [],
      custom_fields: [
        {
          id: 12,
          name: 'Detected by',
          field_format: 'list',
          multiple: false,
          possible_values: [],
          discovered: false,
        },
      ],
      queries: [],
      current_user: null,
    };
    const ctx: RedmineProjectContext = {
      project_id: '1',
      versions: [],
      categories: [],
      members: [],
      discovered_custom_fields: [
        {
          id: 12,
          name: 'Detected by',
          field_format: 'list',
          multiple: true,
          possible_values: ['20 - Customer/Partner'],
          discovered: true,
        },
        {
          id: 15,
          name: 'Phase find bug',
          field_format: 'list',
          multiple: true,
          possible_values: ['05R - Review Detail Design'],
          discovered: true,
        },
      ],
    };

    const merged = mergeCustomFieldDefs(meta, ctx);
    expect(merged).toHaveLength(2);
    expect(merged[0].possible_values).toEqual(['20 - Customer/Partner']);
    expect(merged[1].name).toBe('Phase find bug');

    const allFields = getAllAvailableFilterFields(meta, ctx);
    expect(allFields.some((f) => f.field === 'cf_12' && f.isCustom)).toBe(true);
    expect(allFields.some((f) => f.field === 'cf_15' && f.label === 'Phase find bug')).toBe(true);
  });

  it('classifies Bug and Q&A issues accurately', () => {
    expect(classifyIssueKind(makeIssue({ tracker: { id: 1, name: 'Bug' } }))).toBe('bug');
    expect(classifyIssueKind(makeIssue({ tracker: { id: 2, name: 'Q&A' } }))).toBe('qa');
    expect(classifyIssueKind(makeIssue({ tracker: { id: 3, name: 'Support' } }))).toBe('qa');
    expect(classifyIssueKind(makeIssue({ tracker: { id: 4, name: 'Feature' } }))).toBe('other');
  });

  it('detects unanswered Q&A when no notes or last note is by author', () => {
    const qa = makeIssue({ tracker: { id: 2, name: 'Q&A' }, notes_count: 0 });
    expect(isLikelyUnansweredQa(qa)).toBe(true);

    const detailAuthorLast: RedmineIssueDetail = {
      summary: qa,
      attachments: [],
      relations: [],
      journals: [
        {
          id: 1,
          user: 'Alice',
          notes: 'Follow up?',
          created_on: '2026-12-21T09:00:00Z',
          private_notes: false,
          details: [],
        },
      ],
    };
    expect(isLikelyUnansweredQa(qa, detailAuthorLast)).toBe(true);

    const detailAnswered: RedmineIssueDetail = {
      ...detailAuthorLast,
      journals: [
        ...detailAuthorLast.journals,
        {
          id: 2,
          user: 'Bob',
          notes: 'Fixed in v2.1',
          created_on: '2026-12-21T10:00:00Z',
          private_notes: false,
          details: [],
        },
      ],
    };
    expect(isLikelyUnansweredQa(qa, detailAnswered)).toBe(false);
  });

  it('builds clean issue web URL and operator defaults', () => {
    expect(buildIssueWebUrl('https://redmine.local///', 4521)).toBe('https://redmine.local/issues/4521');
    expect(defaultOperatorForKind('status')).toBe('o');
    expect(defaultOperatorForKind('text')).toBe('~');
    expect(defaultOperatorForKind('list')).toBe('=');
  });

  it('linkifies Redmine ticket numbers without touching code or existing links', () => {
    const md = [
      '| Issue | Mô tả |',
      '|---|---|',
      '| #183721 | Lỗi ở [#186816](https://redmine.local/issues/186816) và #187498 |',
      '',
      'Inline `#99999` và entity &#123; và anchor https://a.com/#note-1',
      '```ts',
      'const ticket = "#11111";',
      '```',
    ].join('\n');

    const out = linkifyRedmineTickets(md, 'https://redmine.local/');
    expect(out).toContain('| [#183721](https://redmine.local/issues/183721) |');
    expect(out).toContain('[#186816](https://redmine.local/issues/186816)');
    expect(out).not.toContain('[[#186816]');
    expect(out).toContain('và [#187498](https://redmine.local/issues/187498)');
    expect(out).toContain('Inline `#99999`');
    expect(out).toContain('&#123;');
    expect(out).toContain('const ticket = "#11111";');
  });

  it('tracks analyzed, updated, and new issue statuses correctly', () => {
    expect(getAnalyzedScopeKey('p1', '')).toBe('p1::__all__');
    expect(getAnalyzedScopeKey('p1', 'proj-a')).toBe('p1::proj-a');

    const issues = [
      makeIssue({ id: 1, updated_on: '2026-12-20T08:00:00Z' }),
      makeIssue({ id: 2, updated_on: '2026-12-21T10:00:00Z' }),
      makeIssue({ id: 3, updated_on: '2026-12-21T11:00:00Z' }),
    ];
    const scopeState = {
      issues: {
        '1': { issue_id: 1, updated_on: '2026-12-20T08:00:00Z', analyzed_at: 1000, mode: 'batch_triage' as const },
        '2': { issue_id: 2, updated_on: '2026-12-20T08:00:00Z', analyzed_at: 1000, mode: 'batch_triage' as const },
      },
      last_batch_report: '## 1. Tổng quan',
      last_batch_at: 1000,
      last_batch_count: 2,
    };

    expect(getIssueAnalyzedStatus(issues[0], scopeState)).toBe('analyzed');
    expect(getIssueAnalyzedStatus(issues[1], scopeState)).toBe('updated');
    expect(getIssueAnalyzedStatus(issues[2], scopeState)).toBe('new');

    const part = partitionAnalyzedIssues(issues, scopeState);
    expect(part.analyzedCount).toBe(1);
    expect(part.updatedCount).toBe(1);
    expect(part.newCount).toBe(1);
    expect(part.pendingIssues.map((x) => x.id)).toEqual([2, 3]);
  });

  it('extracts classification and detail sheets from batch triage markdown', () => {
    const md = `
## 1. Tổng quan
| Chỉ số | Giá trị |
|---|---|
| Tổng số Issue | 10 |

## 2. Phân loại bản chất Issue
| Phân loại | Số lượng | Tỷ lệ | Issue tiêu biểu | Nhận xét / Đánh giá |
|---|---|---|---|---|
| **Thay đổi chỉ thị / Spec Change** | 4 | 40% | [#183721](https://redmine.local/issues/183721), #183694 | Cập nhật spec |
| Lỗi trình bày / UI / Format | 6 | 60% | \`#183690\` | Sửa UI |

## 3. Nhóm lỗi trùng lặp / cùng module
### Nhóm A: Module TOKMTK4
| Issue | Module | Phân loại | Mô tả ngắn | Trạng thái |
|---|---|---|---|---|
| [#183721](https://redmine.local/issues/183721) | TOKMTK4 | Thay đổi chỉ thị | Check tồn tại | Resolved |
`;

    const sheets = extractClassificationSheets(md);
    expect(sheets).toHaveLength(2);
    expect(sheets[0].name).toBe('Phân loại bản chất');
    expect(sheets[0].rows[0]).toEqual([
      'Thay đổi chỉ thị / Spec Change',
      '4',
      '40%',
      '#183721, #183694',
      'Cập nhật spec',
    ]);
    expect(sheets[1].name).toBe('Chi tiết theo Nhóm');
    expect(sheets[1].headers[0]).toBe('Nhóm');
    expect(sheets[1].rows[0][0]).toBe('Nhóm A: Module TOKMTK4');
    expect(sheets[1].rows[0][1]).toBe('#183721');

    expect(extractClassificationSheets('Không có bảng')).toEqual([]);
  });
});
