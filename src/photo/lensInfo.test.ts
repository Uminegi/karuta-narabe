import { describe, expect, it } from 'vitest'
import { readLensInfo } from './lensInfo'

type Entry = [tag: number, type: 'text' | 'short' | 'long' | 'fraction', value: string | number | [number, number]]

/** 撮影情報だけが入った、JPEG の頭の部分を作る */
function photoWith(main: Entry[], exif: Entry[], little: boolean): ArrayBuffer {
  const bytes = new Uint8Array(1000)
  const lead = 20
  bytes.set([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0x45, 0x00, 0x45, 0x78, 0, 0, 0, 0, 0x45, 0x78, 0x69, 0x66, 0, 0]) // 紛らわしい並びを前に置く
  bytes.set(little ? [0x49, 0x49] : [0x4d, 0x4d], lead)
  const view = new DataView(bytes.buffer, lead)
  view.setUint16(2, 42, little)
  view.setUint32(4, 8, little)
  let free = 400
  const write = (start: number, entries: Entry[]) => {
    view.setUint16(start, entries.length, little)
    entries.forEach(([tag, type, value], i) => {
      const at = start + 2 + i * 12
      view.setUint16(at, tag, little)
      if (type === 'short') view.setUint16(at + 8, value as number, little)
      if (type === 'long') view.setUint32(at + 8, value as number, little)
      if (type === 'text') {
        const text = `${value}\0`
        view.setUint32(at + 4, text.length, little)
        const to = text.length > 4 ? free : at + 8
        if (text.length > 4) view.setUint32(at + 8, free, little)
        ;[...text].forEach((c, k) => view.setUint8(to + k, c.charCodeAt(0)))
        free += 40
      }
      if (type === 'fraction') {
        view.setUint32(at + 8, free, little)
        ;(value as [number, number]).forEach((n, k) => view.setUint32(free + k * 4, n, little))
        free += 8
      }
    })
  }
  write(8, [...main, [0x8769, 'long', 200]])
  write(200, exif)
  return bytes.buffer
}

const lens: Entry[] = [
  [0x920a, 'fraction', [5590, 1000]],
  [0xa405, 'short', 24],
]

describe('撮影情報の読み取り', () => {
  it.each([true, false])('機種名と焦点距離だけを取り出し、日時は入れない（リトルエンディアン: %s）', (little) => {
    const photo = photoWith(
      [[0x010f, 'text', 'Maker'], [0x0110, 'text', 'Phone 9'], [0x0132, 'text', '2026:12:23 16:04:26']],
      [[0x9003, 'text', '2026:12:23 16:04:26'], ...lens],
      little,
    )
    expect(readLensInfo(photo)).toEqual({ camera: 'Maker Phone 9', focalLengthMm: 5.59, focalLength35mm: 24 })
  })
  it('機種名に会社名が入っていれば、重ねない', () => {
    const photo = photoWith([[0x010f, 'text', 'Maker'], [0x0110, 'text', 'Maker X']], [], true)
    expect(readLensInfo(photo).camera).toBe('Maker X')
  })
  it('値が0（不明）なら空欄にする', () => {
    const photo = photoWith([], [[0x920a, 'fraction', [0, 0]], [0xa405, 'short', 0]], true)
    expect(readLensInfo(photo)).toEqual({ camera: null, focalLengthMm: null, focalLength35mm: null })
  })
  it('情報がない写真や、途中で切れた写真でも止まらない', () => {
    const nothing = { camera: null, focalLengthMm: null, focalLength35mm: null }
    expect(readLensInfo(new ArrayBuffer(0))).toEqual(nothing)
    expect(readLensInfo(new Uint8Array(500).fill(0x45).buffer)).toEqual(nothing)
    expect(readLensInfo(photoWith([[0x0110, 'text', 'Phone 9']], lens, true).slice(0, 40))).toEqual(nothing)
  })
})
