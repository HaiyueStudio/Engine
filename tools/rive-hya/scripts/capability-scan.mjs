import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FROZEN_OBJECTS, FROZEN_PROPERTIES, FROZEN_REGISTRY_IDENTITY as identity, RIVE_IMPORT_HARD_LIMITS, RiveImportError } from '../dist/import/index.js';
import { readFrozenRiv } from '../dist/import/read-riv.js';
import { riveBindingPath } from './bound-properties.mjs';
import { convert, headerVersion, readRiv, sha256 } from './conversion.mjs';

export const corpus = JSON.parse(readFileSync(new URL('../test/corpus.json', import.meta.url)));
// Normalize checkout line endings for comparing the implementation, independent of build output.
export function sourceDigest() {
  const files = ['package-lock.json','test/corpus.json','consumer/rive-assets.mjs',
    ...readdirSync(new URL('../src/',import.meta.url), {recursive:true})
      .filter(f=>f.endsWith('.ts')).map(f=>'src/'+f.replaceAll('\\','/')),
      ...['conversion','evaluate','entry-model-tracks','draw-rules','editable-text','glyph-transform','weighted-paths','bone-constraints','integer-formula','computed-numbers','local-assets','flow-layout','collection-programs','collection-state','collection-hover','bound-properties','nested-bindings','converted-text',
      'power-curves','gpu-canvas','live-conditions','script-artboard','bound-timeline','source-graph','semantic-nodes','event-audio','state-inputs','font-metrics']
      .map(f=>'scripts/'+f+'.mjs')];
  return sha256(JSON.stringify(files.sort().map(f=>[f,sha256(readFileSync(new URL('../'+f,import.meta.url),'utf8').replaceAll('\r\n','\n'))])));
}
const byKey = (a,b) => a.key - b.key;
const objectRows = FROZEN_OBJECTS.map(({typeKey:key,name}) => ({key,name})).sort(byKey);
const fieldRows = FROZEN_PROPERTIES.map(({key,owner,name}) => ({key,name:owner+'.'+name})).sort(byKey);

// core_registry lists factories, including classes with no fields. Generated headers also
// include abstract owners and keys that never occur in a registry switch.
export function parseHeaders(registry, headers) {
  const factories = new Set(Array.from(registry.matchAll(/return new (\w+)\s*\(/g), m => m[1]));
  const objects = [], properties = [];
  let owner;
  for (const line of headers.split(/\r?\n/)) {
    const decl = line.match(/^class (\w+)Base\b/);
    if (decl) owner = decl[1];
    const field = line.match(/uint16_t (\w+) = (\d+)/);
    if (!field) continue;
    assert(owner, 'Missing generated class declaration');
    if (field[1] === 'typeKey') {
      if (factories.delete(owner)) objects.push({key:Number(field[2]),name:owner});
    } else if (field[1].endsWith('PropertyKey')) {
      properties.push({key:Number(field[2]),name:owner+'.'+field[1].slice(0,-11)});
    }
  }
  assert(objects.length && properties.length && !factories.size, 'Incomplete upstream factory/header scan: '+[...factories]);
  for (const rows of [objects,properties]) {
    assert.equal(new Set(rows.map(r=>r.key)).size,rows.length,'Duplicate upstream key');
    assert.equal(new Set(rows.map(r=>r.name)).size,rows.length,'Duplicate upstream name');
    rows.sort(byKey);
  }
  return {objects,properties};
}

export function scanUpstream(directory, pinned = false) {
  const cwd = resolve(directory);
  const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:8*1024*1024});
  const ref = pinned ? identity.publicCommit : git('rev-parse','HEAD').trim();
  const registry = git('show',ref+':include/rive/generated/core_registry.hpp');
  const headers = git('grep','-h','-E','^class .*Base|static const uint16_t (.*PropertyKey|typeKey) =',ref,'--','include/rive/generated/*_base.hpp');
  const current = parseHeaders(registry, headers);
  if (pinned) {
    assert.equal(sha256(registry),identity.coreRegistrySha256);
    assert.deepEqual(current.objects,objectRows);
    assert.deepEqual(current.properties,fieldRows);
  }
  const delta = (a,b) => a.filter(r=>!b.some(t=>t.key===r.key && t.name===r.name));
  function diff(a,b) { return {count:b.length,added:delta(b,a),removed:delta(a,b)}; }
  return {ref,registrySha256:sha256(registry),objects:diff(objectRows,current.objects),properties:diff(fieldRows,current.properties)};
}

