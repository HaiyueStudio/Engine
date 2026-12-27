import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename,resolve} from 'node:path';
import {convert,readRiv,sha256} from '../conversion.mjs';

const directory=process.argv[2];
if (!directory) throw Error('Supply the official rive-runtime checkout');
const corpus=JSON.parse(await readFile(new URL('../../test/corpus.json',import.meta.url)));
const categories=new Map([[810,'layout'],[811,'layout'],[864,'layout'],[865,'layout'],
  [268,'text'],[800,'list'],[197,'portrait'],[206,'image'],[296,'menu'],[762,'scroll'],[21,'height']]);
for(const id of ['official-game-menu-ad-police-files','official-inventory-demo-v2']) {
  const asset=corpus.find(a=>a.id===id);
  const bytes=await readRiv(resolve(directory,'tests/unit_tests/assets',basename(asset.source)));
  assert.equal(sha256(bytes),asset.sha256);
  const result=await convert(bytes,asset.selection,asset.license,'2.57.1','candidate');
  const diagnostics=result.report.diagnostics.filter(d=>d.path==='$.composition' ||
    d.message.startsWith('Binding ') && categories.has(d.source?.propertyKey));
  console.log(id,JSON.stringify({composition:!!result.manifest.composition,diagnostics}));
  assert.ok(result.manifest.composition,'Expected a runnable composition');
  assert.deepEqual(diagnostics,[]);
}
