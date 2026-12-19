import React from 'react';
import type { FileEntry } from '../../types/explorer';
import { getFileCategory } from '../../utils/format';

export type WinFolderVariant = 'default' | 'amber' | 'violet' | 'muted';

const FOLDER_PALETTES: Record<
  WinFolderVariant,
  { back: string; front: string; highlight: string; edge: string }
> = {
  default: {
    back: '#D4920A',
    front: '#F8C63D',
    highlight: '#FFE082',
    edge: '#B87A04',
  },
  amber: {
    back: '#C27803',
    front: '#F59E0B',
    highlight: '#FCD34D',
    edge: '#92400E',
  },
  violet: {
    back: '#6D28D9',
    front: '#8B5CF6',
    highlight: '#C4B5FD',
    edge: '#5B21B6',
  },
  muted: {
    back: '#64748B',
    front: '#94A3B8',
    highlight: '#CBD5E1',
    edge: '#475569',
  },
};

export const WinFolderIcon: React.FC<{
  className?: string;
  variant?: WinFolderVariant;
}> = ({ className = 'w-4 h-4', variant = 'default' }) => {
  const p = FOLDER_PALETTES[variant];
  return (
    <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
      {/* Back tab */}
      <path
        d="M2.5 5.5A1.8 1.8 0 0 1 4.3 3.7h4.6c.6 0 1.1.3 1.4.8l1.1 1.5h8.3A1.8 1.8 0 0 1 21.5 7.8v2.4H2.5V5.5Z"
        fill={p.back}
      />
      {/* Paper sheet peek */}
      <rect x="4.5" y="6.8" width="15" height="2" rx="0.6" fill="#FFFDF5" opacity="0.9" />
      {/* Front flap */}
      <path
        d="M2.5 8.5h19v9.7a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8.5Z"
        fill={p.front}
        stroke={p.edge}
        strokeWidth="0.6"
      />
      {/* Top highlight */}
      <path d="M3 8.8h18v1H3z" fill={p.highlight} opacity="0.65" />
    </svg>
  );
};

export const WinDriveIcon: React.FC<{
  mountPoint: string;
  kind: string;
  className?: string;
}> = ({ mountPoint, kind, className = 'w-4 h-4' }) => {
  const lowerKind = kind.toLowerCase();
  const isSystemC = mountPoint.trim().toUpperCase().startsWith('C:');
  const isNetwork = lowerKind.includes('network') || mountPoint.startsWith('\\\\');
  const isRemovable = lowerKind.includes('removable') || lowerKind.includes('usb');

  return (
    <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
      {/* Drive top & body (Windows 11 silver 3D drive) */}
      <path
        d="M4.5 7.5 7.2 5h9.6l2.7 2.5v6.2H4.5V7.5Z"
        fill="#E2E8F0"
        stroke="#64748B"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <rect
        x="3.5"
        y="12.5"
        width="17"
        height="5.2"
        rx="1.2"
        fill="#CBD5E1"
        stroke="#475569"
        strokeWidth="0.9"
      />
      {/* Front bay slot & LED */}
      <rect x="5.5" y="14.5" width="9" height="1.3" rx="0.6" fill="#475569" />
      <circle cx="17.5" cy="15.1" r="1" fill={isRemovable ? '#38BDF8' : '#22C55E'} />

      {/* C:\ Windows 4-pane badge */}
      {isSystemC && (
        <g transform="translate(1.5, 2)">
          <rect x="0" y="0" width="9.5" height="9.5" rx="1.5" fill="#0F172A" opacity="0.25" />
          <rect x="0.5" y="0.5" width="3.8" height="3.8" rx="0.4" fill="#0078D4" />
          <rect x="5" y="0.5" width="3.8" height="3.8" rx="0.4" fill="#0078D4" />
          <rect x="0.5" y="5" width="3.8" height="3.8" rx="0.4" fill="#0078D4" />
          <rect x="5" y="5" width="3.8" height="3.8" rx="0.4" fill="#0078D4" />
        </g>
      )}

      {/* Network drive pipe */}
      {isNetwork && (
        <g>
          <path d="M12 17.7v2.3M4 20h16" stroke="#16A34A" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="9.5" y="19" width="5" height="2" rx="0.6" fill="#22C55E" />
        </g>
      )}
    </svg>
  );
};

