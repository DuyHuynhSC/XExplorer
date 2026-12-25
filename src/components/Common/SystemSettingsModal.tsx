import React, { useCallback, useEffect, useState } from 'react';
import {
  DownloadCloud,
  Eye,
  EyeOff,
  Grid3x3,
  Keyboard,
  Loader2,
  Minus,
  MousePointerClick,
  PackageX,
  PieChart,
  Plus,
  Power,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Terminal,
  Type,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { SystemSettingsTab, WindowsIntegrationStatus } from '../../types/explorer';
import { AiSettingsModal } from '../AI/AiSettingsModal';
import { DiskAnalyzerModal } from '../DiskAnalyzer/DiskAnalyzerModal';
import { AppUninstallerModal } from '../Uninstaller/AppUninstallerModal';
import { SystemUpdaterModal } from '../Updater/SystemUpdaterModal';

const HOTKEY_PRESETS = ['Ctrl+Alt+E', 'Alt+Space', 'Ctrl+Shift+E', 'Ctrl+Alt+X'];

export const SystemSettingsModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const {
    systemSettingsOpen,
    closeSystemSettings,
    systemSettingsActiveTab: activeTab,
    setSystemSettingsActiveTab: setActiveTab,
    pushToast,
    showHiddenFiles,
    toggleShowHiddenFiles,
    showGridLines,
    toggleGridLines,
    fontScale,
    adjustFontScale,
    resetFontScale,
  } = useExplorerStore();

  const [visitedTabs, setVisitedTabs] = useState<SystemSettingsTab[]>([
    'display_ai',
  ]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<WindowsIntegrationStatus | null>(null);
  const [hotkeyInput, setHotkeyInput] = useState('Ctrl+Alt+E');

  const refreshStatus = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      const res = await tauriApi.getWindowsIntegrationStatus();
      setStatus(res);
      setHotkeyInput(res.global_hotkey || 'Ctrl+Alt+E');
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    setVisitedTabs((prev) =>
      prev.includes(activeTab) ? prev : [...prev, activeTab],
    );
  }, [activeTab]);

  useEffect(() => {
    if (systemSettingsOpen) {
      refreshStatus();
    }
  }, [systemSettingsOpen, refreshStatus]);

  useEffect(() => {
    if (embedded || !systemSettingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeSystemSettings();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [embedded, systemSettingsOpen, closeSystemSettings]);

  if (!embedded && !systemSettingsOpen) return null;

  const handleToggleAutostart = async () => {
    if (!status || busy || !isTauri()) return;
    setBusy(true);
    try {
      const next = await tauriApi.setWindowsAutostart(!status.autostart_enabled);
      setStatus((s) => (s ? { ...s, autostart_enabled: next } : s));
      pushToast(
        'success',
        next ? 'Đã bật khởi động cùng Windows' : 'Đã tắt khởi động cùng Windows',
      );
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleContextMenu = async () => {
    if (!status || busy || !isTauri()) return;
    setBusy(true);
    try {
      const next = await tauriApi.setExplorerContextMenu(
        !status.explorer_context_menu_enabled,
      );
      setStatus((s) => (s ? { ...s, explorer_context_menu_enabled: next } : s));
      pushToast(
        'success',
        next
          ? 'Đã thêm "Mở bằng XExplorer" vào menu chuột phải Windows Explorer'
          : 'Đã gỡ "Mở bằng XExplorer" khỏi menu chuột phải Windows Explorer',
      );
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyHotkey = async (enabled: boolean, shortcut: string) => {
    if (busy || !isTauri()) return;
    setBusy(true);
    try {
      const updated = await tauriApi.setGlobalHotkey(enabled, shortcut);
      setStatus(updated);
      setHotkeyInput(updated.global_hotkey);
      pushToast(
        'success',
        updated.global_hotkey_enabled
          ? `Đã bật phím tắt toàn cục: ${updated.global_hotkey}`
          : 'Đã tắt phím tắt toàn cục',
      );
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusy(false);
    }
  };

  const scalePercent = Math.round(fontScale * 100);

  return (
    <div
      className={
        embedded
          ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4'
      }
      onClick={(e) => {
        if (!embedded && e.target === e.currentTarget) closeSystemSettings();
      }}
    >
      <div
        className={
          embedded
            ? 'h-full w-full flex flex-col overflow-hidden'
            : 'w-[92vw] max-w-xl rounded-xl border shadow-2xl flex flex-col overflow-hidden'
        }
        style={
          embedded
            ? undefined
            : {
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }
        }
      >
        {/* Header */}
        <div
          className="shrink-0 px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Cài đặt XExplorer &amp; Hệ thống
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Hiển thị, AI, tích hợp Windows, Phân tích Ổ đĩa, Cập nhật &amp; Gỡ App
              </p>
            </div>
          </div>
          {!embedded && (
            <button
              type="button"
              onClick={closeSystemSettings}
              title="Đóng (Esc)"
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Tab Switcher */}
        <div className="shrink-0 flex items-center gap-1 px-4 pt-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('display_ai')}
            className={`shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'display_ai'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Hiển thị &amp; AI</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('windows')}
            className={`shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'windows'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Tích hợp Windows</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('disk_analyzer')}
            className={`shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'disk_analyzer'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <PieChart className="w-3.5 h-3.5 text-emerald-400" />
            <span>Phân tích Dung lượng</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('updater')}
            className={`shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'updater'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <DownloadCloud className="w-3.5 h-3.5 text-violet-400" />
            <span>Cập nhật App</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('uninstaller')}
            className={`shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'uninstaller'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <PackageX className="w-3.5 h-3.5 text-rose-400" />
            <span>Gỡ Cài đặt</span>
          </button>
        </div>

        {/* Body */}
        {(activeTab === 'display_ai' || activeTab === 'windows') && (
        <div
          className={
            embedded
              ? 'flex-1 min-h-0 overflow-y-auto p-6 text-xs'
              : 'p-4 space-y-3 text-xs overflow-y-auto max-h-[70vh]'
          }
        >
          <div className={embedded ? 'max-w-3xl mx-auto space-y-3' : 'space-y-3'}>
          {activeTab === 'display_ai' && (
            <>
              {/* Hidden Files */}
              <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {showHiddenFiles ? (
                    <Eye className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                  ) : (
                    <EyeOff className="w-4 h-4 text-[var(--text-secondary)] shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      Hiện file &amp; thư mục ẩn
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Hiển thị các mục có thuộc tính Hidden trong danh sách file (Phím tắt: Ctrl+H)
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleShowHiddenFiles}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
                    showHiddenFiles
                      ? 'bg-[var(--accent-cta)] text-slate-950'
                      : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                  }`}
                >
                  {showHiddenFiles ? 'Đang bật' : 'Đang tắt'}
                </button>
              </div>

              {/* Gridlines */}
              <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Grid3x3
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      showGridLines ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                    }`}
                  />
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      Đường lưới (Gridlines)
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Hiển thị đường kẻ phân cách hàng và cột trong bảng danh sách tệp
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleGridLines}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
                    showGridLines
                      ? 'bg-[var(--accent-cta)] text-slate-950'
                      : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                  }`}
                >
                  {showGridLines ? 'Đang bật' : 'Đang tắt'}
                </button>
              </div>

              {/* Font Scale */}
              <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Type className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      Cỡ chữ giao diện (Font Scale)
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Phóng to hoặc thu nhỏ toàn bộ giao diện (Ctrl + Cuộn chuột / Ctrl+0)
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => adjustFontScale(-0.05)}
                    title="Thu nhỏ (-5%)"
                    className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-12 text-center font-mono-tabular font-semibold text-[var(--text-primary)]">
                    {scalePercent}%
                  </span>
                  <button
                    type="button"
                    onClick={() => adjustFontScale(0.05)}
                    title="Phóng to (+5%)"
                    className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  {scalePercent !== 100 && (
                    <button
                      type="button"
                      onClick={resetFontScale}
                      title="Đặt lại 100%"
                      className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--accent)] cursor-pointer ml-0.5"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* AI Config (Embedded inline) */}
              <AiSettingsModal embedded />
            </>
          )}

          {activeTab === 'windows' && (
            <>
              {loading || !status ? (
                <div className="py-10 flex items-center justify-center gap-2 text-[var(--text-muted)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                  <span>Đang đọc cấu hình Windows Registry...</span>
                </div>
              ) : (
                <>
                  {/* Auto-start */}
                  <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Power className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          Khởi động cùng Windows
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Tự động chạy XExplorer khi đăng nhập Windows (HKCU\...\Run, không cần Admin)
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleToggleAutostart}
                      className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
                        status.autostart_enabled
                          ? 'bg-[var(--accent-cta)] text-slate-950'
                          : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                      }`}
                    >
                      {status.autostart_enabled ? 'Đang bật' : 'Đang tắt'}
                    </button>
                  </div>

                  {/* Windows Explorer Context Menu */}
                  <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <MousePointerClick className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          Menu chuột phải Windows Explorer
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Thêm mục &quot;Mở bằng XExplorer&quot; khi click chuột phải vào thư mục trên Windows
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleToggleContextMenu}
                      className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
                        status.explorer_context_menu_enabled
                          ? 'bg-[var(--accent-cta)] text-slate-950'
                          : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                      }`}
                    >
                      {status.explorer_context_menu_enabled ? 'Đang bật' : 'Đang tắt'}
                    </button>
                  </div>

                  {/* Global Hotkey */}
                  <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Keyboard className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold text-[var(--text-primary)]">
                            Phím tắt toàn cục (Hiện / Ẩn nhanh)
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            Bấm tổ hợp phím từ bất kỳ ứng dụng nào để bật/ẩn cửa sổ XExplorer
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleApplyHotkey(!status.global_hotkey_enabled, hotkeyInput)
                        }
                        className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer shrink-0 transition-colors ${
                          status.global_hotkey_enabled
                            ? 'bg-[var(--accent-cta)] text-slate-950'
                            : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                        }`}
                      >
                        {status.global_hotkey_enabled ? 'Đang bật' : 'Đang tắt'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <input
                        type="text"
                        value={hotkeyInput}
                        onChange={(e) => setHotkeyInput(e.target.value)}
                        placeholder="VD: Ctrl+Alt+E"
                        className="w-36 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleApplyHotkey(true, hotkeyInput)}
                        className="px-2.5 py-1 rounded bg-[var(--accent)] text-slate-950 font-semibold text-[11px] hover:opacity-90 cursor-pointer"
                      >
                        Áp dụng
                      </button>
                      <div className="flex items-center gap-1 ml-auto flex-wrap">
                        {HOTKEY_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setHotkeyInput(preset)}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border cursor-pointer ${
                              hotkeyInput.toLowerCase() === preset.toLowerCase()
                                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Single-Instance CLI info */}
                  <div className="p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-muted)]/40 space-y-1 text-[11px] text-[var(--text-secondary)]">
                    <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Single-Instance CLI</span>
                    </div>
                    <div>
                      Gọi <code className="text-[var(--text-primary)]">XExplorer.exe &quot;D:\Folder&quot;</code>{' '}
                      khi ứng dụng đang chạy sẽ tự động focus và mở thư mục trong tab mới.
                    </div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)] break-all">
                      Đường dẫn thực thi: {status.exe_path}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
          </div>
        </div>
        )}

        {visitedTabs.includes('disk_analyzer') && (
          <div
            className={
              activeTab === 'disk_analyzer'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <DiskAnalyzerModal embedded />
          </div>
        )}

        {visitedTabs.includes('updater') && (
          <div
            className={
              activeTab === 'updater'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <SystemUpdaterModal embedded />
          </div>
        )}

        {visitedTabs.includes('uninstaller') && (
          <div
            className={
              activeTab === 'uninstaller'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <AppUninstallerModal embedded />
          </div>
        )}
      </div>
    </div>
  );
};
