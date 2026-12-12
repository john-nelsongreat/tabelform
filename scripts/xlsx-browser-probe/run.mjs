/* global document */
import { chromium } from '@playwright/test'

const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  const logs = []
  const workers = []
  page.on('worker', (worker) => workers.push(worker.url()))
  page.on('console', (message) => {
    if (message.type() === 'log') logs.push(message.text())
  })
  await page.goto('http://127.0.0.1:4174/tabelform/')
  await page.waitForFunction(() => document.body.dataset.ready === 'true' || Boolean(document.body.dataset.error))
  const error = await page.locator('body').getAttribute('data-error')
  if (error) throw new Error('browser reader failed: ' + error)
  const raw = await page.locator('body').getAttribute('data-result')
  if (!raw) throw new Error('browser reader produced no result')
  const result = JSON.parse(raw)
  if (result.workerCount < 1 && workers.length < 1) throw new Error('read-excel-file did not create a Web Worker')
  if (result.sheets.length !== 4) throw new Error('expected all four worksheets')
  if (result.sheets[0].name !== 'Data') throw new Error('first worksheet name mismatch')
  if (result.sheets[0].firstId !== '00123') throw new Error('leading-zero identifier was not preserved')
  if (result.sheets[0].cachedFormulaValue !== 191.34) throw new Error('cached formula value mismatch')
  if (logs.length > 0) throw new Error('browser emitted console.log output: ' + logs.join(' | '))
  process.stdout.write(JSON.stringify({ status: 'PASS', result, consoleLogCount: logs.length, workers }) + '\n')
} finally {
  await browser.close()
}
