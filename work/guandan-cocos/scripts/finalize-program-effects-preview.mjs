import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../build/program-effects-preview')
const path = resolve(root, 'style.css')
const marker = '/* Program effects preview: fit the available panel. */'
const css = (await readFile(path, 'utf8')).split(marker)[0].trimEnd()
await writeFile(path, `${css}\n${marker}
:root {
  --simulated-mobile-width: min(100vw, 177.777778vh);
  --simulated-mobile-height: min(100vh, 56.25vw);
}
.desktop-mobile-simulator { min-width: 0; min-height: 0; }
`)
const htmlPath = resolve(root, 'index.html')
const html = await readFile(htmlPath, 'utf8')
await writeFile(htmlPath, html.replace(/<title>[^<]*<\/title>/, '<title>掼蛋 · 九套程序特效预览</title>'))
console.log('Program effects preview fitted to the available panel.')
