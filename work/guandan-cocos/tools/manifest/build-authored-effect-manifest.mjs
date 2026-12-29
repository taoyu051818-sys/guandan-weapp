import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import loader from './load-runtime-validator.cjs'

const finite = (n, label) => {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`${label}: expected a finite number`)
  return n
}
const positive = (n, label) => {
  if (finite(n, label) <= 0) throw new Error(`${label}: expected > 0`)
  return n
}
const pair = (p, label) => {
  if (!Array.isArray(p) || p.length !== 2) throw new Error(`${label}: only 2D pairs are supported`)
  p.forEach((n, i) => finite(n, `${label}[${i}]`))
  return p
}
// AE returns neutral Z components even for 2D layers; preserve raw data and validate them here.
const aePair = (p, label, neutralZ) => {
  if (!Array.isArray(p) || ![2, 3].includes(p.length)) throw new Error(`${label}: invalid AE vector`)
  p.forEach((n, i) => finite(n, `${label}[${i}]`))
  if (p.length === 3 && Math.abs(p[2] - neutralZ) > 1e-7) throw new Error(`${label}: non-neutral Z is unsupported`)
  return p
}
const integer = (n, label) => {
  if (!Number.isSafeInteger(n)) throw new Error(`${label}: expected a safe integer`)
  return n
}
const multiply = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
]
const identity = () => [1, 0, 0, 1, 0, 0]

