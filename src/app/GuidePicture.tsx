import { LAYOUTS } from '../scoring/score'
import type { Mode } from './session'

/** 写真の撮り方の見本。自分の札が下、相手の札が上 */
export function GuidePicture({ mode }: { mode: Mode }) {
  const rows = LAYOUTS[mode]
  const columns = rows[0]
  const w = mode === 'team' ? 17 : 21
  const h = w * 1.4
  const gap = 4
  const left = (300 - columns * w - (columns - 1) * gap) / 2
  const top = 150 - rows.length * (h + gap)
  const card = (row: number, column: number, y: number, color: string) => (
    <rect key={`${row}-${column}-${y}`} x={left + column * (w + gap)} y={y} width={w} height={h} rx="2" fill={color} />
  )
  return (
    <svg className="guide-picture" viewBox="0 0 300 190" role="img" aria-label="自分のふだが下になるようにとった写真の見本">
      <rect x="2" y="2" width="296" height="152" rx="10" fill="#d7c48f" stroke="#1d2a3a" strokeWidth="4" />
      {Array.from({ length: columns }, (_, i) => card(-1, i, top - h - 12, '#b9a878'))}
      {rows.flatMap((count, row) => Array.from({ length: count }, (_, i) => card(row, i, top + row * (h + gap), '#fff')))}
      <text x="150" y="180" textAnchor="middle" fontSize="19" fontWeight="bold" fill="#1d2a3a">
        ▲ 自分は こっち
      </text>
    </svg>
  )
}
