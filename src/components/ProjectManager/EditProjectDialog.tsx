import React, { useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { FolderOpen, Loader2, PlugZap } from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { ProjectEntry } from '../../types/project';
import { findInvalidIdents, isEncryptedSecret, splitList } from '../../utils/projectHelpers';
import { btnCls, btnPrimaryCls, DialogShell, Field, inputCls } from './ui';

interface Props {
  initial: ProjectEntry;
  isNew: boolean;
  onCancel: () => void;
  onSave: (p: ProjectEntry) => Promise<void>;
}

export const EditProjectDialog: React.FC<Props> = ({ initial, isNew, onCancel, onSave }) => {
  const pushToast = useExplorerStore((s) => s.pushToast);
  const [draft, setDraft] = useState<ProjectEntry>(initial);
  // Plain password typed by the user. Empty = keep the stored (encrypted) value.
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const set = <K extends keyof ProjectEntry>(k: K, v: ProjectEntry[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const browse = async () => {
    if (!isTauri()) return;
    const picked = await openDialog({ directory: true, multiple: false });
    if (typeof picked === 'string') set('sourceFolder', picked);
  };

  const resolvePassword = async (): Promise<string> => {
    if (newPassword) return tauriApi.projectProtectSecret(newPassword);
    return draft.dbaPassword;
  };

  const handleSave = async () => {
    if (!draft.projectName.trim()) {
      pushToast('warn', 'Vui lòng nhập tên dự án.');
      return;
    }
    const bad = findInvalidIdents([...splitList(draft.dbUsers), ...splitList(draft.tablespace)]);
    if (bad.length) {
      pushToast('warn', `Tên Oracle không hợp lệ: ${bad.join(', ')}`);
      return;
    }
    setSaving(true);
    try {
      const dbaPassword = await resolvePassword();
      await onSave({ ...draft, dbaPassword });
    } catch (e) {
      pushToast('error', `Lưu thất bại: ${String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const dbaPassword = await resolvePassword();
      const msg = await tauriApi.oracleTestConnection({
        hostServer: draft.hostServer,
        serviceName: draft.serviceName,
        port: draft.port,
        tnsName: draft.tnsName,
        dbaUsername: draft.dbaUsername,
        dbaPassword,
      });
      pushToast('success', msg);
    } catch (e) {
      pushToast('error', String(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <DialogShell
      title={isNew ? 'Thêm dự án' : 'Sửa dự án'}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className={btnCls} onClick={onCancel}>
            Hủy
          </button>
          <button type="button" className={btnPrimaryCls} disabled={saving} onClick={handleSave}>
            {saving ? 'Đang lưu...' : 'Lưu'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="No / STT">
          <input className={inputCls} value={draft.no} onChange={(e) => set('no', e.target.value)} />
        </Field>
        <Field label="Tên dự án *">
          <input
            className={inputCls}
            value={draft.projectName}
            onChange={(e) => set('projectName', e.target.value)}
            autoFocus
          />
        </Field>
        <Field label="Giải thích (Version - Mục đích)" className="col-span-2">
          <input
            className={inputCls}
            value={draft.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <Field label="Thư mục source" className="col-span-2">
          <div className="flex gap-2">
            <input
              className={inputCls}
              value={draft.sourceFolder}
              onChange={(e) => set('sourceFolder', e.target.value)}
            />
            <button type="button" className={btnCls} onClick={browse} title="Chọn thư mục">
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </div>
        </Field>

        <Field label="Host Server / IP">
          <input
            className={inputCls}
            value={draft.hostServer}
            onChange={(e) => set('hostServer', e.target.value)}
          />
        </Field>
        <Field label="TNS name (dùng khi không có Host)">
          <input
            className={inputCls}
            value={draft.tnsName}
            onChange={(e) => set('tnsName', e.target.value)}
          />
        </Field>
        <Field label="Service Name / SID">
          <input
            className={inputCls}
            value={draft.serviceName}
            onChange={(e) => set('serviceName', e.target.value)}
          />
        </Field>
        <Field label="Port">
          <input className={inputCls} value={draft.port} onChange={(e) => set('port', e.target.value)} />
        </Field>
        <Field label="DB Users (phân tách bằng , hoặc ;)">
          <input
            className={inputCls}
            value={draft.dbUsers}
            onChange={(e) => set('dbUsers', e.target.value)}
          />
        </Field>
        <Field label="Tablespace (phân tách bằng , hoặc ;)">
          <input
            className={inputCls}
            value={draft.tablespace}
            onChange={(e) => set('tablespace', e.target.value)}
          />
        </Field>
        <Field label="DBA User">
          <input
            className={inputCls}
            value={draft.dbaUsername}
            onChange={(e) => set('dbaUsername', e.target.value)}
          />
        </Field>
        <Field
          label={
            isEncryptedSecret(draft.dbaPassword)
              ? 'DBA Password (đã mã hóa DPAPI — để trống để giữ nguyên)'
              : 'DBA Password (sẽ mã hóa DPAPI khi lưu)'
          }
        >
          <input
            type="password"
            className={inputCls}
            value={newPassword}
            autoComplete="new-password"
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>
        <div className="col-span-2">
          <button type="button" className={btnCls} onClick={handleTest} disabled={testing || !isTauri()}>
            {testing ? (
              <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-1" />
            ) : (
              <PlugZap className="w-3.5 h-3.5 inline mr-1" />
            )}
            Test kết nối Oracle
          </button>
        </div>

        <Field label="Người phụ trách">
          <input
            className={inputCls}
            value={draft.personInCharge}
            onChange={(e) => set('personInCharge', e.target.value)}
          />
        </Field>
        <div />
        <Field label="Ghi chú">
          <textarea
            rows={2}
            className={inputCls}
            value={draft.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        </Field>
        <Field label="Ghi chú 2">
          <textarea
            rows={2}
            className={inputCls}
            value={draft.notes2}
            onChange={(e) => set('notes2', e.target.value)}
          />
        </Field>
      </div>
    </DialogShell>
  );
};
