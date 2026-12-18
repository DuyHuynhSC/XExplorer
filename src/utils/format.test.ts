import { describe, expect, it } from 'vitest';
import {
  getBaseName,
  getFileCategory,
  getParentPath,
  getPathSegments,
  isUncServerRoot,
  normalizeInputPath,
} from './format';

describe('format path utilities', () => {
  it('handles local Windows paths', () => {
    expect(getBaseName('C:\\Users\\Admin')).toBe('Admin');
    expect(getBaseName('C:\\')).toBe('C:\\');
    expect(getParentPath('C:\\Users\\Admin')).toBe('C:\\Users');
    expect(getParentPath('C:\\Users')).toBe('C:\\');
    expect(getParentPath('C:\\')).toBeNull();
    expect(getPathSegments('C:\\Users\\Admin')).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: 'Users', path: 'C:\\Users' },
      { label: 'Admin', path: 'C:\\Users\\Admin' },
    ]);
  });

  it('handles UNC network paths and server roots', () => {
    expect(normalizeInputPath('¥¥172.16.2.123')).toBe('\\\\172.16.2.123');
    expect(isUncServerRoot('\\\\172.16.2.123')).toBe(true);
    expect(isUncServerRoot('\\\\172.16.2.123\\Shared')).toBe(false);

    expect(getBaseName('\\\\172.16.2.123')).toBe('\\\\172.16.2.123');
    expect(getBaseName('\\\\192.168.1.10\\Shared')).toBe('Shared');
    expect(getBaseName('\\\\192.168.1.10\\Shared\\Docs\\2026')).toBe('2026');

    expect(getParentPath('\\\\172.16.2.123')).toBeNull();
    expect(getParentPath('\\\\192.168.1.10\\Shared')).toBe('\\\\192.168.1.10');
    expect(getParentPath('\\\\192.168.1.10\\Shared\\Docs')).toBe('\\\\192.168.1.10\\Shared');
    expect(getParentPath('\\\\192.168.1.10\\Shared\\Docs\\2026')).toBe(
      '\\\\192.168.1.10\\Shared\\Docs'
    );

    expect(getPathSegments('\\\\192.168.1.10\\Shared\\Docs\\2026')).toEqual([
      { label: '\\\\192.168.1.10', path: '\\\\192.168.1.10' },
      { label: 'Shared', path: '\\\\192.168.1.10\\Shared' },
      { label: 'Docs', path: '\\\\192.168.1.10\\Shared\\Docs' },
      { label: '2026', path: '\\\\192.168.1.10\\Shared\\Docs\\2026' },
    ]);
  });

  it('classifies Office document and C#/VB.NET/Oracle SQL code extensions', () => {
    expect(getFileCategory('xlsm', false)).toBe('document');
    expect(getFileCategory('xlsb', false)).toBe('document');
    expect(getFileCategory('docx', false)).toBe('document');
    expect(getFileCategory('pptx', false)).toBe('document');
    expect(getFileCategory('cs', false)).toBe('code');
    expect(getFileCategory('vb', false)).toBe('code');
    expect(getFileCategory('sql', false)).toBe('code');
    expect(getFileCategory('pkb', false)).toBe('code');
    expect(getFileCategory('pks', false)).toBe('code');
    expect(getFileCategory('xaml', false)).toBe('code');
  });
});
