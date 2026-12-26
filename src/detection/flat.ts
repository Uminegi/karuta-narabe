import type { DetectionSettings } from '../config/settings'
import { findCandidates, type Candidate, type Cv, type InputImage } from './candidates'
import { cornersFromLines, findEdges, rectLines, type ColorImage, type Polarity } from './edges'
import { median, overlapArea, rectCorners, rectFromCorners, type Corners, type Line, type Rect } from './geometry'
import { groupIntoRows, takeOwnRows, type Row } from './rows'
import { isRectangular, sameSize, searchCard, type CardLook, type Size } from './search'

export interface FlatCard {
  /** 入力画像の座標（画素の中心が整数）。左上・右上・右下・左下 */
  corners: Corners
  /** edge: 外側の縁 / frame: 絵の枠から広げた / search: 探し直した */
  source: 'edge' | 'frame' | 'search'
  /** 縁が見えず、絵の枠や向かい合う辺から決めた辺の数 */
  inferredSides: number
}

export type FlatFailure =
  /** 札らしい四角形がほとんどない */
  | 'noCards'
  /** 自陣の段がそろわない */
  | 'rowsNotFound'
  /** 自陣の段の枚数が合わない */
  | 'countMismatch'

export type FlatResult = {
  /** 自陣から除いた札（相手の札など）。確認用 */
  others: Corners[]
} & (
  | { ok: true; cards: FlatCard[] }
  /** 撮り直しを求める。cards は見つかった分だけ */
  | { ok: false; reason: FlatFailure; cards: FlatCard[]; rowCounts: number[] }
)

export interface Quad extends Rect {
  corners: Corners
  /** 4辺のうち、一番はっきりしない辺の差 */
  contrast: number
}

interface Card extends Rect {
  corners: Corners
  source: FlatCard['source']
  inferredSides: number
  contrast: number
}

/** 真上から見た画像から、自陣の札の四隅を求める。rows は段の構成（上の段からの枚数） */
export function detectFlat(
  cv: Cv,
  input: InputImage,
  rows: readonly number[],
  settings: DetectionSettings,
): FlatResult {
  const { color, candidates } = findCandidates(cv, input, settings)
  const scale = color.width / input.width
  const toInput = (corners: Corners) =>
    corners.map((p) => ({ x: (p.x + 0.5) / scale - 0.5, y: (p.y + 0.5) / scale - 0.5 })) as Corners
  const output = (card: Card): FlatCard => ({
    corners: toInput(card.corners),
    source: card.source,
    inferredSides: card.inferredSides,
  })

  const outlines = snapToEdges(color, candidates, 'insideBright', settings)
  const frames = snapToEdges(color, candidates, 'outsideBright', settings)
  const { cards, look } = chooseCards(color, outlines, frames, settings)
  if (!look || cards.length < 4) {
    return { ok: false, reason: 'noCards', cards: cards.map(output), rowCounts: [], others: [] }
  }

  const { size } = look
  const grouped = groupIntoRows(cards, size.w, size.h)
  const own = takeOwnRows(grouped, rows, size.h, settings.minRowFraction)
  if (!own) {
    const rowCounts = grouped.rows.map((row) => row.cards.length)
    return { ok: false, reason: 'rowsNotFound', cards: [], rowCounts, others: cards.map((c) => toInput(c.corners)) }
  }

  fillVacancies(color, own, cards, grouped.angle, rows, look, settings)
  removeIsolated(own, rows, grouped.angle, size)

  const mine = own.flatMap((row) => row.cards)
  const others = cards.filter((card) => !mine.includes(card)).map((card) => toInput(card.corners))
  const rowCounts = own.map((row) => row.cards.length)
  if (rowCounts.some((count, i) => count !== rows[i])) {
    return { ok: false, reason: 'countMismatch', cards: mine.map(output), rowCounts, others }
  }
  return { ok: true, cards: mine.map(output), others }
}

