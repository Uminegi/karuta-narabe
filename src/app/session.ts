import { LAYOUTS } from '../scoring/score'

export type Mode = keyof typeof LAYOUTS

/** 計り始めから結果までの進み具合。写真と結果は大きいので含めない */
export type Session =
  | { phase: 'choose' }
  | { phase: 'ready'; mode: Mode }
  | { phase: 'running'; mode: Mode; startedAt: number }
  /** 並べ終えて、写真を選んでから結果を見るまで */
  | { phase: 'done'; mode: Mode; elapsedMs: number }

/** スタートの二度押しで止まらないよう、この間はストップを受け付けない */
const MIN_ELAPSED_MS = 1000

export function stop(session: Session, now: number): Session {
  if (session.phase !== 'running') return session
  const elapsedMs = now - session.startedAt
  return elapsedMs < MIN_ELAPSED_MS ? session : { phase: 'done', mode: session.mode, elapsedMs }
}

/** 計っている間から結果まで。この間は、新しい版に切り替えない */
export const isBusy = (session: Session) => session.phase === 'running' || session.phase === 'done'

const KEY = 'karuta-narabe:session'

// カメラを開いている間に、スマホが画面を捨てて読み込み直すことがある。時間が消えないように残しておく
export function saveSession(session: Session) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(session))
  } catch {
    // 保存できない設定のブラウザでも、読み込み直されなければ使える
  }
}

export function loadSession(): Session {
  try {
    return parseSession(JSON.parse(sessionStorage.getItem(KEY) ?? 'null'))
  } catch {
    return { phase: 'choose' }
  }
}

export function parseSession(value: unknown): Session {
  const saved = (value ?? {}) as Partial<Record<'phase' | 'mode' | 'startedAt' | 'elapsedMs', unknown>>
  if (saved.mode !== 'team' && saved.mode !== 'individual') return { phase: 'choose' }
  const { mode } = saved
  if (saved.phase === 'ready') return { phase: 'ready', mode }
  if (saved.phase === 'running' && Number.isFinite(saved.startedAt)) {
    return { phase: 'running', mode, startedAt: saved.startedAt as number }
  }
  if (saved.phase === 'done' && (saved.elapsedMs as number) > 0) {
    return { phase: 'done', mode, elapsedMs: saved.elapsedMs as number }
  }
  return { phase: 'choose' }
}
