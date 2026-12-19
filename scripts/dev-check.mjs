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
// Vite may bind only one family, so a refusal on one host proves nothing about the next.
const HOSTS = ['localhost', '::1', '127.0.0.1']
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

const isRedirect = (status) => status >= 300 && status <= 399

/** An IPv6 literal needs brackets inside a URL authority; `hostname` in http.request does not. */
export function originOf(host, port, path) {
  const hostPart = host.includes(':') ? `[${host}]` : host
  return `http://${hostPart}:${port}${path}`
}

export function probeOnce({ host = 'localhost', port = PORT, path = '/', timeoutMs = 1_000 } = {}) {
  return new Promise((settled) => {
    const req = request(
      { hostname: host, port, path, method: 'GET', timeout: timeoutMs },
      (res) => {
        const status = res.statusCode ?? 0
        const location = typeof res.headers.location === 'string' ? res.headers.location : null
        res.resume()
        settled({ status, listening: true, location, reason: 'serving', host })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      settled({ status: 0, listening: false, location: null, reason: 'timeout', host })
    })
    req.on('error', (error) => {
      settled({ status: 0, listening: false, location: null, reason: error.code ?? 'error', host })
    })
    req.end()
  })
}

// Ready means a request eventually answers 200. Under a mounted base Vite replies to GET / with a
// 302, so a redirect is neither readiness nor failure — it is the next hop to follow. A host that
// refuses the connection is skipped, not counted, because Vite may bind only one address family.
export async function resolveServedRoot({
  port = PORT,
  hosts = HOSTS,
  path = '/',
  maxHops = 3,
  timeoutMs = 1_000,
} = {}) {
  let host = null
  let result = { status: 0, listening: false, location: null, reason: 'no-host-answered' }
  for (const candidate of hosts) {
    result = await probeOnce({ host: candidate, port, path, timeoutMs })
    if (result.listening) {
      host = candidate
      break
    }
  }
  if (host === null) {
    return { status: 0, listening: false, served: false, reason: result.reason, host: null, path, hops: 0 }
  }

  let current = path
  let hops = 0
  while (isRedirect(result.status) && result.location !== null && hops < maxHops) {
    current = new URL(result.location, originOf(host, port, current)).pathname
    hops += 1
    result = await probeOnce({ host, port, path: current, timeoutMs })
  }

  if (!result.listening) {
    return { status: result.status, listening: false, served: false, reason: result.reason, host, path: current, hops }
  }
  if (isRedirect(result.status)) {
    const reason = result.location === null ? 'redirect-without-location' : 'redirect-limit'
    return { status: result.status, listening: true, served: false, reason, host, path: current, hops }
  }

  const served = result.status === 200
  return {
    status: result.status,
    listening: true,
    served,
    reason: served ? 'serving' : 'not-200',
    host,
    path: current,
    hops,
  }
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
  const before = await resolveServedRoot()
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
    let last = { reason: 'not-probed' }
    while (!interrupted && Date.now() < deadline) {
      if (hasExited(child)) {
        console.error(`dev-check: vite exited early (code ${child.exitCode}).`)
        console.error(tail.join('').trim())
        break
      }
      const attempt = await resolveServedRoot()
      last = attempt
      if (attempt.served) {
        result = 0
        console.log(`dev-check: HTTP 200 from ${originOf(attempt.host, PORT, attempt.path)} after ${attempt.hops} redirect hop(s) - shutting the server down.`)
        break
      }
      await delay(POLL_MS)
    }

    if (result !== 0 && !interrupted) {
      console.error(
        `dev-check: no HTTP 200 from any of ${HOSTS.join(', ')} on port ${PORT} within ${START_TIMEOUT_MS} ms (last: ${last.reason}).`,
      )
      console.error(tail.join('').trim())
    }
    return result
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    await killTree(child)
    const after = await resolveServedRoot()
    if (after.listening) {
      teardownDirty = true
      console.error(`dev-check: port ${PORT} is STILL serving after teardown — not clean.`)
    } else {
      console.log(`dev-check: server stopped, port ${PORT} free (${after.reason}).`)
    }
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const code = await main()
  process.exitCode = code === 0 && teardownDirty ? 1 : code
}
