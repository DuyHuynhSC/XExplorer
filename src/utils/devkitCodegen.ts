export interface ModelGenOptions {
  language: 'csharp' | 'vbnet';
  rootClassName: string;
  useRecord: boolean;
  useJsonPropertyName: boolean;
  useNullable: boolean;
}

export interface JwtDecodeResult {
  valid: boolean;
  error?: string;
  header: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
  signature: string;
  issuedAt?: string;
  expiresAt?: string;
  notBefore?: string;
  isExpired?: boolean;
}

function toPascalCase(raw: string): string {
  const cleaned = raw
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_]+/g, ' ')
    .trim();
  if (!cleaned) return 'Item';
  const parts = cleaned.split(/\s+|_+/).filter(Boolean);
  let res = parts
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');
  if (!res) res = 'Item';
  if (/^\d/.test(res)) res = `Item${res}`;
  return res;
}

function isIsoDateString(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/.test(
    val.trim(),
  );
}

interface GeneratedField {
  originalName: string;
  propName: string;
  typeName: string;
  isAttribute?: boolean;
}

interface GeneratedClass {
  name: string;
  fields: GeneratedField[];
}

function allocClassName(base: string, used: Set<string>): string {
  const clean = toPascalCase(base);
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let idx = 2;
  while (used.has(`${clean}${idx}`)) idx += 1;
  const unique = `${clean}${idx}`;
  used.add(unique);
  return unique;
}

function inferJsonType(
  value: unknown,
  hintName: string,
  opts: ModelGenOptions,
  classes: GeneratedClass[],
  usedNames: Set<string>,
): string {
  const cs = opts.language === 'csharp';
  const nullableSuffix = opts.useNullable ? '?' : '';

  if (value === null || value === undefined) {
    return cs ? (opts.useNullable ? 'object?' : 'object') : 'Object';
  }
  if (typeof value === 'boolean') {
    return cs ? 'bool' : 'Boolean';
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      if (value >= -2147483648 && value <= 2147483647) {
        return cs ? 'int' : 'Integer';
      }
      return cs ? 'long' : 'Long';
    }
    return cs ? 'double' : 'Double';
  }
  if (typeof value === 'string') {
    if (isIsoDateString(value)) {
      return 'DateTime';
    }
    return cs ? `string${nullableSuffix}` : 'String';
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return cs ? 'List<object>' : 'List(Of Object)';
    }
    const nonNull = value.filter((v) => v !== null && v !== undefined);
    if (nonNull.length === 0) {
      return cs ? 'List<object>' : 'List(Of Object)';
    }
    const allObjects = nonNull.every(
      (v) => typeof v === 'object' && !Array.isArray(v),
    );
    if (allObjects) {
      const merged: Record<string, unknown> = {};
      for (const obj of nonNull as Record<string, unknown>[]) {
        for (const [k, v] of Object.entries(obj)) {
          if (!(k in merged) || merged[k] === null || merged[k] === undefined) {
            merged[k] = v;
          }
        }
      }
      const singularHint = hintName.endsWith('s') && hintName.length > 2
        ? hintName.slice(0, -1)
        : `${hintName}Item`;
      const itemClass = buildJsonClass(
        merged,
        singularHint,
        opts,
        classes,
        usedNames,
      );
      return cs ? `List<${itemClass}>` : `List(Of ${itemClass})`;
    }
    const firstType = inferJsonType(
      nonNull[0],
      hintName,
      opts,
      classes,
      usedNames,
    ).replace(/\?$/, '');
    return cs ? `List<${firstType}>` : `List(Of ${firstType})`;
  }
  if (typeof value === 'object') {
    const clsName = buildJsonClass(
      value as Record<string, unknown>,
      hintName,
      opts,
      classes,
      usedNames,
    );
    return cs ? `${clsName}${nullableSuffix}` : clsName;
  }
  return cs ? 'object' : 'Object';
}

function buildJsonClass(
  obj: Record<string, unknown>,
  nameHint: string,
  opts: ModelGenOptions,
  classes: GeneratedClass[],
  usedNames: Set<string>,
): string {
  const className = allocClassName(nameHint, usedNames);
  const fields: GeneratedField[] = [];
  const usedProps = new Set<string>();

  for (const [key, val] of Object.entries(obj)) {
    let propName = toPascalCase(key);
    if (propName === className) propName = `${propName}Value`;
    if (usedProps.has(propName)) {
      let n = 2;
      while (usedProps.has(`${propName}${n}`)) n += 1;
      propName = `${propName}${n}`;
    }
    usedProps.add(propName);

    const typeName = inferJsonType(val, propName, opts, classes, usedNames);
    fields.push({
      originalName: key,
      propName,
      typeName,
    });
  }

  classes.unshift({ name: className, fields });
  return className;
}

