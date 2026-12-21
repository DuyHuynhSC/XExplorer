import { describe, expect, it } from 'vitest';
import type { ProjectEntry } from '../types/project';
import {
  applyImport,
  cloneProject,
  emptyProject,
  filterProjects,
  isSafeCleanupFolder,
  isValidOracleIdent,
  planImport,
  splitList,
  toRow,
} from './projectHelpers';

function mk(name: string, no = '1', extra: Partial<ProjectEntry> = {}): ProjectEntry {
  return { ...emptyProject(), projectName: name, no, ...extra };
}

describe('projectHelpers', () => {
  it('splits lists and validates identifiers', () => {
    expect(splitList('A, B;C\n D ')).toEqual(['A', 'B', 'C', 'D']);
    expect(isValidOracleIdent('USER_1$')).toBe(true);
    expect(isValidOracleIdent('a; drop')).toBe(false);
  });

  it('filters by trash flag, person and query', () => {
    const list = [
      mk('Alpha', '1', { personInCharge: 'An', sortOrder: 2 }),
      mk('Beta', '2', { personInCharge: 'Binh', sortOrder: 1 }),
      mk('Gone', '3', { isDeleted: true }),
    ];
    expect(filterProjects(list, '', '', false).map((p) => p.projectName)).toEqual(['Beta', 'Alpha']);
    expect(filterProjects(list, 'alp', '', false)).toHaveLength(1);
    expect(filterProjects(list, '', 'An', false)).toHaveLength(1);
    expect(filterProjects(list, '', '', true)[0].projectName).toBe('Gone');
  });

  it('plans and applies import with overwrite / skip / append', () => {
    const existing = [mk('Alpha', '1', { description: 'old', sortOrder: 1 })];
    const rows = [
      { ...toRow(mk('alpha', '1')), description: 'new' },
      toRow(mk('Gamma', '9')),
    ];
    const plan = planImport(existing, rows);
    expect(plan[0].duplicateOf).toBe(existing[0].id);
    expect(plan[1].duplicateOf).toBeUndefined();

    const ow = applyImport(existing, plan, 'overwrite');
    expect(ow.updated).toBe(1);
    expect(ow.added).toBe(1);
    expect(ow.next.find((p) => p.id === existing[0].id)?.description).toBe('new');

    const sk = applyImport(existing, plan, 'skip');
    expect(sk.skipped).toBe(1);
    expect(sk.next).toHaveLength(2);

    const ap = applyImport(existing, plan, 'append');
    expect(ap.added).toBe(2);
    expect(ap.next).toHaveLength(3);
  });

  it('clones with new id and copy suffix', () => {
    const p = mk('Alpha');
    const c = cloneProject(p);
    expect(c.id).not.toBe(p.id);
    expect(c.projectName).toBe('Alpha (copy)');
  });

  it('rejects unsafe cleanup folders', () => {
    expect(isSafeCleanupFolder('C:\\')).toBe(false);
    expect(isSafeCleanupFolder('C:\\Windows')).toBe(false);
    expect(isSafeCleanupFolder('')).toBe(false);
    expect(isSafeCleanupFolder('D:\\Source\\Proj')).toBe(true);
  });
});