export const WinQuickAccessIcon: React.FC<{
  icon: string;
  className?: string;
}> = ({ icon, className = 'w-4 h-4' }) => {
  switch (icon) {
    case 'home':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <path
            d="M3.5 11.2 12 3.8l8.5 7.4v8.3a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-8.3Z"
            fill="#EFF6FF"
            stroke="#2563EB"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M2.5 11.5 12 3.2l9.5 8.3"
            fill="none"
            stroke="#0078D4"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="9.5" y="13.5" width="5" height="7.5" rx="0.8" fill="#F59E0B" />
        </svg>
      );
    case 'monitor':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <rect
            x="2.5"
            y="3.5"
            width="19"
            height="13.5"
            rx="1.8"
            fill="#0EA5E9"
            stroke="#0369A1"
            strokeWidth="1.2"
          />
          <path
            d="M4 13.5c3.5-3.8 7-3.8 10.5-.5 2-1.8 4-2 5.5-1v3.5H4v-2Z"
            fill="#38BDF8"
          />
          <path d="M9.5 17h5l1 3h-7l1-3Z" fill="#94A3B8" />
          <path d="M7.5 20.3h9" stroke="#64748B" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'download':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <path
            d="M12 3v11.5m0 0-4.5-4.5M12 14.5l4.5-4.5"
            fill="none"
            stroke="#0284C7"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M4 17.5v1.8A1.7 1.7 0 0 0 5.7 21h12.6a1.7 1.7 0 0 0 1.7-1.7v-1.8"
            fill="none"
            stroke="#0EA5E9"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'file-text':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <path
            d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
            fill="#EFF6FF"
            stroke="#2563EB"
            strokeWidth="1.2"
          />
          <path d="M14.5 2.5V7H19" fill="#BFDBFE" stroke="#2563EB" strokeWidth="1.1" strokeLinejoin="round" />
          <path
            d="M7.5 11h9M7.5 14.5h9M7.5 18h6"
            stroke="#3B82F6"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'image':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <rect
            x="2.8"
            y="4"
            width="18.4"
            height="16"
            rx="2"
            fill="#E0F2FE"
            stroke="#0284C7"
            strokeWidth="1.2"
          />
          <circle cx="8" cy="9" r="2" fill="#F59E0B" />
          <path d="M3.5 18 9.2 12l4 4 2.8-2.8 4.5 4.8H3.5Z" fill="#0EA5E9" />
        </svg>
      );
    case 'video':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <rect
            x="2.5"
            y="4.5"
            width="19"
            height="15"
            rx="2.2"
            fill="#EDE9FE"
            stroke="#7C3AED"
            strokeWidth="1.2"
          />
          <path d="M10 8.5v7l6-3.5-6-3.5Z" fill="#7C3AED" />
        </svg>
      );
    case 'music':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <circle cx="8" cy="17.5" r="2.8" fill="#EC4899" />
          <circle cx="17" cy="15.5" r="2.8" fill="#EC4899" />
          <path
            d="M10.5 17.5V6.2l9-2v11.3"
            fill="none"
            stroke="#DB2777"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M10.5 8.5l9-2" stroke="#F472B6" strokeWidth="1.8" />
        </svg>
      );
    default:
      return <WinFolderIcon className={className} />;
  }
};

