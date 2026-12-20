import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Binary,
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileText,
  FolderOpen,
  Hash,
  KeyRound,
  Regex,
  Save,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { HashResult } from '../../types/explorer';
import {
  buildStandaloneHtmlDocument,
  convertCSharpToVb,
  convertVbToCSharp,
  decodeBase64Utf8,
  decodeJwt,
  encodeBase64Utf8,
  generateModelsFromJson,
  generateModelsFromXml,
} from '../../utils/devkitCodegen';

type UtilityId =
  | 'json'
  | 'model_gen'
  | 'vb_cs'
  | 'markdown'
  | 'jwt'
  | 'base64_url'
  | 'regex'
  | 'uuid_hash';

const UTILITY_PILLS: Array<{
  id: UtilityId;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'json', label: 'JSON', icon: <Code2 className="w-3.5 h-3.5" /> },
  {
    id: 'model_gen',
    label: 'Model C#/VB',
    icon: <FileCode2 className="w-3.5 h-3.5" />,
  },
  {
    id: 'vb_cs',
    label: 'VB ⇄ C#',
    icon: <ArrowLeftRight className="w-3.5 h-3.5" />,
  },
  {
    id: 'markdown',
    label: 'Markdown',
    icon: <FileText className="w-3.5 h-3.5" />,
  },
  { id: 'jwt', label: 'JWT', icon: <KeyRound className="w-3.5 h-3.5" /> },
  {
    id: 'base64_url',
    label: 'Base64 / URL',
    icon: <Binary className="w-3.5 h-3.5" />,
  },
  { id: 'regex', label: 'Regex', icon: <Regex className="w-3.5 h-3.5" /> },
  {
    id: 'uuid_hash',
    label: 'UUID & Hash',
    icon: <Hash className="w-3.5 h-3.5" />,
  },
];

const SAMPLE_MD = `# DevKit Markdown Preview

Hỗ trợ đầy đủ **GFM** (bảng, checklist, code block) và xuất nhanh ra \`.html\`.

## Checklist công việc
- [x] Thiết kế DevKit Hub
- [x] Thêm trình chuyển đổi VB.NET ⇄ C#
- [ ] Xuất tài liệu ra HTML

## Bảng dữ liệu
| Công cụ | Ngôn ngữ | Trạng thái |
| :--- | :--- | :--- |
| Model Generator | C# / VB.NET | Sẵn sàng |
| Port Killer | Rust + Win32 | Sẵn sàng |

\`\`\`csharp
public record UserDto(int Id, string Name);
\`\`\`
`;

const SAMPLE_VB = `Imports System.Collections.Generic

Public Class OrderService
    Public Property TaxRate As Double = 0.1
    Public Function CalculateTotal(ByVal prices As List(Of Double)) As Double
        Dim total As Double = 0
        For Each p As Double In prices
            If p > 0 Then
                total = total + p
            End If
        Next
        Return total * (1 + TaxRate)
    End Function
End Class`;

