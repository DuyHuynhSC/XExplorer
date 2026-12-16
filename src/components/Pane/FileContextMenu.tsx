import React from 'react';
import {
  Copy,
  FolderOpen,
  Info,
  Scissors,
  Tag,
  Trash2,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';

interface FileContextMenuProps {
  x: number;
  y: number;
  paths: string[];
  onClose: () => void;
  onRefresh: () => void;
  onAssignTag?: (paths: string[]) => void;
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
}) => {
  const { setClipboard, pushToast } = useExplorerStore();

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
