import React from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import {
  Copy,
  FileArchive,
  FileEdit,
  FolderGit2,
  FolderOpen,
  Info,
  Pin,
  Scissors,
  Tag,
  Trash2,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { FolderCompareMenuPlan } from '../../utils/folderCompareContext';
import { getBaseName, getParentPath } from '../../utils/format';

interface FileContextMenuProps {
  x: number;
  y: number;
  paths: string[];
  onClose: () => void;
  onRefresh: () => void;
  onAssignTag?: (paths: string[]) => void;
  comparePlan?: FolderCompareMenuPlan;
  onCompareFolders?: (left: string, right: string, clearPendingLeft: boolean) => void;
  onSelectCompareLeft?: (path: string) => void;
}

/**
 * Fallback menu chỉ hiển thị khi người dùng chọn nhiều file nằm ở các thư mục khác nhau
 * (ví dụ từ kết quả Deep Search), nơi Windows IShellFolder::GetUIObjectOf không hỗ trợ.
 */
export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  x,
  y,
  paths,
  onClose,
  onRefresh,
  onAssignTag,
  comparePlan,
  onCompareFolders,
  onSelectCompareLeft,
}) => {
  const { setClipboard, pushToast, openBatchRename } = useExplorerStore();
  const singleZipPath =
    paths.length === 1 && paths[0].toLowerCase().endsWith('.zip') ? paths[0] : null;

  const handleCompressZip = async () => {
    onClose();
    if (!isTauri() || paths.length === 0) return;
    const parent = getParentPath(paths[0]) || 'C:\\';
    const baseName =
      paths.length === 1
        ? getBaseName(paths[0]).replace(/\.[^/.]+$/, '')
        : getBaseName(parent) || 'archive';
    const chosen = await save({
      defaultPath: `${parent.replace(/[\\/]+$/, '')}\\${baseName}.zip`,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (!chosen) return;
    try {
      await tauriApi.compressToZip(paths, chosen);
      pushToast('success', `Đã nén thành ${getBaseName(chosen)}`);
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleExtractZip = async (intoSubfolder: boolean) => {
    onClose();
    if (!isTauri() || !singleZipPath) return;
    const parent = getParentPath(singleZipPath) || 'C:\\';
    const stem = getBaseName(singleZipPath).replace(/\.zip$/i, '');
    const destDir = intoSubfolder
      ? `${parent.replace(/[\\/]+$/, '')}\\${stem}`
      : parent;
    try {
      await tauriApi.extractZip(singleZipPath, destDir);
      pushToast(
        'success',
        intoSubfolder ? `Đã giải nén vào thư mục "${stem}"` : 'Đã giải nén tại chỗ',
      );
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleCopy = () => {
    setClipboard({ mode: 'copy', paths });
    pushToast('info', `Đã copy ${paths.length} mục`);
    onClose();
  };

  const handleCut = () => {
    setClipboard({ mode: 'cut', paths });
    pushToast('info', `Đã cut ${paths.length} mục`);
    onClose();
  };

  const handleDelete = async () => {
    onClose();
    if (!isTauri()) return;
    try {
      await tauriApi.deleteToTrash(paths);
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        className="fixed z-50 w-56 py-1 rounded-md border shadow-xl text-xs"
        style={{
          left: x,
          top: y,
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div className="px-3 py-1 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
          Đang chọn {paths.length} mục (nhiều thư mục)
        </div>
        {(comparePlan?.compareAction || comparePlan?.selectLeftAction) && (
          <>
            {comparePlan.compareAction && onCompareFolders && (
              <button
                type="button"
                onClick={() => {
                  const action = comparePlan.compareAction!;
                  onClose();
                  onCompareFolders(action.left, action.right, action.clearPendingLeft);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer text-sky-400 font-medium text-left"
              >
                <FolderGit2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{comparePlan.compareAction.label}</span>
              </button>
            )}
            {comparePlan.selectLeftAction && onSelectCompareLeft && (
              <button
                type="button"
                onClick={() => {
                  const action = comparePlan.selectLeftAction!;
                  onClose();
                  onSelectCompareLeft(action.path);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer text-[var(--text-primary)] text-left"
              >
                <Pin className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">{comparePlan.selectLeftAction.label}</span>
              </button>
            )}
            <div className="my-1 border-t border-[var(--border-subtle)]" />
          </>
        )}
        {paths.length === 1 && (
          <button
            type="button"
            onClick={() => {
              isTauri() && tauriApi.revealInExplorer(paths[0]).catch(() => {});
              onClose();
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Mở vị trí trong Explorer
          </button>
        )}
        {onAssignTag && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onAssignTag(paths);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer text-[var(--accent)]"
          >
            <Tag className="w-3.5 h-3.5" />
            Gắn Tag màu... (1-9)
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onClose();
            openBatchRename(paths);
          }}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer text-amber-400"
        >
          <FileEdit className="w-3.5 h-3.5" />
          Đổi tên hàng loạt...
        </button>
        <button
          type="button"
          onClick={handleCompressZip}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer text-emerald-400"
        >
          <FileArchive className="w-3.5 h-3.5" />
          Nén thành .zip...
        </button>
        {singleZipPath && (
          <>
            <button
              type="button"
              onClick={() => handleExtractZip(false)}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <FileArchive className="w-3.5 h-3.5 text-sky-400" />
              Giải nén tại đây
            </button>
            <button
              type="button"
              onClick={() => handleExtractZip(true)}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer truncate"
            >
              <FileArchive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">
                Giải nén vào "{getBaseName(singleZipPath).replace(/\.zip$/i, '')}\"
              </span>
            </button>
          </>
        )}
        <button
          type="button"
          onClick={handleCopy}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          Copy
        </button>
        <button
          type="button"
          onClick={handleCut}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Scissors className="w-3.5 h-3.5" />
          Cut
        </button>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(paths.join('\n')).catch(() => {});
            pushToast('info', 'Đã sao chép danh sách đường dẫn');
            onClose();
          }}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Info className="w-3.5 h-3.5" />
          Copy Paths
        </button>
        <div className="my-1 border-t border-[var(--border-subtle)]" />
        <button
          type="button"
          onClick={handleDelete}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--destructive-soft)] text-[var(--destructive)] cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Xóa vào Recycle Bin
        </button>
      </div>
    </>
  );
};