function renderClasses(
  classes: GeneratedClass[],
  opts: ModelGenOptions,
  mode: 'json' | 'xml',
): string {
  if (opts.language === 'csharp') {
    const usings: string[] = ['using System;', 'using System.Collections.Generic;'];
    if (mode === 'json' && opts.useJsonPropertyName) {
      usings.push('using System.Text.Json.Serialization;');
    }
    if (mode === 'xml' && opts.useJsonPropertyName) {
      usings.push('using System.Xml.Serialization;');
    }

    const blocks = classes.map((cls) => {
      const kind = opts.useRecord ? 'record' : 'class';
      const lines: string[] = [`public ${kind} ${cls.name}`, '{'];
      for (const f of cls.fields) {
        if (opts.useJsonPropertyName) {
          if (mode === 'json') {
            lines.push(`    [JsonPropertyName("${f.originalName}")]`);
          } else if (f.isAttribute) {
            lines.push(`    [XmlAttribute("${f.originalName}")]`);
          } else {
            lines.push(`    [XmlElement("${f.originalName}")]`);
          }
        }
        const accessor = opts.useRecord ? '{ get; init; }' : '{ get; set; }';
        lines.push(`    public ${f.typeName} ${f.propName} ${accessor}`);
      }
      lines.push('}');
      return lines.join('\n');
    });

    return `${usings.join('\n')}\n\n${blocks.join('\n\n')}`;
  }

  // VB.NET
  const imports: string[] = ['Imports System', 'Imports System.Collections.Generic'];
  if (mode === 'json' && opts.useJsonPropertyName) {
    imports.push('Imports System.Text.Json.Serialization');
  }
  if (mode === 'xml' && opts.useJsonPropertyName) {
    imports.push('Imports System.Xml.Serialization');
  }

  const blocks = classes.map((cls) => {
    const lines: string[] = [`Public Class ${cls.name}`];
    for (const f of cls.fields) {
      if (opts.useJsonPropertyName) {
        if (mode === 'json') {
          lines.push(`    <JsonPropertyName("${f.originalName}")>`);
        } else if (f.isAttribute) {
          lines.push(`    <XmlAttribute("${f.originalName}")>`);
        } else {
          lines.push(`    <XmlElement("${f.originalName}")>`);
        }
      }
      lines.push(`    Public Property ${f.propName} As ${f.typeName}`);
    }
    lines.push('End Class');
    return lines.join('\n');
  });

  return `${imports.join('\n')}\n\n${blocks.join('\n\n')}`;
}

export function generateModelsFromJson(
  jsonText: string,
  options: ModelGenOptions,
): string {
  const trimmed = jsonText.trim();
  if (!trimmed) {
    throw new Error('Vui lòng dán nội dung JSON.');
  }
  const parsed: unknown = JSON.parse(trimmed);
  const classes: GeneratedClass[] = [];
  const usedNames = new Set<string>();
  const rootName = options.rootClassName.trim() || 'RootModel';

  if (Array.isArray(parsed)) {
    const firstObj = parsed.find(
      (item) => item !== null && typeof item === 'object' && !Array.isArray(item),
    ) as Record<string, unknown> | undefined;
    if (!firstObj) {
      throw new Error('Mảng JSON gốc không chứa object để sinh class.');
    }
    const merged: Record<string, unknown> = {};
    for (const item of parsed) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          if (!(k in merged) || merged[k] === null || merged[k] === undefined) {
            merged[k] = v;
          }
        }
      }
    }
    buildJsonClass(merged, rootName, options, classes, usedNames);
  } else if (parsed !== null && typeof parsed === 'object') {
    buildJsonClass(
      parsed as Record<string, unknown>,
      rootName,
      options,
      classes,
      usedNames,
    );
  } else {
    throw new Error('JSON gốc phải là Object hoặc Array chứa Object.');
  }

  return renderClasses(classes, options, 'json');
}

