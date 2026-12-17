import type {
  AiMessage,
  FileDiffResult,
  FolderDiffEntry,
  FolderDiffReport,
} from '../types/explorer';
import { formatBytes, formatDateTime } from './format';

export type FolderDiffAiMode =
  | 'overview'
  | 'sync_risk'
  | 'selected'
  | 'single_file'
  | 'custom';

export interface FileDiffSnippet {
  relPath: string;
  status: FolderDiffEntry['status'];
  snippet: string;
  truncated: boolean;
}

const BINARY_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'bmp',
  'svgz',
  'pdf',
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'exe',
  'dll',
  'so',
  'dylib',
  'pdb',
  'bin',
  'dat',
  'mp3',
  'mp4',
  'wav',
  'avi',
  'mov',
  'mkv',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
]);

const MAX_SNIPPET_FILE_BYTES = 262_144; // 256 KB

function isBinaryExtension(entry: FolderDiffEntry): boolean {
  const ext = (entry.extension || entry.name.split('.').pop() || '')
    .replace(/^\./, '')
    .toLowerCase();
  return ext !== '' && BINARY_EXTENSIONS.has(ext);
}

function entryMaxSize(entry: FolderDiffEntry): number {
  return Math.max(entry.left_size ?? 0, entry.right_size ?? 0);
}

/**
 * Selects candidate entries for fetching text diff snippets within size and count limits.
 */
export function selectEntriesForSnippet(
  entries: FolderDiffEntry[],
  checkedEntries: FolderDiffEntry[],
  mode: FolderDiffAiMode,
  maxFiles = 6,
): FolderDiffEntry[] {
  if (maxFiles <= 0) return [];

  const isEligibleText = (e: FolderDiffEntry, allowSingleSide: boolean) => {
    if (isBinaryExtension(e)) return false;
    if (entryMaxSize(e) > MAX_SNIPPET_FILE_BYTES) return false;
    if (allowSingleSide) {
      return e.status !== 'identical' && (e.left_path !== null || e.right_path !== null);
    }
    return e.status === 'modified' && e.left_path !== null && e.right_path !== null;
  };

  const result: FolderDiffEntry[] = [];
  const seen = new Set<string>();

  const pushUnique = (e: FolderDiffEntry) => {
    if (result.length >= maxFiles) return;
    if (seen.has(e.rel_path)) return;
    seen.add(e.rel_path);
    result.push(e);
  };

  if (mode === 'selected' && checkedEntries.length > 0) {
    for (const e of checkedEntries) {
      if (isEligibleText(e, true)) {
        pushUnique(e);
      }
    }
    return result;
  }

  for (const e of checkedEntries) {
    if (isEligibleText(e, false)) {
      pushUnique(e);
    }
  }

  const remainingModified = entries
    .filter((e) => !seen.has(e.rel_path) && isEligibleText(e, false))
    .sort((a, b) => entryMaxSize(a) - entryMaxSize(b));

  for (const e of remainingModified) {
    pushUnique(e);
    if (result.length >= maxFiles) break;
  }

  return result;
}

/**
 * Formats a FileDiffResult into a compact hunk-based diff snippet for AI context.
 */
export function formatFileDiffSnippet(
  result: FileDiffResult,
  maxChars = 2200,
  contextLines = 2,
): { snippet: string; truncated: boolean } {
  if (result.status === 'identical') {
    return { snippet: '[Hai tệp giống nhau hoàn toàn]', truncated: false };
  }
  if (result.status !== 'ok') {
    const detail = result.message ? ` - ${result.message}` : '';
    return {
      snippet: `[Không đọc được diff: ${result.status}${detail}]`,
      truncated: false,
    };
  }

  const lines = result.lines;
  const include = new Array<boolean>(lines.length).fill(false);

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== 'equal') {
      const start = Math.max(0, i - contextLines);
      const end = Math.min(lines.length - 1, i + contextLines);
      for (let j = start; j <= end; j++) {
        include[j] = true;
      }
    }
  }

  const out: string[] = [];
  let wasIncluded = false;
  for (let i = 0; i < lines.length; i++) {
    if (!include[i]) {
      if (wasIncluded) {
        out.push('...');
        wasIncluded = false;
      }
      continue;
    }
    wasIncluded = true;
    const prefix =
      lines[i].kind === 'added'
        ? '+ '
        : lines[i].kind === 'removed'
          ? '- '
          : '  ';
    const cleanText = lines[i].text.replace(/\r?\n$/, '');
    out.push(`${prefix}${cleanText}`);
  }

  if (out.length === 0) {
    return { snippet: '[Không có dòng thay đổi nội dung]', truncated: false };
  }

  const joined = out.join('\n');
  if (joined.length <= maxChars) {
    return { snippet: joined, truncated: false };
  }

  const suffix = '\n... (đã cắt bớt do giới hạn độ dài)';
  const cutLen = Math.max(0, maxChars - suffix.length);
  return {
    snippet: joined.slice(0, cutLen) + suffix,
    truncated: true,
  };
}