function sortJsonKeysDeep(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortJsonKeysDeep);
  if (val !== null && typeof val === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[k] = sortJsonKeysDeep((val as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return val;
}

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const DevUtilitiesTab: React.FC = () => {
  const pushToast = useExplorerStore((s) => s.pushToast);
  const aiConfig = useExplorerStore((s) => s.aiConfig);

  const [activeTool, setActiveTool] = useState<UtilityId>('json');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = async (text: string, key: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1400);
    } catch {
      pushToast('error', 'Không copy được vào clipboard.');
    }
  };

  // 1. JSON Formatter
  const [jsonInput, setJsonInput] = useState(
    '{\n  "app": "XExplorer",\n  "version": "1.0.0",\n  "features": ["Env", "Port", "Hosts", "DevUtils"]\n}',
  );
  const [jsonIndent, setJsonIndent] = useState<2 | 4>(2);
  const [jsonMinify, setJsonMinify] = useState(false);
  const [jsonSortKeys, setJsonSortKeys] = useState(false);

  const jsonResult = useMemo(() => {
    if (!jsonInput.trim()) return { ok: true, output: '', error: '' };
    try {
      let parsed: unknown = JSON.parse(jsonInput);
      if (jsonSortKeys) parsed = sortJsonKeysDeep(parsed);
      const output = jsonMinify
        ? JSON.stringify(parsed)
        : JSON.stringify(parsed, null, jsonIndent);
      return { ok: true, output, error: '' };
    } catch (err) {
      return {
        ok: false,
        output: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [jsonInput, jsonIndent, jsonMinify, jsonSortKeys]);

  // 2. JSON/XML -> C# & VB.NET Model Generator
  const [modelSourceType, setModelSourceType] = useState<'json' | 'xml'>('json');
  const [modelLang, setModelLang] = useState<'csharp' | 'vbnet'>('csharp');
  const [modelRootName, setModelRootName] = useState('RootModel');
  const [modelUseRecord, setModelUseRecord] = useState(false);
  const [modelUseAttr, setModelUseAttr] = useState(true);
  const [modelUseNullable, setModelUseNullable] = useState(true);
  const [modelInput, setModelInput] = useState(
    '{\n  "user_id": 101,\n  "full_name": "Nguyen Van A",\n  "created_at": "2026-12-20T09:00:00Z",\n  "roles": ["admin", "dev"],\n  "department": { "id": 5, "title": "Engineering" }\n}',
  );

  const modelOutput = useMemo(() => {
    try {
      const opts = {
        language: modelLang,
        rootClassName: modelRootName,
        useRecord: modelUseRecord,
        useJsonPropertyName: modelUseAttr,
        useNullable: modelUseNullable,
      };
      const code =
        modelSourceType === 'json'
          ? generateModelsFromJson(modelInput, opts)
          : generateModelsFromXml(modelInput, opts);
      return { ok: true, code, error: '' };
    } catch (err) {
      return {
        ok: false,
        code: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    modelSourceType,
    modelLang,
    modelRootName,
    modelUseRecord,
    modelUseAttr,
    modelUseNullable,
    modelInput,
  ]);

  // 3. VB.NET <-> C# Converter
  const [vbCsDir, setVbCsDir] = useState<'vb2cs' | 'cs2vb'>('vb2cs');
  const [vbCsInput, setVbCsInput] = useState(SAMPLE_VB);
  const [aiCodeOutput, setAiCodeOutput] = useState<string | null>(null);
  const [aiStreaming, setAiStreaming] = useState(false);
  const aiReqIdRef = useRef<string | null>(null);

  const offlineCodeOutput = useMemo(() => {
    if (!vbCsInput.trim()) return '';
    return vbCsDir === 'vb2cs'
      ? convertVbToCSharp(vbCsInput)
      : convertCSharpToVb(vbCsInput);
  }, [vbCsDir, vbCsInput]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onAiStreamChunk((chunk) => {
        if (chunk.request_id !== aiReqIdRef.current) return;
        if (chunk.error) {
          pushToast('error', `AI Convert lỗi: ${chunk.error}`);
          setAiStreaming(false);
          aiReqIdRef.current = null;
          return;
        }
        if (chunk.delta) {
          setAiCodeOutput((prev) => (prev ?? '') + chunk.delta);
        }
        if (chunk.done) {
          setAiStreaming(false);
          aiReqIdRef.current = null;
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [pushToast]);

  const handleAiConvert = async () => {
    if (!isTauri()) return;
    if (!aiConfig.model.trim()) {
      pushToast(
        'warn',
        'Chưa cấu hình AI Model. Vui lòng vào Cài đặt -> Cấu hình AI trước.',
      );
      return;
    }
    const reqId = `devkit-vbcs-${Date.now()}`;
    aiReqIdRef.current = reqId;
    setAiCodeOutput('');
    setAiStreaming(true);

    const targetLang = vbCsDir === 'vb2cs' ? 'C#' : 'VB.NET';
    const srcLang = vbCsDir === 'vb2cs' ? 'VB.NET' : 'C#';
    try {
      await tauriApi.aiChatStream(reqId, aiConfig, [
        {
          role: 'system',
          content: `You are an expert .NET engineer. Convert the provided ${srcLang} code to clean, idiomatic ${targetLang}. Output ONLY the converted code without markdown fences or explanations.`,
        },
        { role: 'user', content: vbCsInput },
      ]);
    } catch (err) {
      setAiStreaming(false);
      aiReqIdRef.current = null;
      pushToast('error', String(err));
    }
  };

  const handleCancelAiConvert = async () => {
    if (aiReqIdRef.current && isTauri()) {
      await tauriApi.aiCancelStream(aiReqIdRef.current).catch(() => {});
    }
    aiReqIdRef.current = null;
    setAiStreaming(false);
  };

  // 4. Markdown Live Preview & HTML Export
  const [mdText, setMdText] = useState(SAMPLE_MD);
  const [mdPath, setMdPath] = useState<string | null>(null);
  const mdPreviewRef = useRef<HTMLDivElement | null>(null);

  const handleOpenMd = async () => {
    try {
      const selected = await openDialog({
        multiple: false,
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }],
      });
      if (typeof selected === 'string' && selected) {
        const content = await tauriApi.devkitReadTextFile(selected);
        setMdText(content);
        setMdPath(selected);
      }
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleSaveMd = async () => {
    try {
      const target =
        mdPath ??
        (await saveDialog({
          defaultPath: 'document.md',
          filters: [{ name: 'Markdown', extensions: ['md'] }],
        }));
      if (typeof target === 'string' && target) {
        await tauriApi.devkitWriteTextFile(target, mdText);
        setMdPath(target);
        pushToast('success', `Đã lưu ${target}`);
      }
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleExportHtml = async () => {
    const bodyHtml = mdPreviewRef.current?.innerHTML ?? '';
    const fullHtml = buildStandaloneHtmlDocument('Markdown Export', bodyHtml);
    try {
      const target = await saveDialog({
        defaultPath: 'document.html',
        filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
      });
      if (typeof target === 'string' && target) {
        await tauriApi.devkitWriteTextFile(target, fullHtml);
        pushToast('success', `Đã xuất HTML: ${target}`);
      }
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  // 5. JWT Decoder
  const [jwtInput, setJwtInput] = useState('');
  const jwtDecoded = useMemo(() => decodeJwt(jwtInput), [jwtInput]);

  // 6. Base64 & URL
  const [encKind, setEncKind] = useState<'base64' | 'url'>('base64');
  const [encDir, setEncDir] = useState<'encode' | 'decode'>('encode');
  const [encInput, setEncInput] = useState('Xin chào XExplorer DevKit!');

  const encOutput = useMemo(() => {
    if (!encInput) return { ok: true, value: '', error: '' };
    try {
      if (encKind === 'base64') {
        return {
          ok: true,
          value:
            encDir === 'encode'
              ? encodeBase64Utf8(encInput)
              : decodeBase64Utf8(encInput),
          error: '',
        };
      }
      return {
        ok: true,
        value:
          encDir === 'encode'
            ? encodeURIComponent(encInput)
            : decodeURIComponent(encInput),
        error: '',
      };
    } catch (err) {
      return {
        ok: false,
        value: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [encKind, encDir, encInput]);

  // 7. Regex Tester
  const [regexPattern, setRegexPattern] = useState(
    '(?<user>[a-zA-Z0-9._%+-]+)@(?<domain>[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,})',
  );
  const [regexFlags, setRegexFlags] = useState('gi');
  const [regexText, setRegexText] = useState(
    'Contact dev@xexplorer.io or admin@example.com for support.',
  );

  const regexEvaluation = useMemo(() => {
    if (!regexPattern) {
      return { ok: true, matches: [] as RegExpExecArray[], error: '' };
    }
    try {
      const flags = regexFlags.includes('g') ? regexFlags : `${regexFlags}g`;
      const re = new RegExp(regexPattern, flags);
      const matches: RegExpExecArray[] = [];
      let m: RegExpExecArray | null;
      let guard = 0;
      while ((m = re.exec(regexText)) !== null && guard < 200) {
        matches.push(m);
        if (m[0].length === 0) re.lastIndex += 1;
        guard += 1;
      }
      return { ok: true, matches, error: '' };
    } catch (err) {
      return {
        ok: false,
        matches: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [regexPattern, regexFlags, regexText]);

  // 8. UUID & Hash
  const [uuidCount, setUuidCount] = useState(5);
  const [uuidUpper, setUuidUpper] = useState(false);
  const [uuidNoDash, setUuidNoDash] = useState(false);
  const [uuidList, setUuidList] = useState<string[]>(() =>
    Array.from({ length: 5 }, () => generateUuidV4()),
  );

  const [hashInput, setHashInput] = useState('hello');
  const [hashResult, setHashResult] = useState<HashResult | null>(null);
  const [hashFilePath, setHashFilePath] = useState<string | null>(null);
  const [checksumCompare, setChecksumCompare] = useState('');

  useEffect(() => {
    if (hashFilePath || !isTauri()) return;
    let active = true;
    tauriApi
      .devkitHashText(hashInput)
      .then((res) => {
        if (active) setHashResult(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hashInput, hashFilePath]);

  const regenerateUuids = (
    count = uuidCount,
    upper = uuidUpper,
    noDash = uuidNoDash,
  ) => {
    const items = Array.from({ length: count }, () => {
      let id = generateUuidV4();
      if (noDash) id = id.replace(/-/g, '');
      if (upper) id = id.toUpperCase();
      return id;
    });
    setUuidList(items);
  };

  const handlePickHashFile = async () => {
    try {
      const selected = await openDialog({ multiple: false });
      if (typeof selected === 'string' && selected) {
        setHashFilePath(selected);
        const res = await tauriApi.devkitHashFile(selected);
        setHashResult(res);
      }
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const checksumMatch = useMemo(() => {
    const target = checksumCompare.trim().toLowerCase();
    if (!target || !hashResult) return null;
    return (
      target === hashResult.md5 ||
      target === hashResult.sha1 ||
      target === hashResult.sha256 ||
      target === hashResult.sha512
    );
  }, [checksumCompare, hashResult]);

  const renderedVbCsCode = aiCodeOutput !== null ? aiCodeOutput : offlineCodeOutput;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden">
      {/* Sub-tool Pills */}
      <div className="flex items-center gap-1.5 flex-wrap shrink-0 pb-1 border-b border-[var(--border-subtle)]">
        {UTILITY_PILLS.map((pill) => (
          <button
            key={pill.id}
            type="button"
            onClick={() => setActiveTool(pill.id)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTool === pill.id
                ? 'bg-[var(--accent)] text-white shadow-sm'
                : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {pill.icon}
            {pill.label}
          </button>
        ))}
      </div>

      {/* 1. JSON Formatter */}
      {activeTool === 'json' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setJsonMinify(false);
                  setJsonIndent(2);
                }}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  !jsonMinify && jsonIndent === 2
                    ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                Format (2 spaces)
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonMinify(false);
                  setJsonIndent(4);
                }}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  !jsonMinify && jsonIndent === 4
                    ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                Format (4 spaces)
              </button>
              <button
                type="button"
                onClick={() => setJsonMinify((v) => !v)}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  jsonMinify
                    ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                Minify
              </button>
              <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer ml-2">
                <input
                  type="checkbox"
                  checked={jsonSortKeys}
                  onChange={(e) => setJsonSortKeys(e.target.checked)}
                />
                Sắp xếp Keys A-Z
              </label>
            </div>
            <button
              type="button"
              onClick={() => copyText(jsonResult.output, 'json')}
              className="px-2.5 py-1 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === 'json' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy kết quả
            </button>
          </div>
          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
            <textarea
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              spellCheck={false}
              placeholder="Dán JSON vào đây..."
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none"
            />
            {jsonResult.ok ? (
              <textarea
                readOnly
                value={jsonResult.output}
                spellCheck={false}
                className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] focus:outline-none resize-none"
              />
            ) : (
              <div className="p-4 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-mono">
                Lỗi cú pháp JSON: {jsonResult.error}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. JSON / XML -> C# & VB.NET Model Generator */}
      {activeTool === 'model_gen' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setModelSourceType('json')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    modelSourceType === 'json'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModelSourceType('xml');
                    if (modelInput.trim().startsWith('{')) {
                      setModelInput(
                        '<Invoice id="101">\n  <Customer>Acme</Customer>\n  <Line sku="A1"><Qty>3</Qty></Line>\n  <Line sku="B2"><Qty>5</Qty></Line>\n</Invoice>',
                      );
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    modelSourceType === 'xml'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  XML
                </button>
              </div>

              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setModelLang('csharp')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    modelLang === 'csharp'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  C#
                </button>
                <button
                  type="button"
                  onClick={() => setModelLang('vbnet')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    modelLang === 'vbnet'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  VB.NET
                </button>
              </div>

              <input
                type="text"
                value={modelRootName}
                onChange={(e) => setModelRootName(e.target.value)}
                placeholder="Root Class"
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] font-mono w-32"
              />

              {modelLang === 'csharp' && (
                <label className="inline-flex items-center gap-1 text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={modelUseRecord}
                    onChange={(e) => setModelUseRecord(e.target.checked)}
                  />
                  record
                </label>
              )}
              <label className="inline-flex items-center gap-1 text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={modelUseAttr}
                  onChange={(e) => setModelUseAttr(e.target.checked)}
                />
                {modelSourceType === 'json' ? '[JsonPropertyName]' : '[XmlElement]'}
              </label>
              {modelLang === 'csharp' && (
                <label className="inline-flex items-center gap-1 text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={modelUseNullable}
                    onChange={(e) => setModelUseNullable(e.target.checked)}
                  />
                  Nullable (?)
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={() => copyText(modelOutput.code, 'model')}
              className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === 'model' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy Class
            </button>
          </div>

          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
            <textarea
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              spellCheck={false}
              placeholder={`Dán ${modelSourceType.toUpperCase()} vào đây...`}
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none"
            />
            {modelOutput.ok ? (
              <textarea
                readOnly
                value={modelOutput.code}
                spellCheck={false}
                className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] focus:outline-none resize-none"
              />
            ) : (
              <div className="p-4 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-mono">
                {modelOutput.error}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. VB.NET <-> C# Converter */}
      {activeTool === 'vb_cs' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setVbCsDir('vb2cs');
                    setAiCodeOutput(null);
                  }}
                  className={`px-3 py-1 rounded-md cursor-pointer ${
                    vbCsDir === 'vb2cs'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  VB.NET → C#
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVbCsDir('cs2vb');
                    setAiCodeOutput(null);
                  }}
                  className={`px-3 py-1 rounded-md cursor-pointer ${
                    vbCsDir === 'cs2vb'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  C# → VB.NET
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setVbCsInput(renderedVbCsCode);
                  setVbCsDir((d) => (d === 'vb2cs' ? 'cs2vb' : 'vb2cs'));
                  setAiCodeOutput(null);
                }}
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Đảo chiều
              </button>

              {aiCodeOutput !== null && (
                <button
                  type="button"
                  onClick={() => setAiCodeOutput(null)}
                  className="px-2 py-1 rounded text-[11px] bg-sky-500/15 text-sky-400 cursor-pointer"
                >
                  Dùng lại Offline
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {aiStreaming ? (
                <button
                  type="button"
                  onClick={handleCancelAiConvert}
                  className="px-3 py-1 rounded bg-rose-500 text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Dừng AI
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleAiConvert}
                  className="px-3 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Chuyển đổi nâng cao bằng AI
                </button>
              )}

              <button
                type="button"
                onClick={() => copyText(renderedVbCsCode, 'vbcs')}
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'vbcs' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
            <textarea
              value={vbCsInput}
              onChange={(e) => {
                setVbCsInput(e.target.value);
                if (aiCodeOutput !== null && !aiStreaming) setAiCodeOutput(null);
              }}
              spellCheck={false}
              placeholder={
                vbCsDir === 'vb2cs' ? 'Dán code VB.NET...' : 'Dán code C#...'
              }
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none"
            />
            <textarea
              readOnly
              value={renderedVbCsCode}
              spellCheck={false}
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] focus:outline-none resize-none"
            />
          </div>
        </div>
      )}

      {/* 4. Markdown Live Preview & HTML Export */}
      {activeTool === 'markdown' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleOpenMd}
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Mở .md
              </button>
              <button
                type="button"
                onClick={handleSaveMd}
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Lưu .md
              </button>
              <button
                type="button"
                onClick={() => setMdText(SAMPLE_MD)}
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                Mẫu nhanh
              </button>
              {mdPath && (
                <span className="font-mono text-[11px] text-[var(--text-secondary)] truncate max-w-xs">
                  {mdPath}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  copyText(mdPreviewRef.current?.innerHTML ?? '', 'md_html')
                }
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'md_html' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy HTML
              </button>
              <button
                type="button"
                onClick={handleExportHtml}
                className="px-3 py-1 rounded bg-[var(--accent)] text-white hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Xuất .html
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3 overflow-hidden">
            <textarea
              value={mdText}
              onChange={(e) => setMdText(e.target.value)}
              spellCheck={false}
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none leading-relaxed"
            />
            <div
              ref={mdPreviewRef}
              className="h-full overflow-y-auto p-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] text-sm leading-relaxed space-y-3 [&_h1]:text-xl [&_h1]:font-bold [&_h1]:border-b [&_h1]:border-[var(--border-subtle)] [&_h1]:pb-1 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_pre]:p-3 [&_pre]:rounded-lg [&_pre]:bg-[var(--bg-app)] [&_pre]:overflow-x-auto [&_code]:font-mono [&_code]:text-xs [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-[var(--border-subtle)] [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:bg-[var(--bg-surface)] [&_td]:border [&_td]:border-[var(--border-subtle)] [&_td]:px-2.5 [&_td]:py-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-4 [&_blockquote]:border-[var(--accent)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--text-secondary)]"
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{mdText}</ReactMarkdown>
            </div>
          </div>
        </div>
      )}

      {/* 5. JWT Decoder */}
      {activeTool === 'jwt' && (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
          <textarea
            value={jwtInput}
            onChange={(e) => setJwtInput(e.target.value)}
            rows={3}
            spellCheck={false}
            placeholder="Dán JWT token (eyJhbGciOi...) vào đây..."
            className="w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none shrink-0"
          />

          {!jwtDecoded.valid ? (
            <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)]">
              {jwtDecoded.error}
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs shrink-0">
                {jwtDecoded.isExpired !== undefined && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-semibold ${
                      jwtDecoded.isExpired
                        ? 'bg-rose-500/15 text-rose-400'
                        : 'bg-emerald-500/15 text-emerald-400'
                    }`}
                  >
                    {jwtDecoded.isExpired ? 'Đã hết hạn (Expired)' : 'Còn hạn (Valid)'}
                  </span>
                )}
                {jwtDecoded.issuedAt && (
                  <span className="text-[var(--text-secondary)]">
                    iat: <strong className="text-[var(--text-primary)]">{jwtDecoded.issuedAt}</strong>
                  </span>
                )}
                {jwtDecoded.expiresAt && (
                  <span className="text-[var(--text-secondary)]">
                    exp: <strong className="text-[var(--text-primary)]">{jwtDecoded.expiresAt}</strong>
                  </span>
                )}
              </div>

              <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
                <div className="flex flex-col min-h-0 gap-1">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Header
                  </span>
                  <pre className="flex-1 overflow-auto p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-xs text-[var(--text-primary)]">
                    {JSON.stringify(jwtDecoded.header, null, 2)}
                  </pre>
                </div>
                <div className="flex flex-col min-h-0 gap-1">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    Payload
                  </span>
                  <pre className="flex-1 overflow-auto p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-xs text-[var(--text-primary)]">
                    {JSON.stringify(jwtDecoded.payload, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 6. Base64 & URL */}
      {activeTool === 'base64_url' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0 text-xs">
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setEncKind('base64')}
                  className={`px-3 py-1 rounded-md cursor-pointer ${
                    encKind === 'base64'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Base64 (UTF-8)
                </button>
                <button
                  type="button"
                  onClick={() => setEncKind('url')}
                  className={`px-3 py-1 rounded-md cursor-pointer ${
                    encKind === 'url'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  URL Encode/Decode
                </button>
              </div>
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setEncDir('encode')}
                  className={`px-3 py-1 rounded-md cursor-pointer ${
                    encDir === 'encode'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Encode
                </button>
                <button
                  type="button"
                  onClick={() => setEncDir('decode')}
                  className={`px-3 py-1 rounded-md cursor-pointer ${
                    encDir === 'decode'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Decode
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (encOutput.ok) {
                    setEncInput(encOutput.value);
                    setEncDir((d) => (d === 'encode' ? 'decode' : 'encode'));
                  }
                }}
                className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Đảo
              </button>
            </div>
            <button
              type="button"
              onClick={() => copyText(encOutput.value, 'enc')}
              className="px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === 'enc' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy
            </button>
          </div>
          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3">
            <textarea
              value={encInput}
              onChange={(e) => setEncInput(e.target.value)}
              spellCheck={false}
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none"
            />
            {encOutput.ok ? (
              <textarea
                readOnly
                value={encOutput.value}
                spellCheck={false}
                className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] focus:outline-none resize-none"
              />
            ) : (
              <div className="p-4 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs font-mono">
                Lỗi: {encOutput.error}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 7. Regex Tester */}
      {activeTool === 'regex' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="text"
              value={regexPattern}
              onChange={(e) => setRegexPattern(e.target.value)}
              placeholder="Regex pattern..."
              className="flex-1 px-3 py-1.5 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              value={regexFlags}
              onChange={(e) => setRegexFlags(e.target.value)}
              placeholder="flags (gi)"
              className="w-24 px-2.5 py-1.5 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <span className="text-xs text-[var(--text-secondary)]">
              Khớp: <strong className="text-[var(--accent)]">{regexEvaluation.matches.length}</strong>
            </span>
          </div>

          {!regexEvaluation.ok && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-400 text-xs font-mono shrink-0">
              {regexEvaluation.error}
            </div>
          )}

          <div className="flex-1 min-h-0 grid grid-cols-2 gap-3 overflow-hidden">
            <textarea
              value={regexText}
              onChange={(e) => setRegexText(e.target.value)}
              spellCheck={false}
              placeholder="Chuỗi kiểm tra..."
              className="h-full w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none"
            />
            <div className="h-full overflow-y-auto p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-2 text-xs font-mono">
              {regexEvaluation.matches.length === 0 ? (
                <div className="text-[var(--text-secondary)]">
                  Không có đoạn khớp nào.
                </div>
              ) : (
                regexEvaluation.matches.map((m, idx) => (
                  <div
                    key={`${m.index}-${idx}`}
                    className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--accent)] font-semibold">
                        Match #{idx + 1} (index {m.index})
                      </span>
                      <span className="text-emerald-400">{m[0]}</span>
                    </div>
                    {m.length > 1 && (
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        Groups: {m.slice(1).map((g, gi) => `$${gi + 1}="${g ?? ''}"`).join(' · ')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 8. UUID & Hash */}
      {activeTool === 'uuid_hash' && (
        <div className="flex-1 min-h-0 grid grid-cols-2 gap-4 overflow-hidden">
          {/* Left: UUID v4 */}
          <div className="flex flex-col min-h-0 gap-2.5 p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <span className="font-semibold text-[var(--text-primary)]">
                UUID v4 Generator
              </span>
              <div className="flex items-center gap-2">
                <select
                  value={uuidCount}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    setUuidCount(n);
                    regenerateUuids(n, uuidUpper, uuidNoDash);
                  }}
                  className="px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]"
                >
                  {[1, 5, 10, 25].map((n) => (
                    <option key={n} value={n}>
                      {n} UUID
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uuidUpper}
                    onChange={(e) => {
                      setUuidUpper(e.target.checked);
                      regenerateUuids(uuidCount, e.target.checked, uuidNoDash);
                    }}
                  />
                  HOA
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uuidNoDash}
                    onChange={(e) => {
                      setUuidNoDash(e.target.checked);
                      regenerateUuids(uuidCount, uuidUpper, e.target.checked);
                    }}
                  />
                  Bỏ dấu -
                </label>
                <button
                  type="button"
                  onClick={() => regenerateUuids()}
                  className="px-2.5 py-1 rounded bg-[var(--accent)] text-white cursor-pointer"
                >
                  Sinh mới
                </button>
                <button
                  type="button"
                  onClick={() => copyText(uuidList.join('\n'), 'uuid')}
                  className="px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] cursor-pointer"
                >
                  {copiedKey === 'uuid' ? 'Đã copy' : 'Copy'}
                </button>
              </div>
            </div>
            <textarea
              readOnly
              value={uuidList.join('\n')}
              className="flex-1 min-h-0 w-full p-2.5 font-mono text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] resize-none focus:outline-none"
            />
          </div>

          {/* Right: Text & File Hash */}
          <div className="flex flex-col min-h-0 gap-2.5 p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="font-semibold text-[var(--text-primary)]">
                Hash Calculator (MD5 / SHA-1 / SHA-256 / SHA-512)
              </span>
              <div className="flex items-center gap-1.5">
                {hashFilePath && (
                  <button
                    type="button"
                    onClick={() => setHashFilePath(null)}
                    className="px-2 py-1 rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    Nhập Text
                  </button>
                )}
                <button
                  type="button"
                  onClick={handlePickHashFile}
                  className="px-2.5 py-1 rounded bg-[var(--accent)] text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Chọn File...
                </button>
              </div>
            </div>

            {hashFilePath ? (
              <div className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-mono text-[var(--text-primary)] truncate shrink-0">
                File: {hashFilePath} ({hashResult?.byte_length ?? 0} bytes)
              </div>
            ) : (
              <textarea
                value={hashInput}
                onChange={(e) => setHashInput(e.target.value)}
                rows={3}
                spellCheck={false}
                placeholder="Nhập chuỗi cần băm..."
                className="w-full p-2.5 font-mono text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] resize-none focus:outline-none shrink-0"
              />
            )}

            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 text-xs">
              {(
                [
                  ['MD5', hashResult?.md5 ?? ''],
                  ['SHA-1', hashResult?.sha1 ?? ''],
                  ['SHA-256', hashResult?.sha256 ?? ''],
                  ['SHA-512', hashResult?.sha512 ?? ''],
                ] as const
              ).map(([label, val]) => (
                <div
                  key={label}
                  className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-semibold text-[var(--text-secondary)]">
                      {label}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(val, label)}
                      className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      {copiedKey === label ? 'Đã copy' : 'Copy'}
                    </button>
                  </div>
                  <div className="font-mono text-[11px] break-all text-[var(--text-primary)]">
                    {val}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0 text-xs">
              <input
                type="text"
                value={checksumCompare}
                onChange={(e) => setChecksumCompare(e.target.value)}
                placeholder="Dán checksum để đối chiếu..."
                className="flex-1 px-2.5 py-1.5 font-mono rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none"
              />
              {checksumMatch !== null && (
                <span
                  className={`px-2.5 py-1 rounded font-semibold ${
                    checksumMatch
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-rose-500/15 text-rose-400'
                  }`}
                >
                  {checksumMatch ? 'Khớp (Match)' : 'Không khớp'}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
