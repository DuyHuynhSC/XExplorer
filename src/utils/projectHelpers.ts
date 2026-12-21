import type {
  ImportMode,
  ProjectEntry,
  ProjectRow,
} from '../types/project';

export const DPAPI_PREFIX = 'ENC:DPAPI:';

export function isEncryptedSecret(v: string): boolean {
  return v.startsWith(DPAPI_PREFIX);
}

export function splitList(value: string): string[] {
  return value
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Oracle unquoted identifier: letters, digits, _ $ #. */
export function isValidOracleIdent(name: string): boolean {
  return /^[A-Za-z0-9_$#]{1,128}$/.test(name);
}

export function findInvalidIdents(names: string[]): string[] {
  return names.filter((n) => !isValidOracleIdent(n));
}

/** Duplicate key used for Excel import: project name (case-insensitive) + no. */
export function projectKey(p: { projectName: string; no: string }): string {
  return `${p.projectName.trim().toLowerCase()}|${p.no.trim().toLowerCase()}`;
}

export function newProjectId(): string {
  return `prj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyProject(defaultDbaUser = 'SYSTEM'): ProjectEntry {
  const now = new Date().toISOString();
  return {
    id: newProjectId(),
    no: '',
    projectName: '',
    description: '',
    sourceFolder: '',
    tnsName: '',
    hostServer: '',
    serviceName: 'ORCL',
    port: '1521',
    dbUsers: '',
    tablespace: '',
    dbaUsername: defaultDbaUser,
    dbaPassword: '',
    personInCharge: '',
    notes: '',
    notes2: '',
    sortOrder: 0,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function cloneProject(p: ProjectEntry): ProjectEntry {
  const now = new Date().toISOString();
  return {
    ...p,
    id: newProjectId(),
    projectName: `${p.projectName} (copy)`,
    isDeleted: false,
    deletedAt: undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export function filterProjects(
  list: ProjectEntry[],
  query: string,
  person: string,
  trash: boolean,
): ProjectEntry[] {
  const q = query.trim().toLowerCase();
  return list
    .filter((p) => p.isDeleted === trash)
    .filter((p) => !person || p.personInCharge === person)
    .filter((p) => {
      if (!q) return true;
      return [
        p.no,
        p.projectName,
        p.description,
        p.sourceFolder,
        p.hostServer,
        p.dbUsers,
        p.tablespace,
        p.personInCharge,
        p.notes,
      ].some((f) => f.toLowerCase().includes(q));
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export interface ImportPlanItem {
  row: ProjectRow;
  duplicateOf?: string;
}

export function planImport(existing: ProjectEntry[], rows: ProjectRow[]): ImportPlanItem[] {
  const byKey = new Map<string, string>();
  for (const p of existing) {
    if (!p.isDeleted) byKey.set(projectKey(p), p.id);
  }
  return rows.map((row) => ({ row, duplicateOf: byKey.get(projectKey(row)) }));
}

/** Apply an import plan. `rows` must already have encrypted passwords. */
export function applyImport(
  existing: ProjectEntry[],
  plan: ImportPlanItem[],
  mode: ImportMode,
): { next: ProjectEntry[]; added: number; updated: number; skipped: number } {
  const now = new Date().toISOString();
  let next = [...existing];
  let maxOrder = next.reduce((m, p) => Math.max(m, p.sortOrder), 0);
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const item of plan) {
    if (item.duplicateOf && mode === 'skip') {
      skipped++;
      continue;
    }
    if (item.duplicateOf && mode === 'overwrite') {
      next = next.map((p) =>
        p.id === item.duplicateOf ? { ...p, ...item.row, updatedAt: now } : p,
      );
      updated++;
      continue;
    }
    maxOrder += 1;
    next.push({
      ...emptyProject(item.row.dbaUsername || 'SYSTEM'),
      ...item.row,
      sortOrder: maxOrder,
    });
    added++;
  }
  return { next, added, updated, skipped };
}

export function toRow(p: ProjectEntry): ProjectRow {
  return {
    no: p.no,
    projectName: p.projectName,
    description: p.description,
    sourceFolder: p.sourceFolder,
    tnsName: p.tnsName,
    hostServer: p.hostServer,
    serviceName: p.serviceName,
    port: p.port,
    dbUsers: p.dbUsers,
    tablespace: p.tablespace,
    dbaUsername: p.dbaUsername,
    dbaPassword: '',
    personInCharge: p.personInCharge,
    notes: p.notes,
    notes2: p.notes2,
  };
}

/** Never allow cleanup on drive roots / shallow system paths. */
export function isSafeCleanupFolder(path: string): boolean {
  const p = path.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  if (!p) return false;
  const parts = p.split('\\').filter(Boolean);
  if (parts.length < 2) return false;
  const lower = p.toLowerCase();
  return !['c:\\windows', 'c:\\program files', 'c:\\program files (x86)', 'c:\\users', 'c:\\programdata'].includes(
    lower,
  );
}
