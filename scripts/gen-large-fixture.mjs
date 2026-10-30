#!/usr/bin/env node
// Deterministic 100,000-row CSV for the import performance measurement.
// Written to .cache/ (gitignored); never part of the committed fixtures.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
export const LARGE_FIXTURE_ROW_COUNT = 100_000
export const LARGE_FIXTURE_PATH = join(ROOT, '.cache', 'large-100k.csv')

const TAGS = ['alpha', 'beta', 'gamma', 'delta']

export function generateLargeCsv(rowCount = LARGE_FIXTURE_ROW_COUNT) {
  let seed = 0x2f6e2b1
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed
  }

  const lines = ['id,name,email,city,amount,tag']
  for (let index = 1; index <= rowCount; index += 1) {
    const city = next() % 100
    const cents = next() % 100_000
    const tag = TAGS[next() % TAGS.length]
    lines.push(`${index},Customer ${index},user${index}@example.com,City ${city},${(cents / 100).toFixed(2)},${tag}`)
  }
  return `${lines.join('\n')}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const csv = generateLargeCsv()
  mkdirSync(join(ROOT, '.cache'), { recursive: true })
  writeFileSync(LARGE_FIXTURE_PATH, csv, 'utf8')
  console.log(`wrote ${relative(ROOT, LARGE_FIXTURE_PATH)} (${LARGE_FIXTURE_ROW_COUNT} data rows)`)
}
