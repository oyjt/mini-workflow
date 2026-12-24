import { spawn } from 'node:child_process'
const children = [
  spawn(process.execPath, ['--watch', 'server/index.ts'], { stdio: 'inherit' }),
  spawn('pnpm', ['exec', 'vite', '--config', 'web/vite.config.ts'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }),
]
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  process.exitCode = code
}
for (const child of children) {
  child.on('exit', (code) => stop(code ?? 1))
  child.on('error', (error) => {
    console.error(error.message)
    stop(1)
  })
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