function getSystemPrompt(mode: FolderDiffAiMode): string {
  const base =
    'Bạn là kỹ sư phần mềm cao cấp & chuyên gia review thay đổi mã nguồn/dữ liệu. Luôn trả lời bằng tiếng Việt rõ ràng, mạch lạc theo định dạng Markdown.';
  switch (mode) {
    case 'overview':
      return `${base}\nHãy phân tích tổng quan kết quả so sánh thư mục gồm:\n1) Tóm tắt tổng quan thay đổi theo nhóm thư mục/module\n2) Các điểm thay đổi logic nổi bật từ nội dung diff đính kèm\n3) Các tệp mới (chỉ Trái / chỉ Phải) đáng chú ý.`;
    case 'sync_risk':
      return `${base}\nHãy đánh giá rủi ro đồng bộ (Sync) giữa 2 thư mục gồm:\n1) Rủi ro ghi đè hoặc mất dữ liệu (đặc biệt các tệp có thời gian sửa mới hơn ở bên đích, tệp cấu hình, lockfile, schema)\n2) Gợi ý hướng đồng bộ an toàn (Trái → Phải hay Phải → Trái cho từng nhóm tệp)\n3) Checklist kiểm tra trước khi thực hiện Sync.`;
    case 'selected':
      return `${base}\nHãy phân tích chuyên sâu các tệp người dùng đang tick chọn, nêu rõ mục đích thay đổi, tác động liên quan và rủi ro cần lưu ý.`;
    case 'single_file':
      return `${base}\nHãy so sánh chi tiết cặp tệp dưới đây gồm:\n1) Tóm tắt tổng quan sự khác biệt\n2) Các điểm thêm / sửa / xóa quan trọng\n3) Đánh giá rủi ro hoặc lưu ý khi merge/sync.`;
    case 'custom':
    default:
      return `${base}\nHãy trả lời trực tiếp, chính xác câu hỏi của người dùng dựa trên dữ liệu so sánh thư mục và các đoạn diff được cung cấp.`;
  }
}

function formatEntryLine(e: FolderDiffEntry): string {
  const leftInfo = e.left_path
    ? `${e.left_size != null ? formatBytes(e.left_size) : '?'} / ${e.left_modified_ms ? formatDateTime(e.left_modified_ms) : '?'}`
    : '—';
  const rightInfo = e.right_path
    ? `${e.right_size != null ? formatBytes(e.right_size) : '?'} / ${e.right_modified_ms ? formatDateTime(e.right_modified_ms) : '?'}`
    : '—';
  return `- [${e.status}] \`${e.rel_path}\` (L: ${leftInfo} | R: ${rightInfo})`;
}