function inferPrimitiveFromText(
  raw: string,
  opts: ModelGenOptions,
): string {
  const cs = opts.language === 'csharp';
  const nullableSuffix = opts.useNullable ? '?' : '';
  const t = raw.trim();
  if (t === 'true' || t === 'false') {
    return cs ? 'bool' : 'Boolean';
  }
  if (/^-?\d+$/.test(t)) {
    const num = Number(t);
    if (num >= -2147483648 && num <= 2147483647) {
      return cs ? 'int' : 'Integer';
    }
    return cs ? 'long' : 'Long';
  }
  if (/^-?\d+\.\d+$/.test(t)) {
    return cs ? 'double' : 'Double';
  }
  if (isIsoDateString(t)) {
    return 'DateTime';
  }
  return cs ? `string${nullableSuffix}` : 'String';
}

function buildXmlClass(
  el: Element,
  nameHint: string,
  opts: ModelGenOptions,
  classes: GeneratedClass[],
  usedNames: Set<string>,
): string {
  const className = allocClassName(nameHint, usedNames);
  const fields: GeneratedField[] = [];
  const usedProps = new Set<string>();
  const cs = opts.language === 'csharp';
  const nullableSuffix = opts.useNullable ? '?' : '';

  for (const attr of Array.from(el.attributes)) {
    let propName = toPascalCase(attr.name);
    if (usedProps.has(propName)) propName = `${propName}Attr`;
    usedProps.add(propName);
    fields.push({
      originalName: attr.name,
      propName,
      typeName: inferPrimitiveFromText(attr.value, opts),
      isAttribute: true,
    });
  }

  const children = Array.from(el.children);
  const grouped = new Map<string, Element[]>();
  for (const child of children) {
    const arr = grouped.get(child.tagName) ?? [];
    arr.push(child);
    grouped.set(child.tagName, arr);
  }

  for (const [tag, group] of grouped.entries()) {
    let propName = toPascalCase(tag);
    if (propName === className) propName = `${propName}Value`;
    if (usedProps.has(propName)) {
      let n = 2;
      while (usedProps.has(`${propName}${n}`)) n += 1;
      propName = `${propName}${n}`;
    }
    usedProps.add(propName);

    const hasSubStructure = group.some(
      (g) => g.children.length > 0 || g.attributes.length > 0,
    );

    if (group.length > 1) {
      if (hasSubStructure) {
        const subName = buildXmlClass(
          group[0],
          tag,
          opts,
          classes,
          usedNames,
        );
        fields.push({
          originalName: tag,
          propName,
          typeName: cs ? `List<${subName}>` : `List(Of ${subName})`,
        });
      } else {
        const itemType = inferPrimitiveFromText(
          group[0].textContent ?? '',
          opts,
        ).replace(/\?$/, '');
        fields.push({
          originalName: tag,
          propName,
          typeName: cs ? `List<${itemType}>` : `List(Of ${itemType})`,
        });
      }
    } else {
      const single = group[0];
      if (hasSubStructure) {
        const subName = buildXmlClass(single, tag, opts, classes, usedNames);
        fields.push({
          originalName: tag,
          propName,
          typeName: cs ? `${subName}${nullableSuffix}` : subName,
        });
      } else {
        fields.push({
          originalName: tag,
          propName,
          typeName: inferPrimitiveFromText(single.textContent ?? '', opts),
        });
      }
    }
  }

  classes.unshift({ name: className, fields });
  return className;
}

export function generateModelsFromXml(
  xmlText: string,
  options: ModelGenOptions,
): string {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    throw new Error('Vui lòng dán nội dung XML.');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(trimmed, 'application/xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr || !doc.documentElement) {
    throw new Error('XML không hợp lệ. Vui lòng kiểm tra lại thẻ đóng/mở.');
  }

  const classes: GeneratedClass[] = [];
  const usedNames = new Set<string>();
  const rootName =
    options.rootClassName.trim() || doc.documentElement.tagName || 'RootModel';
  buildXmlClass(doc.documentElement, rootName, options, classes, usedNames);
  return renderClasses(classes, options, 'xml');
}

// ── VB.NET <-> C# Offline Converter ────────────────────────────────

const VB_TO_CS_TYPES: Array<[RegExp, string]> = [
  [/\bList\(Of\s+([^)]+)\)/gi, 'List<$1>'],
  [/\bDictionary\(Of\s+([^,]+),\s*([^)]+)\)/gi, 'Dictionary<$1, $2>'],
  [/\bIEnumerable\(Of\s+([^)]+)\)/gi, 'IEnumerable<$1>'],
  [/\bTask\(Of\s+([^)]+)\)/gi, 'Task<$1>'],
  [/\bNullable\(Of\s+([^)]+)\)/gi, '$1?'],
  [/\bInteger\b/gi, 'int'],
  [/\bInt32\b/gi, 'int'],
  [/\bInt64\b/gi, 'long'],
  [/\bLong\b/gi, 'long'],
  [/\bBoolean\b/gi, 'bool'],
  [/\bString\b/gi, 'string'],
  [/\bDouble\b/gi, 'double'],
  [/\bSingle\b/gi, 'float'],
  [/\bDecimal\b/gi, 'decimal'],
  [/\bObject\b/gi, 'object'],
  [/\bByte\b/gi, 'byte'],
];

