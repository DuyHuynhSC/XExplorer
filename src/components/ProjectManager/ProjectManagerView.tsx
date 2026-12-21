import React, { useEffect, useMemo, useState } from 'react';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  Copy,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Upload,
  Eraser,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import { useProjectStore } from '../../store/useProjectStore';
import type { ImportMode, ProjectCleanupSettings, ProjectEntry, ProjectRow } from '../../types/project';
import { applyImport, emptyProject, filterProjects, planImport, toRow } from '../../utils/projectHelpers';
import { CleanupWizard } from './CleanupWizard';
import { EditProjectDialog } from './EditProjectDialog';
import { ImportPreviewDialog } from './ImportPreviewDialog';
import { btnCls, btnPrimaryCls, DialogShell, Field, inputCls } from './ui';

const CleanupSettingsDialog: React.FC<{
  settings: ProjectCleanupSettings;
  onClose: () => void;
  onSave: (s: ProjectCleanupSettings) => Promise<void>;
}> = ({ settings, onClose, onSave }) => {
  const [s, setS] = useState(settings);
  const browse = async () => {
    if (!isTauri()) return;
    const p = await openDialog({ directory: true, multiple: false });
    if (typeof p === 'string') setS({ ...s, backupRootDirectory: p });
  };
  const chk = (k: keyof ProjectCleanupSettings, label: string) => (
    <label className="flex items-center gap-2 text-xs cursor-pointer">
      <input type="checkbox" checked={Boolean(s[k])} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <DialogShell
      title="Cài đặt Cleanup"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btnCls} onClick={onClose}>Hủy</button>
          <button type="button" className={btnPrimaryCls} onClick={async () => { await onSave(s); onClose(); }}>Lưu</button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Thư mục Backup Root">
          <div className="flex gap-2">
            <input className={inputCls} value={s.backupRootDirectory} onChange={(e) => setS({ ...s, backupRootDirectory: e.target.value })} />
            <button type="button" className={btnCls} onClick={browse}><FolderOpen className="w-3.5 h-3.5" /></button>
          </div>
        </Field>
        <Field label="DBA User mặc định (dự án mới)">
          <input className={inputCls} value={s.defaultDbaUser} onChange={(e) => setS({ ...s, defaultDbaUser: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {chk('enableBackupFolder', 'Backup thư mục source')}
          {chk('enableBackupDatabase', 'Backup database')}
          {chk('enableDeleteFolder', 'Xóa thư mục source')}
          {chk('enableDeleteUsers', 'DROP USER')}
          {chk('enableDeleteTablespace', 'DROP TABLESPACE')}
        </div>
      </div>
    </DialogShell>
  );
};

export const ProjectManagerView: React.FC = () => {
  const { projects, settings, loaded, load, upsert, clone, softDelete, restore, purge, setProjects, saveSettings } =
    useProjectStore();
  const pushToast = useExplorerStore((s) => s.pushToast);
  const confirmAction = useExplorerStore((s) => s.confirmAction);
  const [query, setQuery] = useState('');
  const [person, setPerson] = useState('');
  const [trash, setTrash] = useState(false);
  const [editing, setEditing] = useState<{ p: ProjectEntry; isNew: boolean } | null>(null);
  const [cleaning, setCleaning] = useState<ProjectEntry | null>(null);
  const [importRows, setImportRows] = useState<ProjectRow[] | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    load();
  }, [load]);

  const persons = useMemo(
    () => Array.from(new Set(projects.map((p) => p.personInCharge).filter(Boolean))).sort(),
    [projects],
  );
  const rows = useMemo(() => filterProjects(projects, query, person, trash), [projects, query, person, trash]);
  const trashCount = projects.filter((p) => p.isDeleted).length;

  const openFolder = (path: string) => {
    if (!path.trim()) return;
    const st = useExplorerStore.getState();
    st.openTab(st.activePaneId, path);
    st.setActiveView('explorer');
  };

  const handleDelete = async (p: ProjectEntry) => {
    const ok = await confirmAction({
      title: 'Chuyển vào thùng rác',
      message: `Chuyển dự án "${p.projectName}" vào thùng rác? (Có thể khôi phục)`,
      confirmLabel: 'Xóa',
      variant: 'warning',
    });
    if (ok) await softDelete(p.id);
  };

  const handlePurge = async (p: ProjectEntry) => {
    const ok = await confirmAction({
      title: 'Xóa vĩnh viễn',
      message: `Xóa vĩnh viễn "${p.projectName}" khỏi danh sách? (Không ảnh hưởng thư mục/DB thật)`,
      confirmLabel: 'Xóa vĩnh viễn',
      variant: 'danger',
    });
    if (ok) await purge(p.id);
  };

  const pickImport = async () => {
    if (!isTauri()) return;
    const f = await openDialog({ multiple: false, filters: [{ name: 'Excel', extensions: ['xlsx', 'xlsm', 'xls'] }] });
    if (typeof f !== 'string') return;
    try {
      setImportRows(await tauriApi.projectExcelImport(f));
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const confirmImport = async (incoming: ProjectRow[], mode: ImportMode) => {
    // Encrypt any plain passwords coming from the file.
    const protectedRows = await Promise.all(
      incoming.map(async (r) => ({
        ...r,
        dbaPassword: r.dbaPassword ? await tauriApi.projectProtectSecret(r.dbaPassword) : '',
      })),
    );
    const plan = planImport(projects, protectedRows);
    const res = applyImport(projects, plan, mode);
    await setProjects(res.next);
    setImportRows(null);
    pushToast('success', `Import: +${res.added} mới, ${res.updated} ghi đè, ${res.skipped} bỏ qua.`);
  };

  const doExport = async (template: boolean) => {
    if (!isTauri()) return;
    const f = await saveDialog({
      defaultPath: template ? 'projects_template.xlsx' : 'projects.xlsx',
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (!f) return;
    try {
      if (template) await tauriApi.projectExcelTemplate(f);
      else await tauriApi.projectExcelExport(f, projects.filter((p) => !p.isDeleted).map(toRow));
      pushToast('success', 'Đã xuất file Excel (không gồm mật khẩu).');
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const iconBtn = 'p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer';

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[var(--border-subtle)]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-[var(--text-secondary)]" />
          <input className={`${inputCls} pl-7 w-56`} placeholder="Tìm dự án..." value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className={`${inputCls} w-44`} value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Tất cả người phụ trách</option>
          {persons.map((p) => (<option key={p} value={p}>{p}</option>))}
        </select>
        <div className="flex rounded-lg border border-[var(--border-subtle)] overflow-hidden text-xs">
          <button type="button" className={`px-3 py-1.5 cursor-pointer ${!trash ? 'bg-[var(--bg-active)] font-semibold' : ''}`} onClick={() => setTrash(false)}>Dự án</button>
          <button type="button" className={`px-3 py-1.5 cursor-pointer ${trash ? 'bg-[var(--bg-active)] font-semibold' : ''}`} onClick={() => setTrash(true)}>Thùng rác ({trashCount})</button>
        </div>
        <div className="flex-1" />
        <button type="button" className={btnPrimaryCls} onClick={() => setEditing({ p: emptyProject(settings.defaultDbaUser || 'SYSTEM'), isNew: true })}>
          <Plus className="w-3.5 h-3.5 inline mr-1" />Thêm
        </button>
        <button type="button" className={btnCls} onClick={pickImport} title="Import từ Excel"><Upload className="w-3.5 h-3.5 inline mr-1" />Import</button>
        <button type="button" className={btnCls} onClick={() => doExport(false)} title="Export Excel"><Download className="w-3.5 h-3.5 inline mr-1" />Export</button>
        <button type="button" className={btnCls} onClick={() => doExport(true)} title="Tải file Excel mẫu"><FileSpreadsheet className="w-3.5 h-3.5 inline mr-1" />Mẫu</button>
        <button type="button" className={btnCls} onClick={() => setShowSettings(true)}><Settings2 className="w-3.5 h-3.5 inline mr-1" />Cài đặt Cleanup</button>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        {!loaded ? (
          <div className="p-6 text-xs text-[var(--text-secondary)]">Đang tải...</div>
        ) : rows.length === 0 ? (
          <div className="p-6 text-xs text-[var(--text-secondary)]">
            {trash ? 'Thùng rác trống.' : 'Chưa có dự án. Nhấn "Thêm" hoặc "Import" từ Excel của WorkManagement.'}
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
              <tr>
                <th className="text-left px-2 py-2">No</th>
                <th className="text-left px-2 py-2">Dự án</th>
                <th className="text-left px-2 py-2">Source</th>
                <th className="text-left px-2 py-2">Host</th>
                <th className="text-left px-2 py-2">DB Users</th>
                <th className="text-left px-2 py-2">Tablespace</th>
                <th className="text-left px-2 py-2">Phụ trách</th>
                <th className="px-2 py-2 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-t border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]">
                  <td className="px-2 py-1.5">{p.no}</td>
                  <td className="px-2 py-1.5">
                    <div className="font-medium">{p.projectName}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate max-w-[260px]" title={p.description}>{p.description}</div>
                  </td>
                  <td className="px-2 py-1.5 truncate max-w-[220px]" title={p.sourceFolder}>{p.sourceFolder}</td>
                  <td className="px-2 py-1.5">{p.hostServer || p.tnsName}</td>
                  <td className="px-2 py-1.5">{p.dbUsers}</td>
                  <td className="px-2 py-1.5">{p.tablespace}</td>
                  <td className="px-2 py-1.5">{p.personInCharge}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex justify-end gap-0.5">
                      {trash ? (
                        <>
                          <button type="button" className={iconBtn} title="Khôi phục" onClick={() => restore(p.id)}><RotateCcw className="w-3.5 h-3.5" /></button>
                          <button type="button" className={iconBtn} title="Xóa vĩnh viễn" onClick={() => handlePurge(p)}><Trash2 className="w-3.5 h-3.5 text-rose-400" /></button>
                        </>
                      ) : (
                        <>
                          <button type="button" className={iconBtn} title="Mở thư mục trong XExplorer" onClick={() => openFolder(p.sourceFolder)}><FolderOpen className="w-3.5 h-3.5" /></button>
                          <button type="button" className={iconBtn} title="Sửa" onClick={() => setEditing({ p, isNew: false })}><Pencil className="w-3.5 h-3.5" /></button>
                          <button type="button" className={iconBtn} title="Nhân bản" onClick={() => clone(p.id)}><Copy className="w-3.5 h-3.5" /></button>
                          <button type="button" className={iconBtn} title="Cleanup (backup & xóa folder/DB)" onClick={() => setCleaning(p)}><Eraser className="w-3.5 h-3.5 text-amber-400" /></button>
                          <button type="button" className={iconBtn} title="Chuyển vào thùng rác" onClick={() => handleDelete(p)}><Trash2 className="w-3.5 h-3.5 text-rose-400" /></button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <EditProjectDialog
          initial={editing.p}
          isNew={editing.isNew}
          onCancel={() => setEditing(null)}
          onSave={async (p) => {
            await upsert(p);
            setEditing(null);
          }}
        />
      )}
      {importRows && (
        <ImportPreviewDialog existing={projects} rows={importRows} onCancel={() => setImportRows(null)} onConfirm={confirmImport} />
      )}
      {cleaning && <CleanupWizard project={cleaning} settings={settings} onClose={() => setCleaning(null)} />}
      {showSettings && <CleanupSettingsDialog settings={settings} onClose={() => setShowSettings(false)} onSave={saveSettings} />}
    </div>
  );
};
