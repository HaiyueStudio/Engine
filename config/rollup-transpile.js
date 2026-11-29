import {resolve, dirname} from 'node:path';
import {existsSync} from 'node:fs';
import ts from 'typescript';

/** Emit reachable modules after a separate, complete project typecheck. */
export function typeScriptTranspile({tsconfig, compilerOptions = {}, name = 'haiyue-typescript-transpile'} = {}) {
  let projectOptions = {};
  if (tsconfig) {
    const path = resolve(tsconfig), read = ts.readConfigFile(path, ts.sys.readFile);
    if (read.error) throw new Error(formatTypeScriptDiagnostics([read.error]));
    const config = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(path));
    if (config.errors.length) throw new Error(formatTypeScriptDiagnostics(config.errors));
    projectOptions = config.options;
  }
  const options = {...projectOptions, ...compilerOptions, declaration: false, declarationMap: false,
    emitDeclarationOnly: false, noEmit: false, composite: false, incremental: false};
  return {
    name,
    resolveId(specifier, importer) {
      if (!importer || importer.startsWith('\0') || !specifier.startsWith('.') || !/\.[cm]?js$/u.test(specifier)) return null;
      const source = resolve(dirname(importer), specifier), typed = source.replace(/\.([cm]?)js$/u, '.$1ts');
      return !existsSync(source) && existsSync(typed) ? typed : null;
    },
    transform(code, id) {
      if (!/\.[cm]?tsx?$/u.test(id) || /\.d\.[cm]?tsx?$/u.test(id)) return null;
      const result = ts.transpileModule(code, {fileName: id, reportDiagnostics: true, compilerOptions: options});
      const errors = (result.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error);
      if (errors.length) this.error(formatTypeScriptDiagnostics(errors));
      return {code: result.outputText, map: result.sourceMapText ? JSON.parse(result.sourceMapText) : null};
    },
  };
}

export function formatTypeScriptDiagnostics(diagnostics) {
  return ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => name,
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getNewLine: () => '\n',
  });
}
