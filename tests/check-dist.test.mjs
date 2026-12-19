import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// import.meta.url is not a file: URL under the jsdom environment, so the repo root is
// taken from the working directory that "npm run test" is started in.
const ROOT = resolve(process.cwd())
const SCRIPT = join(ROOT, 'scripts', 'check-dist.mjs')

const tempDirs = []

function runDistGuard(args) {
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
  const dir = await mkdtemp(join(tmpdir(), `tabelform-dist-${name}-`))
  tempDirs.push(dir)
  return dir
}

async function writeFixture(dir, name, body) {
  const file = join(dir, name)
  await writeFile(file, body, 'utf8')
  return file
}

// Vendor code legitimately inlines these, so they are inventoried instead of banned.
const VENDOR_SOURCE = [
  'el.innerHTML="<b>1</b>"',
  'const p={dangerouslySetInnerHTML:{__html:"<b>2</b>"}}',
  'const g=()=>fetch("/x")',
  'const h=new XMLHttpRequest()',
  'localStorage.setItem("k","v")',
  'console.warn("w")',
  'console.error("e")',
].join('\n')

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('check-dist', () => {
  it('runs against the guard script that ships in this repo', () => {
    expect(existsSync(SCRIPT)).toBe(true)
  })

  it('fails when the bundle compiles a string with eval', async () => {
    const dir = await makeTempDir('eval')
    await writeFixture(dir, 'evil.js', 'export const run = (s) => eval(s)\n')

    // Guards the guard: scratch data must live outside the repository.
    expect(dir.startsWith(`${ROOT}${sep}`)).toBe(false)

    const result = await runDistGuard(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('eval')
    expect(result.stderr).toContain('evil.js')
  }, 30_000)

  it('fails when the bundle builds a function with new Function', async () => {
    const dir = await makeTempDir('function')
    await writeFixture(dir, 'evil.js', 'export const f = new Function("return 1")\n')

    const result = await runDistGuard(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('new Function')
  }, 30_000)

  it('fails when the bundle writes markup with document.write', async () => {
    const dir = await makeTempDir('write')
    await writeFixture(dir, 'evil.js', 'document.write("<b>x</b>")\n')

    const result = await runDistGuard(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('document.write')
  }, 30_000)

  it('fails when the bundle injects markup with insertAdjacentHTML', async () => {
    const dir = await makeTempDir('adjacent')
    await writeFixture(dir, 'evil.js', 'el.insertAdjacentHTML("beforeend", t)\n')

    const result = await runDistGuard(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('insertAdjacentHTML')
  }, 30_000)

  it('fails when the bundle reaches the network or reports telemetry', async () => {
    const dir = await makeTempDir('network')
    await writeFixture(
      dir,
      'evil.js',
      ['navigator.sendBeacon("/c", d)', 'const w = new WebSocket("wss://x")', 'window.analytics = 1'].join('\n') + '\n',
    )

    const result = await runDistGuard(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('sendBeacon')
    expect(result.stderr).toContain('WebSocket')
    expect(result.stderr).toContain('analytics')
  }, 30_000)

  it('reports vendor patterns as inventory instead of findings', async () => {
    for (const banned of [
      'analytics',
      'WebSocket',
      'sendBeacon',
      'eval(',
      'new Function',
      'document.write',
      'insertAdjacentHTML',
    ]) {
      expect(VENDOR_SOURCE).not.toContain(banned)
    }

    const dir = await makeTempDir('inventory')
    await writeFixture(dir, 'vendor.js', `${VENDOR_SOURCE}\n`)

    const result = await runDistGuard(['--dir', dir])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('innerHTML=1')
    expect(result.stdout).toContain('dangerouslySetInnerHTML=1')
    expect(result.stdout).toContain('fetch=1')
    expect(result.stdout).toContain('XMLHttpRequest=1')
    expect(result.stdout).toContain('localStorage=1')
    expect(result.stdout).toContain('console.warn=1')
    expect(result.stdout).toContain('console.error=1')
    // "innerHTML=1" is a substring of "dangerouslySetInnerHTML=1", so the pairs above cannot
    // prove the innerHTML count on its own. This pins all seven, in declaration order.
    expect(result.stdout).toContain(
      'innerHTML=1 dangerouslySetInnerHTML=1 fetch=1 XMLHttpRequest=1 localStorage=1 console.warn=1 console.error=1',
    )
  }, 30_000)

  it('names every file it skips because of its extension', async () => {
    const dir = await makeTempDir('skipped')
    await writeFixture(dir, 'ok.js', 'export const total = 1 + 2\n')
    await writeFile(join(dir, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e]))

    const result = await runDistGuard(['--dir', dir])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('1 file(s) skipped')
    expect(result.stdout).toContain('icon.png')
    expect(result.stdout).toContain('0 allowance literal(s) matched')
    expect(result.stdout).not.toContain('http://localhost')
  }, 30_000)

  it('fails rather than silently passing when the directory is missing or empty', async () => {
    const missing = join(await makeTempDir('missing'), 'no-such-folder')
    const empty = await makeTempDir('empty')

    const absent = await runDistGuard(['--dir', missing])
    const blank = await runDistGuard(['--dir', empty])

    expect(absent.code).not.toBe(0)
    expect(absent.stderr).toContain('cannot read')
    expect(blank.code).not.toBe(0)
    expect(blank.stderr).toContain('nothing to guard')
  }, 30_000)

  it('still rejects a localhost request target outside the entry bundle', async () => {
    const dir = await makeTempDir('localhost')
    await writeFixture(dir, 'bad.js', 'export const url = "http://localhost:5173/api"\n')

    const result = await runDistGuard(['--dir', dir])

    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('outside the entry bundle')
    expect(result.stdout).not.toContain('check-dist: OK')
  }, 30_000)
})
