import type { ReactNode } from 'react'
import { settings } from '../config/settings'
import type { ScoreResult } from '../scoring/score'
import { Ruby } from './Ruby'

/** 時間の点数だけは100を超える。3本とも同じ目盛りで比べられるよう、時間の上限に合わせる */
const SCALE = Math.max(100, settings.time.max * 100)

/** 棒の長さ（全体を1とした割合）。目盛りからはみ出さない */
export const barLength = (value: number, scale = SCALE) => Math.min(Math.max(value / scale, 0), 1)

const WIDTH = 300
const HEIGHT = 26

function Bar({ label, value, max, color }: { label: ReactNode; value: number; max: number; color: string }) {
  const goal = barLength(100) * WIDTH
  return (
    <div className="score-bar">
      <span className="score-label">{label}</span>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
        <rect y="3" width={barLength(max) * WIDTH} height={HEIGHT - 6} rx="6" fill="#e3e8ef" />
        <rect y="3" width={barLength(value) * WIDTH} height={HEIGHT - 6} rx="6" fill={color} />
        <line x1={goal} x2={goal} y2={HEIGHT} stroke="#1d2a3a" strokeWidth="2" strokeDasharray="4 3" />
      </svg>
      <span className="score-value">
        {Math.round(value)}
        <small>点</small>
      </span>
    </div>
  )
}

export function ScoreBars({ points }: { points: ScoreResult['points'] }) {
  return (
    <div className="score-bars">
      <Bar label={<Ruby text="位置" reading="いち" />} value={points.position} max={100} color="#1473d0" />
      <Bar label={<Ruby text="向き" reading="むき" />} value={points.direction} max={100} color="#0c8a5b" />
      <Bar label={<Ruby text="時間" reading="じかん" />} value={points.time} max={SCALE} color="#d9630b" />
      <p className="score-note">点線が 100点。時間は 速いと 100点を こえるよ。</p>
    </div>
  )
}
