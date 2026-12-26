import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { prepare } from '../analysis/client'
import { openPhoto, type Photo, type Turns } from '../photo/photo'
import { LAYOUTS } from '../scoring/score'
import { BROKEN, CANNOT_OPEN, RETAKE_ADVICE, type Advice } from './advice'
import { formatElapsed } from './format'
import { GuidePicture } from './GuidePicture'
import { Ruby } from './Ruby'
import { runAnalysis, type Run } from './run'
import { ScoreBars } from './ScoreBars'
import type { Mode } from './session'
import { TestPanel } from './TestPanel'

type Step = 'pick' | 'check' | 'working' | 'result'

interface Props {
  mode: Mode
  elapsedMs: number
  testMode: boolean
  /** もう一度ならべる */
  onRestart: () => void
}

/** 並べ終えてから結果まで。写真を選び直しても、時間はそのまま */
export function PhotoFlow({ mode, elapsedMs, testMode, onRestart }: Props) {
  const [step, setStep] = useState<Step>('pick')
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [opened, setOpened] = useState<{ photo: Photo; openMs: number } | null>(null)
  const [turns, setTurns] = useState<Turns>(0)
  const [runs, setRuns] = useState<Run[]>([])
  const [preparing, setPreparing] = useState(true)
  /** 途中で写真を選び直したときに、前の写真の結果を捨てるための番号 */
  const latest = useRef(0)

  useEffect(() => {
    let shown = true
    prepare().then(() => shown && setPreparing(false), () => {})
    return () => {
      shown = false
      latest.current++
    }
  }, [])
  const url = opened?.photo.url
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  useEffect(() => {
    window.scrollTo(0, 0) // 新しい Chrome では Promise を返すので、useEffect に渡さない
  }, [step])

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return // 選ばずに閉じた
    const mine = ++latest.current
    const started = performance.now()
    try {
      const photo = await openPhoto(file)
      if (mine !== latest.current) return URL.revokeObjectURL(photo.url)
      setOpened({ photo, openMs: performance.now() - started })
      setTurns(0)
      setRuns([])
      setAdvice(null)
      setStep('check')
    } catch {
      if (mine !== latest.current) return
      setAdvice(CANNOT_OPEN)
      setStep('pick')
    } finally {
      input.value = '' // 同じ写真も、続けて選べるようにする
    }
  }

  const check = async () => {
    if (!opened) return
    const mine = ++latest.current
    setStep('working')
    try {
      const run = await runAnalysis(opened.photo, turns, opened.openMs, LAYOUTS[mode], elapsedMs, testMode)
      if (mine !== latest.current) return
      setPreparing(false)
      const { detection } = run.analysis
      setRuns((before) => [...before, run])
      setAdvice(detection.ok ? null : RETAKE_ADVICE[detection.reason])
      setStep('result')
    } catch (error) {
      if (mine !== latest.current) return
      console.error(error)
      setAdvice(testMode ? { ...BROKEN, hint: `${BROKEN.hint}（${String(error)}）` } : BROKEN)
      setStep('check')
    }
  }

  const turn = (by: 1 | 3) => setTurns((now) => ((now + by) % 4) as Turns)
  const pickButtons = (
    <>
      <FileButton label="写真をとる" camera onChange={choose} />
      <FileButton label="アルバムから えらぶ" onChange={choose} />
    </>
  )
  const time = (
    <p className="elapsed">
      かかった時間 <strong>{formatElapsed(elapsedMs)}</strong>
    </p>
  )

  if (step === 'working') {
    return (
      <div className="working" role="status">
        <div className="spinner" />
        <h1>{preparing ? 'じゅんび しているよ' : 'しらべているよ'}</h1>
        <p>少し まってね</p>
      </div>
    )
  }

  if (step === 'check' && opened) {
    return (
      <>
        <h1>この写真で いいかな？</h1>
        {advice && <AdviceBox advice={advice} />}
        <p>自分の ふだが <strong>下</strong>に なるように 回してね。</p>
        <div className="preview">
          <img src={opened.photo.url} alt="えらんだ写真" style={{ transform: `rotate(${turns * 90}deg)` }} />
        </div>
        <div className="side-by-side">
          <button onClick={() => turn(3)}>↺ 左に回す</button>
          <button onClick={() => turn(1)}>↻ 右に回す</button>
        </div>
        <button className="primary" onClick={check}>
          さいてんする
        </button>
        <button
          onClick={() => {
            setAdvice(null)
            setStep('pick')
          }}
        >
          写真を えらび直す
        </button>
      </>
    )
  }

  const run = runs.at(-1)
  if (step === 'result' && opened && run) {
    const { score } = run.analysis
    return (
      <>
        {score ? (
          <>
            <h1>けっか</h1>
            <p className="total">
              <span>{Math.round(score.total)}</span>点
            </p>
            <ScoreBars points={score.points} />
            {time}
            <button className="primary" onClick={onRestart}>
              もう一度 ならべる
            </button>
          </>
        ) : (
          <>
            <h1>写真を とり直そう</h1>
            {advice && <AdviceBox advice={advice} />}
            <GuidePicture mode={mode} />
            {time}
            <p>時間は そのままだよ。写真だけ えらび直してね。</p>
          </>
        )}
        {(!score || testMode) && pickButtons}
        {testMode && (
          <TestPanel source={{ mode, rows: LAYOUTS[mode], elapsedMs, photo: opened.photo, turns, runs }} onAgain={check} />
        )}
      </>
    )
  }

  return (
    <>
      <h1>写真を えらぼう</h1>
      {time}
      {advice && <AdviceBox advice={advice} />}
      <GuidePicture mode={mode} />
      <p>
        自分の <Ruby text="札" reading="ふだ" />が <strong>下</strong>に なるように、<strong>真上</strong>から とってね。
      </p>
      {pickButtons}
    </>
  )
}

function AdviceBox({ advice }: { advice: Advice }) {
  return (
    <div className="advice" role="alert">
      <strong>{advice.title}</strong>
      <p>{advice.hint}</p>
    </div>
  )
}

/**
 * スマホの標準の画面で写真を選ぶ。撮影とアルバムを別のボタンにしている。
 * Android 14 以降の Chrome では、1つにまとめると撮影が選択肢に出ないことがあるため。
 */
function FileButton({
  label,
  camera,
  onChange,
}: {
  label: string
  camera?: boolean
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
}) {
  return (
    <label className={camera ? 'button primary' : 'button'}>
      {label}
      <input type="file" accept="image/*" capture={camera ? 'environment' : undefined} onChange={onChange} />
    </label>
  )
}
