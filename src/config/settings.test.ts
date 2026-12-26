import { describe, expect, it } from 'vitest'
import json from './settings.json'
import { parseSettings } from './settings'

describe('parseSettings', () => {
  it('設定JSONを読める', () => {
    expect(parseSettings(json).basePoints).toBe(json.basePoints)
  })
  it('書き間違いは、項目の名前を付けて知らせる', () => {
    const { time, neatness } = json
    expect(() => parseSettings({ ...json, basePoints: '1000' })).toThrow('basePoints')
    expect(() => parseSettings({ ...json, time: { ...time, curve: 'linear' } })).toThrow('time.curve')
    expect(() => parseSettings({ ...json, time: { ...time, min: 1.2 } })).toThrow('min')
    expect(() => parseSettings({ ...json, neatness: { position: neatness.position } })).toThrow('neatness.direction')
    expect(() =>
      parseSettings({ ...json, neatness: { ...neatness, position: { ...neatness.position, zeroAt: 0 } } }),
    ).toThrow('neatness.position')
    const { detection } = json
    expect(() => parseSettings({ ...json, detection: { ...detection, aspect: [1.6, 1.2] } })).toThrow('detection.aspect')
    expect(() => parseSettings({ ...json, detection: { ...detection, edgeThresholds: [] } })).toThrow(
      'detection.edgeThresholds',
    )
    const { correction } = json
    expect(() => parseSettings({ ...json, correction: { ...correction, lensDistortion: 'no' } })).toThrow(
      'correction.lensDistortion',
    )
  })
})
