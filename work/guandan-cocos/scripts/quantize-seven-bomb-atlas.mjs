import { createRequire } from 'node:module'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'

// Run after compress-seven-bomb-sequence.py. Palette reduction is lossy and
// reviewed separately against associated-alpha mobile reference pixels.
const [source, output, sharpModule = 'sharp', ditherValue = '0.3'] = process.argv.slice(2)
if (!source || !output) throw Error('Usage: node quantize-seven-bomb-atlas.mjs SOURCE OUTPUT [SHARP_MODULE] [DITHER]')
const sharp = createRequire(import.meta.url)(sharpModule)
await mkdir(output, { recursive: false })
const report = JSON.parse(await readFile(join(source, 'compression.json')))
report.method = 'associated-alpha resize 1280x720 to 512x288; libimagequant palette PNG (lossy); logical 1280x720 canvas retained'
report.palette = { colours: 256, dither: Number(ditherValue), effort: 10, sharp: sharp.versions.sharp, imagequant: sharp.versions.imagequant }
report.verification = 'Packing exact before quantization; final alpha/premultiplied-error and 29-frame reconstruction checked separately'
for (const page of report.pages) {
  const bytes = await sharp(resolve(source, page.file)).png({ palette: true, colours: 256, quality: 100, effort: 10, dither: Number(ditherValue), compressionLevel: 9 }).toBuffer()
  await writeFile(join(output, page.file), bytes)
  page.bytes = bytes.length
  page.sha256 = createHash('sha256').update(bytes).digest('hex')
}
report.atlasPngBytes = report.pages.reduce((sum, page) => sum + page.bytes, 0)
await writeFile(join(output, 'compression.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({ output, bytes: report.atlasPngBytes, decodedBytes: report.decodedAtlasBytes, palette: report.palette }))
