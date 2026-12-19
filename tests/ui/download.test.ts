// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { downloadBytes, releaseDownload } from '../../src/ui/download'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('download helper', () => {
  const blobs = new Map<string, Blob>()
  let revoked: string[]
  let clickSpy: ReturnType<typeof vi.spyOn>
  let sequence: number

  beforeEach(() => {
    vi.useFakeTimers()
    blobs.clear()
    revoked = []
    sequence = 0
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: (blob: Blob) => {
        sequence += 1
        const url = `blob:mock/${sequence}`
        blobs.set(url, blob)
        return url
      },
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: (url: string) => {
        revoked.push(url)
        blobs.delete(url)
      },
    })
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    releaseDownload()
    clickSpy.mockRestore()
    vi.useRealTimers()
    Reflect.deleteProperty(URL, 'createObjectURL')
    Reflect.deleteProperty(URL, 'revokeObjectURL')
  })

  it('downloads a copy of the bytes under the requested name and type', async () => {
    const bytes = encode('id,value\n1,=1+2\n')

    downloadBytes(bytes, 'data-cleaned.csv', 'text/csv;charset=utf-8')

    const entries = [...blobs.entries()]
    expect(entries).toHaveLength(1)
    const first = entries[0]
    if (first === undefined) throw new Error('no object URL was created')
    const [url, blob] = first
    expect(blob.type).toBe('text/csv;charset=utf-8')
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(bytes))

    const anchors = document.querySelectorAll<HTMLAnchorElement>('a[download]')
    expect(anchors).toHaveLength(1)
    expect(anchors[0]?.download).toBe('data-cleaned.csv')
    expect(anchors[0]?.getAttribute('href')).toBe(url)
    expect(clickSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps the anchor for a second and the URL for a minute', () => {
    downloadBytes(encode('id\n1\n'), 'first.csv', 'text/csv')

    vi.advanceTimersByTime(999)
    expect(document.querySelector('a[download]')).not.toBeNull()
    expect(blobs.size).toBe(1)

    vi.advanceTimersByTime(1)
    expect(document.querySelector('a[download]')).toBeNull()
    expect(blobs.size).toBe(1)

    vi.advanceTimersByTime(59_000)
    expect(revoked).toEqual(['blob:mock/1'])
  })

  it('releases the previous URL and anchor when the next download starts', () => {
    downloadBytes(encode('id\n1\n'), 'first.csv', 'text/csv')
    downloadBytes(encode('id\n1\n'), 'second.csv', 'text/csv')

    expect(revoked).toEqual(['blob:mock/1'])
    expect(blobs.size).toBe(1)
    expect(document.querySelectorAll('a[download]')).toHaveLength(1)
    expect(document.querySelector<HTMLAnchorElement>('a[download]')?.download).toBe('second.csv')

    vi.advanceTimersByTime(60_000)
    expect(revoked).toEqual(['blob:mock/1', 'blob:mock/2'])
  })

  it('releases immediately on request and cancels the pending timers', () => {
    downloadBytes(encode('id\n1\n'), 'first.csv', 'text/csv')

    releaseDownload()

    expect(revoked).toEqual(['blob:mock/1'])
    expect(document.querySelector('a[download]')).toBeNull()

    vi.advanceTimersByTime(120_000)
    expect(revoked).toEqual(['blob:mock/1'])

    releaseDownload()
    expect(revoked).toEqual(['blob:mock/1'])
  })

  it('copies the bytes so later mutation of the source cannot change the download', async () => {
    const source = encode('id,value\n1,=1+2\n')

    downloadBytes(source, 'copy.csv', 'text/csv')
    source.fill(0x2a)

    const blob = [...blobs.values()][0]
    if (blob === undefined) throw new Error('no object URL was created')
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(
      Array.from(encode('id,value\n1,=1+2\n')),
    )
  })
})
