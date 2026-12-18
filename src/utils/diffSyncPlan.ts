import type { FolderDiffEntry } from '../types/explorer';

export type SmartSyncMode =
  | 'mirror_l2r'
  | 'mirror_r2l'
  | 'update_l2r'
  | 'update_r2l'
  | 'update_both';

export type PlannedSyncAction = 'copy_new' | 'overwrite' | 'delete_recycle';

export interface PlannedSyncOp {
  id: string;
  rel_path: string;
  action: PlannedSyncAction;
  direction: 'left_to_right' | 'right_to_left' | 'delete_left' | 'delete_right';
  src_path: string | null;
  dst_path: string;
  size_bytes: number;
  reason: string;
}

export const SMART_SYNC_MODE_INFO: Record<
  SmartSyncMode,
  { label: string; description: string }
> = {
  mirror_l2r: {
    label: 'Mirror Trái → Phải',
    description: 'Làm Phải giống hệt Trái (copy mới/khác + xóa file thừa bên Phải vào Recycle Bin)',
  },
  mirror_r2l: {
    label: 'Mirror Phải → Trái',
    description: 'Làm Trái giống hệt Phải (copy mới/khác + xóa file thừa bên Trái vào Recycle Bin)',
  },
  update_l2r: {
    label: 'Update Newer (Trái → Phải)',
    description: 'Copy file mới bên Trái và chỉ ghi đè file bên Phải nếu Trái mới hơn',
  },
  update_r2l: {
    label: 'Update Newer (Phải → Trái)',
    description: 'Copy file mới bên Phải và chỉ ghi đè file bên Trái nếu Phải mới hơn',
  },
  update_both: {
    label: 'Update Newer (2 chiều)',
    description: 'Đồng bộ file mới ở cả 2 bên và luôn giữ phiên bản có thời gian sửa mới hơn',
  },
};

