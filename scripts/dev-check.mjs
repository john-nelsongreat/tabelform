#!/usr/bin/env node
// Starts Vite in the background, waits for HTTP 200, then tears the process tree down.
// Teardown lives in a finally block: no path out of this script may leave a server alive.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { request } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
const PORT = Number(process.env.DEV_CHECK_PORT ?? 5173)
const START_TIMEOUT_MS = 30_000
const POLL_MS = 250
const IS_WINDOWS = process.platform === 'win32'

let teardownDirty = false

const delay = (ms) => new Promise((wait) => setTimeout(wait, ms))
const hasExited = (child) => child.exitCode !== null || child.signalCode !== null

function viteCli() {
  const require = createRequire(import.meta.url)
  const pkgPath = require.resolve('vite/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.vite
  if (typeof bin !== 'string') throw new Error('cannot locate the vite CLI entry point')
  return join(dirname(pkgPath), bin)
}

function probe() {
  return new Promise((settled) => {
    const req = request(
      { hostname: 'localhost', port: PORT, path: '/', method: 'GET', timeout: 1_000 },
      (res) => {
        const status = res.statusCode ?? 0
        res.resume()
        settled({ status, listening: true, reason: 'serving' })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      settled({ status: 0, listening: false, reason: 'timeout' })
    })
    req.on('error', (error) => {
      settled({ status: 0, listening: false, reason: error.code ?? 'error' })
    })
    req.end()
  })
}

function waitForExit(child, ms) {
  if (hasExited(child)) return Promise.resolve(true)
  return new Promise((settled) => {
    const timer = setTimeout(() => settled(false), ms)
    child.once('exit', () => {
      clearTimeout(timer)
      settled(true)
    })
  })
}

async function killTree(child) {
  if (hasExited(child)) return
  if (IS_WINDOWS) {
    await new Promise((settled) => {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' })
      killer.on('error', () => settled(null))
      killer.on('exit', () => settled(null))
    })
  } else {
    // The child leads its own process group, so the negative pid takes the tree with it.
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
    if (!(await waitForExit(child, 2_000))) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
  }
  await waitForExit(child, 10_000)
}

async function main() {
  const before = await probe()
  if (before.listening) {
    console.error(
      `dev-check: port ${PORT} is already serving (HTTP ${before.status}). Stop the running dev server first.`,
    )
    return 1
  }

  let child
  try {
    child = spawn(
      process.execPath,
      [viteCli(), 'dev', '--port', String(PORT), '--strictPort'],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: !IS_WINDOWS,
        windowsHide: true,
      },
    )
  } catch (error) {
    console.error(`dev-check: failed to start vite: ${String(error)}`)
    return 1
  }

  const tail = []
  const capture = (chunk) => {
    tail.push(String(chunk))
    if (tail.length > 40) tail.shift()
  }
  child.stdout?.on('data', capture)
  child.stderr?.on('data', capture)

  let interrupted = false
  const stop = (signal) => {
    interrupted = true
    console.error(`dev-check: interrupted by ${signal}.`)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  let result = 1
  try {
    const deadline = Date.now() + START_TIMEOUT_MS
    while (!interrupted && Date.now() < deadline) {
      if (hasExited(child)) {
        console.error(`dev-check: vite exited early (code ${child.exitCode}).`)
        console.error(tail.join('').trim())
        break
      }
      const attempt = await probe()
      if (attempt.status === 200) {
        result = 0
        console.log(`dev-check: HTTP 200 from http://localhost:${PORT}/ — shutting the server down.`)
        break
      }
      await delay(POLL_MS)
    }

    if (result !== 0 && !interrupted) {
      console.error(
        `dev-check: no HTTP 200 from http://localhost:${PORT}/ within ${START_TIMEOUT_MS} ms.`,
      )
      console.error(tail.join('').trim())
    }
    return result
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    await killTree(child)
    const after = await probe()
    if (after.listening) {
      teardownDirty = true
      console.error(`dev-check: port ${PORT} is STILL serving after teardown — not clean.`)
    } else {
      console.log(`dev-check: server stopped, port ${PORT} free (${after.reason}).`)
    }
  }
}

const code = await main()
process.exitCode = code === 0 && teardownDirty ? 1 : code
