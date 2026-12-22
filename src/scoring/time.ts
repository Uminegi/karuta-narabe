import type { TimeSettings } from '../config/settings'

/** 時間係数。基準時間で1、速いと大きく、遅いと小さくなる */
export function timeCoefficient(elapsedSeconds: number, settings: TimeSettings): number {
  if (!(elapsedSeconds > 0) || !Number.isFinite(elapsedSeconds)) {
    throw new Error(`かかった時間が正しくありません: ${elapsedSeconds}`)
  }
  const ratio = elapsedSeconds / settings.baseSeconds
  return Math.min(Math.max(curve(ratio, settings), settings.min), settings.max)
}

function curve(ratio: number, settings: TimeSettings): number {
  switch (settings.curve) {
    case 'power':
      return ratio ** -settings.power.k
    case 'exponential':
      return Math.exp(-settings.exponential.k * (ratio - 1))
    case 'slowGaussian':
      return Math.exp(-0.5 * (Math.max(ratio - 1, 0) / settings.slowGaussian.sigma) ** 2)
  }
}
