import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const project = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const version = require('@cocos/creator-types/package.json').version
assert.equal(version, project.creator.version, 'Creator engine and pinned declarations must agree')
const declarations = require.resolve('@cocos/creator-types/engine/cc.d.ts')
const generated = resolve(root, 'temp/tsconfig.cocos.json')
// Supply only the generated base in memory. Never overwrite a developer's
// Creator workspace, or pick up a stale set of temp declarations.
const base = JSON.stringify({
  compilerOptions: {
    target: 'ES2015', module: 'ES2015', moduleResolution: 'node', types: [],
    experimentalDecorators: true, isolatedModules: true, noEmit: true,
    forceConsistentCasingInFileNames: true, paths: { 'db://assets/*': [resolve(root, 'assets/*')] },
  },
  exclude: ['../node_modules', '../build', '../library', '../temp'],
})
const configHost = {
  ...ts.sys,
  fileExists: file => resolve(file) === generated || ts.sys.fileExists(file),
  readFile: file => resolve(file) === generated ? base : ts.sys.readFile(file),
  onUnRecoverableConfigFileDiagnostic: diagnostic => { throw Error(String(diagnostic.messageText)) },
}
const report = diagnostics => {
  if (!diagnostics.length) return
  console.error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => root, getNewLine: () => '\n',
  }))
  throw Error('Creator type check failed')
}
for (const config of ['tsconfig.json', 'tsconfig.migration.json', 'tsconfig.refactor-tests.json']) {
  const parsed = ts.getParsedCommandLineOfConfigFile(resolve(root, config), { noEmit: true }, configHost)
  report(parsed.errors)
  const program = ts.createProgram([...parsed.fileNames, declarations], parsed.options)
  report(ts.getPreEmitDiagnostics(program))
  const files = program.getSourceFiles().filter(file => !file.isDeclarationFile)
    .map(file => relative(root, file.fileName)).sort()
  console.log(config, 'Creator', version, files.length, 'checked files\n' + files.join('\n'))
  if (config !== 'tsconfig.json') continue
  const sources = ts.sys.readDirectory(resolve(root, 'assets/scripts'), ['.ts'])
  for (const source of sources) assert.ok(program.getSourceFile(source), 'Unchecked source: ' + source)

  // A negative control validates that an invalid scene member is caught.
  // Compile in memory, without editing a tracked source or relying on temp/.
  const probe = resolve(root, 'assets/scripts/scenes/GameScene.ts')
  const host = ts.createCompilerHost(parsed.options)
  const read = host.readFile
  host.readFile = path => resolve(path) === probe
    ? read(path) + "\nexport type CiProbe = GameScene['__missingSceneMember'];\n"
    : read(path)
  const negative = ts.createProgram([probe, declarations], parsed.options, host)
  const errors = negative.getSemanticDiagnostics(negative.getSourceFile(probe))
  assert.ok(errors.some(d => d.code === 2339 && String(d.messageText).includes('__missingSceneMember')),
    'The scene contract negative control must fail with TS2339')
  console.log('All ' + sources.length + ' script sources included, scene interface negative control passed')
}
