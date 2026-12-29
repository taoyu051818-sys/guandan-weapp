const fs = require('node:fs')
const path = require('node:path')

// Reuse the repository's TypeScript 4.9.5 dev dependency, not a second schema implementation.
module.exports.loadRuntimeValidator = function loadRuntimeValidator () {
  const candidates = [path.resolve(__dirname, '../../assets/scripts/effects/authored/AuthoredEffectManifestValidator.ts')]
  const file = candidates.find(candidate => fs.existsSync(candidate))
  if (!file) throw new Error('AuthoredEffectManifestValidator.ts is missing')
  const ts = require('typescript')
  const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
    fileName: file, reportDiagnostics: true,
  })
  const errors = (result.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error)
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCurrentDirectory: () => process.cwd(), getCanonicalFileName: f => f, getNewLine: () => '\n',
  }))
  const record = { exports: {} }
  new Function('exports', 'require', result.outputText)(record.exports, name => { throw new Error(`Unexpected validator runtime dependency: ${name}`) })
  return record.exports
}
