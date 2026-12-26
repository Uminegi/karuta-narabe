import { useEffect, useState } from 'react'
import { prepare } from '../analysis/client'
import { VersionBadge } from '../version/VersionBadge'
import { formatClock } from './format'
import { PhotoFlow } from './PhotoFlow'
import { Ruby } from './Ruby'
import { stop, type Mode, type Session } from './session'

const NAMES = {
  team: <Ruby text="団体戦" reading="だんたいせん" />,
  individual: <Ruby text="個人戦" reading="こじんせん" />,
}

interface Props {
  initial: Session
  testMode: boolean
  onChange: (session: Session) => void
}

export function App({ initial, testMode, onChange }: Props) {
  const [session, setSession] = useState(initial)
  // 計り終えてから初めて読み込むと待たせるので、先に準備しておく
  useEffect(() => void prepare().catch(() => {}), [])

  const change = (next: Session) => {
    if (next === session) return
    setSession(next)
    onChange(next)
    window.scrollTo(0, 0)
  }
  const goHome = () => {
    const losesTime = session.phase === 'running' || session.phase === 'done'
    if (!losesTime || confirm('はじめに もどる？ 時間は 消えるよ。')) change({ phase: 'choose' })
  }

  return (
    <>
      <main>
        {testMode && <p className="test-badge">テスト用モード</p>}
        {session.phase !== 'choose' && <p className="mode-name">{NAMES[session.mode]}</p>}
        <Screen session={session} testMode={testMode} change={change} />
        {session.phase !== 'choose' && (
          <button className="quiet" onClick={goHome}>
            はじめに もどる
          </button>
        )}
      </main>
      <VersionBadge />
    </>
  )
}

function Screen({ session, testMode, change }: { session: Session; testMode: boolean; change: (next: Session) => void }) {
  switch (session.phase) {
    case 'choose':
      return (
        <>
          <h1>
            かるた ならべ<Ruby text="判定" reading="はんてい" />
          </h1>
          <p>どっちを ならべる？</p>
          {(['team', 'individual'] as const).map((mode) => (
            <button key={mode} className="primary mode" onClick={() => change({ phase: 'ready', mode })}>
              {NAMES[mode]}
              <small>{mode === 'team' ? '2だん' : '3だん'}</small>
            </button>
          ))}
        </>
      )
    case 'ready':
      return (
        <>
          <h1>じゅんびは いい？</h1>
          <p>スタートを おしたら、ならべはじめてね。</p>
          <button className="primary huge" onClick={() => change({ phase: 'running', mode: session.mode, startedAt: Date.now() })}>
            スタート
          </button>
          {testMode && <TypedTime mode={session.mode} change={change} />}
        </>
      )
    case 'running':
      return (
        <>
          <Clock startedAt={session.startedAt} />
          <p>ならべおわったら ストップを おしてね。</p>
          <button className="stop huge" onClick={() => change(stop(session, Date.now()))}>
            ストップ
          </button>
        </>
      )
    case 'done':
      return (
        <PhotoFlow
          mode={session.mode}
          elapsedMs={session.elapsedMs}
          testMode={testMode}
          onRestart={() => change({ phase: 'ready', mode: session.mode })}
        />
      )
  }
}

function Clock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(timer)
  }, [])
  return (
    <p className="clock" role="timer">
      {formatClock(now - startedAt)}
    </p>
  )
}

/** テスト用。並べずに、時間を入れて写真へ進む */
function TypedTime({ mode, change }: { mode: Mode; change: (next: Session) => void }) {
  const [text, setText] = useState('60')
  const seconds = Number(text)
  return (
    <form
      className="typed-time"
      onSubmit={(event) => {
        event.preventDefault()
        if (seconds > 0 && Number.isFinite(seconds)) change({ phase: 'done', mode, elapsedMs: seconds * 1000 })
      }}
    >
      <label>
        時間を入れて写真へ進む（秒）
        <input type="number" inputMode="decimal" min="0.1" step="0.1" required value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button className="small">写真へ</button>
    </form>
  )
}
