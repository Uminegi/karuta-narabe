import type { Analysis, AnalyzeRequest, WorkerMessage } from './protocol'

interface Session {
  worker: Worker
  /** 画像処理の準備にかかった時間（ミリ秒） */
  ready: Promise<number>
  waiting: Map<number, { resolve: (analysis: Analysis) => void; reject: (error: Error) => void }>
}

let session: Session | null = null
let nextId = 1

/** 画像処理の準備を始める。大きなファイルを読むので、写真を選ぶ前に呼んでおく */
export function prepare(): Promise<number> {
  session ??= start()
  return session.ready
}

function start(): Session {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting: Session['waiting'] = new Map()
  const ready = new Promise<number>((resolve, reject) => {
    /** 準備に失敗したか Worker が止まった。次に呼ばれたときに作り直す */
    const giveUp = (message: string) => {
      const error = new Error(message)
      reject(error)
      for (const { reject: rejectOne } of waiting.values()) rejectOne(error)
      waiting.clear()
      worker.terminate()
      if (session?.worker === worker) session = null
    }
    worker.onerror = (event) => giveUp(event.message || '画像処理を読み込めませんでした')
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data.type === 'ready') return resolve(data.milliseconds)
      if (data.id === undefined) return giveUp(data.type === 'error' ? data.message : '')
      const request = waiting.get(data.id)
      waiting.delete(data.id)
      if (data.type === 'done') request?.resolve(data.analysis)
      else request?.reject(new Error(data.message))
    }
  })
  ready.catch(() => {}) // 失敗は、写真を調べるときに知らせる
  return { worker, ready, waiting }
}

/** 写真を調べて採点する。画素は Worker に渡すので、呼んだあとは使えない */
export async function analyze(request: Omit<AnalyzeRequest, 'id'>): Promise<Analysis> {
  await prepare()
  const { worker, waiting } = session!
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker.postMessage({ ...request, id } satisfies AnalyzeRequest, [request.pixels])
  })
}
