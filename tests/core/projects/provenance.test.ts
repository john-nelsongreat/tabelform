import { describe, expect, it } from 'vitest'

import { normalizeOperationLog } from '../../../src/core/projects/repository'

describe('dataset operation provenance', () => {
  it('preserves operation order and redacts secret-bearing parameter keys recursively', () => {
    const normalized = normalizeOperationLog([
      {
        type: 'trim-whitespace',
        parametersJson: JSON.stringify({
          column: 'customer_name',
          apiToken: 'must-not-persist',
          nested: { password: 'also-secret', keep: true },
        }),
        softwareVersion: '0.0.0',
        schemaVersion: 1,
      },
      {
        type: 'normalize-headers',
        parametersJson: JSON.stringify({ case: 'lower' }),
        softwareVersion: '0.0.0',
        schemaVersion: 2,
      },
    ])

    expect(normalized.map((entry) => entry.type)).toEqual(['trim-whitespace', 'normalize-headers'])
    expect(JSON.parse(normalized[0]!.parametersJson)).toEqual({
      column: 'customer_name',
      apiToken: '[REDACTED]',
      nested: { password: '[REDACTED]', keep: true },
    })
    expect(normalized[0]?.softwareVersion).toBe('0.0.0')
    expect(normalized[1]?.schemaVersion).toBe(2)
    expect(JSON.stringify(normalized)).not.toContain('must-not-persist')
    expect(JSON.stringify(normalized)).not.toContain('also-secret')
  })

  it('rejects malformed or oversized JSON before persistence', () => {
    expect(() => normalizeOperationLog([{
      type: 'invalid',
      parametersJson: '{',
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }])).toThrow('valid JSON')

    expect(() => normalizeOperationLog([{
      type: 'oversized',
      parametersJson: ' '.repeat(65537),
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }])).toThrow('64 KiB')

    expect(() => normalizeOperationLog(Array.from({ length: 101 }, (_, index) => ({
      type: `operation-${index}`,
      parametersJson: '{}',
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    })))).toThrow('100 recorded operations')
  })

  it('bounds nested parameters and does not allow __proto__ keys to alter object prototypes', () => {
    let nested: unknown = true
    for (let index = 0; index < 22; index += 1) nested = { child: nested }
    expect(() => normalizeOperationLog([{
      type: 'deep',
      parametersJson: JSON.stringify(nested),
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }])).toThrow('nested too deeply')

    const normalized = normalizeOperationLog([{
      type: 'prototype-key',
      parametersJson: '{"__proto__":{"polluted":true},"safe":1}',
      softwareVersion: '0.0.0',
      schemaVersion: 1,
    }])
    const parameters = JSON.parse(normalized[0]!.parametersJson) as Record<string, unknown>
    expect(Object.hasOwn(parameters, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(parameters)).toBe(Object.prototype)
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })
})
