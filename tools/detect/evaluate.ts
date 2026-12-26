import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { settings } from '../../src/config/settings'
import { detectCards, type Correction } from '../../src/detection/detect'
import { compare, type Comparison, type Truth } from '../../tests/compare'
import { loadCv, readImage } from './common'

const root = fileURLToPath(new URL('../../', import.meta.url))
const HELP = `合成画像で検出の精度を測り、条件ごとの表を作る。画像と結果は private/evaluation/ に置く。
  --seeds 5            条件ごとの乱数の種の数（団体・個人、札の種類ごとに、この数だけ作る）
  --first-seed 0       乱数の種の始まり。調整に使った種と分けて測るときに変える
  --only a,b           conditions.json のうち、名前がここにあるものだけ。a* のように書くと、a で始まるものすべて
  --group basic        basic: 真上から撮る条件 / correction: 傾き・ゆがみ・弓なりの条件
  --max-tilt 30        撮り直しにする傾き（度）。上限を決めるために、ゆるめて測るときに変える
  --variant 名前,…     補正の設定を変えて比べる。full（設定どおり）, no-lens, off, aspect-1.36 など
  --cards real,dummy   使う札
  --width 1600         作る画像の幅（高さは 3/4）
  --long-side 1600,…   検出の前に縮める長辺。いくつか並べると比べられる
  --keep               前に作った画像をそのまま使う
  --jobs 8             同時に動かす数`

interface Condition {
  name: string
  label: string
  group?: string
  args: string[]
}

interface Outcome extends Comparison {
  file: string
  condition: string
  longSide: number
  variant: string
  reason?: string
  correction: Correction | null
  milliseconds: number
}

/** 0から始まる割合。全部そろったときだけ100%になるよう切り捨てる */
const percent = (part: number, whole: number) => `${Math.floor((100 * part) / whole)}%`
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

export async function main(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      help: { type: 'boolean' },
      seeds: { type: 'string', default: '5' },
      'first-seed': { type: 'string', default: '0' },
      only: { type: 'string' },
      group: { type: 'string', default: 'basic' },
      variant: { type: 'string', default: 'full' },
      'max-tilt': { type: 'string', default: String(settings.correction.maxTiltDeg) },
      cards: { type: 'string', default: existsSync(`${root}private/cards`) ? 'real,dummy' : 'dummy' },
      width: { type: 'string', default: '1600' },
      'long-side': { type: 'string', default: String(settings.detection.longSide) },
      keep: { type: 'boolean', default: false },
      jobs: { type: 'string', default: String(Math.max(1, Math.floor(cpus().length / 2))) },
      worker: { type: 'string' },
    },
  })
  if (values.help) return console.log(HELP)
  if (values.worker) return detectAll(values.worker)

  const conditions = (
    JSON.parse(readFileSync(fileURLToPath(new URL('conditions.json', import.meta.url)), 'utf8')) as Condition[]
  ).filter(({ name, group = 'basic' }) =>
    values.only
      ? values.only.split(',').some((only) => (only.endsWith('*') ? name.startsWith(only.slice(0, -1)) : name === only))
      : group === values.group,
  )
  const width = Number(values.width)
  const folder = `${root}private/evaluation/${width}/`
  const scale = width / 1600
  const cases = conditions.flatMap(({ name, args }) =>
    ['team', 'individual'].flatMap((mode) =>
      values.cards.split(',').flatMap((cards) =>
        Array.from({ length: Number(values.seeds) }, (_, i) => Number(values['first-seed']) + i).map((seed) => ({
          name: `${name}_${mode}_${cards}_${seed}`,
          args: [
            ...['--mode', mode, '--cards', cards, '--seed', String(seed), '--empty-side', seed % 2 ? 'left' : 'right'],
            ...['--width', String(width), '--height', String((width * 3) / 4), '--jpeg-quality', '95'],
            // ぼけの大きさは画素で指定するので、画像の大きさに合わせる
            ...args.map((arg, i) =>
              ['--defocus', '--motion-blur'].includes(args[i - 1] ?? '') ? String(Number(arg) * scale) : arg,
            ),
          ],
        })),
      ),
    ),
  )

  mkdirSync(folder, { recursive: true })
  if (!values.keep) {
    writeFileSync(`${folder}batch.json`, JSON.stringify(cases))
    const python = [`${root}.venv/Scripts/python.exe`, `${root}.venv/bin/python`].find(existsSync) ?? 'python'
    const started = Date.now()
    execFileSync(
      python,
      [`${root}tools/synth/generate.py`, '--batch', `${folder}batch.json`, '--out', folder, '--jobs', values.jobs],
      { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PYTHONUTF8: '1' } },
    )
    console.error(`画像 ${cases.length}枚を ${Math.round((Date.now() - started) / 1000)}秒で作成`)
  }

  const jobs = Math.min(Number(values.jobs), cases.length)
  const shards = await Promise.all(
    Array.from({ length: jobs }, async (_, job) => {
      const task = `${folder}task-${job}.json`
      const files = cases.filter((_, i) => i % jobs === job).map(({ name }) => name)
      const longSides = values['long-side'].split(',').map(Number)
      writeFileSync(task, JSON.stringify({ folder, files, longSides, variants: values.variant.split(','), maxTiltDeg: Number(values['max-tilt']) }))
      const run = fileURLToPath(new URL('run.mjs', import.meta.url))
      await promisify(execFile)(process.execPath, [run, 'evaluate', '--worker', task])
      const outcomes = JSON.parse(readFileSync(`${task}.out`, 'utf8')) as Outcome[]
      rmSync(task)
      rmSync(`${task}.out`)
      return outcomes
    }),
  )
  const outcomes = shards.flat()
  writeFileSync(`${folder}outcomes.json`, JSON.stringify(outcomes, null, 1))
  const report = table(conditions, outcomes)
  writeFileSync(`${folder}report.md`, report)
  console.log(report)
}

