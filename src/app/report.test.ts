import { afterEach, describe, expect, it, vi } from 'vitest'
import { settings } from '../config/settings'
import { RETAKE_ADVICE } from './advice'
import { buildFiles, shareable, type ReportSource } from './report'
import type { Run } from './run'
import { barLength } from './ScoreBars'

const run: Run = {
  analysis: {
    detection: { ok: false, reason: 'tooTilted', cards: [], rowCounts: [12, 11], others: [], correction: null },
    score: null,
    milliseconds: { shrink: 1, tilt: 2, detect: 3, score: 0 },
  },
  width: 3000,
  height: 4000,
  jpeg: new Blob(['x']),
  times: { open: 1, draw: 1, wait: 0, shrink: 1, tilt: 2, detect: 3, score: 0, other: 1, total: 8 },
}
// 選んだ写真には、ファイル名やURLも付いてくる
const photo = {
  width: 4000,
  height: 3000,
  lens: { camera: 'Phone 9', focalLengthMm: 5.59, focalLength35mm: null },
  name: 'IMG20261223160426.jpg',
  url: 'blob:secret',
}
const source: ReportSource = { appVersion: 'abc1234', mode: 'team', rows: [12, 11], elapsedMs: 42_300, photo, turns: 1, runs: [run] }

describe('共有する結果', () => {
  it('写真の情報は、決めた項目だけを書く', async () => {
    const files = buildFiles(source)
    const report = JSON.parse(await files.report.text())
    expect(report.photo).toEqual({
      file: files.photo.name,
      width: 3000,
      height: 4000,
      turnedDeg: 90,
      camera: 'Phone 9',
      focalLengthMm: 5.59,
      focalLength35mm: null,
      originalWidth: 4000,
      originalHeight: 3000,
    })
    expect(Object.keys(report).sort()).toEqual(
      ['appVersion', 'detection', 'elapsedSeconds', 'milliseconds', 'mode', 'photo', 'rows', 'score'],
    )
    expect(files.photo.name).toMatch(/^karuta-[a-z0-9]+\.jpg$/)
  })

  describe('共有画面に渡す形', () => {
    afterEach(() => vi.unstubAllGlobals())
    const types = (accepts: (type: string) => boolean) => {
      vi.stubGlobal('navigator', { canShare: ({ files }: { files: File[] }) => files.every((f) => accepts(f.type)) })
      return shareable(buildFiles(source))?.map((file) => file.type)
    }
    it('そのまま共有できれば JSON のまま', () => {
      expect(types(() => true)).toEqual(['image/jpeg', 'application/json'])
    })
    it('JSON を共有できなければ、文字のファイルにする', () => {
      expect(types((type) => type !== 'application/json')).toEqual(['image/jpeg', 'text/plain'])
    })
    it('共有画面がなければ null', () => {
      vi.stubGlobal('navigator', {})
      expect(shareable(buildFiles(source))).toBeNull()
    })
  })
})

describe('結果の見せ方', () => {
  it('時間の点数が上限でも、棒は目盛りからはみ出さない', () => {
    expect(barLength(settings.time.max * 100)).toBe(1)
    expect(barLength(999)).toBe(1)
    expect(barLength(100)).toBeLessThan(1)
    expect(barLength(0)).toBe(0)
  })
  it('撮り直しの言葉は、傾きすぎなら「真上から」', () => {
    expect(RETAKE_ADVICE.tooTilted.title).toContain('真上から')
  })
})
