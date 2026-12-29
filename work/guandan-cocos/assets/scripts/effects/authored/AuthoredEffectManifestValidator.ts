import type { AuthoredEffectManifest } from './AuthoredEffectManifest'

export type AuthoredManifestIssue = Readonly<{ effectId: string, layerId: string, field: string, message: string }>
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const positive = (value: unknown): value is number => finite(value) && value > 0
const integer = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value)
const pair = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(finite)
const stableId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)

/** Dependency-free validation at the untrusted JSON boundary; does not normalize bad input. */
export function validateAuthoredEffectManifest (input: unknown): readonly AuthoredManifestIssue[] {
  const issues: AuthoredManifestIssue[] = []
  const effectId = record(input) && typeof input.effectId === 'string' ? input.effectId : '<unknown>'
  const issue = (layerId: string, field: string, message: string): void => { issues.push({ effectId, layerId, field, message }) }
  if (!record(input)) { issue('<manifest>', '$', 'must be an object'); return issues }
  const top = (field: string, message: string): void => issue('<manifest>', field, message)
  if (input.schemaVersion !== 1 && input.schemaVersion !== 2) top('schemaVersion', 'only versions 1 and 2 are supported')
  if (!stableId(input.effectId)) top('effectId', 'requires a stable nonempty ID, not a path')
  for (const field of ['designWidth', 'designHeight', 'fps']) if (!positive(input[field])) top(field, 'must be finite and > 0')
  if (!integer(input.totalFrames) || input.totalFrames <= 0) top('totalFrames', 'must be a positive safe integer')
  if (!positive(input.durationMs)) top('durationMs', 'must be finite and > 0')
  else if (positive(input.fps) && positive(input.totalFrames)) {
    const duration = input.totalFrames * 1000 / input.fps
    if (!Number.isFinite(duration) || Math.abs(input.durationMs - duration) > Math.max(1e-6, duration * 1e-9)) top('durationMs', 'must equal totalFrames * 1000 / fps')
  }
  if (input.coordinateSpace !== 'impact-local' && input.coordinateSpace !== 'design-root') top('coordinateSpace', 'must be impact-local or design-root')
  if (!Array.isArray(input.layers)) top('layers', 'must be an array')
  else {
    const ids = new Set<string>()
    input.layers.forEach((layer: unknown, layerIndex: number) => {
      const id = record(layer) && typeof layer.id === 'string' ? layer.id : `#${layerIndex}`
      const bad = (field: string, message: string): void => issue(id, field, message)
      if (!record(layer)) { bad('$', 'must be an object'); return }
      if (layer.blendMode !== undefined && (input.schemaVersion !== 2 || !['normal', 'add', 'screen'].includes(String(layer.blendMode)))) bad('blendMode', 'requires schema v2 and normal/add/screen')
      if (!stableId(layer.id)) bad('id', 'requires a stable nonempty ID')
      else { if (ids.has(layer.id)) bad('id', 'duplicate layer ID'); ids.add(layer.id) }
      if (!['sprite', 'sequence', 'null'].includes(String(layer.kind))) bad('kind', 'unsupported layer kind')
      if (typeof layer.runtime !== 'boolean') bad('runtime', 'must be boolean')
      if (!integer(layer.order)) bad('order', 'must be a safe integer')
      if (!Array.isArray(layer.enabledQualities) || layer.enabledQualities.some(q => q !== 'full' && q !== 'reduced') || new Set(layer.enabledQualities).size !== layer.enabledQualities.length) bad('enabledQualities', 'requires unique full/reduced values')
      if (!pair(layer.contentSize) || layer.contentSize.some(n => n <= 0)) bad('contentSize', 'requires two finite positive dimensions')
      if (!pair(layer.anchor)) bad('anchor', 'requires two finite normalized pivot values')
      if (!integer(layer.startFrame) || layer.startFrame < 0) bad('startFrame', 'must be a nonnegative integer')
      if (!integer(layer.endFrame) || !integer(layer.startFrame) || layer.endFrame <= layer.startFrame || !integer(input.totalFrames) || layer.endFrame > input.totalFrames) bad('endFrame', 'must be > startFrame and <= totalFrames (exclusive)')
      if (layer.kind === 'sprite' && !stableId(layer.assetId)) bad('assetId', 'sprite requires a stable asset ID')
      if (layer.kind === 'sequence' && !stableId(layer.sequenceId)) bad('sequenceId', 'sequence requires a stable sequence ID')
      if (layer.kind !== 'sprite' && layer.assetId !== undefined) bad('assetId', 'only sprite layers may have assetId')
      if (layer.kind !== 'sequence' && layer.sequenceId !== undefined) bad('sequenceId', 'only sequence layers may have sequenceId')
      if (!Array.isArray(layer.samples)) { bad('samples', 'must be an array'); return }
      if (!integer(layer.startFrame) || !integer(layer.endFrame) || layer.samples.length !== layer.endFrame - layer.startFrame) bad('samples.length', 'must equal endFrame - startFrame')
      layer.samples.forEach((sample: unknown, index: number) => {
        const field = `samples[${index}]`
        if (!record(sample)) { bad(field, 'must be an object'); return }
        if (!pair(sample.position)) bad(`${field}.position`, 'requires two finite numbers')
        if (!pair(sample.scale) || sample.scale.some(n => n < 0)) bad(`${field}.scale`, 'requires finite nonnegative scale; mirroring is unsupported')
        if (!finite(sample.rotationDeg)) bad(`${field}.rotationDeg`, 'must be finite degrees')
        if (!finite(sample.opacity) || sample.opacity < 0 || sample.opacity > 255) bad(`${field}.opacity`, 'must be finite in 0..255')
        if (typeof sample.visible !== 'boolean') bad(`${field}.visible`, 'must be boolean')
        if (layer.kind === 'sequence' && (!integer(sample.sourceFrame) || sample.sourceFrame < 0)) bad(`${field}.sourceFrame`, 'requires a nonnegative safe integer')
        if (layer.kind !== 'sequence' && sample.sourceFrame !== undefined) bad(`${field}.sourceFrame`, 'only valid for sequence layers')
      })
    })
  }
  if (!Array.isArray(input.events)) top('events', 'must be an array')
  else {
    const names = new Set<string>()
    input.events.forEach((event: unknown, index: number) => {
      if (!record(event)) { top(`events[${index}]`, 'must be an object'); return }
      if (!stableId(event.name) || names.has(event.name)) top(`events[${index}].name`, 'requires a unique stable event name')
      else names.add(event.name)
      if (!integer(event.frame) || event.frame < 0 || !integer(input.totalFrames) || event.frame > input.totalFrames) top(`events[${index}].frame`, 'must be an integer in 0..totalFrames')
    })
  }
  return issues
}

// Only our immutable copies are trusted. Mutable caller input is always revalidated.
const preparedManifests = new WeakSet<object>()
const freezeTree = (value: unknown): void => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
  Object.values(value).forEach(freezeTree)
  Object.freeze(value)
}

/** Validate once at preparation; playback reuses an immutable, caller-independent snapshot. */
export function parseAuthoredEffectManifest (input: unknown): AuthoredEffectManifest {
  if (record(input) && preparedManifests.has(input)) return input as unknown as AuthoredEffectManifest
  const issues = validateAuthoredEffectManifest(input)
  if (issues.length) throw new Error(issues.map(i => `[${i.effectId} / ${i.layerId} / ${i.field}] ${i.message}`).join('\n'))
  const manifest = JSON.parse(JSON.stringify(input)) as AuthoredEffectManifest
  freezeTree(manifest)
  preparedManifests.add(manifest)
  return manifest
}
