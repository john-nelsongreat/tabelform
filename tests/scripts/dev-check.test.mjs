// @vitest-environment node

import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { originOf, probeOnce, resolveServedRoot } from '../../scripts/dev-check.mjs'

const open = []

/**
 * Binds a throwaway listener on an ephemeral port, on the loopback v4 address only, and
 * registers it so afterEach can close it even when an assertion below aborts the case.
 * The suite never starts Vite: every case is graded against this stub.
 */
function startStub(handler) {
  return new Promise((settled) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      open.push(server)
      settled(server)
    })
  })
}

function stopStub(server) {
  return new Promise((settled) => {
    const index = open.indexOf(server)
    if (index !== -1) open.splice(index, 1)
    server.closeAllConnections()
    server.close(() => settled(true))
  })
}

afterEach(async () => {
  while (open.length > 0) await stopStub(open[0])
})

describe('dev-check readiness resolver', () => {
  it('follows the mount redirect and reports the served root', async () => {
    const stub = await startStub((req, res) => {
      if (req.url === '/') {
        res.writeHead(302, { location: '/tabelform/' })
        res.end()
        return
      }
      if (req.url === '/tabelform/') {
        res.writeHead(200)
        res.end('<html></html>')
        return
      }
      res.writeHead(404)
      res.end()
    })
    const port = stub.address().port

    const raw = await probeOnce({ host: '127.0.0.1', port, path: '/' })
    expect(raw).toMatchObject({ status: 302, listening: true, location: '/tabelform/', reason: 'serving' })

    const result = await resolveServedRoot({ port, hosts: ['127.0.0.1'] })
    expect(result).toMatchObject({
      served: true,
      status: 200,
      hops: 1,
      path: '/tabelform/',
      host: '127.0.0.1',
    })

    await stopStub(stub)
  })

  it('follows a mount redirect served on an IPv6 literal host', async function () {
    const server = createServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(302, { location: '/tabelform/' })
        res.end()
        return
      }
      if (req.url === '/tabelform/') {
        res.writeHead(200)
        res.end('<html></html>')
        return
      }
      res.writeHead(404)
      res.end()
    })
    try {
      await new Promise((settled, rejected) => {
        server.once('error', rejected)
        server.listen(0, '::1', settled)
      })
    } catch (error) {
      // A bind failure is an environment limit, so it must not be recorded as a pass.
      console.log(`dev-check: ::1 bind unavailable (${error.code ?? error.message})`)
      this.skip()
    }
    open.push(server)
    const port = server.address().port

    const outcome = await resolveServedRoot({ port, hosts: ['::1'], path: '/' })
    expect(outcome).toMatchObject({
      served: true,
      listening: true,
      host: '::1',
      hops: 1,
      path: '/tabelform/',
    })
  })

  it('reports a root-mounted server as served without following anything', async () => {
    const stub = await startStub((req, res) => {
      res.writeHead(200)
      res.end('<html></html>')
    })
    const port = stub.address().port

    const result = await resolveServedRoot({ port, hosts: ['127.0.0.1'] })
    expect(result).toMatchObject({ served: true, status: 200, hops: 0, path: '/', host: '127.0.0.1' })

    await stopStub(stub)
  })

  it('rejects a redirect that lands on a non-200 status', async () => {
    const stub = await startStub((req, res) => {
      if (req.url === '/') {
        res.writeHead(302, { location: '/gone' })
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    const port = stub.address().port

    const result = await resolveServedRoot({ port, hosts: ['127.0.0.1'] })
    expect(result).toMatchObject({ served: false, status: 404, listening: true, hops: 1 })

    await stopStub(stub)
  })

  it('stops at the redirect limit instead of looping', async () => {
    const stub = await startStub((req, res) => {
      res.writeHead(302, { location: '/tabelform/' })
      res.end()
    })
    const port = stub.address().port

    const result = await resolveServedRoot({ port, hosts: ['127.0.0.1'], maxHops: 3 })
    expect(result).toMatchObject({
      served: false,
      listening: true,
      hops: 3,
      reason: 'redirect-limit',
    })

    await stopStub(stub)
  })

  it('treats a redirect with no location as not served', async () => {
    const stub = await startStub((req, res) => {
      res.writeHead(301)
      res.end()
    })
    const port = stub.address().port

    const result = await resolveServedRoot({ port, hosts: ['127.0.0.1'] })
    expect(result).toMatchObject({
      served: false,
      status: 301,
      listening: true,
      reason: 'redirect-without-location',
    })

    await stopStub(stub)
  })

  it('falls back to the next host when the first refuses the connection', async () => {
    const pair = await startStub((req, res) => {
      res.writeHead(200)
      res.end('<html></html>')
    })
    const stub = await startStub((req, res) => {
      res.writeHead(200)
      res.end('<html></html>')
    })
    const port = stub.address().port

    // Nothing listens on ::1 for an ephemeral v4 bind, so this pair is the refusal the host list
    // exists for: the first candidate is skipped, not counted, and the second one is pinned,
    // whereas the default-list arm right below starts from a candidate that answers on the first try.
    const skipped = await resolveServedRoot({ port: pair.address().port, hosts: ['::1', '127.0.0.1'] })
    expect(skipped).toMatchObject({ served: true, status: 200, hops: 0, host: '127.0.0.1' })

    const viaDefault = await resolveServedRoot({ port })
    // autoSelectFamily lets the name localhost reach a v4-only listener; host is the dialled string.
    expect(viaDefault).toMatchObject({ served: true, status: 200, hops: 0, host: 'localhost' })

    await stopStub(stub)

    const dead = await resolveServedRoot({ port, hosts: ['127.0.0.1'] })
    expect(dead).toMatchObject({
      listening: false,
      served: false,
      status: 0,
      reason: 'ECONNREFUSED',
    })

    await stopStub(pair)
  })

  it('brackets an IPv6 literal in an origin and leaves named and v4 hosts alone', () => {
    // hostname is the URL parser's own normalised form: it compresses 0:0:0:0:0:0:0:1 to [::1].
    const cases = [
      { host: '::1', path: '/', origin: 'http://[::1]:5173/', hostname: '[::1]' },
      {
        host: '0:0:0:0:0:0:0:1',
        path: '/tabelform/',
        origin: 'http://[0:0:0:0:0:0:0:1]:5173/tabelform/',
        hostname: '[::1]',
      },
      { host: 'localhost', path: '/', origin: 'http://localhost:5173/', hostname: 'localhost' },
      { host: '127.0.0.1', path: '/', origin: 'http://127.0.0.1:5173/', hostname: '127.0.0.1' },
    ]

    expect(originOf('::1', 5173, '/')).toBe('http://[::1]:5173/')
    expect(originOf('0:0:0:0:0:0:0:1', 5173, '/tabelform/')).toBe(
      'http://[0:0:0:0:0:0:0:1]:5173/tabelform/',
    )
    expect(originOf('localhost', 5173, '/')).toBe('http://localhost:5173/')
    expect(originOf('127.0.0.1', 5173, '/')).toBe('http://127.0.0.1:5173/')

    for (const item of cases) {
      const origin = originOf(item.host, 5173, item.path)
      const parsed = new URL(origin)
      expect(parsed.hostname).toBe(item.hostname)
      expect(parsed.port).toBe('5173')
      expect(parsed.pathname).toBe(item.path)
    }
  })

  it('exposes the resolver without running the CLI on import', async () => {
    const before = process.exitCode
    const mod = await import('../../scripts/dev-check.mjs')
    expect(typeof mod.resolveServedRoot).toBe('function')
    expect(typeof mod.probeOnce).toBe('function')
    expect(process.exitCode).toBe(before)
  })
})