/** Converts only explicitly mapped layers. Asset IDs, quality and order are never guessed. */
export function buildAuthoredEffectManifest (raw, mapping) {
  if (raw?.rawSchemaVersion !== 1) throw new Error('rawSchemaVersion: only 1 is supported')
  if (mapping?.mappingVersion !== 1) throw new Error('mappingVersion: only 1 is supported')
  const comp = raw.comp
  const fps = positive(comp?.frameRate, 'comp.frameRate')
  const totalFrames = integer(comp?.totalFrames, 'comp.totalFrames')
  if (totalFrames <= 0) throw new Error('comp.totalFrames must be positive')
  positive(comp.durationSeconds, 'comp.durationSeconds')
  if (Math.abs(comp.durationSeconds * fps - totalFrames) > 1e-5) throw new Error('comp.durationSeconds: fractional final frame is unsupported')
  if (comp.pixelAspect !== 1) throw new Error('comp.pixelAspect: non-square pixels require baking')
  if (!Array.isArray(raw.layers) || !Array.isArray(mapping.layers)) throw new Error('layers must be arrays')
  const byIndex = new Map()
  for (const layer of raw.layers) {
    integer(layer.index, 'raw.layer.index')
    if (byIndex.has(layer.index)) throw new Error(`duplicate raw layer index ${layer.index}`)
    byIndex.set(layer.index, layer)
  }
  const center = mapping.coordinateSpace === 'impact-local' ? pair(mapping.impactCenter, 'impactCenter') : [0, 0]
  const used = new Set()
  const checked = new Set()
  const assertLayer = layer => {
    const label = `layer ${layer?.index} (${layer?.name})`
    if (!layer) throw new Error(`${label}: missing raw layer`)
    if (checked.has(layer.index)) return
    if (layer.excluded) throw new Error(`${label}: excluded (${layer.excluded})`)
    if (!Array.isArray(layer.unsupported) || layer.unsupported.length) throw new Error(`${label}: unsupported ${JSON.stringify(layer.unsupported)}`)
    if (!['footage', 'precomp', 'null'].includes(layer.kind) || layer.threeDLayer) throw new Error(`${label}: unsupported kind/3D transform`)
    if (layer.transformSpace !== 'parent-local-ae') throw new Error(`${label}: unknown transformSpace`)
    if (!Array.isArray(layer.samples) || layer.samples.length !== totalFrames) throw new Error(`${label}: expected ${totalFrames} dense samples`)
    if (layer.frameBlending && layer.compFrameBlending) throw new Error(`${label}: frame blending must be baked`)
    finite(layer.inPointSeconds, `${label}.inPointSeconds`)
    finite(layer.outPointSeconds, `${label}.outPointSeconds`)
    for (let i = 0; i < layer.samples.length; i++) {
      const s = layer.samples[i]
      if (s.frame !== i || Math.abs(finite(s.timeSeconds, `${label}.timeSeconds`) - i / fps) > 1e-7 || s.unsupported) throw new Error(`${label}: invalid sample ${i}`)
      aePair(s.position, `${label}.position`, 0); aePair(s.anchor, `${label}.anchor`, 0); aePair(s.scalePercent, `${label}.scalePercent`, 100)
      if (s.scalePercent.some(n => n < 0)) throw new Error(`${label}: negative scale/mirroring is unsupported`)
      finite(s.rotationDeg, `${label}.rotationDeg`)
      if (finite(s.opacityPercent, `${label}.opacityPercent`) < 0 || s.opacityPercent > 100) throw new Error(`${label}: opacityPercent outside 0..100`)
      if (typeof s.visible !== 'boolean') throw new Error(`${label}.visible must be boolean`)
    }
    checked.add(layer.index)
  }
  const world = (layer, frame, visited = new Set()) => {
    assertLayer(layer)
    if (visited.has(layer.index)) throw new Error(`layer ${layer.index}: parent cycle`)
    visited.add(layer.index)
    const s = layer.samples[frame]
    const r = s.rotationDeg * Math.PI / 180, x = s.scalePercent[0] / 100, y = s.scalePercent[1] / 100
    const a = Math.cos(r) * x, b = Math.sin(r) * x, c = -Math.sin(r) * y, d = Math.cos(r) * y
    const local = [a, b, c, d, s.position[0] - a * s.anchor[0] - c * s.anchor[1], s.position[1] - b * s.anchor[0] - d * s.anchor[1]]
    const parent = layer.parentIndex === null ? { matrix: identity(), rotation: 0 } : world(byIndex.get(layer.parentIndex), frame, visited)
    return { matrix: multiply(parent.matrix, local), rotation: parent.rotation + s.rotationDeg }
  }
  const result = {
    schemaVersion: 1, effectId: mapping.effectId,
    designWidth: positive(comp.width, 'comp.width'), designHeight: positive(comp.height, 'comp.height'),
    fps, totalFrames, durationMs: totalFrames * 1000 / fps,
    coordinateSpace: mapping.coordinateSpace, layers: [], events: mapping.events ?? [],
  }
  for (const config of mapping.layers) {
    const layer = byIndex.get(config.layerIndex)
    assertLayer(layer)
    if (used.has(config.layerIndex)) throw new Error(`layer ${config.layerIndex}: mapped twice`)
    used.add(config.layerIndex)
    if (config.expectedName !== layer.name) throw new Error(`layer ${config.layerIndex}: expectedName mismatch`)
    if (layer.kind === 'precomp' && (config.bakedPrecomp !== true || config.kind !== 'sequence')) throw new Error(`layer ${layer.index}: precomp requires an explicitly prepared baked sequence`)
    if (config.kind === 'sprite' && layer.source?.isStill !== true) throw new Error(`layer ${layer.index}: moving footage requires a sequence`)
    if (layer.kind === 'null' && config.kind !== 'null') throw new Error(`layer ${layer.index}: null cannot be an asset`)
    const size = pair(config.contentSize ?? [layer.width, layer.height], `layer ${layer.index}.contentSize`)
    if (size[0] !== layer.width || size[1] !== layer.height) throw new Error(`layer ${layer.index}: asset canvas must match raw dimensions; crop/pad conversion is not implicit`)
    const start = Math.max(0, Math.min(totalFrames, Math.ceil(layer.inPointSeconds * fps - 1e-7)))
    const end = Math.max(0, Math.min(totalFrames, Math.ceil(layer.outPointSeconds * fps - 1e-7)))
    if (end <= start) throw new Error(`layer ${layer.index}: no frames inside comp`)
    const first = layer.samples[start]
    const anchor = pair(config.anchor ?? [first.anchor[0] / size[0], 1 - first.anchor[1] / size[1]], 'anchor')
    const pivot = [anchor[0] * size[0], (1 - anchor[1]) * size[1]]
    const samples = []
    for (let frame = start; frame < end; frame++) {
      const s = layer.samples[frame], w = world(layer, frame), m = w.matrix
      const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3])
      const dot = m[0] * m[2] + m[1] * m[3]
      if (Math.abs(dot) > 1e-7 * Math.max(1, sx * sy)) throw new Error(`layer ${layer.index} frame ${frame}: parent transform introduces shear; bake it`)
      let angle = sx > 1e-12 ? Math.atan2(m[1], m[0]) * 180 / Math.PI : sy > 1e-12 ? Math.atan2(-m[2], m[3]) * 180 / Math.PI : w.rotation
      angle += Math.round((w.rotation - angle) / 360) * 360
      const compX = m[0] * pivot[0] + m[2] * pivot[1] + m[4]
      const compY = m[1] * pivot[0] + m[3] * pivot[1] + m[5]
      const sample = {
        position: mapping.coordinateSpace === 'impact-local' ? [compX - center[0], center[1] - compY] : [compX, compY],
        scale: [sx, sy], rotationDeg: angle === 0 ? 0 : -angle, opacity: s.opacityPercent * 255 / 100, visible: s.visible,
      }
      if (config.kind === 'sequence') {
        const source = config.source
        if (!source || !['floor', 'nearest'].includes(source.rounding) || !['error', 'clamp'].includes(source.outOfRange)) throw new Error(`layer ${layer.index}.source: explicit rounding and outOfRange policy required`)
        const sourceFps = positive(source.fps, 'source.fps')
        const frameCount = integer(source.frameCount, 'source.frameCount')
        if (frameCount <= 0) throw new Error('source.frameCount must be positive')
        const timeOrigin = finite(source.timeOriginSeconds, 'source.timeOriginSeconds')
        if (!['time-remap-valueAtTime', 'startTime-and-stretch', 'still'].includes(s.sourceTimeMethod)) throw new Error(`layer ${layer.index}: source time unsupported`)
        const value = (finite(s.sourceTimeSeconds, 'sourceTimeSeconds') - timeOrigin) * sourceFps
        const snapped = Math.abs(value - Math.round(value)) <= 1e-5 ? Math.round(value) : value
        let sourceFrame = source.rounding === 'nearest' ? Math.round(snapped) : Math.floor(snapped)
        integer(sourceFrame, 'sourceFrame')
        if ((sourceFrame < 0 || sourceFrame >= frameCount) && source.outOfRange === 'error') throw new Error(`layer ${layer.index} frame ${frame}: sourceFrame ${sourceFrame} outside prepared sequence`)
        sourceFrame = Math.max(0, Math.min(frameCount - 1, sourceFrame))
        sample.sourceFrame = sourceFrame
      }
      samples.push(sample)
    }
    result.layers.push({
      id: config.id, kind: config.kind, runtime: config.runtime, order: config.order,
      enabledQualities: config.enabledQualities, contentSize: size, anchor,
      startFrame: start, endFrame: end, samples,
      ...(config.kind === 'sprite' ? { assetId: config.assetId } : {}),
      ...(config.kind === 'sequence' ? { sequenceId: config.sequenceId } : {}),
    })
  }
  return loader.loadRuntimeValidator().parseAuthoredEffectManifest(result)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [rawFile, mappingFile, outputFile] = process.argv.slice(2)
    if (!rawFile || !mappingFile || !outputFile) throw new Error('Usage: node build-authored-effect-manifest.mjs RAW.json mapping.json output.json')
    if (path.resolve(outputFile) === path.resolve(rawFile) || path.resolve(outputFile) === path.resolve(mappingFile)) throw new Error('Output must not overwrite an input')
    const manifest = buildAuthoredEffectManifest(JSON.parse(fs.readFileSync(rawFile, 'utf8')), JSON.parse(fs.readFileSync(mappingFile, 'utf8')))
    fs.writeFileSync(outputFile, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    process.stdout.write(`Validated schemaVersion 1: ${manifest.effectId}, ${manifest.layers.length} layers\n`)
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 }
}
