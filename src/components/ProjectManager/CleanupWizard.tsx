import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderOpen, Loader2 } from 'lucide-react';
import { tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  ProjectCleanupProgress,
  OracleClientStatus,
  ProjectCleanupSettings,
  ProjectEntry,
} from '../../types/project';
import { findInvalidIdents, isSafeCleanupFolder, splitList } from '../../utils/projectHelpers';
import { btnCls, btnDangerCls, btnPrimaryCls, DialogShell, inputCls } from './ui';

interface Props {
  project: ProjectEntry;
  settings: ProjectCleanupSettings;
  onClose: () => void;
}

type Phase = 'options' | 'confirm' | 'running';

const Check: React.FC<{
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, disabled }) => (
  <label className={`flex items-center gap-2 text-xs ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

export const CleanupWizard: React.FC<Props> = ({ project, settings, onClose }) => {
  const pushToast = useExplorerStore((s) => s.pushToast);
  const [phase, setPhase] = useState<Phase>('options');
  const [opts, setOpts] = useState({ ...settings });
  const allUsers = useMemo(() => splitList(project.dbUsers), [project.dbUsers]);
  const allTs = useMemo(() => splitList(project.tablespace), [project.tablespace]);
  const [users, setUsers] = useState<string[]>(allUsers);
  const [tablespaces, setTablespaces] = useState<string[]>(allTs);
  const [continueNoBackup, setContinueNoBackup] = useState(false);
  const [typed, setTyped] = useState('');
  const [client, setClient] = useState<OracleClientStatus | null>(null);
  const [existing, setExisting] = useState<{ users: string[]; tablespaces: string[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const [logs, setLogs] = useState<ProjectCleanupProgress[]>([]);
  const [last, setLast] = useState<ProjectCleanupProgress | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const needsOracle =
    (opts.enableBackupDatabase && users.length > 0) ||
    (opts.enableDeleteUsers && users.length > 0) ||
    (opts.enableDeleteTablespace && tablespaces.length > 0);

  useEffect(() => {
    tauriApi.oracleCheckClient().then(setClient).catch(() => {});
  }, []);

  useEffect(() => {
    let un: (() => void) | null = null;
    tauriApi
      .onProjectCleanupProgress((p) => {
        setLogs((l) => [...l, p]);
        setLast(p);
      })
      .then((fn) => {
        un = fn;
      });
    return () => {
      if (un) un();
    };
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [logs]);

  const toggle = (list: string[], set: (v: string[]) => void, name: string) =>
    set(list.includes(name) ? list.filter((x) => x !== name) : [...list, name]);

  const target = () => ({
    hostServer: project.hostServer,
    serviceName: project.serviceName,
    port: project.port,
    tnsName: project.tnsName,
    dbaUsername: project.dbaUsername,
    dbaPassword: project.dbaPassword,
  });

  const validate = (): string | null => {
    const bad = findInvalidIdents([...users, ...tablespaces]);
    if (bad.length) return `Tên Oracle không hợp lệ: ${bad.join(', ')}`;
    if ((opts.enableBackupFolder || opts.enableBackupDatabase) && !opts.backupRootDirectory.trim())
      return 'Chưa cấu hình thư mục Backup Root (nút "Cài đặt Cleanup").';
    if (opts.enableDeleteFolder && project.sourceFolder.trim() && !isSafeCleanupFolder(project.sourceFolder))
      return 'Đường dẫn source không an toàn để xóa (ổ đĩa gốc / thư mục hệ thống).';
    if (needsOracle && client && !client.available) return client.message;
    if (needsOracle && !project.dbaPassword) return 'Dự án chưa có DBA password.';
    return null;
  };

  const checkDb = async () => {
    setChecking(true);
    try {
      const r = await tauriApi.oracleFindObjects(target(), allUsers, allTs);
      setExisting(r);
      setUsers((u) => u.filter((x) => r.users.includes(x.toUpperCase())));
      setTablespaces((t) => t.filter((x) => r.tablespaces.includes(x.toUpperCase())));
      pushToast('info', `Tìm thấy ${r.users.length} user, ${r.tablespaces.length} tablespace trên Oracle.`);
    } catch (e) {
      pushToast('error', String(e));
    } finally {
      setChecking(false);
    }
  };

  const start = async () => {
    setLogs([]);
    setLast(null);
    setPhase('running');
    try {
      await tauriApi.projectCleanupStart({
        projectName: project.projectName,
        sourceFolder: project.sourceFolder,
        target: target(),
        users,
        tablespaces,
        backupRootDirectory: opts.backupRootDirectory,
        enableBackupFolder: opts.enableBackupFolder,
        enableBackupDatabase: opts.enableBackupDatabase,
        enableDeleteFolder: opts.enableDeleteFolder,
        enableDeleteUsers: opts.enableDeleteUsers,
        enableDeleteTablespace: opts.enableDeleteTablespace,
        continueWithoutBackup: continueNoBackup,
      });
    } catch (e) {
      setLast({
        percent: 100,
        step: 'error',
        message: String(e),
        isError: true,
        done: true,
        success: false,
        backupDir: '',
      });
    }
  };

  const running = phase === 'running' && !(last && last.done);
  const confirmOk = typed.trim() === project.projectName.trim();

  const openBackup = () => {
    if (!last?.backupDir) return;
    const st = useExplorerStore.getState();
    st.openTab(st.activePaneId, last.backupDir);
    st.setActiveView('explorer');
    onClose();
  };

  const footer =
    phase === 'options' ? (
      <>
        <button type="button" className={btnCls} onClick={onClose}>
          Hủy
        </button>
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => {
            const err = validate();
            if (err) pushToast('warn', err);
            else setPhase('confirm');
          }}
        >
          Tiếp tục
        </button>
      </>
    ) : phase === 'confirm' ? (
      <>
        <button type="button" className={btnCls} onClick={() => setPhase('options')}>
          Quay lại
        </button>
        <button type="button" className={btnDangerCls} disabled={!confirmOk} onClick={start}>
          Thực hiện Cleanup
        </button>
      </>
    ) : running ? (
      <button type="button" className={btnCls} onClick={() => tauriApi.projectCleanupCancel()}>
        Hủy tiến trình
      </button>
    ) : (
      <>
        {last?.backupDir && (
          <button type="button" className={btnCls} onClick={openBackup}>
            <FolderOpen className="w-3.5 h-3.5 inline mr-1" />
            Mở thư mục backup
          </button>
        )}
        <button type="button" className={btnPrimaryCls} onClick={onClose}>
          Đóng
        </button>
      </>
    );

  return (
    <DialogShell
      title={`Cleanup dự án: ${project.projectName}`}
      onClose={onClose}
      closeDisabled={running}
      footer={footer}
    >
      {phase === 'options' && (
        <div className="space-y-4">
          {client && !client.available && needsOracle && (
            <div className="flex gap-2 p-2 rounded-lg bg-amber-500/10 text-amber-400 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {client.message}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Check checked={opts.enableBackupFolder} onChange={(v) => setOpts({ ...opts, enableBackupFolder: v })} label="Backup thư mục source (zip)" />
            <Check checked={opts.enableBackupDatabase} onChange={(v) => setOpts({ ...opts, enableBackupDatabase: v })} label="Backup database (expdp / DDL)" />
            <Check checked={opts.enableDeleteFolder} onChange={(v) => setOpts({ ...opts, enableDeleteFolder: v })} label="Xóa thư mục source" />
            <Check checked={opts.enableDeleteUsers} onChange={(v) => setOpts({ ...opts, enableDeleteUsers: v })} label="DROP USER CASCADE" />
            <Check checked={opts.enableDeleteTablespace} onChange={(v) => setOpts({ ...opts, enableDeleteTablespace: v })} label="DROP TABLESPACE" />
            <Check checked={continueNoBackup} onChange={setContinueNoBackup} label="Tiếp tục dù backup lỗi (nguy hiểm)" />
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            Source: <span className="text-[var(--text-primary)]">{project.sourceFolder || '(trống)'}</span>
            <br />
            Backup root: <span className="text-[var(--text-primary)]">{opts.backupRootDirectory || '(chưa cấu hình)'}</span>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold">Users ({users.length}/{allUsers.length})</span>
              <button type="button" className={btnCls} onClick={checkDb} disabled={checking || !(client?.available ?? false)}>
                {checking && <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-1" />}
                Kiểm tra tồn tại trên Oracle
              </button>
            </div>
            <div className="flex flex-wrap gap-3">
              {allUsers.length === 0 && <span className="text-xs text-[var(--text-secondary)]">Không có user.</span>}
              {allUsers.map((u) => (
                <Check key={u} checked={users.includes(u)} onChange={() => toggle(users, setUsers, u)} label={u + (existing && !existing.users.includes(u.toUpperCase()) ? ' (không tồn tại)' : '')} />
              ))}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold mb-1">Tablespaces ({tablespaces.length}/{allTs.length})</div>
            <div className="flex flex-wrap gap-3">
              {allTs.length === 0 && <span className="text-xs text-[var(--text-secondary)]">Không có tablespace.</span>}
              {allTs.map((t) => (
                <Check key={t} checked={tablespaces.includes(t)} onChange={() => toggle(tablespaces, setTablespaces, t)} label={t + (existing && !existing.tablespaces.includes(t.toUpperCase()) ? ' (không tồn tại)' : '')} />
              ))}
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)]">
            Lưu ý: expdp ghi file dump vào DATA_PUMP_DIR trên SERVER Oracle. Nếu máy không có expdp/exp, app sẽ trích xuất DDL
            (DBMS_METADATA) và lưu vào thư mục backup cục bộ.
          </p>
        </div>
      )}

      {phase === 'confirm' && (
        <div className="space-y-3 text-xs">
          <div className="flex gap-2 p-3 rounded-lg bg-rose-500/10 text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">Thao tác không thể hoàn tác!</div>
              {opts.enableDeleteFolder && <div>• Xóa vĩnh viễn thư mục: {project.sourceFolder || '(trống)'}</div>}
              {opts.enableDeleteUsers && users.length > 0 && <div>• DROP USER CASCADE: {users.join(', ')}</div>}
              {opts.enableDeleteTablespace && tablespaces.length > 0 && <div>• DROP TABLESPACE (kèm datafile): {tablespaces.join(', ')}</div>}
              {(opts.enableBackupFolder || opts.enableBackupDatabase) && <div>• Backup trước vào: {opts.backupRootDirectory}</div>}
              {continueNoBackup && <div className="font-semibold">• Sẽ vẫn xóa kể cả khi backup lỗi!</div>}
            </div>
          </div>
          <div>
            Gõ lại tên dự án <b>{project.projectName}</b> để xác nhận:
            <input className={`${inputCls} mt-1`} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
          </div>
        </div>
      )}

      {phase === 'running' && (
        <div className="space-y-2">
          <div className="h-2 rounded bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className={`h-full transition-all ${last?.done && !last.success ? 'bg-rose-500' : 'bg-[var(--accent)]'}`}
              style={{ width: `${last?.percent ?? 0}%` }}
            />
          </div>
          <div ref={logRef} className="h-64 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 font-mono text-[11px] space-y-0.5">
            {logs.map((l, i) => (
              <div key={i} className={l.isError ? 'text-rose-400' : 'text-[var(--text-primary)]'}>
                [{l.step}] {l.message}
              </div>
            ))}
            {running && <div className="text-[var(--text-secondary)]">Đang chạy...</div>}
          </div>
          {last?.done && (
            <div className={`flex items-center gap-2 text-xs ${last.success ? 'text-emerald-400' : 'text-rose-400'}`}>
              {last.success ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              {last.message}
            </div>
          )}
        </div>
      )}
    </DialogShell>
  );
};