const CS_TO_VB_TYPES: Array<[RegExp, string]> = [
  [/\bList<([^>]+)>/g, 'List(Of $1)'],
  [/\bDictionary<([^,]+),\s*([^>]+)>/g, 'Dictionary(Of $1, $2)'],
  [/\bIEnumerable<([^>]+)>/g, 'IEnumerable(Of $1)'],
  [/\bTask<([^>]+)>/g, 'Task(Of $1)'],
  [/\bint\b/g, 'Integer'],
  [/\blong\b/g, 'Long'],
  [/\bbool\b/g, 'Boolean'],
  [/\bstring\b/g, 'String'],
  [/\bdouble\b/g, 'Double'],
  [/\bfloat\b/g, 'Single'],
  [/\bdecimal\b/g, 'Decimal'],
  [/\bobject\b/g, 'Object'],
  [/\bbyte\b/g, 'Byte'],
];

function mapVbTypeToCs(t: string): string {
  let out = t.trim();
  for (const [re, rep] of VB_TO_CS_TYPES) {
    out = out.replace(re, rep);
  }
  return out;
}

function mapCsTypeToVb(t: string): string {
  let out = t.trim();
  for (const [re, rep] of CS_TO_VB_TYPES) {
    out = out.replace(re, rep);
  }
  return out;
}

function mapVbExprToCs(expr: string): string {
  return expr
    .replace(/\bNothing\b/gi, 'null')
    .replace(/\bTrue\b/gi, 'true')
    .replace(/\bFalse\b/gi, 'false')
    .replace(/\bMe\b/g, 'this')
    .replace(/\bAndAlso\b/gi, '&&')
    .replace(/\bOrElse\b/gi, '||')
    .replace(/\bNot\s+/gi, '!')
    .replace(/<>/g, '!=')
    .replace(/\bNew\s+([A-Za-z0-9_.]+)\(Of\s+([^)]+)\)/gi, 'new $1<$2>')
    .replace(/\bNew\s+/gi, 'new ');
}

function mapCsExprToVb(expr: string): string {
  return expr
    .replace(/\bnull\b/g, 'Nothing')
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bthis\b/g, 'Me')
    .replace(/&&/g, 'AndAlso')
    .replace(/\|\|/g, 'OrElse')
    .replace(/!=/g, '<>')
    .replace(/\bnew\s+([A-Za-z0-9_.]+)<([^>]+)>/g, 'New $1(Of $2)')
    .replace(/\bnew\s+/g, 'New ');
}

function convertVbParamsToCs(rawParams: string): string {
  if (!rawParams.trim()) return '';
  return rawParams
    .split(',')
    .map((p) => {
      const m = p
        .trim()
        .match(/^(?:ByVal\s+|ByRef\s+|Optional\s+)?([A-Za-z_]\w*)\s+As\s+(.+?)(?:\s*=\s*(.+))?$/i);
      if (!m) return p.trim();
      const name = m[1];
      const ty = mapVbTypeToCs(m[2]);
      const defVal = m[3] ? ` = ${mapVbExprToCs(m[3])}` : '';
      return `${ty} ${name}${defVal}`;
    })
    .join(', ');
}

function convertCsParamsToVb(rawParams: string): string {
  if (!rawParams.trim()) return '';
  return rawParams
    .split(',')
    .map((p) => {
      const m = p
        .trim()
        .match(/^(?:ref\s+|out\s+)?([A-Za-z0-9_<>\[\].?]+)\s+([A-Za-z_]\w*)(?:\s*=\s*(.+))?$/);
      if (!m) return p.trim();
      const ty = mapCsTypeToVb(m[1]);
      const name = m[2];
      const defVal = m[3] ? ` = ${mapCsExprToVb(m[3])}` : '';
      return `${name} As ${ty}${defVal}`;
    })
    .join(', ');
}

function mapAccessVbToCs(raw?: string): string {
  if (!raw) return '';
  const low = raw.trim().toLowerCase();
  if (low === 'friend') return 'internal';
  return low;
}