const sorted = set => [...set].sort((a,b)=>a-b);

// Batch immutable blobs so a sparse reference checkout can stay sparse. No upstream
// code, file-level filters or embedded scripts are executed during this census.
export function* fixtureBlobs(directory, ref, prefix = 'tests/unit_tests/assets/') {
  assert.match(ref,/^[0-9a-f]{40}$/);
  const cwd = resolve(directory);
  // In a partial clone ls-tree -l would ask for every unrelated blob's size.
  const entries = execFileSync('git',['ls-tree','-rz',ref,'--',prefix || '.'],{cwd,encoding:'utf8',maxBuffer:32<<20})
    .split('\0').filter(row=>row.endsWith('.riv')).map(row=>{
      const [meta,path] = row.split('\t');
      const [,kind,oid] = meta.split(/\s+/);
      assert(kind==='blob' && path.startsWith(prefix));
      return {file:path.slice(prefix.length),oid};
    });
  assert(entries.length,'No upstream .riv fixtures');
  const sizes = execFileSync('git',['cat-file','--batch-check'],{
    cwd,encoding:'utf8',input:entries.map(e=>e.oid+'\n').join(''),
  }).trim().split(/\r?\n/);
  assert.equal(sizes.length,entries.length);
  entries.forEach((entry,i)=>{
    const [oid,type,size]=sizes[i].split(' ');
    assert(oid===entry.oid && type==='blob' && /^\d+$/.test(size),entry.file);
    entry.size=Number(size);
  });
  entries.sort((a,b)=>a.size-b.size);
  for (let start=0; start<entries.length;) {
    let size = 0;
    const batch = [];
    while (start<entries.length && size<8*1024*1024) {
      const entry = entries[start++];
      if (entry.size>RIVE_IMPORT_HARD_LIMITS.rivBytes) {yield {entry};continue;}
      batch.push(entry);
      size += entry.size;
    }
    if (!batch.length) continue;
    const data = execFileSync('git',['cat-file','--batch'],{cwd,input:batch.map(e=>e.oid+'\n').join(''),maxBuffer:size+batch.length*100});
    let pos = 0;
    for (const entry of batch) {
      const end = data.indexOf(10,pos);
      assert.equal(data.toString('ascii',pos,end),entry.oid+' blob '+entry.size);
      const bytes = data.subarray(end+1,end+1+entry.size);
      pos = end+2+entry.size;
      assert.equal(data[pos-1],10);
      yield {entry,bytes};
    }
    assert.equal(pos,data.length);
  }
}

export async function scanFixtures(directory, ref) {
  let count=0;
  const results = {}, first = {}, failures = {}, rejectedFields = [], conversions = [];
  let accepted = 0;
  function record(version,status,entry) {
    const group = results[version] ??= {};
    group[status] = (group[status] ?? 0)+1;
    if (status!=='read') failures[status] ??= entry.file;
  }
  for (const {entry,bytes} of fixtureBlobs(directory,ref)) {
    count++;
    if (!bytes) {record('unknown','oversize',entry);continue;}
    const inputSha256 = sha256(bytes);
    try {
      const parsed = readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{inputSha256});
      record('7.'+parsed.minor,'read',entry);
      accepted++;
      for (const obj of parsed.objects) first[obj.source.typeKey] ??= entry.file;
    } catch (error) {
      if (!(error instanceof RiveImportError)) throw error;
      const {formatMajor,formatMinor} = error.context;
      rejectedFields.push({file:entry.file,version:formatMinor===undefined?'unknown':formatMajor+'.'+formatMinor,code:error.code,path:error.path,
        objectKey:error.context.objectKey,propertyKey:error.context.propertyKey});
      record(formatMinor===undefined?'unknown':formatMajor+'.'+formatMinor,error.code,entry);
      continue;
    }
    // No custom selections, runtime, scripts, network asset fetch or manual repair.
    const result = {file:entry.file,inputSha256};
    let output;
    try {
      output = await convert(bytes,{},'NOASSERTION','2.57.1','candidate');
    } catch (error) {
      if (!/^E_(RIVE|HYA)_/.test(error.code??'')) throw error;
      conversions.push({...result,error:error.code,path:error.path,message:error.message.slice(0,300)});
      continue;
    }
    assert.equal(headerVersion(output.hyaBytes),3);
    conversions.push({...result,composition:Boolean(output.manifest.composition),
      diagnostics:output.report.diagnostics.length,
      compositionWarning:output.report.diagnostics.find(d=>d.path==='$.composition')?.message});
  }
  return {ref,count,accepted,results,failures,rejectedFields,first,conversions};
}

