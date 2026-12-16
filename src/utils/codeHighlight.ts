import hljs from 'highlight.js';

export interface HighlightLangInfo {
  language: string;
  label: string;
}

const EXT_LANGUAGE_MAP: Record<string, HighlightLangInfo> = {
  // C# / .NET
  cs: { language: 'csharp', label: 'C#' },
  csx: { language: 'csharp', label: 'C# Script' },
  razor: { language: 'csharp', label: 'Razor C#' },

  // VB.NET / Visual Basic
  vb: { language: 'vbnet', label: 'VB.NET' },
  bas: { language: 'vbnet', label: 'VB Module' },
  cls: { language: 'vbnet', label: 'VB Class' },
  frm: { language: 'vbnet', label: 'VB Form' },
  vbhtml: { language: 'vbnet', label: 'VBHTML' },
  vbs: { language: 'vbscript', label: 'VBScript' },

  // Oracle SQL / PL/SQL
  sql: { language: 'sql', label: 'Oracle SQL' },
  pks: { language: 'sql', label: 'PL/SQL Spec' },
  pkb: { language: 'sql', label: 'PL/SQL Body' },
  pls: { language: 'sql', label: 'PL/SQL' },
  plb: { language: 'sql', label: 'PL/SQL' },
  prc: { language: 'sql', label: 'Oracle Proc' },
  fnc: { language: 'sql', label: 'Oracle Func' },
  trg: { language: 'sql', label: 'Oracle Trigger' },
  vw: { language: 'sql', label: 'Oracle View' },
  typ: { language: 'sql', label: 'Oracle Type' },
  ddl: { language: 'sql', label: 'SQL DDL' },
  dml: { language: 'sql', label: 'SQL DML' },
  plsql: { language: 'sql', label: 'PL/SQL' },

  // .NET Project & Markup
  csproj: { language: 'xml', label: 'C# Project' },
  vbproj: { language: 'xml', label: 'VB Project' },
  xaml: { language: 'xml', label: 'XAML' },
  config: { language: 'xml', label: 'XML Config' },
  resx: { language: 'xml', label: 'RESX' },
  props: { language: 'xml', label: 'MSBuild Props' },
  targets: { language: 'xml', label: 'MSBuild Targets' },
  cshtml: { language: 'xml', label: 'CSHTML' },
  xml: { language: 'xml', label: 'XML' },
  html: { language: 'xml', label: 'HTML' },

  // Common Web / Systems
  ts: { language: 'typescript', label: 'TypeScript' },
  tsx: { language: 'typescript', label: 'TSX' },
  js: { language: 'javascript', label: 'JavaScript' },
  jsx: { language: 'javascript', label: 'JSX' },
  rs: { language: 'rust', label: 'Rust' },
  json: { language: 'json', label: 'JSON' },
  py: { language: 'python', label: 'Python' },
  go: { language: 'go', label: 'Go' },
  java: { language: 'java', label: 'Java' },
  css: { language: 'css', label: 'CSS' },
  scss: { language: 'scss', label: 'SCSS' },
  yaml: { language: 'yaml', label: 'YAML' },
  yml: { language: 'yaml', label: 'YAML' },
  toml: { language: 'ini', label: 'TOML' },
  ini: { language: 'ini', label: 'INI' },
  ps1: { language: 'powershell', label: 'PowerShell' },
  bat: { language: 'dos', label: 'Batch' },
  cmd: { language: 'dos', label: 'Batch' },
  sh: { language: 'bash', label: 'Shell' },
};

export function resolveHighlightLanguage(extension: string): HighlightLangInfo | null {
  const ext = extension.trim().toLowerCase().replace(/^\./, '');
  if (!ext) return null;
  const mapped = EXT_LANGUAGE_MAP[ext];
  if (mapped && hljs.getLanguage(mapped.language)) {
    return mapped;
  }
  if (hljs.getLanguage(ext)) {
    return { language: ext, label: ext.toUpperCase() };
  }
  return null;
}

export function highlightCode(code: string, extension: string): string {
  const info = resolveHighlightLanguage(extension);
  try {
    if (info) {
      return hljs.highlight(code, { language: info.language, ignoreIllegals: true }).value;
    }
    return hljs.highlightAuto(code).value;
  } catch {
    return code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}

export function highlightSingleLine(line: string, language: string | null): string | null {
  if (!language || !line || line.length > 600) return null;
  try {
    return hljs.highlight(line, { language, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}
