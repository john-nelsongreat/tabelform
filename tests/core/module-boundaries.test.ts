import { readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'

const sourceRoot = fileURLToPath(new URL('../../src/', import.meta.url))

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(?:ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : []
  })
}

function importedSpecifiers(filePath: string): string[] {
  const source = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true)
  const imports: string[] = []
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return imports
}

function resolveSourceImport(importer: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return resolve(sourceRoot, specifier.slice(2))
  if (specifier.startsWith('.')) return resolve(dirname(importer), specifier)
  return null
}

function relativeSourcePath(path: string): string {
  return relative(sourceRoot, path).split(sep).join('/')
}

function isWithin(path: string, directory: string): boolean {
  return path === directory || path.startsWith(directory + '/')
}

describe('application module boundaries', () => {
  test('CSV and shared engines do not import Excel engine internals', () => {
    const violations: string[] = []
    for (const importer of sourceFiles(sourceRoot)) {
      const importerPath = relativeSourcePath(importer)
      const isCsvEngine =
        isWithin(importerPath, 'core/import') ||
        isWithin(importerPath, 'core/operations') ||
        isWithin(importerPath, 'core/export') ||
        isWithin(importerPath, 'core/recipes')
      if (!isCsvEngine) continue

      for (const specifier of importedSpecifiers(importer)) {
        const target = resolveSourceImport(importer, specifier)
        if (target && isWithin(relativeSourcePath(target), 'core/excel')) {
          violations.push(importerPath + ' -> ' + relativeSourcePath(target))
        }
      }
    }
    expect(violations).toEqual([])
  })

  test('Excel engine imports only its own modules, shared types/expression primitives, and the approved file-detection utilities', () => {
    const allowedExternal = new Set(['fflate', 'saxen', 'zod'])
    const allowedInternal = [
      'core/excel',
      'core/types',
      'core/shared/expression.ts',
      'core/import/detect-format',
      'core/import/limits',
    ]
    const violations: string[] = []

    for (const importer of sourceFiles(resolve(sourceRoot, 'core/excel'))) {
      const importerPath = relativeSourcePath(importer)
      for (const specifier of importedSpecifiers(importer)) {
        const target = resolveSourceImport(importer, specifier)
        if (!target) {
          const packageName = specifier.startsWith('@')
            ? specifier.split('/').slice(0, 2).join('/')
            : specifier.split('/')[0]!
          if (!allowedExternal.has(packageName)) violations.push(importerPath + ' -> package ' + specifier)
          continue
        }
        const targetPath = relativeSourcePath(target)
        if (!allowedInternal.some((allowed) => targetPath === allowed || isWithin(targetPath, allowed))) {
          violations.push(importerPath + ' -> ' + targetPath)
        }
      }
    }
    expect(violations).toEqual([])
  })

  test('core, compute and worker layers never import presentation code', () => {
    const violations: string[] = []
    for (const importer of sourceFiles(sourceRoot)) {
      const importerPath = relativeSourcePath(importer)
      const protectedLayer =
        isWithin(importerPath, 'core') ||
        isWithin(importerPath, 'compute') ||
        isWithin(importerPath, 'worker')
      if (!protectedLayer) continue

      for (const specifier of importedSpecifiers(importer)) {
        const target = resolveSourceImport(importer, specifier)
        if (target && isWithin(relativeSourcePath(target), 'ui')) {
          violations.push(importerPath + ' -> ' + relativeSourcePath(target))
        }
      }
    }
    expect(violations).toEqual([])
  })

  test('UI does not reach directly into worker implementation', () => {
    const violations: string[] = []
    for (const importer of sourceFiles(resolve(sourceRoot, 'ui'))) {
      const importerPath = relativeSourcePath(importer)
      for (const specifier of importedSpecifiers(importer)) {
        const target = resolveSourceImport(importer, specifier)
        if (target && isWithin(relativeSourcePath(target), 'worker')) {
          violations.push(importerPath + ' -> ' + relativeSourcePath(target))
        }
      }
    }
    expect(violations).toEqual([])
  })
})