const EXCEL_EXTS = new Set(['xls', 'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'ods', 'csv', 'tsv']);
const WORD_EXTS = new Set(['doc', 'docx', 'docm', 'dotx', 'dotm', 'rtf', 'odt']);
const PPT_EXTS = new Set(['ppt', 'pptx', 'pptm', 'ppsx', 'potx', 'odp']);
const CONFIG_EXTS = new Set(['ini', 'cfg', 'conf', 'dll', 'sys', 'reg', 'env']);
const SHELL_EXTS = new Set(['bat', 'cmd', 'ps1', 'sh']);
const APP_EXTS = new Set(['exe', 'msi', 'appx', 'msix']);

function OfficeOrPdfIcon({
  kind,
  className,
}: {
  kind: 'excel' | 'word' | 'powerpoint' | 'pdf';
  className: string;
}) {
  if (kind === 'excel') {
    return (
      <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
        <path
          d="M7 2.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5Z"
          fill="#E8F5EE"
          stroke="#1D6F42"
          strokeWidth="1.2"
        />
        <path d="M16 2.5v4h4" fill="none" stroke="#1D6F42" strokeWidth="1.2" strokeLinejoin="round" />
        <path
          d="M12.5 9.5h5.5M12.5 13h5.5M12.5 16.5h5.5M15.2 9.5v7"
          stroke="#86C7A3"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
        <rect x="2.5" y="7" width="11" height="11" rx="2" fill="#1D6F42" />
        <path
          d="M5.6 9.8 10.4 15.2M10.4 9.8 5.6 15.2"
          stroke="#FFFFFF"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (kind === 'word') {
    return (
      <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
        <path
          d="M7 2.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5Z"
          fill="#EAF2FF"
          stroke="#185ABD"
          strokeWidth="1.2"
        />
        <path d="M16 2.5v4h4" fill="none" stroke="#185ABD" strokeWidth="1.2" strokeLinejoin="round" />
        <path
          d="M12.5 9.5h5.5M12.5 12.5h5.5M12.5 15.5h5.5"
          stroke="#8BB4F0"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <rect x="2.5" y="7" width="11" height="11" rx="2" fill="#185ABD" />
        <path
          d="M4.7 9.8 6.2 15.2 8 11.2 9.8 15.2 11.3 9.8"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (kind === 'powerpoint') {
    return (
      <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
        <path
          d="M7 2.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5Z"
          fill="#FFF0EB"
          stroke="#D24726"
          strokeWidth="1.2"
        />
        <path d="M16 2.5v4h4" fill="none" stroke="#D24726" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M13 10.5h5v5h-5z" fill="#F4A592" />
        <rect x="2.5" y="7" width="11" height="11" rx="2" fill="#D24726" />
        <path
          d="M6.2 15.2V9.8h2.2a1.7 1.7 0 0 1 0 3.4H6.2"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
      <path
        d="M6 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5Z"
        fill="#FEECEC"
        stroke="#DC2626"
        strokeWidth="1.2"
      />
      <path d="M15 2.5V7h4.5" fill="none" stroke="#DC2626" strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="3" y="11" width="14" height="7" rx="1.6" fill="#DC2626" />
      <path
        d="M5.4 16V13h1.2a1 1 0 0 1 0 2H5.4M8.8 16v-3h1.1a1.5 1.5 0 0 1 0 3H8.8M12.8 16v-3h1.9M12.8 14.5h1.5"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function renderWindowsFileIcon(entry: FileEntry, sizeClass = 'w-4 h-4') {
  if (entry.is_dir) {
    return <WinFolderIcon className={sizeClass} />;
  }

  const ext = entry.extension.toLowerCase();

  if (EXCEL_EXTS.has(ext)) return <OfficeOrPdfIcon kind="excel" className={sizeClass} />;
  if (WORD_EXTS.has(ext)) return <OfficeOrPdfIcon kind="word" className={sizeClass} />;
  if (PPT_EXTS.has(ext)) return <OfficeOrPdfIcon kind="powerpoint" className={sizeClass} />;
  if (ext === 'pdf') return <OfficeOrPdfIcon kind="pdf" className={sizeClass} />;

  // Windows Explorer zippered folder icon
  const cat = getFileCategory(entry.extension, false);
  if (cat === 'archive') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M2.5 5.5A1.8 1.8 0 0 1 4.3 3.7h4.6c.6 0 1.1.3 1.4.8l1.1 1.5h8.3A1.8 1.8 0 0 1 21.5 7.8v2.4H2.5V5.5Z"
          fill="#CA8A04"
        />
        <path
          d="M2.5 8.5h19v9.7a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8.5Z"
          fill="#FACC15"
          stroke="#A16207"
          strokeWidth="0.7"
        />
        {/* Metallic zipper track */}
        <rect x="10.8" y="8.5" width="2.4" height="11.5" fill="#475569" />
        <path
          d="M11 10h2M11 12.2h2M11 14.4h2M11 16.6h2"
          stroke="#F8FAFC"
          strokeWidth="1"
        />
        <rect x="10.3" y="9.2" width="3.4" height="2.4" rx="0.6" fill="#CBD5E1" stroke="#334155" strokeWidth="0.6" />
      </svg>
    );
  }

  // Classic Windows application window (.exe, .msi)
  if (APP_EXTS.has(ext)) {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <rect
          x="2.5"
          y="4"
          width="19"
          height="16"
          rx="1.8"
          fill="#F8FAFC"
          stroke="#475569"
          strokeWidth="1.2"
        />
        <path d="M2.5 5.8A1.8 1.8 0 0 1 4.3 4h15.4a1.8 1.8 0 0 1 1.8 1.8V8.5h-19V5.8Z" fill="#0078D4" />
        <circle cx="18.2" cy="6.2" r="0.8" fill="#FFFFFF" />
        <rect x="5.5" y="11" width="5.5" height="5.5" rx="0.8" fill="#38BDF8" />
        <path d="M13 12h5.5M13 15h4" stroke="#64748B" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  // Windows Terminal / Script (.bat, .ps1, .sh)
  if (SHELL_EXTS.has(ext)) {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <rect
          x="2.5"
          y="4"
          width="19"
          height="16"
          rx="1.8"
          fill="#0F172A"
          stroke="#475569"
          strokeWidth="1.2"
        />
        <path d="M2.5 5.8A1.8 1.8 0 0 1 4.3 4h15.4a1.8 1.8 0 0 1 1.8 1.8V8h-19V5.8Z" fill="#334155" />
        <path
          d="M6.5 11.2 9.5 13.5 6.5 15.8M11.5 15.8h4.5"
          fill="none"
          stroke="#38BDF8"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Config / DLL / System gear document
  if (CONFIG_EXTS.has(ext)) {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="#F8FAFC"
          stroke="#64748B"
          strokeWidth="1.2"
        />
        <path d="M14.5 2.5V7H19" fill="#CBD5E1" stroke="#64748B" strokeWidth="1" strokeLinejoin="round" />
        <circle cx="11.5" cy="14" r="3" fill="none" stroke="#475569" strokeWidth="1.8" strokeDasharray="2 1.2" />
        <circle cx="11.5" cy="14" r="1.2" fill="#0284C7" />
      </svg>
    );
  }

  // Windows Photos-style image icon
  if (cat === 'image') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <rect
          x="2.8"
          y="4"
          width="18.4"
          height="16"
          rx="2"
          fill="#E0F2FE"
          stroke="#0284C7"
          strokeWidth="1.2"
        />
        <circle cx="8" cy="9" r="2" fill="#F59E0B" />
        <path d="M3.5 18 9.2 12l4 4 2.8-2.8 4.5 4.8H3.5Z" fill="#0EA5E9" />
      </svg>
    );
  }

  // Windows Media video icon
  if (cat === 'video') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <rect
          x="2.5"
          y="4.5"
          width="19"
          height="15"
          rx="2"
          fill="#1E1B4B"
          stroke="#7C3AED"
          strokeWidth="1.2"
        />
        <path d="M10 8.5v7l6-3.5-6-3.5Z" fill="#A78BFA" />
      </svg>
    );
  }

  // Windows Audio file
  if (cat === 'audio') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="#FDF2F8"
          stroke="#DB2777"
          strokeWidth="1.2"
        />
        <path d="M14.5 2.5V7H19" fill="#FBCFE8" stroke="#DB2777" strokeWidth="1" />
        <circle cx="9.8" cy="16.5" r="1.9" fill="#DB2777" />
        <path d="M11.5 16.5V10.5l4-1v2.2l-4 1" fill="none" stroke="#DB2777" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  // Code files
  if (cat === 'code') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="#F8FAFC"
          stroke="#0284C7"
          strokeWidth="1.2"
        />
        <path d="M14.5 2.5V7H19" fill="#BAE6FD" stroke="#0284C7" strokeWidth="1" />
        <path
          d="M9.5 11.5 7 14l2.5 2.5M13.5 11.5 16 14l-2.5 2.5"
          fill="none"
          stroke="#0369A1"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Text / Log / Markdown (Notepad style)
  if (cat === 'document' || ext === 'txt' || ext === 'log') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="#FFFFFF"
          stroke="#64748B"
          strokeWidth="1.2"
        />
        <path d="M14.5 2.5V7H19" fill="#E2E8F0" stroke="#64748B" strokeWidth="1" />
        <path d="M7 10.5h9M7 13.5h9M7 16.5h6" stroke="#38BDF8" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  // Shortcut (.lnk)
  if (ext === 'lnk') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="#F8FAFC"
          stroke="#64748B"
          strokeWidth="1.2"
        />
        <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.2" fill="#FFFFFF" stroke="#64748B" strokeWidth="0.9" />
        <path
          d="M5 18.8c0-2 1.2-3 3.2-3m0 0-1.3-1.2m1.3 1.2-1.3 1.2"
          fill="none"
          stroke="#0078D4"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Default Windows blank sheet icon
  return (
    <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
      <path
        d="M5.5 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 20V4a1.5 1.5 0 0 1 1.5-1.5Z"
        fill="#F8FAFC"
        stroke="#64748B"
        strokeWidth="1.2"
      />
      <path d="M14.5 2.5V7H19" fill="#CBD5E1" stroke="#64748B" strokeWidth="1" strokeLinejoin="round" />
    </svg>
  );
}
