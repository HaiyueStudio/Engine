import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { descriptor } from '../conversion.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const root = resolve(import.meta.dirname, '../..');
const destination = resolve(process.argv[2] ?? join(root, 'artifacts/editor-kit'));
const stage = await mkdtemp(join(tmpdir(), 'rive-editor-kit-'));
try {
  await mkdir(destination, { recursive: true });
  await cp(join(root, 'dist'), join(stage, 'dist'), { recursive: true });
  await cp(join(root, 'editor-kit'), stage, { recursive: true });
  await cp(join(root, 'consumer/package-resources.mjs'), join(stage, 'consumer/package-resources.mjs'));
  await cp(join(root, 'consumer/rive-assets.mjs'), join(stage, 'consumer/rive-assets.mjs'));
  for (const name of ['scripts/live-script-session.mjs','scripts/p0/load-file.mjs'])
    await cp(join(root,name),join(stage,name));
  for (const name of ['evaluate','entry-model-tracks','draw-rules','editable-text','glyph-transform','collection-state','collection-hover','bone-constraints','weighted-paths','event-audio','semantic-nodes','flow-layout','collection-programs','bound-properties','nested-bindings','integer-formula','computed-numbers','converted-text','power-curves','gpu-canvas','live-conditions','script-artboard','bound-timeline','source-graph','state-inputs','font-metrics']) {
    await cp(join(root, 'scripts', name + '.mjs'), join(stage, 'scripts', name + '.mjs'));
  }
  await writeFile(join(stage, 'descriptor.mjs'), 'export default ' + JSON.stringify(descriptor) + ';\n');
  const {dependencies, devDependencies} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const pkg = JSON.parse(await readFile(join(stage, 'package.json'), 'utf8'));
  pkg.dependencies = {...dependencies, '@haiyue/engine':devDependencies['@haiyue/engine'], '@haiyue/extensions':devDependencies['@haiyue/extensions']};
  // Private editor builds pin the three installed public packages as a unit.
  // An identically numbered registry package can contain an older player.
  if(process.argv[3]){
    const sdk=resolve(process.argv[3]);
    const lock=JSON.parse(await readFile(join(sdk,'package-lock.json')));
    pkg.version='0.1.5-workspace.29';
    pkg.bundleDependencies=['@haiyue/engine','@haiyue/extensions','@haiyue/animation-spec'];
    const integrity={};
    for(const name of pkg.bundleDependencies){
      const entry=lock.packages['node_modules/'+name];
      assert.equal(entry.version,pkg.dependencies[name]);
      assert.match(entry.resolved,/^file:haiyue-[a-z-]+-[\d.]+\.tgz$/);
      const file=join(sdk,entry.resolved.slice(5));
      integrity[name]='sha512-'+createHash('sha512').update(await readFile(file)).digest('base64');
      assert.equal(integrity[name],entry.integrity);
      const target=join(stage,'node_modules',name);
      await mkdir(target,{recursive:true});
      execFileSync('tar',['-xzf',file,'-C',target,'--strip-components=1']);
    }
    await writeFile(join(stage,'sdk-integrity.json'),JSON.stringify(integrity,null,2)+'\n');
  }
  await writeFile(join(stage, 'package.json'), JSON.stringify(pkg, null, 2));
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--pack-destination', destination, '--cache', join(root, 'artifacts/npm-cache'), '--loglevel=error'], { cwd:stage, stdio:'inherit' });
} finally {
  await rm(stage, { recursive:true, force:true });
}
