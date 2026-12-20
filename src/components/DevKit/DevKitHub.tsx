import React from 'react';
import {
  FileCode,
  Globe,
  Network,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { DevKitTabId } from '../../types/explorer';
import { DevUtilitiesTab } from './DevUtilitiesTab';
import { EnvPathTab } from './EnvPathTab';
import { HostsEditorTab } from './HostsEditorTab';
import { PortMonitorTab } from './PortMonitorTab';

interface DevKitHubProps {
  embedded?: boolean;
}

const TABS: Array<{
  id: DevKitTabId;
  label: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'env',
    label: 'Env & PATH',
    icon: <Terminal className="w-3.5 h-3.5" />,
  },
  {
    id: 'ports',
    label: 'Port Monitor',
    icon: <Network className="w-3.5 h-3.5" />,
  },
  {
    id: 'hosts',
    label: 'Hosts Editor',
    icon: <Globe className="w-3.5 h-3.5" />,
  },
  {
    id: 'utils',
    label: 'Tiện ích Dev',
    icon: <Wrench className="w-3.5 h-3.5" />,
  },
];

export const DevKitHub: React.FC<DevKitHubProps> = ({ embedded = false }) => {
  const devKitOpen = useExplorerStore((s) => s.devKitOpen);
  const closeDevKit = useExplorerStore((s) => s.closeDevKit);
  const activeTab = useExplorerStore((s) => s.devKitActiveTab);
  const setActiveTab = useExplorerStore((s) => s.setDevKitActiveTab);

  if (!embedded && !devKitOpen) return null;

  const content = (
    <div
      className={
        embedded
          ? 'flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden'
          : 'w-[1200px] max-w-[96vw] h-[86vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] shadow-2xl overflow-hidden'
      }
    >
      {/* Header + 4 Horizontal Tabs */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
            <FileCode className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-[var(--text-primary)] leading-tight">
              DevKit Hub
            </h1>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Biến môi trường · Port Killer · Hosts · JSON/XML/C#/VB.NET/Markdown
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? 'bg-[var(--accent)] text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {!embedded && (
            <button
              type="button"
              onClick={closeDevKit}
              aria-label="Đóng DevKit"
              className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Tab Body (keep-alive so inputs don't reset when switching tabs) */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div
          className={
            activeTab === 'env'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <EnvPathTab />
        </div>
        <div
          className={
            activeTab === 'ports'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <PortMonitorTab />
        </div>
        <div
          className={
            activeTab === 'hosts'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <HostsEditorTab />
        </div>
        <div
          className={
            activeTab === 'utils'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <DevUtilitiesTab />
        </div>
      </div>
    </div>
  );

  if (embedded) return content;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs">
      {content}
    </div>
  );
};
