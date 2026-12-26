import type { LensInfo } from '../photo/lensInfo'
import type { Turns } from '../photo/photo'
import type { Run } from './run'
import type { Mode } from './session'

export interface ReportSource {
  appVersion: string
  mode: Mode
  rows: readonly number[]
  elapsedMs: number
  /** 必要な項目だけを受け取る。元のファイル名には撮影日時が入っていることがあるので、渡さない */
  photo: { width: number; height: number; lens: LensInfo }
  turns: Turns
  runs: readonly Run[]
}

/** 共有する結果。撮影場所と日時は入れない */
export function buildReport({ appVersion, mode, rows, elapsedMs, photo, turns, runs }: ReportSource, photoFile: string) {
  const { analysis, width, height } = runs.at(-1)!
  return {
    appVersion,
    mode,
    rows,
    elapsedSeconds: elapsedMs / 1000,
    photo: {
      file: photoFile,
      width,
      height,
      turnedDeg: turns * 90,
      camera: photo.lens.camera,
      focalLengthMm: photo.lens.focalLengthMm,
      focalLength35mm: photo.lens.focalLength35mm,
      originalWidth: photo.width,
      originalHeight: photo.height,
    },
    score: analysis.score,
    detection: analysis.detection,
    milliseconds: runs.map((run) => run.times),
  }
}

export interface SharedFiles {
  photo: File
  report: File
}

export function buildFiles(source: ReportSource): SharedFiles {
  // 2つのファイルが組だと分かるように、同じ印を付ける
  const id = Math.random().toString(36).slice(2, 7)
  const photoFile = `karuta-${id}.jpg`
  const report = JSON.stringify(buildReport(source, photoFile), null, 1)
  return {
    photo: new File([source.runs.at(-1)!.jpeg!], photoFile, { type: 'image/jpeg' }),
    report: new File([report], `karuta-${id}.json`, { type: 'application/json' }),
  }
}

/** 共有画面に渡せる形にする。Android の Chrome は .json を共有できないので、文字のファイルに変える */
export function shareable({ photo, report }: SharedFiles): File[] | null {
  if (typeof navigator.canShare !== 'function') return null
  const asText = new File([report], `${report.name}.txt`, { type: 'text/plain' })
  return [[photo, report], [photo, asText]].find((files) => navigator.canShare({ files })) ?? null
}

export function save(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
