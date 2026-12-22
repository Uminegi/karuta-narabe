import json from './settings.json'

export interface DeviationSettings {
  weight: number
  fullAt: number
  zeroAt: number
  exponent: number
}

const CURVES = ['power', 'exponential', 'slowGaussian'] as const

export interface TimeSettings {
  baseSeconds: number
  min: number
  max: number
  curve: (typeof CURVES)[number]
  power: { k: number }
  exponential: { k: number }
  slowGaussian: { sigma: number }
}

export interface Settings {
  basePoints: number
  neatness: { position: DeviationSettings; direction: DeviationSettings }
  time: TimeSettings
}

/** 手で書き換えるファイルなので、書き間違いは採点の前にどの項目か分かる形で知らせる */
export function parseSettings(source: unknown): Settings {
  const at = (path: string): unknown =>
    path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], source)
  const check = (ok: boolean, message: string) => {
    if (!ok) throw new Error(`settings.json: ${message}`)
  }
  const number = (path: string, min = 0): number => {
    const value = at(path)
    check(typeof value === 'number' && Number.isFinite(value) && value >= min, `${path} は${min}以上の数値にしてください`)
    return value as number
  }
  const positive = (path: string): number => {
    const value = number(path)
    check(value > 0, `${path} は0より大きくしてください`)
    return value
  }
  const deviation = (path: string): DeviationSettings => {
    const result = {
      weight: number(`${path}.weight`),
      fullAt: number(`${path}.fullAt`),
      zeroAt: number(`${path}.zeroAt`),
      exponent: positive(`${path}.exponent`),
    }
    check(result.fullAt < result.zeroAt, `${path} は fullAt を zeroAt より小さくしてください`)
    return result
  }

  const position = deviation('neatness.position')
  const direction = deviation('neatness.direction')
  check(position.weight + direction.weight > 0, 'neatness の weight は、どちらかを0より大きくしてください')

  const curve = at('time.curve') as TimeSettings['curve']
  check(CURVES.includes(curve), `time.curve は ${CURVES.join(' / ')} のどれかにしてください`)
  const min = number('time.min')
  const max = number('time.max')
  check(min <= 1 && 1 <= max, 'time は min ≦ 1 ≦ max にしてください（基準時間で係数が1になるように）')

  return {
    basePoints: positive('basePoints'),
    neatness: { position, direction },
    time: {
      baseSeconds: positive('time.baseSeconds'),
      min,
      max,
      curve,
      power: { k: number('time.power.k') },
      exponential: { k: number('time.exponential.k') },
      slowGaussian: { sigma: positive('time.slowGaussian.sigma') },
    },
  }
}

export const settings: Settings = parseSettings(json)
