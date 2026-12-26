import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { settings } from '../../src/config/settings'
import { detectCards, type DetectionResult } from '../../src/detection/detect'
import { LAYOUTS, scoreLayout } from '../../src/scoring/score'
import { loadCv, readImage } from './common'

const PRIVATE = fileURLToPath(new URL('../../private/', import.meta.url))
const HELP = `写真から札を検出し、枠を重ねた画像を書き出す。写真は private/photos/ に置く。
  使い方: npm run photos -- [写真かフォルダ…] [オプション]
  --mode team|individual  団体戦（初期値）か個人戦
  --out private/detected  出力先。private/ の中に限る
  --long-side 1600        検出の前に縮める長辺
  --max-tilt 30           撮り直しにする傾き（度）
  --no-lens               レンズのゆがみは直さない
  --no-correction         傾きもゆがみも直さない`

/** 青: 外側の縁で検出 / 緑: 一部の辺を推測 / 橙: 探し直して検出 / 灰: 相手の札など、除いた札 */
const COLORS = { edge: '#0057ff', frame: '#00a040', search: '#ff7a00', other: '#808080' }

export async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      mode: { type: 'string', default: 'team' },
      out: { type: 'string', default: join(PRIVATE, 'detected') },
      'max-tilt': { type: 'string', default: String(settings.correction.maxTiltDeg) },
      'no-lens': { type: 'boolean', default: false },
      'no-correction': { type: 'boolean', default: false },
      'long-side': { type: 'string', default: String(settings.detection.longSide) },
    },
  })
  if (values.help) return console.log(HELP)
  const rows = LAYOUTS[values.mode as keyof typeof LAYOUTS]
  if (!rows) throw new Error('--mode は team か individual にしてください')
  const out = resolve(values.out)
  if (relative(PRIVATE, out).startsWith('..') || resolve(PRIVATE, relative(PRIVATE, out)) !== out) {
    throw new Error(`--out は ${PRIVATE} の中にしてください（写真をコミットしないため）`)
  }

  const inputs = positionals.length > 0 ? positionals : [join(PRIVATE, 'photos')]
  const files = inputs.flatMap((input) => {
    if (!existsSync(input)) throw new Error(`${input} がありません`)
    return statSync(input).isDirectory() ? readdirSync(input).map((name) => join(input, name)) : [input]
  })
  const heic = files.filter((file) => /\.hei[cf]$/i.test(file))
  if (heic.length > 0) {
    console.warn(`HEIC は読めないので飛ばします。JPEG に変換してください: ${heic.map((f) => basename(f)).join(', ')}`)
  }
  const photos = files.filter((file) => /\.(jpe?g|png|webp)$/i.test(file))
  if (photos.length === 0) return console.log('写真がありません')

  mkdirSync(out, { recursive: true })
  const cv = await loadCv()
  const options = {
    detection: { ...settings.detection, longSide: Number(values['long-side']) },
    correction: {
      ...settings.correction,
      enabled: !values['no-correction'],
      maxTiltDeg: Number(values['max-tilt']),
      lensDistortion: settings.correction.lensDistortion && !values['no-lens'],
    },
  }
  for (const photo of photos) {
    const image = await readImage(photo)
    const started = performance.now()
    const result = detectCards(cv, image, rows, options)
    const milliseconds = Math.round(performance.now() - started)
    // 拡張子だけが違う写真を上書きしないよう、元の拡張子も名前に残す
    const name = `${basename(photo, extname(photo))}-${extname(photo).slice(1).toLowerCase()}`
    // 撮影場所などの情報（EXIF）は書き出さない
    await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
      .composite([{ input: Buffer.from(overlay(image, result)) }])
      .flatten()
      .jpeg({ quality: 90 })
      .toFile(join(out, `${name}.jpg`))
    writeFileSync(join(out, `${name}.json`), JSON.stringify({ photo: basename(photo), rows, ...result }, null, 1))
    console.log(`${basename(photo)}: ${summary(result, rows)}（${milliseconds}ms）`)
  }
  console.log(`出力先: ${out}`)
}

function summary(result: DetectionResult, rows: readonly number[]): string {
  const c = result.correction
  const camera = c
    ? `傾き${c.tiltDeg.toFixed(1)}度 ゆがみ${(100 * c.distortion).toFixed(1)}% 焦点距離${c.focalLength35mm.toFixed(0)}mm 縦横比${c.aspect.toFixed(3)}${c.aspectAtLimit ? '（範囲の端）' : ''} 形のずれ${c.shapeError.toFixed(4)}`
    : '補正なし'
  if (!result.ok) return `撮り直し ${result.reason} 段ごとの枚数=${result.rowCounts.join(',') || 'なし'} ${camera}`
  const count = (source: string) => result.cards.filter((card) => card.source === source).length
  const { points } = scoreLayout(
    { cards: result.cards.map((card) => ({ corners: card.floor })), rows, elapsedSeconds: settings.time.baseSeconds },
    settings,
  )
  return [
    `${result.cards.length}枚（縁${count('edge')} 推測${count('frame')} 探し直し${count('search')}）`,
    `除いた札${result.others.length}`,
    `位置${points.position.toFixed(0)}点 向き${points.direction.toFixed(0)}点`,
    camera,
  ].join(' ')
}

function overlay({ width, height }: { width: number; height: number }, result: DetectionResult): string {
  const stroke = Math.max(2, Math.round(Math.max(width, height) / 800))
  const shape = (corners: { x: number; y: number }[], color: string) =>
    // SVG は画素の角が整数、検出結果は画素の中心が整数
    `<polygon points="${corners.map((p) => `${p.x + 0.5},${p.y + 0.5}`).join(' ')}" stroke="${color}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <g fill="none" stroke-width="${stroke}">
      ${result.others.map((corners) => shape(corners, COLORS.other)).join('')}
      ${result.cards.map((card) => shape(card.corners, COLORS[card.source])).join('')}
    </g></svg>`
}
