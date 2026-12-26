import { describe, expect, it } from 'vitest'
import { formatClock, formatElapsed } from './format'
import { isBusy, parseSession, stop, type Session } from './session'

const running: Session = { phase: 'running', mode: 'team', startedAt: 10_000 }

describe('計る流れ', () => {
  it('ストップで、かかった時間を残して写真へ進む', () => {
    expect(stop(running, 52_300)).toEqual({ phase: 'done', mode: 'team', elapsedMs: 42_300 })
  })
  it('スタートの二度押しでは止まらない', () => {
    expect(stop(running, 10_400)).toBe(running)
  })
  it('計っている間から結果までは、新しい版に切り替えない', () => {
    expect(isBusy(running)).toBe(true)
    expect(isBusy({ phase: 'done', mode: 'team', elapsedMs: 1 })).toBe(true)
    expect(isBusy({ phase: 'ready', mode: 'team' })).toBe(false)
    expect(isBusy({ phase: 'choose' })).toBe(false)
  })
  it.each<Session>([
    { phase: 'choose' },
    { phase: 'ready', mode: 'individual' },
    running,
    { phase: 'done', mode: 'individual', elapsedMs: 42_300 },
  ])('読み込み直されても、続きから始まる（$phase）', (session) => {
    expect(parseSession(JSON.parse(JSON.stringify(session)))).toEqual(session)
  })
  it.each([null, 3, {}, { phase: 'done', mode: 'team' }, { phase: 'running', mode: 'x', startedAt: 1 }])(
    '保存した内容が壊れていれば、はじめから（%j）',
    (value) => expect(parseSession(value)).toEqual({ phase: 'choose' }),
  )
})

describe('時間の表示', () => {
  it('計っている間は分と秒', () => {
    expect([0, 42_900, 65_000, 600_000].map(formatClock)).toEqual(['0:00', '0:42', '1:05', '10:00'])
  })
  it('結果は0.1秒まで', () => {
    expect([42_349, 59_990, 60_000, 65_300].map(formatElapsed)).toEqual(['42.3秒', '59.9秒', '1分0.0秒', '1分5.3秒'])
  })
})
