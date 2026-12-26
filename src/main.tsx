import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { isBusy, loadSession, saveSession } from './app/session'
import { keepUpToDate } from './version/update'
import './index.css'

let session = loadSession()
const checkVersion = keepUpToDate(() => isBusy(session))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App
      initial={session}
      testMode={new URLSearchParams(location.search).has('test')}
      onChange={(next) => {
        const finished = isBusy(session) && !isBusy(next)
        session = next
        saveSession(next)
        if (finished) checkVersion()
      }}
    />
  </StrictMode>,
)
