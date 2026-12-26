import { buildId, buildInfo, type BuildInfo } from './buildInfo'

export interface ReloadAttempt {
  id: string
  at: number
}

/** 公開の直後は古い index.html がまだ返ることがある。続けて読み込み直さないための間隔 */
const RETRY_INTERVAL_MS = 30_000

export function shouldReload(
  currentId: string,
  latestId: string,
  lastAttempt: ReloadAttempt | null,
  now: number,
): boolean {
  if (currentId === latestId) return false
  return lastAttempt?.id !== latestId || now - lastAttempt.at >= RETRY_INTERVAL_MS
}

const ATTEMPT_KEY = 'karuta-narabe:reload-attempt'

async function reloadIfOutdated(isBusy: () => boolean) {
  if (isBusy()) return
  let latest: BuildInfo
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, {
      cache: 'no-store',
    })
    if (!response.ok) return
    latest = await response.json()
  } catch {
    return // 通信できないときは、今の版をそのまま使う
  }

  const latestId = buildId(latest)
  const stored = sessionStorage.getItem(ATTEMPT_KEY)
  const lastAttempt: ReloadAttempt | null = stored ? JSON.parse(stored) : null
  if (!shouldReload(buildId(buildInfo), latestId, lastAttempt, Date.now())) return

  if (isBusy()) return // 確かめている間に計り始めたとき
  sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify({ id: latestId, at: Date.now() }))
  // Pages は index.html を10分ほどキャッシュさせるので、URLを変えて取り直す
  const url = new URL(location.href)
  url.searchParams.set('v', latestId)
  location.replace(url)
}

/**
 * 起動時と画面に戻ったときに最新の版を確かめ、違っていればすぐ切り替える。
 * isBusy の間（計っている間から結果まで）は切り替えない。終わったら、返した関数を呼んで確かめ直す。
 */
export function keepUpToDate(isBusy: () => boolean): () => void {
  if (import.meta.env.DEV) return () => {}
  const check = () => void reloadIfOutdated(isBusy)
  check()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
  return check
}
