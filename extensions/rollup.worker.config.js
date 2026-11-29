import terser from '@rollup/plugin-terser';
import { haiyuePlugins } from '../config/rollup.shared.js';
import {typeScriptTranspile} from '../config/rollup-transpile.js';

export default {
  input: 'src/gltf-worker-runtime.ts',
  output: {
    file: 'dist/gltf-worker-runtime.js',
    format: 'es',
    sourcemap: true,
    inlineDynamicImports: true,
  },
  // The preceding library build checks every src/**/*.ts, including this entry.
  // Emit only the worker's reachable modules here; never re-emit declarations.
  plugins: [...haiyuePlugins({resolveExtensions: ['.js', '.mjs', '.ts'], typescriptPlugin: typeScriptTranspile({tsconfig: './tsconfig.json'})}), terser({maxWorkers:1,compress:false,mangle:true,keep_classnames:true,keep_fnames:true,format:{comments:"some"}})],
};
