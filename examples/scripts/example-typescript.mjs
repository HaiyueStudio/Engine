import { resolve } from 'node:path';
import ts from 'typescript';
import {typeScriptTranspile, formatTypeScriptDiagnostics as formatDiagnostics} from '../../config/rollup-transpile.js';

/** Typecheck the complete project once before emitting any example bundles. */
export function checkExampleTypes(configPath) {
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) throw new Error(formatDiagnostics([read.error]));
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, resolve(configPath, '..'), { noEmit: true });
  if (config.errors.length) throw new Error(formatDiagnostics(config.errors));
  const program = ts.createProgram(config.fileNames, config.options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) throw new Error(formatDiagnostics(diagnostics));
  return config.fileNames.length;
}

/** Rollup visits only reachable modules; project diagnostics belong to the preflight above. */
export function exampleTypeScript() {
  return typeScriptTranspile({
    name: 'haiyue-example-typescript',
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      experimentalDecorators: true,
      importHelpers: true,
      sourceMap: true,
      inlineSources: true,
    },
  });
}
