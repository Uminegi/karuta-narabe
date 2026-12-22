export interface BuildInfo {
  hash: string
  /** ISO 8601 */
  builtAt: string
}

declare const __BUILD_INFO__: BuildInfo

/** この画面のもとになった版（vite.config.ts がビルド時に埋め込む） */
export const buildInfo: BuildInfo = __BUILD_INFO__

export const buildId = (info: BuildInfo) => `${info.hash}-${info.builtAt}`