function bindingSources(objects) {
  const byIndex = new Map(objects.map(o=>[o.sourceObjectIndex,o]));
  const models = [];
  const field = (o,name) => o.properties.find(p=>p.source.name===name);
  for (const o of objects) {
    if (o.source.name === 'ViewModel') models.push({name:field(o,'name')?.stringValue ?? '#'+models.length, properties:[]});
    else if (o.source.name.startsWith('ViewModelProperty') && models.length)
      models.at(-1).properties.push({name:field(o,'name')?.stringValue, model:field(o,'viewModelReferenceId')?.numberValue});
  }
  return d => {
    const index = Number(/^\$\.objects\[(\d+)\]$/.exec(d.path)?.[1]);
    const o = byIndex.get(index), target = byIndex.get(d.source.objectIndex);
    assert.equal(o?.source.name,'DataBindContext');
    const path = riveBindingPath(field(o,'sourcePathIds')?.neutral.value);
    const flags = field(o,'flags')?.numberValue ?? 0;
    let model = models[path[0]];
    const names = [model?.name ?? '#'+(path[0] ?? '?')];
    for (const part of path.slice(1)) {
      const prop = model?.properties[part];
      names.push(prop?.name ?? '#'+part);
      model = models[prop?.model];
    }
    return [names.join('.'),target.source.name,d.source.propertyKey,
      flags & 2 ? '双向' : flags & 1 ? '写回模型' : '读取模型'];
  };
}
export async function sample(directory) {
  const rows = [];
  for (const asset of corpus) {
    const name = asset.source.split('/tests/unit_tests/assets/')[1];
    const bytes = await readRiv(join(directory,'tests/unit_tests/assets',name));
    assert.equal(sha256(bytes),asset.sha256,asset.id);
    const {objects} = readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{inputSha256:asset.sha256});
    const types = new Set(), fields = new Set();
    for (const o of objects) {
      types.add(o.source.typeKey);
      for (const p of o.properties) fields.add(p.source.key);
    }
    const describe = bindingSources(objects);
    const targets = {};
    for (const sdk of ['0.3.0','candidate']) {
      const output = await convert(bytes,asset.selection,asset.license,'2.57.1',sdk);
      assert.equal(headerVersion(output.hyaBytes),3);
      const {diagnostics,featureLedger} = output.report;
      const counts = new Map(), bindings = new Map(), groups = new Map();
      for (const d of diagnostics) {
        const key = d.source?.objectTypeKey ?? 'other';
        counts.set(key,(counts.get(key) ?? 0)+1);
        if (d.source?.propertyKey !== undefined && d.message.startsWith('Binding ')) {
          const group = JSON.stringify(describe(d));
          groups.set(group,(groups.get(group) ?? 0)+1);
          const field = d.source.propertyKey;
          bindings.set(field,(bindings.get(field) ?? 0)+1);
        }
      }
      targets[sdk] = {coreSha256:sha256(output.hyaBytes),composition:Boolean(output.manifest.composition),
        diagnostics:diagnostics.length,byType:Object.fromEntries(counts),
        compositionWarning:diagnostics.find(d=>d.path==='$.composition')?.message,
        bindingWarnings:[...bindings.values()].reduce((a,b)=>a+b,0),bindingFields:Object.fromEntries(bindings),
        bindingGroups:[...groups].map(([group,count])=>[...JSON.parse(group),count]).sort((a,b)=>b[4]-a[4]),
        features:featureLedger.map(f=>f.feature).sort()};
    }
    rows.push({id:asset.id,inputSha256:asset.sha256,types:sorted(types),fields:sorted(fields),targets});
    console.error(asset.id,types.size,targets.candidate.diagnostics);
  }
  return rows;
}
