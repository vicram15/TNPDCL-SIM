import { spawn } from 'node:child_process'
import path from 'node:path'

export type DatabaseAction = 'dashboard' | 'import' | 'import_communications' | 'ingest' | 'confirm_station_district'

export function runSimDatabase<T = Record<string, unknown>>(action: DatabaseAction, payload: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const script = path.join(process.cwd(), 'scripts', 'sim_database.py')
    const child = spawn(process.env.TNPDCL_PYTHON || 'python3', [script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const output: string[] = []
    const errors: string[] = []
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => output.push(String(chunk)))
    child.stderr.on('data', chunk => errors.push(String(chunk)))
    child.on('error', error => reject(new Error(`Local SQLite worker could not start: ${error.message}`)))
    child.on('close', code => {
      if (code !== 0) {
        const detail = errors.join('').trim()
        reject(new Error(detail || `Local SQLite worker exited with code ${code}.`))
        return
      }
      try { resolve(JSON.parse(output.join('')) as T) }
      catch { reject(new Error('Local SQLite worker returned an invalid response.')) }
    })
    child.stdin.end(JSON.stringify({ action, ...payload }))
  })
}