async function detectAll(task: string) {
  const { folder, files, longSides, variants, maxTiltDeg } = JSON.parse(readFileSync(task, 'utf8'))
  const cv = await loadCv()
  const outcomes: Outcome[] = []
  let warm = false
  for (const file of files as string[]) {
    const truth = JSON.parse(readFileSync(`${folder}${file}.json`, 'utf8')) as Truth
    const image = await readImage(`${folder}${truth.image.file}`)
    for (const [longSide, variant] of (longSides as number[]).flatMap((l) =>
      (variants as string[]).map((v) => [l, v] as const),
    )) {
      const options = {
        detection: { ...settings.detection, longSide },
        correction: { ...settings.correction, maxTiltDeg, ...correctionVariant(variant) },
      }
      // 1枚目は準備の時間が混ざるので、2回目を測る
      if (!warm) detectCards(cv, image, truth.rows, options)
      warm = true
      const started = performance.now()
      const result = detectCards(cv, image, truth.rows, options)
      const milliseconds = performance.now() - started
      outcomes.push({
        ...compare(truth, result, settings),
        file,
        condition: file.split('_')[0]!,
        longSide,
        variant,
        correction: result.correction,
        reason: result.ok ? undefined : `${result.reason} ${result.rowCounts}`,
        milliseconds,
      })
    }
  }
  writeFileSync(`${task}.out`, JSON.stringify(outcomes))
}

function correctionVariant(name: string): Partial<typeof settings.correction> {
  if (name === 'full') return {}
  if (name === 'no-lens') return { lensDistortion: false }
  if (name === 'off') return { enabled: false }
  const aspect = Number(name.replace('aspect-', ''))
  if (!name.startsWith('aspect-') || !aspect) throw new Error(`--variant ${name} はありません`)
  return { aspect: [aspect - 1e-4, aspect + 1e-4] }
}

function table(conditions: Condition[], outcomes: Outcome[]): string {
  const kinds = [...new Set(outcomes.map((o) => `${o.longSide} ${o.variant}`))]
  const lines = [
    `| 条件 |${kinds.length > 1 ? ' 設定 |' : ''} 枚数 | 23枚そろった | うち別物を拾った | 位置の誤差 平均/最大 | 傾きの誤差 平均/最大 | 点数の差 平均/最悪 | 推測した辺 | 時間 |`,
    `|---|${kinds.length > 1 ? '---|' : ''}---|---|---|---|---|---|---|---|`,
  ]
  for (const { name, label } of conditions) {
    for (const kind of kinds) {
      const all = outcomes.filter((o) => o.condition === name && `${o.longSide} ${o.variant}` === kind)
      const good = all.filter((o) => o.ok && o.matched)
      const wrong = all.filter((o) => o.ok && !o.matched).length
      const cells = [
        label,
        ...(kinds.length > 1 ? [kind] : []),
        String(all.length),
        percent(good.length + wrong, all.length),
        wrong ? `${wrong}枚の画像` : 'なし',
      ]
      if (good.length > 0) {
        const worst = good.reduce((a, b) => (Math.abs(b.scoreDifference) > Math.abs(a.scoreDifference) ? b : a))
        cells.push(
          `${mean(good.map((o) => o.positionMean)).toFixed(4)} / ${Math.max(...good.map((o) => o.positionMax)).toFixed(3)}`,
          `${mean(good.map((o) => o.angleMean)).toFixed(2)}° / ${Math.max(...good.map((o) => o.angleMax)).toFixed(1)}°`,
          `${mean(good.map((o) => o.scoreDifference)).toFixed(1)} / ${worst.scoreDifference.toFixed(1)}`,
          `${mean(good.map((o) => o.inferredSides)).toFixed(1)}`,
        )
      } else cells.push('-', '-', '-', '-')
      cells.push(`${Math.round(mean(all.map((o) => o.milliseconds)))}ms`)
      lines.push(`| ${cells.join(' | ')} |`)
    }
  }
  return `${lines.join('\n')}\n\n位置は札の幅 = 1。点数の差は、検出した座標での総合スコア − 正解の座標での総合スコア（基準時間ちょうど、1000点満点）。\n`
}