export function buildFolderDiffAiMessages(params: {
  report: FolderDiffReport | null;
  checkedEntries: FolderDiffEntry[];
  mode: FolderDiffAiMode;
  snippets: FileDiffSnippet[];
  customPrompt?: string;
  singleFileTarget?: { relPath: string; leftPath: string; rightPath: string } | null;
  maxChars?: number;
}): AiMessage[] {
  const budget = Math.max(params.maxChars ?? 12000, 4000);
  const systemMessage: AiMessage = {
    role: 'system',
    content: getSystemPrompt(params.mode),
  };

  if (params.mode === 'single_file' && params.singleFileTarget) {
    const { relPath, leftPath, rightPath } = params.singleFileTarget;
    const snip = params.snippets[0];
    let content = [
      `=== SO SÁNH CẶP TỆP: ${relPath} ===`,
      `- Trái: \`${leftPath || '(không có)'}\``,
      `- Phải: \`${rightPath || '(không có)'}\``,
      '',
      '=== NỘI DUNG DIFF ===',
      '```diff',
      snip ? snip.snippet : '[Không có nội dung diff]',
      '```',
    ].join('\n');

    if (content.length > budget) {
      content =
        content.slice(0, budget - 40) + '\n... (đã cắt bớt do giới hạn ký tự)';
    }

    return [systemMessage, { role: 'user', content }];
  }

  const sections: string[] = [];
  const report = params.report;

  if (report) {
    sections.push(
      [
        '=== THÔNG TIN SO SÁNH THƯ MỤC ===',
        `- Thư mục Trái: \`${report.left_dir}\``,
        `- Thư mục Phải: \`${report.right_dir}\``,
        `- Tổng số tệp: ${report.summary.total} | Khác nhau (modified): ${report.summary.modified} | Chỉ Trái: ${report.summary.left_only} | Chỉ Phải: ${report.summary.right_only} | Giống nhau: ${report.summary.identical}`,
      ].join('\n'),
    );

    const changedEntries = report.entries.filter((e) => e.status !== 'identical');
    let orderedEntries: FolderDiffEntry[];
    if (params.mode === 'selected' && params.checkedEntries.length > 0) {
      const checkedSet = new Set(params.checkedEntries.map((e) => e.rel_path));
      orderedEntries = [
        ...params.checkedEntries,
        ...changedEntries.filter((e) => !checkedSet.has(e.rel_path)),
      ];
    } else {
      orderedEntries = changedEntries;
    }

    const maxEntriesList = 120;
    const shownEntries = orderedEntries.slice(0, maxEntriesList);
    const omittedCount = Math.max(0, orderedEntries.length - shownEntries.length);

    if (params.checkedEntries.length > 0) {
      sections.push(
        `=== ĐANG TICK CHỌN (${params.checkedEntries.length} tệp) ===\n` +
          params.checkedEntries
            .slice(0, 40)
            .map((e) => `- [${e.status}] \`${e.rel_path}\``)
            .join('\n'),
      );
    }

    if (shownEntries.length > 0) {
      const lines = shownEntries.map(formatEntryLine);
      if (omittedCount > 0) {
        lines.push(`... và ${omittedCount} tệp thay đổi khác đã được lược bớt.`);
      }
      sections.push(`=== DANH SÁCH THAY ĐỔI ===\n${lines.join('\n')}`);
    } else {
      sections.push('=== DANH SÁCH THAY ĐỔI ===\n(Không có tệp nào khác nhau)');
    }
  }

  if (params.snippets.length > 0) {
    const snippetBlocks = params.snippets.map(
      (s) =>
        `--- ${s.relPath} [${s.status}] ---\n\`\`\`diff\n${s.snippet}\n\`\`\``,
    );
    sections.push(`=== TRÍCH ĐOẠN NỘI DUNG DIFF ===\n${snippetBlocks.join('\n\n')}`);
  }

  if (params.mode === 'custom' && params.customPrompt?.trim()) {
    sections.push(`=== CÂU HỎI CỦA NGƯỜI DÙNG ===\n${params.customPrompt.trim()}`);
  }

  let userContent = sections.join('\n\n');
  if (userContent.length > budget) {
    const customTail =
      params.mode === 'custom' && params.customPrompt?.trim()
        ? `\n\n=== CÂU HỎI CỦA NGƯỜI DÙNG ===\n${params.customPrompt.trim()}`
        : '';
    const keepLen = Math.max(0, budget - customTail.length - 45);
    userContent =
      userContent.slice(0, keepLen) +
      '\n... (đã cắt bớt ngữ cảnh do giới hạn độ dài)' +
      customTail;
  }

  return [systemMessage, { role: 'user', content: userContent }];
}
