import { describe, expect, it } from 'vitest';
import {
  highlightCode,
  highlightSingleLine,
  resolveHighlightLanguage,
} from './codeHighlight';

describe('codeHighlight utilities', () => {
  it('resolves C#, VB.NET, and Oracle SQL extensions', () => {
    expect(resolveHighlightLanguage('cs')).toEqual({ language: 'csharp', label: 'C#' });
    expect(resolveHighlightLanguage('vb')).toEqual({ language: 'vbnet', label: 'VB.NET' });
    expect(resolveHighlightLanguage('sql')).toEqual({ language: 'sql', label: 'Oracle SQL' });
    expect(resolveHighlightLanguage('pkb')).toEqual({ language: 'sql', label: 'PL/SQL Body' });
    expect(resolveHighlightLanguage('pks')).toEqual({ language: 'sql', label: 'PL/SQL Spec' });
    expect(resolveHighlightLanguage('csproj')).toEqual({ language: 'xml', label: 'C# Project' });
  });

  it('highlights C#, VB.NET, and Oracle SQL snippets', () => {
    const csHtml = highlightCode('public async Task<int> RunAsync() => 1;', 'cs');
    expect(csHtml).toContain('hljs-keyword');

    const vbHtml = highlightCode('Public Sub Main()\n  Dim x As Integer = 10\nEnd Sub', 'vb');
    expect(vbHtml).toContain('hljs-keyword');

    const sqlHtml = highlightCode('CREATE OR REPLACE PACKAGE BODY pkg_test AS\nBEGIN\n  SELECT SYSDATE FROM DUAL;\nEND;', 'pkb');
    expect(sqlHtml).toContain('hljs-keyword');

    const lineHtml = highlightSingleLine('SELECT NVL(a, 0) FROM dual;', 'sql');
    expect(lineHtml).toContain('hljs-keyword');
  });
});
