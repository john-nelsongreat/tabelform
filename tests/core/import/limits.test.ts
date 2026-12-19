// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { evaluateByteLimits, evaluateRowLimits } from '../../../src/core/import/limits'

const MiB = 1024 * 1024

describe('evaluateByteLimits', () => {
  it('stays quiet at exactly 20 MiB', () => {
    expect(evaluateByteLimits(20 * MiB)).toEqual({ warnings: [], errors: [] })
  })

  it('warns above 20 MiB', () => {
    const result = evaluateByteLimits(20 * MiB + 1)

    expect(result.errors).toEqual([])
    expect(result.warnings.map((warning) => warning.code)).toEqual(['large-file'])
  })

  it('does not hard-stop at exactly 50 MiB', () => {
    expect(evaluateByteLimits(50 * MiB).errors).toEqual([])
  })

  it('hard-stops above 50 MiB without a warning', () => {
    const result = evaluateByteLimits(50 * MiB + 1)

    expect(result.warnings).toEqual([])
    expect(result.errors.map((error) => error.code)).toEqual(['file-too-large'])
    expect(result.errors[0]?.message).toContain('50 MiB')
  })
})

describe('evaluateRowLimits', () => {
  it('stays quiet at exactly 200,000 records', () => {
    expect(evaluateRowLimits(200_000)).toEqual({ warnings: [], errors: [] })
  })

  it('warns above 200,000 records', () => {
    const result = evaluateRowLimits(200_001)

    expect(result.errors).toEqual([])
    expect(result.warnings.map((warning) => warning.code)).toEqual(['many-rows'])
  })

  it('does not hard-stop at exactly 500,000 records', () => {
    expect(evaluateRowLimits(500_000).errors).toEqual([])
  })

  it('hard-stops above 500,000 records without a warning', () => {
    const result = evaluateRowLimits(500_001)

    expect(result.warnings).toEqual([])
    expect(result.errors.map((error) => error.code)).toEqual(['too-many-rows'])
    expect(result.errors[0]?.message).toContain('500,000')
  })
})