function joinWinPath(dir: string, relPath: string): string {
  const base = dir.replace(/[\\/]+$/, '');
  const rel = relPath.replace(/\//g, '\\');
  return `${base}\\${rel}`;
}

export function buildSmartSyncPlan(
  entries: FolderDiffEntry[],
  leftDir: string,
  rightDir: string,
  mode: SmartSyncMode,
): PlannedSyncOp[] {
  const ops: PlannedSyncOp[] = [];
  const TIMESTAMP_TOLERANCE_MS = 1000;

  for (const e of entries) {
    if (e.status === 'identical') continue;

    const leftFull = e.left_path ?? joinWinPath(leftDir, e.rel_path);
    const rightFull = e.right_path ?? joinWinPath(rightDir, e.rel_path);
    const leftMs = e.left_modified_ms ?? 0;
    const rightMs = e.right_modified_ms ?? 0;
    const leftSize = e.left_size ?? 0;
    const rightSize = e.right_size ?? 0;

    if (mode === 'mirror_l2r') {
      if (e.status === 'left_only' && e.left_path) {
        ops.push({
          id: `${e.rel_path}:copy_new`,
          rel_path: e.rel_path,
          action: 'copy_new',
          direction: 'left_to_right',
          src_path: e.left_path,
          dst_path: rightFull,
          size_bytes: leftSize,
          reason: 'Chỉ có bên Trái',
        });
      } else if (e.status === 'modified' && e.left_path) {
        ops.push({
          id: `${e.rel_path}:overwrite`,
          rel_path: e.rel_path,
          action: 'overwrite',
          direction: 'left_to_right',
          src_path: e.left_path,
          dst_path: rightFull,
          size_bytes: leftSize,
          reason: 'Nội dung khác (ghi đè từ Trái)',
        });
      } else if (e.status === 'right_only' && e.right_path) {
        ops.push({
          id: `${e.rel_path}:delete_recycle`,
          rel_path: e.rel_path,
          action: 'delete_recycle',
          direction: 'delete_right',
          src_path: null,
          dst_path: e.right_path,
          size_bytes: rightSize,
          reason: 'File thừa bên Phải (chuyển Recycle Bin)',
        });
      }
      continue;
    }

    if (mode === 'mirror_r2l') {
      if (e.status === 'right_only' && e.right_path) {
        ops.push({
          id: `${e.rel_path}:copy_new`,
          rel_path: e.rel_path,
          action: 'copy_new',
          direction: 'right_to_left',
          src_path: e.right_path,
          dst_path: leftFull,
          size_bytes: rightSize,
          reason: 'Chỉ có bên Phải',
        });
      } else if (e.status === 'modified' && e.right_path) {
        ops.push({
          id: `${e.rel_path}:overwrite`,
          rel_path: e.rel_path,
          action: 'overwrite',
          direction: 'right_to_left',
          src_path: e.right_path,
          dst_path: leftFull,
          size_bytes: rightSize,
          reason: 'Nội dung khác (ghi đè từ Phải)',
        });
      } else if (e.status === 'left_only' && e.left_path) {
        ops.push({
          id: `${e.rel_path}:delete_recycle`,
          rel_path: e.rel_path,
          action: 'delete_recycle',
          direction: 'delete_left',
          src_path: null,
          dst_path: e.left_path,
          size_bytes: leftSize,
          reason: 'File thừa bên Trái (chuyển Recycle Bin)',
        });
      }
      continue;
    }

    if (mode === 'update_l2r') {
      if (e.status === 'left_only' && e.left_path) {
        ops.push({
          id: `${e.rel_path}:copy_new`,
          rel_path: e.rel_path,
          action: 'copy_new',
          direction: 'left_to_right',
          src_path: e.left_path,
          dst_path: rightFull,
          size_bytes: leftSize,
          reason: 'Chỉ có bên Trái',
        });
      } else if (
        e.status === 'modified' &&
        e.left_path &&
        leftMs > rightMs + TIMESTAMP_TOLERANCE_MS
      ) {
        ops.push({
          id: `${e.rel_path}:overwrite`,
          rel_path: e.rel_path,
          action: 'overwrite',
          direction: 'left_to_right',
          src_path: e.left_path,
          dst_path: rightFull,
          size_bytes: leftSize,
          reason: 'Bản Trái mới hơn bản Phải',
        });
      }
      continue;
    }

    if (mode === 'update_r2l') {
      if (e.status === 'right_only' && e.right_path) {
        ops.push({
          id: `${e.rel_path}:copy_new`,
          rel_path: e.rel_path,
          action: 'copy_new',
          direction: 'right_to_left',
          src_path: e.right_path,
          dst_path: leftFull,
          size_bytes: rightSize,
          reason: 'Chỉ có bên Phải',
        });
      } else if (
        e.status === 'modified' &&
        e.right_path &&
        rightMs > leftMs + TIMESTAMP_TOLERANCE_MS
      ) {
        ops.push({
          id: `${e.rel_path}:overwrite`,
          rel_path: e.rel_path,
          action: 'overwrite',
          direction: 'right_to_left',
          src_path: e.right_path,
          dst_path: leftFull,
          size_bytes: rightSize,
          reason: 'Bản Phải mới hơn bản Trái',
        });
      }
      continue;
    }

    if (mode === 'update_both') {
      if (e.status === 'left_only' && e.left_path) {
        ops.push({
          id: `${e.rel_path}:copy_new`,
          rel_path: e.rel_path,
          action: 'copy_new',
          direction: 'left_to_right',
          src_path: e.left_path,
          dst_path: rightFull,
          size_bytes: leftSize,
          reason: 'Chỉ có bên Trái',
        });
      } else if (e.status === 'right_only' && e.right_path) {
        ops.push({
          id: `${e.rel_path}:copy_new`,
          rel_path: e.rel_path,
          action: 'copy_new',
          direction: 'right_to_left',
          src_path: e.right_path,
          dst_path: leftFull,
          size_bytes: rightSize,
          reason: 'Chỉ có bên Phải',
        });
      } else if (e.status === 'modified') {
        if (e.left_path && leftMs > rightMs + TIMESTAMP_TOLERANCE_MS) {
          ops.push({
            id: `${e.rel_path}:overwrite`,
            rel_path: e.rel_path,
            action: 'overwrite',
            direction: 'left_to_right',
            src_path: e.left_path,
            dst_path: rightFull,
            size_bytes: leftSize,
            reason: 'Bản Trái mới hơn bản Phải',
          });
        } else if (e.right_path && rightMs > leftMs + TIMESTAMP_TOLERANCE_MS) {
          ops.push({
            id: `${e.rel_path}:overwrite`,
            rel_path: e.rel_path,
            action: 'overwrite',
            direction: 'right_to_left',
            src_path: e.right_path,
            dst_path: leftFull,
            size_bytes: rightSize,
            reason: 'Bản Phải mới hơn bản Trái',
          });
        }
      }
    }
  }

  return ops;
}

export function summarizeSyncPlan(ops: PlannedSyncOp[]): {
  total: number;
  copyNew: number;
  overwrite: number;
  deleteRecycle: number;
  totalBytes: number;
} {
  let copyNew = 0;
  let overwrite = 0;
  let deleteRecycle = 0;
  let totalBytes = 0;

  for (const op of ops) {
    if (op.action === 'copy_new') copyNew += 1;
    else if (op.action === 'overwrite') overwrite += 1;
    else if (op.action === 'delete_recycle') deleteRecycle += 1;
    totalBytes += op.size_bytes;
  }

  return {
    total: ops.length,
    copyNew,
    overwrite,
    deleteRecycle,
    totalBytes,
  };
}