/** 候補の4辺を、近くの縁に合わせ直す。4辺とも縁に乗らないものは捨てる */
export function snapToEdges(
  image: ColorImage,
  candidates: Candidate[],
  polarity: Polarity,
  settings: DetectionSettings,
): Quad[] {
  const quads: Quad[] = []
  const seen: Rect[] = []
  const same = (a: Rect, b: Rect, limit: number) =>
    Math.hypot(a.x - b.x, a.y - b.y) < limit &&
    Math.abs(a.w - b.w) < limit &&
    Math.abs(a.h - b.h) < limit &&
    Math.abs(a.angle - b.angle) < 0.02
  for (const candidate of candidates) {
    if (seen.some((rect) => same(rect, candidate, 1))) continue
    seen.push(candidate)
    let corners = candidate.corners ?? rectCorners(candidate)
    let contrast = 0
    for (const range of [settings.snapRange * candidate.w, 0.6 * settings.snapRange * candidate.w]) {
      const edges = findEdges(image, corners, Math.max(range, 1.5), settings.minContrast, polarity)
      if (edges.some((edge) => !edge)) {
        contrast = 0
        break
      }
      corners = cornersFromLines(edges.map((edge) => edge!.line) as [Line, Line, Line, Line])
      contrast = Math.min(...edges.map((edge) => edge!.contrast))
    }
    if (contrast === 0 || !(candidate.corners || isRectangular(corners))) continue
    // 画像の端で切れている札は使わない
    if (corners.some((p) => p.x < 1 || p.y < 1 || p.x > image.width - 2 || p.y > image.height - 2)) continue
    const quad = { ...rectFromCorners(corners), corners, contrast }
    const twin = quads.find((other) => same(other, quad, 1.2))
    if (!twin) quads.push(quad)
    else if (quad.contrast > twin.contrast) Object.assign(twin, quad)
  }
  return quads
}

/** 一番多くの場所でそろっている大きさ */
function commonSize(quads: Quad[], tolerance: number): Size | null {
  let members: Quad[] = []
  let most = 0
  for (const quad of quads) {
    const alike = quads.filter((other) => sameSize(other, quad, tolerance))
    const places: Quad[] = []
    for (const other of alike) {
      if (!places.some((p) => Math.hypot(p.x - other.x, p.y - other.y) < 0.25 * quad.w)) places.push(other)
    }
    if (places.length > most) {
      most = places.length
      members = alike
    }
  }
  if (most < 3) return null
  return { w: median(members.map((quad) => quad.w)), h: median(members.map((quad) => quad.h)) }
}

/**
 * 札の大きさを決め、札ごとに候補を1つずつ選ぶ。
 * 選ぶ基準は大きさと縁のはっきりさだけで、並びのきれいさは見ない。
 */
function chooseCards(
  image: ColorImage,
  outlines: Quad[],
  frames: Quad[],
  settings: DetectionSettings,
): { cards: Card[]; look: CardLook | null } {
  const { sizeTolerance } = settings
  const size = commonSize(outlines, sizeTolerance)
  if (!size) return { cards: [], look: null }
  const wholes = outlines.filter((quad) => sameSize(quad, size, sizeTolerance))

  // 外側の縁と絵の枠の両方が見つかった札から、縁の幅を測る
  const borders = wholes.flatMap((whole) =>
    frames
      .filter((frame) => Math.hypot(frame.x - whole.x, frame.y - whole.y) < 0.05 * size.w)
      .map((frame) => ({ w: (whole.w - frame.w) / 2, h: (whole.h - frame.h) / 2 }))
      .filter(({ w, h }) => w > 0 && h > 0 && w < 0.1 * size.w && h < 0.1 * size.w),
  )
  const border =
    borders.length >= 3
      ? { w: median(borders.map(({ w }) => w)), h: median(borders.map(({ h }) => h)) }
      : null
  const frameSize = border && { w: size.w - 2 * border.w, h: size.h - 2 * border.h }

  // 外側の縁が見つかったものを先に、同じなら縁のはっきりしたものを先に採る
  const byContrast = (a: Quad, b: Quad) => b.contrast - a.contrast
  const cards: Card[] = wholes.sort(byContrast).map((quad) => ({ ...quad, source: 'edge', inferredSides: 0 }))
  if (border && frameSize) {
    for (const frame of frames.filter((quad) => sameSize(quad, frameSize, sizeTolerance)).sort(byContrast)) {
      cards.push(expandFrame(image, frame, border, settings))
    }
  }
  const kept: Card[] = []
  for (const card of cards) {
    const taken = kept.some((other) => overlapArea(card.corners, other.corners) > settings.maxOverlap * size.w * size.h)
    if (!taken) kept.push(card)
  }
  return { cards: kept, look: { size, border, contrast: median(wholes.map((quad) => quad.contrast)) } }
}

