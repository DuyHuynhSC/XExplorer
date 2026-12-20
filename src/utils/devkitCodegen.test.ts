import { describe, expect, it } from 'vitest';
import {
  buildStandaloneHtmlDocument,
  convertCSharpToVb,
  convertVbToCSharp,
  decodeBase64Utf8,
  decodeJwt,
  encodeBase64Utf8,
  generateModelsFromJson,
  generateModelsFromXml,
} from './devkitCodegen';

describe('devkitCodegen', () => {
  it('generates C# classes with nested objects, List<T>, and JsonPropertyName', () => {
    const json = JSON.stringify({
      user_id: 42,
      full_name: 'Nguyen Van A',
      created_at: '2026-12-20T10:30:00Z',
      tags: ['dev', 'rust'],
      profile: {
        score: 9.5,
        active: true,
      },
    });

    const cs = generateModelsFromJson(json, {
      language: 'csharp',
      rootClassName: 'Account',
      useRecord: false,
      useJsonPropertyName: true,
      useNullable: true,
    });

    expect(cs).toContain('public class Account');
    expect(cs).toContain('[JsonPropertyName("user_id")]');
    expect(cs).toContain('public int UserId { get; set; }');
    expect(cs).toContain('public string? FullName { get; set; }');
    expect(cs).toContain('public DateTime CreatedAt { get; set; }');
    expect(cs).toContain('public List<string> Tags { get; set; }');
    expect(cs).toContain('public class Profile');
    expect(cs).toContain('public double Score { get; set; }');
    expect(cs).toContain('public bool Active { get; set; }');
  });

  it('generates VB.NET classes from JSON array', () => {
    const json = JSON.stringify([
      { id: 1, title: 'First' },
      { id: 2, title: 'Second', items: [{ code: 'A1' }] },
    ]);

    const vb = generateModelsFromJson(json, {
      language: 'vbnet',
      rootClassName: 'Order',
      useRecord: false,
      useJsonPropertyName: false,
      useNullable: false,
    });

    expect(vb).toContain('Public Class Order');
    expect(vb).toContain('Public Property Id As Integer');
    expect(vb).toContain('Public Property Title As String');
    expect(vb).toContain('Public Property Items As List(Of Item)');
    expect(vb).toContain('Public Class Item');
    expect(vb).toContain('Public Property Code As String');
  });

  it('generates C# and VB.NET models from XML with attributes and repeated elements', () => {
    const xml = `<Invoice id="101"><Customer>Acme</Customer><Line sku="A1"><Qty>3</Qty></Line><Line sku="B2"><Qty>5</Qty></Line></Invoice>`;
    const cs = generateModelsFromXml(xml, {
      language: 'csharp',
      rootClassName: 'Invoice',
      useRecord: false,
      useJsonPropertyName: true,
      useNullable: false,
    });

    expect(cs).toContain('public class Invoice');
    expect(cs).toContain('[XmlAttribute("id")]');
    expect(cs).toContain('public int Id { get; set; }');
    expect(cs).toContain('public List<Line> Line { get; set; }');
    expect(cs).toContain('public class Line');
  });

  it('converts VB.NET to C# and C# back to VB.NET', () => {
    const vb = `' Sample class
Imports System.Collections.Generic
Public Class Greeter
    Public Property Name As String
    Public Function SayHello(ByVal count As Integer) As String
        Dim items As New List(Of String)
        If count > 0 AndAlso Name <> "" Then
            Return Name
        Else
            Return Nothing
        End If
    End Function
End Class`;

    const cs = convertVbToCSharp(vb);
    expect(cs).toContain('// Sample class');
    expect(cs).toContain('using System.Collections.Generic;');
    expect(cs).toContain('public class Greeter {');
    expect(cs).toContain('public string Name { get; set; }');
    expect(cs).toContain('public string SayHello(int count) {');
    expect(cs).toContain('if (count > 0 && Name != "") {');
    expect(cs).toContain('return null;');

    const roundTripVb = convertCSharpToVb(cs);
    expect(roundTripVb).toContain('Imports System.Collections.Generic');
    expect(roundTripVb).toContain('Public Class Greeter');
    expect(roundTripVb).toContain('Public Property Name As String');
    expect(roundTripVb).toContain('Public Function SayHello(count As Integer) As String');
    expect(roundTripVb).toContain('End Class');
  });

  it('encodes/decodes UTF-8 Base64 and decodes JWT tokens', () => {
    const text = 'Xin chào Việt Nam 🚀';
    const b64 = encodeBase64Utf8(text);
    expect(decodeBase64Utf8(b64)).toBe(text);

    const header = encodeBase64Utf8(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const payload = encodeBase64Utf8(
      JSON.stringify({ sub: 'dev-1', name: 'Huy', exp: 1893456000 }),
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const decoded = decodeJwt(`${header}.${payload}.sig123`);
    expect(decoded.valid).toBe(true);
    expect(decoded.payload?.name).toBe('Huy');
    expect(decoded.isExpired).toBe(false);

    const invalid = decodeJwt('bad-token');
    expect(invalid.valid).toBe(false);
  });

  it('builds standalone HTML document with escaped title', () => {
    const html = buildStandaloneHtmlDocument('Doc <1>', '<h1>Hello</h1>');
    expect(html).toContain('<title>Doc &lt;1&gt;</title>');
    expect(html).toContain('<h1>Hello</h1>');
  });
});