function mapAccessCsToVb(raw?: string): string {
  if (!raw) return '';
  const low = raw.trim().toLowerCase();
  if (low === 'internal') return 'Friend';
  if (low === 'public') return 'Public';
  if (low === 'private') return 'Private';
  if (low === 'protected') return 'Protected';
  return raw.trim();
}

export function convertVbToCSharp(vbCode: string): string {
  const lines = vbCode.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let indent = 0;
  let inSelect = false;
  let selectFirstCase = true;

  const push = (line: string) => {
    out.push(`${'    '.repeat(Math.max(0, indent))}${line}`);
  };

  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t) {
      out.push('');
      continue;
    }

    if (t.startsWith("'")) {
      push(`//${t.slice(1)}`);
      continue;
    }

    // End blocks
    if (/^End\s+(Class|Module|Structure|Interface|Namespace|Sub|Function|If|Try|While|Using|Select)\b/i.test(t)) {
      if (/^End\s+Select\b/i.test(t)) {
        if (!selectFirstCase) {
          indent = Math.max(0, indent - 1);
          push('break;');
        }
        inSelect = false;
      }
      indent = Math.max(0, indent - 1);
      push('}');
      continue;
    }

    if (/^Next\b/i.test(t)) {
      indent = Math.max(0, indent - 1);
      push('}');
      continue;
    }

    // Imports
    const impMatch = t.match(/^Imports\s+(.+)$/i);
    if (impMatch) {
      push(`using ${impMatch[1].trim()};`);
      continue;
    }

    // Namespace / Class / Interface / Structure / Module
    const typeMatch = t.match(
      /^(?:(Public|Private|Friend|Protected)\s+)?(Namespace|Class|Structure|Interface|Module)\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)$/i,
    );
    if (typeMatch) {
      const mod = mapAccessVbToCs(typeMatch[1]);
      const kwRaw = typeMatch[2].toLowerCase();
      const kw =
        kwRaw === 'structure'
          ? 'struct'
          : kwRaw === 'module'
            ? 'static class'
            : kwRaw;
      push(`${mod ? `${mod} ` : ''}${kw} ${typeMatch[3]} {`);
      indent += 1;
      continue;
    }

    // Property
    const propMatch = t.match(
      /^(?:(Public|Private|Friend|Protected)\s+)?(?:(Shared|ReadOnly)\s+)?Property\s+([A-Za-z_]\w*)\s+As\s+(.+?)(?:\s*=\s*(.+))?$/i,
    );
    if (propMatch) {
      const mod = mapAccessVbToCs(propMatch[1]) || 'public';
      const isStatic = propMatch[2]?.toLowerCase() === 'shared' ? 'static ' : '';
      const isReadOnly = propMatch[2]?.toLowerCase() === 'readonly';
      const ty = mapVbTypeToCs(propMatch[4]);
      const accessor = isReadOnly ? '{ get; }' : '{ get; set; }';
      const init = propMatch[5] ? ` = ${mapVbExprToCs(propMatch[5])};` : '';
      push(`${mod} ${isStatic}${ty} ${propMatch[3]} ${accessor}${init}`);
      continue;
    }

    // Sub / Function
    const fnMatch = t.match(
      /^(?:(Public|Private|Friend|Protected)\s+)?(?:(Shared|Async|Overrides)\s+)?(Sub|Function)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)(?:\s+As\s+(.+))?$/i,
    );
    if (fnMatch) {
      const mod = mapAccessVbToCs(fnMatch[1]) || 'public';
      const extraRaw = fnMatch[2]?.toLowerCase();
      const extra =
        extraRaw === 'shared'
          ? 'static '
          : extraRaw === 'async'
            ? 'async '
            : extraRaw === 'overrides'
              ? 'override '
              : '';
      const ret =
        fnMatch[3].toLowerCase() === 'sub'
          ? 'void'
          : mapVbTypeToCs(fnMatch[6] ?? 'object');
      const params = convertVbParamsToCs(fnMatch[5]);
      push(`${mod} ${extra}${ret} ${fnMatch[4]}(${params}) {`);
      indent += 1;
      continue;
    }

    // Dim local var
    const dimMatch = t.match(
      /^Dim\s+([A-Za-z_]\w*)(?:\s+As\s+([^=]+))?(?:\s*=\s*(.+))?$/i,
    );
    if (dimMatch) {
      const ty = dimMatch[2] ? mapVbTypeToCs(dimMatch[2]) : 'var';
      const init = dimMatch[3] ? ` = ${mapVbExprToCs(dimMatch[3])}` : '';
      push(`${ty} ${dimMatch[1]}${init};`);
      continue;
    }

    // If / ElseIf / Else
    const ifMatch = t.match(/^If\s+(.+?)\s+Then$/i);
    if (ifMatch) {
      push(`if (${mapVbExprToCs(ifMatch[1])}) {`);
      indent += 1;
      continue;
    }
    const elseIfMatch = t.match(/^ElseIf\s+(.+?)\s+Then$/i);
    if (elseIfMatch) {
      indent = Math.max(0, indent - 1);
      push(`} else if (${mapVbExprToCs(elseIfMatch[1])}) {`);
      indent += 1;
      continue;
    }
    if (/^Else$/i.test(t)) {
      indent = Math.max(0, indent - 1);
      push('} else {');
      indent += 1;
      continue;
    }

    // For Each
    const feMatch = t.match(
      /^For\s+Each\s+([A-Za-z_]\w*)(?:\s+As\s+([^\s]+))?\s+In\s+(.+)$/i,
    );
    if (feMatch) {
      const ty = feMatch[2] ? mapVbTypeToCs(feMatch[2]) : 'var';
      push(`foreach (${ty} ${feMatch[1]} in ${mapVbExprToCs(feMatch[3])}) {`);
      indent += 1;
      continue;
    }

    // While
    const whileMatch = t.match(/^While\s+(.+)$/i);
    if (whileMatch) {
      push(`while (${mapVbExprToCs(whileMatch[1])}) {`);
      indent += 1;
      continue;
    }

    // Try / Catch / Finally
    if (/^Try$/i.test(t)) {
      push('try {');
      indent += 1;
      continue;
    }
    const catchMatch = t.match(/^Catch(?:\s+([A-Za-z_]\w*)\s+As\s+(.+))?$/i);
    if (catchMatch) {
      indent = Math.max(0, indent - 1);
      if (catchMatch[1] && catchMatch[2]) {
        push(`} catch (${mapVbTypeToCs(catchMatch[2])} ${catchMatch[1]}) {`);
      } else {
        push('} catch {');
      }
      indent += 1;
      continue;
    }
    if (/^Finally$/i.test(t)) {
      indent = Math.max(0, indent - 1);
      push('} finally {');
      indent += 1;
      continue;
    }

    // Select Case
    const selectMatch = t.match(/^Select\s+Case\s+(.+)$/i);
    if (selectMatch) {
      push(`switch (${mapVbExprToCs(selectMatch[1])}) {`);
      indent += 1;
      inSelect = true;
      selectFirstCase = true;
      continue;
    }
    if (inSelect && /^Case\s+Else$/i.test(t)) {
      if (!selectFirstCase) {
        indent = Math.max(0, indent - 1);
        push('break;');
      }
      push('default:');
      indent += 1;
      selectFirstCase = false;
      continue;
    }
    if (inSelect) {
      const caseMatch = t.match(/^Case\s+(.+)$/i);
      if (caseMatch) {
        if (!selectFirstCase) {
          indent = Math.max(0, indent - 1);
          push('break;');
        }
        push(`case ${mapVbExprToCs(caseMatch[1])}:`);
        indent += 1;
        selectFirstCase = false;
        continue;
      }
    }

    // Return
    const retMatch = t.match(/^Return(?:\s+(.+))?$/i);
    if (retMatch) {
      push(
        retMatch[1] ? `return ${mapVbExprToCs(retMatch[1])};` : 'return;',
      );
      continue;
    }

    // Fallback statement
    push(`${mapVbExprToCs(t)};`);
  }

  return out.join('\n');
}

