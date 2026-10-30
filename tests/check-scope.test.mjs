import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// import.meta.url is not a file: URL under the jsdom environment, so the repo root is
// taken from the working directory that "npm run test" is started in.
const ROOT = resolve(process.cwd())
const SCRIPT = join(ROOT, 'scripts', 'check-scope.mjs')

const tempDirs = []

function runScope(args) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: ROOT })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => {
      resolveRun({ code: -1, stdout, stderr: `${stderr}${String(error)}` })
    })
    child.on('close', (code) => {
      resolveRun({ code, stdout, stderr })
    })
  })
}

async function makeTempDir(name) {
  const dir = await mkdtemp(join(tmpdir(), `cleansheet-scope-${name}-`))
  tempDirs.push(dir)
  return dir
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('check-scope', () => {
  it('runs against the guard script that ships in this repo', () => {
    expect(existsSync(SCRIPT)).toBe(true)
  })

  it('fails when a scanned file contains a banned pattern', async () => {
    const dir = await makeTempDir('banned')
    const file = join(dir, 'evil.tsx')
    await writeFile(file, 'export const run = (source) => eval(source)\n', 'utf8')

    // Guards the guard: scratch data must live outside the repository.
    expect(dir.startsWith(`${ROOT}${sep}`)).toBe(false)

    const result = await runScope(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('eval')
    expect(result.stderr).toContain('evil.tsx')
  }, 30_000)

  it('passes when a scanned file is clean', async () => {
    const dir = await makeTempDir('clean')
    await writeFile(join(dir, 'fine.ts'), 'export const total = 1 + 2\n', 'utf8')

    const result = await runScope(['--dir', dir])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('0 banned patterns')
  }, 30_000)

  it('fails rather than silently passing when the directory is missing', async () => {
    const dir = join(await makeTempDir('missing'), 'no-such-folder')

    const result = await runScope(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('guard proves nothing')
  }, 30_000)

  it('fails rather than silently passing when the directory is empty', async () => {
    const dir = await makeTempDir('empty')

    const result = await runScope(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('guard proves nothing')
  }, 30_000)

  it('accepts the current src/ tree', async () => {
    const result = await runScope([])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
  }, 60_000)
})
