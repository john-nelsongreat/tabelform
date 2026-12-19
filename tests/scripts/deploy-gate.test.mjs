// @vitest-environment node

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// path.resolve appends to the file path, so the first ".." cancels this file's own name.
const WORKFLOW = resolve(
  fileURLToPath(import.meta.url),
  '../../../.github/workflows/deploy-pages.yml',
)
const text = readFileSync(WORKFLOW, 'utf8')

/**
 * Returns one job's own lines, so an assertion cannot borrow a conjunct from the sibling job.
 * Job headers are the two-space-indented keys under `jobs:`.
 */
function jobBlock(name) {
  const lines = (text.split('jobs:')[1] ?? '').split('\n')
  const start = lines.findIndex((line) => line.startsWith(`  ${name}:`))
  if (start === -1) return ''
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^ {2}[A-Za-z_][A-Za-z0-9_-]*:\s*$/.test(lines[index])) {
      end = index
      break
    }
  }
  return lines.slice(start, end).join('\n')
}

describe('Pages deploy gate', () => {
  it('requires a successful push run from this repository on main before building', () => {
    expect(text.length, 'deploy-pages.yml not found').toBeGreaterThan(0)

    const build = jobBlock('build')
    expect(build.length, 'build job block not found').toBeGreaterThan(0)
    expect(build).toContain("github.event.workflow_run.conclusion == 'success'")
    expect(build).toContain("github.event.workflow_run.event == 'push'")
    expect(build).toContain("github.event.workflow_run.head_branch == 'main'")
    expect(build).toContain(
      'github.event.workflow_run.head_repository.full_name == github.repository',
    )
    expect(build).toContain("github.event_name == 'workflow_dispatch' && github.ref ==")
    expect(build).toContain("'refs/heads/main'")

    expect(text).not.toContain("github.event_name == 'workflow_dispatch' ||")
  })

  it('delegates the deploy job condition to the build job result', () => {
    const deploy = jobBlock('deploy')
    expect(deploy.length, 'deploy job block not found').toBeGreaterThan(0)
    expect(deploy).toContain('needs: build')
    expect(deploy).toContain("if: needs.build.result == 'success'")
    expect(deploy.includes('head_repository'), 'deploy duplicates the gate').toBe(false)
  })
})
