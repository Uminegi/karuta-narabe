/** 計っている間の表示。0:42 */
export function formatClock(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** かかった時間の表示。1分5.3秒 */
export function formatElapsed(milliseconds: number): string {
  const tenths = Math.floor(milliseconds / 100)
  const minutes = Math.floor(tenths / 600)
  const seconds = ((tenths % 600) / 10).toFixed(1)
  return minutes > 0 ? `${minutes}分${seconds}秒` : `${seconds}秒`
}
