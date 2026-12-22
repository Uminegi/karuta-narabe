// TypeScript のコマンドを Vite 経由で動かす。使い方: npm run evaluate -- [引数] / npm run photos -- [引数]
import { runnerImport } from 'vite'

const [command, ...args] = process.argv.slice(2)
if (!['evaluate', 'photos'].includes(command)) {
  console.error('使い方: node tools/detect/run.mjs <evaluate|photos> [引数]')
  process.exit(1)
}
const { module } = await runnerImport(new URL(`./${command}.ts`, import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/i, ''), {
  configFile: false,
  logLevel: 'error',
})
await module.main(args)