/** 絵の枠を縁の幅だけ広げる。広げた先に外側の縁が見えれば、そこに合わせる */
function expandFrame(image: ColorImage, frame: Quad, border: Size, settings: DetectionSettings): Card {
  const expanded = { ...frame, w: frame.w + 2 * border.w, h: frame.h + 2 * border.h }
  const range = Math.max(1, 0.6 * Math.min(border.w, border.h))
  const edges = findEdges(image, rectCorners(expanded), range, settings.minContrastRetry, 'insideBright')
  const corners = cornersFromLines(
    rectLines(expanded).map((line, i) => edges[i]?.line ?? line) as [Line, Line, Line, Line],
  )
  const inferredSides = edges.filter((edge) => !edge).length
  return {
    ...rectFromCorners(corners),
    corners,
    contrast: frame.contrast,
    source: inferredSides > 0 ? 'frame' : 'edge',
    inferredSides,
  }
}

/** 枚数の足りない段で、型紙から見当を付けた空き場所を探し直す */
function fillVacancies(
  image: ColorImage,
  own: Row<Card>[],
  cards: Card[],
  angle: number,
  rows: readonly number[],
  look: CardLook,
  settings: DetectionSettings,
) {
  if (own.every((row, i) => row.cards.length >= rows[i]!)) return
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const along = (card: Rect) => card.x * cos + card.y * sin
  const across = (card: Rect) => card.y * cos - card.x * sin

  const gaps = own.flatMap(({ cards: row }) => row.slice(1).map((card, i) => along(card) - along(row[i]!)))
  const adjacent = gaps.filter((gap) => gap < 1.7 * look.size.w)
  if (adjacent.length === 0) return
  const pitch = median(adjacent)

  // 札を列に割り当てる。隙間のばらつきが積み重なるので、隣の札から数える
  const origin = along(own[0]!.cards[0]!)
  const lines = own.map(({ cards: row }) => {
    let col = Math.round((along(row[0]!) - origin) / pitch)
    return row.map((card, i) => {
      if (i > 0) col += Math.max(1, Math.round((along(card) - along(row[i - 1]!)) / pitch))
      return { col, u: along(card), v: across(card) }
    })
  })
  const used = lines.flat().map(({ col }) => col)
  const columns = Math.max(...rows)
  const first = Math.max(...used) - columns + 1
  const last = Math.min(...used) + columns - 1

  own.forEach((row, i) => {
    const line = lines[i]!
    const v = median(line.map((place) => place.v))
    const vacancies: { x: number; y: number; angle: number }[] = []
    for (let col = first; col <= last; col++) {
      if (line.some((place) => place.col === col)) continue
      const near = line.reduce((a, b) => (Math.abs(b.col - col) < Math.abs(a.col - col) ? b : a))
      const u = near.u + (col - near.col) * pitch
      vacancies.push({ x: u * cos - v * sin, y: u * sin + v * cos, angle })
    }
    // 空き場所をすべて調べ、縁のはっきりしたものから採る。段の端の空きは、札のない場所かもしれない
    const search = (around: (typeof vacancies)[number]) => searchCard(image, around, look, cards, settings)
    let found = vacancies.map((around) => ({ around, result: search(around) }))
    while (row.cards.length < rows[i]!) {
      found = found.filter(({ result }) => result)
      if (found.length === 0) break
      const { score, ...best } = found.reduce((a, b) => (b.result!.score > a.result!.score ? b : a)).result!
      // 採った札と重なる結果は、その札を除いて探し直す
      found = found.filter(({ result }) => result!.corners !== best.corners)
      const card: Card = { ...rectFromCorners(best.corners), ...best, source: 'search', contrast: score }
      cards.push(card)
      row.cards.push(card)
      found = found.map((other) =>
        overlapArea(other.result!.corners, best.corners) > 0 ? { ...other, result: search(other.around) } : other,
      )
    }
    row.cards.sort((a, b) => along(a) - along(b))
  })
}

/** 枚数の余った段から、段の端で大きく離れているものを、札ではないとみなして取り除く */
function removeIsolated(own: Row<Card>[], rows: readonly number[], angle: number, size: Size) {
  const along = (card: Rect) => card.x * Math.cos(angle) + card.y * Math.sin(angle)
  own.forEach((row, i) => {
    const far = (a: Card, b: Card) => along(b) - along(a) > 2.5 * size.w
    while (row.cards.length > rows[i]!) {
      const { cards } = row
      if (far(cards[0]!, cards[1]!)) cards.shift()
      else if (far(cards.at(-2)!, cards.at(-1)!)) cards.pop()
      else break
    }
  })
}
