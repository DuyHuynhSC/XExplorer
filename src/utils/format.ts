import type { FileCategory } from '../types/explorer';

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? value : value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[idx]}`;
}

export function formatDateTime(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'tiff', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma']);
const DOC_EXTS = new Set([
  'pdf', 'txt', 'md', 'log',
  'doc', 'docx', 'docm', 'dotx', 'dotm', 'rtf', 'odt',
  'xls', 'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'csv', 'tsv', 'ods',
  'ppt', 'pptx', 'pptm', 'ppsx', 'potx', 'odp',
]);
const CODE_EXTS = new Set([
  'rs', 'ts', 'tsx', 'js', 'jsx', 'py', 'go', 'java', 'c', 'cpp', 'h', 'hpp',
  'cs', 'csx', 'razor', 'cshtml', 'csproj', 'sln', 'xaml', 'config', 'resx', 'props', 'targets',
  'vb', 'vbs', 'vbproj', 'bas', 'cls', 'frm', 'vbhtml',
  'sql', 'pks', 'pkb', 'pls', 'plb', 'prc', 'fnc', 'trg', 'vw', 'typ', 'ddl', 'dml', 'plsql',
  'json', 'toml', 'yaml', 'yml', 'xml', 'html', 'css', 'scss', 'sh', 'ps1', 'bat', 'cmd',
]);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso']);
const EXEC_EXTS = new Set(['exe', 'msi', 'bat', 'cmd', 'ps1', 'appx']);

export function getFileCategory(extension: string, isDir: boolean): FileCategory {
  if (isDir) return 'folder';
  const ext = extension.toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (DOC_EXTS.has(ext)) return 'document';
  if (CODE_EXTS.has(ext)) return 'code';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (EXEC_EXTS.has(ext)) return 'executable';
  return 'file';
}

export function normalizeWinPathKey(path: string): string {
  const trimmed = path.trim().replace(/\//g, '\\');
  if (/^[a-zA-Z]:\\?$/.test(trimmed)) {
    return `${trimmed[0].toLowerCase()}:\\`;
  }
  return trimmed.replace(/\\+$/, '').toLowerCase();
}

export function joinWinPath(dir: string, relPath: string): string {
  const base = dir.replace(/[\\/]+$/, '');
  const rel = relPath.replace(/\//g, '\\');
  return `${base}\\${rel}`;
}

export function normalizeInputPath(path: string): string {
  const trimmed = path.trim().replace(/\u00A5/g, '\\');
  if (trimmed.startsWith('//')) {
    return trimmed.replace(/\//g, '\\');
  }
  return trimmed;
}

export function isUncServerRoot(path: string): boolean {
  const norm = normalizeInputPath(path).replace(/\//g, '\\').replace(/\\+$/, '');
  return /^\\\\[^\\]+$/.test(norm);
}

export function getBaseName(path: string): string {
  const cleaned = normalizeInputPath(path).replace(/\//g, '\\').replace(/\\+$/, '');
  if (!cleaned) return path;
  if (/^[a-zA-Z]:$/.test(cleaned)) return `${cleaned}\\`;
  if (/^\\\\[^\\]+$/.test(cleaned)) return cleaned;
  const parts = cleaned.split('\\');
  return parts[parts.length - 1] || cleaned;
}

export function getParentPath(path: string): string | null {
  const cleaned = normalizeInputPath(path).replace(/\//g, '\\').replace(/\\+$/, '');
  if (/^[a-zA-Z]:$/.test(cleaned)) return null;
  if (cleaned.startsWith('\\\\')) {
    const parts = cleaned.slice(2).split('\\').filter(Boolean);
    if (parts.length <= 1) return null;
    return `\\\\${parts.slice(0, -1).join('\\')}`;
  }
  const idx = cleaned.lastIndexOf('\\');
  if (idx <= 0) return null;
  const parent = cleaned.slice(0, idx);
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}

export interface PathSegment {
  label: string;
  path: string;
}

export function getPathSegments(path: string): PathSegment[] {
  const normalized = normalizeInputPath(path).replace(/\//g, '\\').replace(/\\+$/, '');
  if (!normalized) return [];
  if (normalized.startsWith('\\\\')) {
    const parts = normalized.slice(2).split('\\').filter(Boolean);
    if (parts.length === 0) return [];
    const server = `\\\\${parts[0]}`;
    const segments: PathSegment[] = [{ label: server, path: server }];
    let acc = server;
    for (let i = 1; i < parts.length; i++) {
      acc = `${acc}\\${parts[i]}`;
      segments.push({ label: parts[i], path: acc });
    }
    return segments;
  }
  const parts = normalized.split('\\').filter(Boolean);
  const segments: PathSegment[] = [];
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i === 0 && /^[a-zA-Z]:$/.test(part)) {
      acc = `${part}\\`;
      segments.push({ label: part, path: acc });
    } else {
      acc = acc.endsWith('\\') ? `${acc}${part}` : `${acc}\\${part}`;
      segments.push({ label: part, path: acc });
    }
  }
  return segments;
}
