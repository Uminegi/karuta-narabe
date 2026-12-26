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

export interface DetectionSettings {
  longSide: number
  blockSize: number
  thresholdOffsets: number[]
  edgeThresholds: number[]
  floorDistances: number[]
  cardWidth: [number, number]
  aspect: [number, number]
  minRectangularity: number
  snapRange: number
  sizeTolerance: number
  minContrast: number
  minContrastRetry: number
  maxOverlap: number
  minRowFraction: number
  searchReach: number
  searchAngleDeg: number
  searchContrastRatio: number
  maxInferredSides: number
}

export interface CorrectionSettings {
  enabled: boolean
  lensDistortion: boolean
  maxTiltDeg: number
  aspect: [number, number]
  focalLength35mm: number
  focalTolerance: number
  distortionTolerance: number
  cornerError: number
  maxShapeError: number
  minCards: number
  slantedAspect: [number, number]
}

export interface Settings {
  basePoints: number
  neatness: { position: DeviationSettings; direction: DeviationSettings }
  time: TimeSettings
  detection: DetectionSettings
  correction: CorrectionSettings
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
  const list = (path: string): number[] => {
    const value = at(path)
    check(Array.isArray(value) && value.length > 0, `${path} は数値の並びにしてください`)
    return (value as unknown[]).map((_, i) => positive(`${path}.${i}`))
  }
  const range = (path: string): [number, number] => {
    const [low, high, ...rest] = list(path)
    check(high !== undefined && rest.length === 0 && low! < high, `${path} は [下限, 上限] にしてください`)
    return [low!, high!]
  }
  const flag = (path: string): boolean => {
    const value = at(path)
    check(typeof value === 'boolean', `${path} は true か false にしてください`)
    return value as boolean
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
    detection: {
      longSide: positive('detection.longSide'),
      blockSize: positive('detection.blockSize'),
      thresholdOffsets: list('detection.thresholdOffsets'),
      edgeThresholds: list('detection.edgeThresholds'),
      floorDistances: list('detection.floorDistances'),
      cardWidth: range('detection.cardWidth'),
      aspect: range('detection.aspect'),
      minRectangularity: positive('detection.minRectangularity'),
      snapRange: positive('detection.snapRange'),
      sizeTolerance: positive('detection.sizeTolerance'),
      minContrast: positive('detection.minContrast'),
      minContrastRetry: positive('detection.minContrastRetry'),
      maxOverlap: number('detection.maxOverlap'),
      minRowFraction: positive('detection.minRowFraction'),
      searchReach: positive('detection.searchReach'),
      searchAngleDeg: positive('detection.searchAngleDeg'),
      searchContrastRatio: positive('detection.searchContrastRatio'),
      maxInferredSides: number('detection.maxInferredSides'),
    },
    correction: {
      enabled: flag('correction.enabled'),
      lensDistortion: flag('correction.lensDistortion'),
      maxTiltDeg: positive('correction.maxTiltDeg'),
      aspect: range('correction.aspect'),
      focalLength35mm: positive('correction.focalLength35mm'),
      focalTolerance: positive('correction.focalTolerance'),
      distortionTolerance: positive('correction.distortionTolerance'),
      cornerError: positive('correction.cornerError'),
      maxShapeError: positive('correction.maxShapeError'),
      minCards: number('correction.minCards', 3),
      slantedAspect: range('correction.slantedAspect'),
    },
  }
}

export const settings: Settings = parseSettings(json)
