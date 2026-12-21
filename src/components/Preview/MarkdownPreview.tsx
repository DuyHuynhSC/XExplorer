import React, { useMemo, useState } from 'react';
import hljs from 'highlight.js';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Info,
  Lightbulb,
  OctagonAlert,
} from 'lucide-react';
import { isTauri, tauriApi, toAssetUrl } from '../../services/tauriApi';
import { getParentPath } from '../../utils/format';

interface MarkdownPreviewProps {
  content: string;
  filePath: string;
  onLinkClick?: (href: string) => void;
}

type AlertType = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';

const ALERT_META: Record<
  AlertType,
  { label: string; color: string; bg: string; icon: React.ReactNode }
> = {
  NOTE: {
    label: 'Note',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.10)',
    icon: <Info className="w-3.5 h-3.5 shrink-0" />,
  },
  TIP: {
    label: 'Tip',
    color: '#22C55E',
    bg: 'rgba(34, 197, 94, 0.10)',
    icon: <Lightbulb className="w-3.5 h-3.5 shrink-0" />,
  },
  IMPORTANT: {
    label: 'Important',
    color: '#A855F7',
    bg: 'rgba(168, 85, 247, 0.10)',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" />,
  },
  WARNING: {
    label: 'Warning',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.10)',
    icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
  },
  CAUTION: {
    label: 'Caution',
    color: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.10)',
    icon: <OctagonAlert className="w-3.5 h-3.5 shrink-0" />,
  },
};

function resolveLocalImageSrc(src: string, markdownFilePath: string): string {
  if (/^(https?:|data:|asset:|blob:)/i.test(src)) {
    return src;
  }
  const baseDir = getParentPath(markdownFilePath);
  if (!baseDir) return toAssetUrl(src);

  // If already Windows absolute path (e.g. C:\...)
  if (/^[a-zA-Z]:[\\/]/.test(src)) {
    return toAssetUrl(src.replace(/\//g, '\\'));
  }

  const baseParts = baseDir.replace(/\//g, '\\').replace(/\\+$/, '').split('\\');
  const relParts = src.replace(/\//g, '\\').split('\\');

  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (baseParts.length > 1) baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return toAssetUrl(baseParts.join('\\'));
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function stripAlertTag(children: React.ReactNode): {
  alertType: AlertType | null;
  cleaned: React.ReactNode;
} {
  const arr = React.Children.toArray(children);
  for (let i = 0; i < arr.length; i++) {
    const child = arr[i];
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      const txt = extractText(child).trim();
      const match = txt.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
      if (match) {
        const alertType = match[1].toUpperCase() as AlertType;
        const innerArr = React.Children.toArray(child.props.children);
        const firstInner = innerArr[0];
        if (typeof firstInner === 'string') {
          innerArr[0] = firstInner.replace(
            /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i,
            '',
          );
        }
        const remainingText = extractText(innerArr).trim();
        const nextArr = [...arr];
        if (remainingText) {
          nextArr[i] = React.cloneElement(child, { children: innerArr });
        } else {
          nextArr.splice(i, 1);
        }
        return { alertType, cleaned: nextArr };
      }
    }
  }
  return { alertType: null, cleaned: children };
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const highlighted = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language }).value;
      }
      return hljs.highlightAuto(code).value;
    } catch {
      return '';
    }
  }, [code, language]);

  const handleCopy = () => {
    navigator.clipboard.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-2.5 rounded-lg border border-[var(--border-subtle)] overflow-hidden bg-[var(--bg-app)]">
      <div
        className="flex items-center justify-between px-3 py-1 border-b text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)]"
        style={{
          backgroundColor: 'var(--bg-muted)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <span className="uppercase tracking-wider">{language || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          title="Sao chép code"
          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[var(--accent-cta)]" />
              <span className="text-[var(--accent-cta)]">Đã chép</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[0.75rem] font-mono-tabular leading-relaxed m-0">
        {highlighted ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  );
};

export const MarkdownPreview: React.FC<MarkdownPreviewProps> = ({
  content,
  filePath,
  onLinkClick,
}) => {
  return (
    <article className="md-preview select-text break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className, children, ...props }) {
            const match = /language-([\w-]+)/.exec(className || '');
            const raw = String(children).replace(/\n$/, '');
            const isBlock = Boolean(match) || raw.includes('\n');

            if (isBlock) {
              return <CodeBlock language={match?.[1] || ''} code={raw} />;
            }

            return (
              <code className="md-inline-code" {...props}>
                {children}
              </code>
            );
          },
          blockquote({ children }) {
            const { alertType, cleaned } = stripAlertTag(children);
            if (alertType) {
              const meta = ALERT_META[alertType];
              return (
                <div
                  className="my-2.5 rounded-r-md border-l-3 px-3 py-2 text-[0.8125rem]"
                  style={{
                    borderLeftColor: meta.color,
                    backgroundColor: meta.bg,
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 font-semibold text-[0.75rem] uppercase tracking-wide mb-1"
                    style={{ color: meta.color }}
                  >
                    {meta.icon}
                    <span>{meta.label}</span>
                  </div>
                  <div className="md-alert-body">{cleaned}</div>
                </div>
              );
            }
            return <blockquote>{children}</blockquote>;
          },
          table({ children }) {
            return (
              <div className="md-table-wrap">
                <table>{children}</table>
              </div>
            );
          },
          img({ src, alt }) {
            const resolved = src ? resolveLocalImageSrc(src, filePath) : '';
            return <img src={resolved} alt={alt || ''} loading="lazy" />;
          },
          a({ href, children }) {
            return (
              <a
                href={href}
                title={href}
                onClick={(e) => {
                  e.preventDefault();
                  if (!href) return;
                  onLinkClick?.(href);
                  if (isTauri() && /^(https?:|mailto:)/i.test(href)) {
                    tauriApi.openPath(href).catch(() => {});
                  } else {
                    window.open(href, '_blank', 'noopener,noreferrer');
                  }
                }}
              >
                {children}
              </a>
            );
          },
          input({ type, checked }) {
            if (type === 'checkbox') {
              return (
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  readOnly
                  className="mr-1.5 align-middle accent-[var(--accent)]"
                />
              );
            }
            return null;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </article>
  );
};
