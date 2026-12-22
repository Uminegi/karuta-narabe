import { describe, expect, it } from 'vitest'
import { settings as actual, type TimeSettings } from '../config/settings'
import { timeCoefficient } from './time'

const base: TimeSettings = {
  baseSeconds: 60,
  min: 0.5,
  max: 1.5,
  curve: 'power',
  power: { k: 1 },
  exponential: { k: 0.5 },
  slowGaussian: { sigma: 1 },
}

describe('timeCoefficient', () => {
  it('power: 反比例し、上限と下限で止まる', () => {
    expect(timeCoefficient(80, base)).toBeCloseTo(0.75)
    expect(timeCoefficient(50, base)).toBeCloseTo(1.2)
    expect(timeCoefficient(1, base)).toBe(1.5)
    expect(timeCoefficient(6000, base)).toBe(0.5)
  })
  it('power: k が0なら時間を無視する', () => {
    expect(timeCoefficient(300, { ...base, power: { k: 0 } })).toBe(1)
  })
  it('exponential: 指数で下がる', () => {
    expect(timeCoefficient(120, { ...base, curve: 'exponential' })).toBeCloseTo(Math.exp(-0.5))
  })
  it('slowGaussian: 速くても1を超えず、遅い側だけ下がる', () => {
    const settings: TimeSettings = { ...base, curve: 'slowGaussian' }
    expect(timeCoefficient(10, settings)).toBe(1)
    expect(timeCoefficient(120, settings)).toBeCloseTo(Math.exp(-0.5))
  })
  it.each(['power', 'exponential', 'slowGaussian'] as const)('設定JSONの %s は、基準時間で1になり、遅いほど上がらない', (curve) => {
    const settings = { ...actual.time, curve }
    expect(timeCoefficient(settings.baseSeconds, settings)).toBeCloseTo(1)
    const values = [0.2, 0.5, 1, 1.5, 2, 5].map((r) => timeCoefficient(r * settings.baseSeconds, settings))
    expect(values).toEqual([...values].sort((a, b) => b - a))
  })
})
