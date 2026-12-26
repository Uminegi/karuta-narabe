import { useEffect, useMemo, useState } from 'react'
import { buildInfo } from '../version/buildInfo'
import { buildFiles, save, shareable, type ReportSource } from './report'
import { STAGES } from './run'

/** 青: 外側の縁で検出 / 緑: 一部の辺を推測 / 橙: 探し直して検出 / 灰: 相手の札など、除いた札（npm run photos と同じ） */
const COLORS = { edge: '#0057ff', frame: '#00a040', search: '#ff7a00', other: '#808080' }

/** テスト用モードでだけ出す、検出の中身 */
export function TestPanel({ source, onAgain }: { source: Omit<ReportSource, 'appVersion'>; onAgain: () => void }) {
  const run = source.runs.at(-1)!
  const { detection, score } = run.analysis
  const { correction } = detection
  // 共有画面はボタンを押した直後にしか開けないので、先にファイルを作っておく
  const files = useMemo(() => buildFiles({ ...source, appVersion: buildInfo.hash }), [run])
  const share = useMemo(() => shareable(files), [files])
  const [url, setUrl] = useState<string>()
  const [message, setMessage] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(files.photo)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [files])

  const { lens } = source.photo
  const facts: [string, string][] = [
    ['判定', detection.ok ? `${detection.cards.length}枚そろった` : `撮り直し（${detection.reason}）`],
    ...(detection.ok ? [] : [['段ごとの枚数', detection.rowCounts.join(' / ') || 'なし'] as [string, string]]),
    ['探し直した札・辺を推測した札', `${detection.cards.filter((c) => c.source === 'search').length}枚・${detection.cards.filter((c) => c.inferredSides > 0).length}枚`],
    ['除いた札', `${detection.others.length}枚`],
    ['傾き', correction ? `${correction.tiltDeg.toFixed(1)}度` : '求められない'],
    ['縦横比', correction ? `${correction.aspect.toFixed(3)}${correction.aspectAtLimit ? '（範囲の端）' : ''}` : '求められない'],
    ['レンズのゆがみ', correction ? `${(correction.distortion * 100).toFixed(1)}%` : '求められない'],
    ['焦点距離（35mm換算の推定）', correction ? `${correction.focalLength35mm.toFixed(1)}mm` : '求められない'],
    ['札の形のずれ', correction ? correction.shapeError.toFixed(4) : '求められない'],
    ...(score
      ? ([
          ['位置のずれの平均', `${score.details.positionDeviation.toFixed(3)}（札の幅 = 1）`],
          ['向きのずれの平均', `${score.details.directionDeviationDeg.toFixed(2)}度`],
        ] as [string, string][])
      : []),
    ['写真の大きさ', `${source.photo.width}×${source.photo.height}`],
    ['機種', lens.camera ?? '情報なし'],
    ['焦点距離（写真の情報）', lens.focalLengthMm === null ? '情報なし' : `${lens.focalLengthMm}mm`],
    ['35mm換算（写真の情報）', lens.focalLength35mm === null ? '情報なし' : `${lens.focalLength35mm}mm`],
  ]

  const openShare = async () => {
    try {
      await navigator.share({ files: share! })
      setMessage('')
    } catch (error) {
      // 共有画面を閉じただけなら、何も出さない
      if ((error as Error).name !== 'AbortError') setMessage(`共有できませんでした。下のボタンで保存してください（${(error as Error).message}）`)
    }
  }

  return (
    <section className="test-panel">
      <h2>テスト用の表示</h2>
      <div className="overlay">
        {url && <img src={url} alt="調べた写真" />}
        <svg viewBox={`0 0 ${run.width} ${run.height}`}>
          {[
            ...detection.others.map((corners) => ({ corners, color: COLORS.other })),
            ...detection.cards.map(({ corners, source: found }) => ({ corners, color: COLORS[found] })),
          ].map(({ corners, color }, i) => (
            // 検出の座標は画素の中心が整数、SVG は画素の角が整数
            <polygon key={i} points={corners.map((p) => `${p.x + 0.5},${p.y + 0.5}`).join(' ')} stroke={color} />
          ))}
        </svg>
      </div>
      <p>青: 縁で検出　緑: 辺を推測　橙: 探し直し　灰: 除いた札</p>

      <h3>かかった時間（ミリ秒）</h3>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>段階</th>
              {source.runs.map((_, i) => (
                <th key={i}>{i + 1}回目</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(Object.keys(STAGES) as (keyof typeof STAGES)[]).map((stage) => (
              <tr key={stage}>
                <th>{STAGES[stage]}</th>
                {source.runs.map(({ times }, i) => (
                  <td key={i}>{Math.round(times[stage])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="small" onClick={onAgain}>
        同じ写真でもう一度はかる
      </button>

      <h3>検出の結果</h3>
      <table>
        <tbody>
          {facts.map(([name, value]) => (
            <tr key={name}>
              <th>{name}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>保存・共有</h3>
      <p>撮影場所・日時・元のファイル名は入りません。人の顔が写っていないか確かめてください。</p>
      {share && (
        <button className="small" onClick={openShare}>
          写真と結果を共有
        </button>
      )}
      <button className="small" onClick={() => save(files.photo)}>
        写真を保存
      </button>
      <button className="small" onClick={() => save(files.report)}>
        結果を保存
      </button>
      {message && <p role="alert">{message}</p>}
    </section>
  )
}
