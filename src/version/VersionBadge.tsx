import { buildInfo } from './buildInfo'

const builtAt = new Date(buildInfo.builtAt).toLocaleString('ja-JP', {
  timeZone: 'Asia/Tokyo',
  dateStyle: 'short',
  timeStyle: 'short',
})

/** 実機でどの版を見ているか分かるようにする目印 */
export function VersionBadge() {
  return (
    <small className="version-badge">
      {buildInfo.hash} / {builtAt}
    </small>
  )
}
