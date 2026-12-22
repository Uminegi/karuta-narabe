import { describe, expect, it } from 'vitest'
import { shouldReload } from './update'

describe('shouldReload', () => {
  it('同じ版なら読み込み直さない', () => {
    expect(shouldReload('a', 'a', null, 0)).toBe(false)
  })
  it('新しい版があれば読み込み直す', () => {
    expect(shouldReload('a', 'b', null, 0)).toBe(true)
    expect(shouldReload('a', 'c', { id: 'b', at: 0 }, 1)).toBe(true)
  })
  it('読み込み直しても古い版のままなら、間を空けてから試す', () => {
    expect(shouldReload('a', 'b', { id: 'b', at: 0 }, 1_000)).toBe(false)
    expect(shouldReload('a', 'b', { id: 'b', at: 0 }, 60_000)).toBe(true)
  })
})
