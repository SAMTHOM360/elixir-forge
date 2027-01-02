import type { Node, Tree } from 'web-tree-sitter'
import { computeSha256 } from '../freshness/file-freshness.js'
import type { SupportedLanguage } from './wasm-loader.js'

export type SymbolKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'method'
  | 'const'
  | 'struct'
  | 'trait'
  | 'impl'

export interface ExtractedSymbol {
  name: string
  kind: SymbolKind
  signature: string
  line: number
  exported: boolean
}

export interface ExtractedImport {
  specifier: string
  names: string[]
}

export interface FileAstInfo {
  relPath: string
  language: SupportedLanguage
  contentSha256: string
  symbolSha256: string
  symbols: ExtractedSymbol[]
  imports: ExtractedImport[]
  referencedIdentifiers: string[]
}

function normalizeSig(raw: string, maxLen = 180): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxLen) return collapsed
  return `${collapsed.slice(0, maxLen - 3)}...`
}

function stripQuotes(text: string): string {
  return text.replace(/^['"`]|['"`]$/g, '').trim()
}

function headerBeforeBody(node: Node, bodyChildTypes: string[] = ['statement_block', 'class_body', 'interface_body', 'enum_body', 'object_type', 'block', 'declaration_list', 'field_declaration_list']): string {
  const bodyField = node.childForFieldName('body')
  if (bodyField) {
    const prefix = node.text.slice(0, Math.max(0, bodyField.startIndex - node.startIndex))
    return normalizeSig(prefix.replace(/[\s{:]+$/, ''))
  }
  for (const child of node.namedChildren) {
    if (bodyChildTypes.includes(child.type)) {
      const prefix = node.text.slice(0, Math.max(0, child.startIndex - node.startIndex))
      return normalizeSig(prefix.replace(/[\s{:]+$/, ''))
    }
  }
  return normalizeSig(node.text)
}

/** Computes a deterministic, comment/whitespace/line-number-invariant hash of a file's symbol API surface. */
export function computeSymbolSha256(symbols: ExtractedSymbol[]): string {
  const canonical = symbols
    .map((s) => [s.kind, s.name, s.signature, s.exported] as const)
    .sort((a, b) => {
      const ka = `${a[0]}:${a[1]}:${a[2]}:${a[3]}`
      const kb = `${b[0]}:${b[1]}:${b[2]}:${b[3]}`
      return ka.localeCompare(kb)
    })
  return computeSha256(JSON.stringify(canonical))
}

function collectReferencedIdentifiers(root: Node, declaredNames: Set<string>): string[] {
  const refs = new Set<string>()
  const stack: Node[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (
      node.type === 'identifier' ||
      node.type === 'type_identifier' ||
      node.type === 'property_identifier'
    ) {
      const name = node.text
      if (name.length >= 2 && !declaredNames.has(name)) {
        refs.add(name)
      }
    }
    for (let i = node.namedChildren.length - 1; i >= 0; i -= 1) {
      const child = node.namedChildren[i]
      if (child) stack.push(child)
    }
  }
  return Array.from(refs).sort()
}

function extractTsLike(root: Node): { symbols: ExtractedSymbol[]; imports: ExtractedImport[] } {
  const symbols: ExtractedSymbol[] = []
  const imports: ExtractedImport[] = []

  const handleDecl = (node: Node, exported: boolean) => {
    if (node.type === 'function_declaration' || node.type === 'generator_function_declaration') {
      const nameNode = node.childForFieldName('name')
      if (!nameNode) return
      symbols.push({
        name: nameNode.text,
        kind: 'function',
        signature: `${exported ? 'export ' : ''}${headerBeforeBody(node)}`,
        line: node.startPosition.row + 1,
        exported
      })
    } else if (node.type === 'class_declaration' || node.type === 'abstract_class_declaration') {
      const nameNode = node.childForFieldName('name')
      if (!nameNode) return
      symbols.push({
        name: nameNode.text,
        kind: 'class',
        signature: `${exported ? 'export ' : ''}${headerBeforeBody(node)}`,
        line: node.startPosition.row + 1,
        exported
      })
      const body = node.childForFieldName('body')
      if (body) {
        for (const member of body.namedChildren) {
          if (member.type === 'method_definition' || member.type === 'public_field_definition') {
            const mName = member.childForFieldName('name')?.text
            if (!mName || mName === 'constructor') continue
            const prefix = member.type === 'method_definition' ? `${nameNode.text}.${mName}` : `${nameNode.text}.${mName}`
            symbols.push({
              name: prefix,
              kind: 'method',
              signature: headerBeforeBody(member),
              line: member.startPosition.row + 1,
              exported
            })
          }
        }
      }
    } else if (node.type === 'interface_declaration') {
      const nameNode = node.childForFieldName('name')
      if (!nameNode) return
      symbols.push({
        name: nameNode.text,
        kind: 'interface',
        signature: `${exported ? 'export ' : ''}${headerBeforeBody(node)}`,
        line: node.startPosition.row + 1,
        exported
      })
    } else if (node.type === 'type_alias_declaration') {
      const nameNode = node.childForFieldName('name')
      if (!nameNode) return
      symbols.push({
        name: nameNode.text,
        kind: 'type',
        signature: normalizeSig(`${exported ? 'export ' : ''}${node.text}`),
        line: node.startPosition.row + 1,
        exported
      })
    } else if (node.type === 'enum_declaration') {
      const nameNode = node.childForFieldName('name')
      if (!nameNode) return
      symbols.push({
        name: nameNode.text,
        kind: 'enum',
        signature: `${exported ? 'export ' : ''}${headerBeforeBody(node)}`,
        line: node.startPosition.row + 1,
        exported
      })
    } else if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
      for (const decl of node.namedChildren) {
        if (decl.type !== 'variable_declarator') continue
        const nameNode = decl.childForFieldName('name')
        const valueNode = decl.childForFieldName('value')
        if (!nameNode || nameNode.type !== 'identifier') continue
        const isFnValue = valueNode?.type === 'arrow_function' || valueNode?.type === 'function_expression'
        if (!exported && !isFnValue) continue
        const sig = isFnValue
          ? `${exported ? 'export ' : ''}const ${nameNode.text} = ${headerBeforeBody(valueNode!)}`
          : normalizeSig(`${exported ? 'export ' : ''}const ${nameNode.text}${decl.childForFieldName('type')?.text ?? ''}`)
        symbols.push({
          name: nameNode.text,
          kind: isFnValue ? 'function' : 'const',
          signature: sig,
          line: decl.startPosition.row + 1,
          exported
        })
      }
    }
  }

  const handleImportOrReExport = (node: Node) => {
    const sourceNode = node.childForFieldName('source')
    if (!sourceNode) return
    const specifier = stripQuotes(sourceNode.text)
    const names: string[] = []
    for (const child of node.namedChildren) {
      if (child.type === 'import_clause' || child.type === 'export_clause') {
        const stack: Node[] = [child]
        while (stack.length > 0) {
          const curr = stack.pop()!
          if (curr.type === 'import_specifier' || curr.type === 'export_specifier') {
            const nameField = curr.childForFieldName('name') ?? curr.namedChildren[0]
            if (nameField) names.push(nameField.text)
          } else if (curr.type === 'identifier' && (curr.parent?.type === 'import_clause' || curr.parent?.type === 'namespace_import')) {
            names.push(curr.text)
          } else {
            for (const c of curr.namedChildren) stack.push(c)
          }
        }
      }
    }
    imports.push({ specifier, names: Array.from(new Set(names)) })
  }

  for (const child of root.namedChildren) {
    if (child.type === 'import_statement') {
      handleImportOrReExport(child)
    } else if (child.type === 'export_statement') {
      if (child.childForFieldName('source')) {
        handleImportOrReExport(child)
      }
      const decl = child.childForFieldName('declaration')
      if (decl) {
        handleDecl(decl, true)
      } else {
        for (const sub of child.namedChildren) {
          handleDecl(sub, true)
        }
      }
    } else {
      handleDecl(child, false)
    }
  }

  return { symbols, imports }
}

function extractPython(root: Node): { symbols: ExtractedSymbol[]; imports: ExtractedImport[] } {
  const symbols: ExtractedSymbol[] = []
  const imports: ExtractedImport[] = []

  const visitTop = (node: Node) => {
    if (node.type === 'decorated_definition') {
      const def = node.childForFieldName('definition')
      if (def) visitTop(def)
      return
    }
    if (node.type === 'function_definition') {
      const name = node.childForFieldName('name')?.text
      if (!name) return
      symbols.push({
        name,
        kind: 'function',
        signature: headerBeforeBody(node),
        line: node.startPosition.row + 1,
        exported: !name.startsWith('_')
      })
    } else if (node.type === 'class_definition') {
      const name = node.childForFieldName('name')?.text
      if (!name) return
      const exported = !name.startsWith('_')
      symbols.push({
        name,
        kind: 'class',
        signature: headerBeforeBody(node),
        line: node.startPosition.row + 1,
        exported
      })
      const body = node.childForFieldName('body')
      if (body) {
        for (const member of body.namedChildren) {
          const fn = member.type === 'decorated_definition' ? member.childForFieldName('definition') : member
          if (fn?.type === 'function_definition') {
            const mName = fn.childForFieldName('name')?.text
            if (!mName) continue
            symbols.push({
              name: `${name}.${mName}`,
              kind: 'method',
              signature: headerBeforeBody(fn),
              line: fn.startPosition.row + 1,
              exported: exported && !mName.startsWith('_')
            })
          }
        }
      }
    } else if (node.type === 'import_statement') {
      for (const child of node.namedChildren) {
        if (child.type === 'dotted_name') {
          imports.push({ specifier: child.text, names: [child.text] })
        } else if (child.type === 'aliased_import') {
          const target = child.childForFieldName('name')?.text
          if (target) imports.push({ specifier: target, names: [target] })
        }
      }
    } else if (node.type === 'import_from_statement') {
      const mod = node.childForFieldName('module_name')?.text ?? ''
      const names: string[] = []
      for (const child of node.namedChildren) {
        if (child === node.childForFieldName('module_name')) continue
        if (child.type === 'dotted_name') names.push(child.text)
        if (child.type === 'aliased_import') {
          const n = child.childForFieldName('name')?.text
          if (n) names.push(n)
        }
      }
      imports.push({ specifier: mod, names })
    }
  }

  for (const child of root.namedChildren) visitTop(child)
  return { symbols, imports }
}

function extractGo(root: Node): { symbols: ExtractedSymbol[]; imports: ExtractedImport[] } {
  const symbols: ExtractedSymbol[] = []
  const imports: ExtractedImport[] = []

  const isExportedGo = (name: string) => /^[A-Z]/.test(name)

  for (const child of root.namedChildren) {
    if (child.type === 'function_declaration') {
      const name = child.childForFieldName('name')?.text
      if (!name) continue
      symbols.push({
        name,
        kind: 'function',
        signature: headerBeforeBody(child),
        line: child.startPosition.row + 1,
        exported: isExportedGo(name)
      })
    } else if (child.type === 'method_declaration') {
      const name = child.childForFieldName('name')?.text
      if (!name) continue
      symbols.push({
        name,
        kind: 'method',
        signature: headerBeforeBody(child),
        line: child.startPosition.row + 1,
        exported: isExportedGo(name)
      })
    } else if (child.type === 'type_declaration') {
      for (const spec of child.namedChildren) {
        if (spec.type !== 'type_spec') continue
        const name = spec.childForFieldName('name')?.text
        const typeNode = spec.childForFieldName('type')
        if (!name) continue
        const kind: SymbolKind =
          typeNode?.type === 'struct_type'
            ? 'struct'
            : typeNode?.type === 'interface_type'
              ? 'interface'
              : 'type'
        symbols.push({
          name,
          kind,
          signature: headerBeforeBody(spec),
          line: spec.startPosition.row + 1,
          exported: isExportedGo(name)
        })
      }
    } else if (child.type === 'import_declaration') {
      const stack: Node[] = [child]
      while (stack.length > 0) {
        const curr = stack.pop()!
        if (curr.type === 'import_spec') {
          const p = curr.childForFieldName('path')?.text
          if (p) imports.push({ specifier: stripQuotes(p), names: [] })
        } else {
          for (const c of curr.namedChildren) stack.push(c)
        }
      }
    }
  }

  return { symbols, imports }
}

function extractRust(root: Node): { symbols: ExtractedSymbol[]; imports: ExtractedImport[] } {
  const symbols: ExtractedSymbol[] = []
  const imports: ExtractedImport[] = []

  const hasPub = (node: Node) =>
    node.namedChildren.some((c) => c.type === 'visibility_modifier' && c.text.startsWith('pub'))

  for (const child of root.namedChildren) {
    if (child.type === 'function_item') {
      const name = child.childForFieldName('name')?.text
      if (!name) continue
      symbols.push({
        name,
        kind: 'function',
        signature: headerBeforeBody(child),
        line: child.startPosition.row + 1,
        exported: hasPub(child)
      })
    } else if (child.type === 'struct_item' || child.type === 'enum_item' || child.type === 'trait_item' || child.type === 'type_item') {
      const name = child.childForFieldName('name')?.text
      if (!name) continue
      const kind: SymbolKind =
        child.type === 'struct_item'
          ? 'struct'
          : child.type === 'enum_item'
            ? 'enum'
            : child.type === 'trait_item'
              ? 'trait'
              : 'type'
      symbols.push({
        name,
        kind,
        signature: headerBeforeBody(child),
        line: child.startPosition.row + 1,
        exported: hasPub(child)
      })
    } else if (child.type === 'impl_item') {
      const typeName = child.childForFieldName('type')?.text ?? 'impl'
      symbols.push({
        name: typeName,
        kind: 'impl',
        signature: headerBeforeBody(child),
        line: child.startPosition.row + 1,
        exported: false
      })
      const body = child.childForFieldName('body')
      if (body) {
        for (const item of body.namedChildren) {
          if (item.type === 'function_item') {
            const mName = item.childForFieldName('name')?.text
            if (!mName) continue
            symbols.push({
              name: `${typeName}.${mName}`,
              kind: 'method',
              signature: headerBeforeBody(item),
              line: item.startPosition.row + 1,
              exported: hasPub(item)
            })
          }
        }
      }
    } else if (child.type === 'use_declaration') {
      const spec = normalizeSig(child.text.replace(/^pub\s+/, '').replace(/^use\s+/, '').replace(/;$/, ''))
      if (spec) imports.push({ specifier: spec, names: [] })
    }
  }

  return { symbols, imports }
}

export function extractAstInfoFromTree(
  relPath: string,
  language: SupportedLanguage,
  source: string,
  tree: Tree
): FileAstInfo {
  const root = tree.rootNode
  const extracted =
    language === 'python'
      ? extractPython(root)
      : language === 'go'
        ? extractGo(root)
        : language === 'rust'
          ? extractRust(root)
          : extractTsLike(root)

  const declaredNames = new Set(extracted.symbols.map((s) => s.name))
  const referencedIdentifiers = collectReferencedIdentifiers(root, declaredNames)
  const contentSha256 = computeSha256(source)
  const symbolSha256 = computeSymbolSha256(extracted.symbols)

  return {
    relPath,
    language,
    contentSha256,
    symbolSha256,
    symbols: extracted.symbols,
    imports: extracted.imports,
    referencedIdentifiers
  }
}