export function convertCSharpToVb(csCode: string): string {
  const lines = csCode.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const blockStack: string[] = [];
  let indent = 0;

  const push = (line: string) => {
    out.push(`${'    '.repeat(Math.max(0, indent))}${line}`);
  };

  for (const rawLine of lines) {
    let t = rawLine.trim();
    if (!t) {
      out.push('');
      continue;
    }

    if (t.startsWith('//')) {
      push(`'${t.slice(2)}`);
      continue;
    }

    if (t === '{') {
      continue;
    }

    // Closing brace
    if (t.startsWith('}')) {
      const rest = t.slice(1).trim();
      if (/^else\s+if\s*\((.+)\)\s*\{?$/i.test(rest)) {
        const m = rest.match(/^else\s+if\s*\((.+)\)\s*\{?$/i)!;
        indent = Math.max(0, indent - 1);
        push(`ElseIf ${mapCsExprToVb(m[1])} Then`);
        indent += 1;
        continue;
      }
      if (/^else\s*\{?$/i.test(rest)) {
        indent = Math.max(0, indent - 1);
        push('Else');
        indent += 1;
        continue;
      }
      if (/^catch\b/i.test(rest)) {
        indent = Math.max(0, indent - 1);
        const cm = rest.match(/^catch\s*\(([^)\s]+)\s+([A-Za-z_]\w*)\)\s*\{?$/);
        if (cm) {
          push(`Catch ${cm[2]} As ${mapCsTypeToVb(cm[1])}`);
        } else {
          push('Catch');
        }
        indent += 1;
        continue;
      }
      if (/^finally\s*\{?$/i.test(rest)) {
        indent = Math.max(0, indent - 1);
        push('Finally');
        indent += 1;
        continue;
      }

      indent = Math.max(0, indent - 1);
      const popped = blockStack.pop() ?? 'If';
      push(popped === 'For' ? 'Next' : `End ${popped}`);
      continue;
    }

    // using
    const usingMatch = t.match(/^using\s+([^;(]+);$/);
    if (usingMatch) {
      push(`Imports ${usingMatch[1].trim()}`);
      continue;
    }

    // Namespace / Class / Struct / Interface
    const typeMatch = t.match(
      /^(?:(public|private|internal|protected)\s+)?(?:static\s+)?(namespace|class|struct|interface)\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\{?$/,
    );
    if (typeMatch) {
      const mod = mapAccessCsToVb(typeMatch[1]);
      const kwRaw = typeMatch[2].toLowerCase();
      const kw =
        kwRaw === 'struct'
          ? 'Structure'
          : kwRaw.charAt(0).toUpperCase() + kwRaw.slice(1);
      push(`${mod ? `${mod} ` : ''}${kw} ${typeMatch[3]}`);
      indent += 1;
      blockStack.push(kw);
      continue;
    }

    // Auto-property
    const propMatch = t.match(
      /^(?:(public|private|internal|protected)\s+)?(?:(static)\s+)?([A-Za-z0-9_<>\[\].?]+)\s+([A-Za-z_]\w*)\s*\{\s*get;\s*(?:set;|init;)?\s*\}(?:\s*=\s*(.+?);)?$/,
    );
    if (propMatch) {
      const mod = mapAccessCsToVb(propMatch[1]) || 'Public';
      const isStatic = propMatch[2] ? 'Shared ' : '';
      const ty = mapCsTypeToVb(propMatch[3]);
      const init = propMatch[5] ? ` = ${mapCsExprToVb(propMatch[5])}` : '';
      push(`${mod} ${isStatic}Property ${propMatch[4]} As ${ty}${init}`);
      continue;
    }

    // Method
    const fnMatch = t.match(
      /^(?:(public|private|internal|protected)\s+)?(?:(static|async|override)\s+)?([A-Za-z0-9_<>\[\].?]+)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{?$/,
    );
    if (fnMatch && !['if', 'while', 'foreach', 'for', 'switch'].includes(fnMatch[3])) {
      const mod = mapAccessCsToVb(fnMatch[1]) || 'Public';
      const extraRaw = fnMatch[2];
      const extra =
        extraRaw === 'static'
          ? 'Shared '
          : extraRaw === 'async'
            ? 'Async '
            : extraRaw === 'override'
              ? 'Overrides '
              : '';
      const retRaw = fnMatch[3];
      const isSub = retRaw === 'void';
      const kind = isSub ? 'Sub' : 'Function';
      const params = convertCsParamsToVb(fnMatch[5]);
      const retPart = isSub ? '' : ` As ${mapCsTypeToVb(retRaw)}`;
      push(`${mod} ${extra}${kind} ${fnMatch[4]}(${params})${retPart}`);
      indent += 1;
      blockStack.push(kind);
      continue;
    }

    // foreach
    const feMatch = t.match(
      /^foreach\s*\(\s*([A-Za-z0-9_<>\[\].?]+)\s+([A-Za-z_]\w*)\s+in\s+(.+)\)\s*\{?$/,
    );
    if (feMatch) {
      const ty = feMatch[1] === 'var' ? '' : ` As ${mapCsTypeToVb(feMatch[1])}`;
      push(`For Each ${feMatch[2]}${ty} In ${mapCsExprToVb(feMatch[3])}`);
      indent += 1;
      blockStack.push('For');
      continue;
    }

    // if / while / try
    const ifMatch = t.match(/^if\s*\((.+)\)\s*\{?$/);
    if (ifMatch) {
      push(`If ${mapCsExprToVb(ifMatch[1])} Then`);
      indent += 1;
      blockStack.push('If');
      continue;
    }
    const whileMatch = t.match(/^while\s*\((.+)\)\s*\{?$/);
    if (whileMatch) {
      push(`While ${mapCsExprToVb(whileMatch[1])}`);
      indent += 1;
      blockStack.push('While');
      continue;
    }
    if (/^try\s*\{?$/.test(t)) {
      push('Try');
      indent += 1;
      blockStack.push('Try');
      continue;
    }

    // Local var declaration
    const cleanStmt = t.endsWith(';') ? t.slice(0, -1).trim() : t;
    const varMatch = cleanStmt.match(
      /^(var|[A-Za-z0-9_<>\[\].?]+)\s+([A-Za-z_]\w*)(?:\s*=\s*(.+))?$/,
    );
    if (varMatch && varMatch[1] !== 'return') {
      const ty =
        varMatch[1] === 'var' ? '' : ` As ${mapCsTypeToVb(varMatch[1])}`;
      const init = varMatch[3] ? ` = ${mapCsExprToVb(varMatch[3])}` : '';
      push(`Dim ${varMatch[2]}${ty}${init}`);
      continue;
    }

    // return
    const retMatch = cleanStmt.match(/^return(?:\s+(.+))?$/);
    if (retMatch) {
      push(retMatch[1] ? `Return ${mapCsExprToVb(retMatch[1])}` : 'Return');
      continue;
    }

    push(mapCsExprToVb(cleanStmt));
  }

  return out.join('\n');
}

// ── UTF-8 Base64 & JWT ─────────────────────────────────────────────

export function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function decodeBase64Utf8(base64: string): string {
  const normalized = base64.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function formatUnixTimestamp(ts: unknown): string | undefined {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return undefined;
  return new Date(ts * 1000).toLocaleString('vi-VN');
}

export function decodeJwt(token: string): JwtDecodeResult {
  const trimmed = token.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'Chưa nhập JWT token.',
      header: null,
      payload: null,
      signature: '',
    };
  }
  const parts = trimmed.split('.');
  if (parts.length < 2 || parts.length > 3) {
    return {
      valid: false,
      error: 'JWT phải gồm 2 hoặc 3 phần phân cách bởi dấu chấm (.).',
      header: null,
      payload: null,
      signature: '',
    };
  }

  try {
    const header = JSON.parse(decodeBase64Utf8(parts[0])) as Record<
      string,
      unknown
    >;
    const payload = JSON.parse(decodeBase64Utf8(parts[1])) as Record<
      string,
      unknown
    >;
    const exp = typeof payload.exp === 'number' ? payload.exp : undefined;
    const isExpired =
      exp !== undefined ? Date.now() >= exp * 1000 : undefined;

    return {
      valid: true,
      header,
      payload,
      signature: parts[2] ?? '',
      issuedAt: formatUnixTimestamp(payload.iat),
      expiresAt: formatUnixTimestamp(payload.exp),
      notBefore: formatUnixTimestamp(payload.nbf),
      isExpired,
    };
  } catch (err) {
    return {
      valid: false,
      error: `Không giải mã được JWT: ${err instanceof Error ? err.message : String(err)}`,
      header: null,
      payload: null,
      signature: '',
    };
  }
}

export function buildStandaloneHtmlDocument(
  title: string,
  bodyHtml: string,
): string {
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 880px; margin: 40px auto; padding: 0 24px; line-height: 1.65; color: #1f2328; background: #ffffff; }
    h1, h2, h3, h4 { margin-top: 1.4em; margin-bottom: 0.6em; font-weight: 600; border-bottom: 1px solid #eaecef; padding-bottom: 0.25em; }
    code { background: #f6f8fa; padding: 0.15em 0.35em; border-radius: 4px; font-family: Consolas, monospace; font-size: 0.9em; }
    pre { background: #f6f8fa; padding: 14px 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #d0d7de; }
    pre code { background: none; padding: 0; }
    table { border-collapse: collapse; width: 100%; margin: 16px 0; }
    th, td { border: 1px solid #d0d7de; padding: 8px 12px; text-align: left; }
    th { background: #f6f8fa; font-weight: 600; }
    blockquote { border-left: 4px solid #0969da; margin: 12px 0; padding: 4px 16px; color: #57606a; background: #f6f8fa; }
    a { color: #0969da; }
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
