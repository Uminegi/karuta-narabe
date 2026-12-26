import { execFileSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

/** GitHub Pages は /<リポジトリ名>/ で公開されるので、git remote から名前を取る */
function repositoryName(): string {
  const url = git('remote', 'get-url', 'origin')
  const name = /([^/:]+?)(?:\.git)?\/?$/.exec(url)?.[1]
  if (!name) throw new Error(`git remote からリポジトリ名を読めません: ${url}`)
  return name
}

const buildInfo = {
  hash: git('rev-parse', '--short=7', 'HEAD'),
  builtAt: new Date().toISOString(),
}

/** 公開中の最新の版を、開いている画面から確かめるためのファイル */
const versionFile: Plugin = {
  name: 'version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(buildInfo) })
  },
}

export default defineConfig({
  base: `/${repositoryName()}/`,
  plugins: [react(), versionFile],
  worker: { format: 'es' },
  define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
  test: { include: ['src/**/*.test.ts', 'tests/**/*.test.ts'] },
})
