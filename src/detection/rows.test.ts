import { describe, expect, it } from 'vitest'
import type { Rect } from './geometry'
import { groupIntoRows, takeOwnRows } from './rows'

const W = 100
const H = 140

/** 下から順に段を置く。gaps は、その段と1つ下の段との隙間 */
function stack(counts: number[], gaps: number[] = [], angleDeg = 0): Rect[] {
  const angle = (angleDeg * Math.PI) / 180
  let y = 0
  return counts.flatMap((count, i) => {
    if (i > 0) y -= H + (gaps[i - 1] ?? 13)
    return Array.from({ length: count }, (_, j) => {
      const x = j * 113
      return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle), w: W, h: H, angle }
    })
  })
}

const own = (cards: Rect[], layout: number[]) =>
  takeOwnRows(groupIntoRows(cards, W, H), layout, H, 0.4)?.map((row) => row.cards)

describe('段の取り出し', () => {
  it.each([-12, 0, 12])('並びが%s度回っていても、下から2段を自陣にする', (angle) => {
    const cards = stack([11, 12, 12, 11], [13, 40, 13], angle)
    const rows = own(cards, [12, 11])!
    expect(rows.map((row) => row.length)).toEqual([12, 11])
    expect(new Set(rows.flat())).toEqual(new Set(cards.slice(0, 23)))
  })
  it('個人戦は下から3段', () => {
    const cards = stack([7, 8, 8, 8, 8, 7], [13, 13, 40])
    expect(own(cards, [8, 8, 7])!.flat()).toHaveLength(23)
  })
  it('自陣の下にある、札らしいものが1つだけの段は飛ばす', () => {
    const cards = [...stack([11, 12]), { x: 300, y: 260, w: W, h: H, angle: 0 }]
    expect(own(cards, [12, 11])!.map((row) => row.length)).toEqual([12, 11])
  })
  it('段が丸ごと見つからなければ、相手の段で埋めない', () => {
    const missingUpper = stack([11, 12, 12], [13, 40]).filter((_, i) => i < 11 || i >= 23)
    expect(own(missingUpper, [12, 11])).toBeUndefined()
    expect(own(stack([11]), [12, 11])).toBeUndefined()
  })
  it('段の中の札は、大きくずれていても除かない', () => {
    const cards = stack([11, 12])
    cards[4]!.y += 35
    cards[15]!.y -= 35
    expect(own(cards, [12, 11])!.map((row) => row.length)).toEqual([12, 11])
  })
})
