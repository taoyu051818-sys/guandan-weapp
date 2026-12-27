import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { persistenceFiles } from '../work/guandan-windows-source/server/persistence-files.js'

export const backupNames = persistenceFiles({
  jsonFile: 'platform.json', roomStateFile: 'rooms.json',
  resultOutboxFile: 'result-outbox.json', spectatorOutboxFile: 'spectator-outbox.json',
})
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const parse = (file, bytes) => {
  try {
    const data = JSON.parse(bytes)
    if (!Number.isSafeInteger(data?.schemaVersion)) throw Error('missing schemaVersion')
    return data
  } catch (error) { throw new Error('Invalid snapshot: ' + file, { cause: error }) }
}
async function required (file) {
  try { return await readFile(file) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    throw new Error('Missing snapshot: ' + file, { cause: error })
  }
}

// Only call after BOTH writers have stopped. Reading several live files
// independently cannot produce a transactionally consistent backup.
export async function backupStoppedState (paths, destination) {
  await mkdir(destination, { mode: 0o700 })
  const files = {}
  for (const [key, file] of Object.entries(backupNames)) {
    if (typeof paths[key] !== 'string') throw new Error('Missing component configuration: ' + key)
    const enabled = Boolean(paths[key])
    const entry = files[key] = { file, enabled, required: enabled }
    if (!enabled) continue
    const bytes = await required(paths[key])
    entry.schemaVersion = parse(file, bytes).schemaVersion
    entry.sha256 = digest(bytes)
    await writeFile(join(destination, file), bytes, { flag: 'wx', mode: 0o600 })
  }
  const manifest = { schemaVersion: 1, files }
  await writeFile(join(destination, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 })
  return manifest
}

// Verify before opening any store. Store constructors can initialize absent
// files or migrate older data, which would mask an incomplete restore.
export async function verifyStateBackup (directory, paths) {
  const manifest = parse('manifest.json', await required(join(directory, 'manifest.json')))
  if (manifest.schemaVersion !== 1) throw new Error('Unsupported backup manifest')
  const snapshots = {}
  for (const [key, file] of Object.entries(backupNames)) {
    const entry = manifest.files?.[key]
    if (typeof paths[key] !== 'string' || entry?.file !== file || entry.enabled !== Boolean(paths[key]) ||
        entry.required !== entry.enabled) throw new Error('Component mismatch: ' + file)
    if (!entry.enabled) continue
    const bytes = await required(join(directory, file))
    if (digest(bytes) !== entry.sha256) throw new Error('Backup hash mismatch: ' + file)
    const snapshot = parse(file, bytes)
    if (snapshot.schemaVersion !== entry.schemaVersion) throw new Error('Snapshot version mismatch: ' + file)
    snapshots[key] = snapshot
  }
  return snapshots
}
