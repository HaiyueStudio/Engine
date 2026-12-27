import {checkModelChanges} from '../../test/fixtures/model-changes.mjs';
import {modelRows,typedCopies} from '../../test/fixtures/model-rows.mjs';
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {convert,sha256} from '../conversion.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';
const [repo,engine,output]=process.argv.slice(2).filter(arg=>arg!=='--phase');
const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/model-routes-'));
const preview=await buildPlayerPreview(resolve(engine),root);
await prepareBrowser(root,resolve(engine),'2.57.1',preview);
const sources={}, commit=RIVE_READER_REGISTRY.publicCommit;
const phase=process.argv.includes('--phase');
const extra=phase?{Rotation:'artboard_opacity_and_transform_test',LastRow:'list_to_length_test',
  Globals:'global_variables_test',ExitPulse:'state_transition_fire_trigger'}:{};
for(const [name,file] of Object.entries({Increment:'trigger_fires_single_change',Cascade:'listener_view_model',Stateful:'bidirectional_stateful_property',SourceFirst:'bidirectional_precedence',TargetFirst:'bidirectional_precedence',ListTiming:'transition_duration_bind_list',NestedTiming:'transition_duration_bind_nested',Watch:'vm_listener_fire_event',TriggerWatch:'trigger_based_listeners',Self:'transition_self_comparator_test',Named:'bidirectional_binding_source',Copy:'copy',Rows:'rows',Mixed:'rows',Early:'later_layer_trigger',Pair:'trigger_vs_trigger',StateEnter:'state_action_vm_sync',TransitionEnd:'state_action_vm_sync',Relay:'nested_trigger_relay',Click:'component_list_row_click',Cycle:'nested_artboard_cycle',...extra})){
  const bytes=file==='copy'?typedCopies():file==='rows'?modelRows(name==='Mixed'):execFileSync('git',['-c','safe.directory='+resolve(repo).replaceAll('\\','/'),'show',commit+':tests/unit_tests/assets/'+file+'.riv'],{cwd:repo,maxBuffer:32<<20});
  const selection=file==='state_action_vm_sync'?{artboard:name}:file==='bidirectional_precedence'?{artboard:name==='SourceFirst'?'source_first':'target_first'}:{};
  const result=await convert(bytes,selection,'NOASSERTION','2.57.1','candidate','webgl2',false,file==='rows'?2:0);
  sources[name]={file,sha256:sha256(bytes),archive:sha256(result.packageBytes),warnings:result.report.diagnostics.map(d=>d.message)};
  for(const entry of decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS)){
    const path=join(root,name,entry.path);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,entry.bytes);
  }
}
await copyFile(new URL('model-routes-browser.mjs',import.meta.url),join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="./test.mjs"></script>');
await writeFile(join(root,'cases.json'),JSON.stringify(Object.keys(sources)));
console.log(root);
const result=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:90000});
await writeFile(join(root,'result.json'),JSON.stringify({commit,sources,preview:preview.evidence.sha256,result},null,2));

assert(!result.error,result.error);
for (const [name,row] of Object.entries(sources)) {
  const failures=row.warnings.filter(m=>!m.includes('outside selected artboard hierarchy'));
  if(name==='ExitPulse') {
    assert.deepEqual(failures,['Inactive trigger action without a view model path']);
    continue;
  }
  if(name==='Globals') {
    assert(failures.length<=6);
    assert(!failures.some(m=>/property 37,|Nested machine playback/.test(m)));
    continue;
  }
  if(name==='ListTiming'||name==='NestedTiming') {
    assert.equal(failures.length,1,name);
    assert.match(failures[0],/^Inactive numeric formula .* targets text/);
    continue;
  }
  if(name==='Named'||name==='Self') {
    const missing=failures.filter(m=>m.startsWith('Binding '));
    assert.deepEqual(missing,[],name);
    if(name==='Named') {
      assert.equal(failures.filter(m=>m.startsWith('Inactive event input ')).length,5);
      assert.equal(failures.filter(m=>m.startsWith('Inactive event action ')).length,1);
      assert(!failures.some(m=>/Unmapped listener|Nested machine playback/.test(m)));
    }
    assert(!failures.some(m=>m.includes('Layer has no executable entry')));
    continue;
  }
  if(name==='Cycle') assert.deepEqual(failures,Array(2).fill('Cyclic nested artboard reference disconnected'));
  else assert.deepEqual(failures,[],name);
}
checkModelChanges(result);
assert.deepEqual(result.Early.map(f=>f.states),[['clip-0','clip-3','clip-5'],...Array(3).fill(['clip-1','clip-4','clip-6'])]);
assert.deepEqual(result.Pair.map(f=>f.states[0]),['clip-0','clip-1','clip-1','clip-2']);
assert.deepEqual(result.StateEnter.map(f=>f.ready),[false,true,true,true]);
assert.deepEqual(result.TransitionEnd.map(f=>f.ready),[false,false,false,true]);
for(const id of ['StateEnter','TransitionEnd']) assert.deepEqual(result[id].at(-1).states,['clip-2']);
assert.deepEqual(result.Relay.map(f=>f.states.filter(s=>s.endsWith('::clip-1')).length),[0,3,3,3]);
assert.deepEqual(result.Click.map(f=>f.clicked),[false,false,true]);
for(const id of ['Rows','Mixed']) assert.deepEqual(result[id].map(f=>f.rows),[[],[7,12],[12,7],[8,7],[7],[7,10]]);
assert.deepEqual(result.Copy.map(f=>f.label),['before','before','tested']);
assert.deepEqual(result.Copy.map(f=>f.fill),[[1,0,0,1],[1,0,0,1],[0,1,0,1]]);
const frames=Object.fromEntries(Object.keys(sources).map(name=>[name,result[name]]));
if(phase){
  assert.deepEqual(result.Rotation.map(f=>f.rotation),[0,0,0,0,36,36,36,36,72]);
  assert(result.Rotation[2].center.every(v=>v>0));
  assert.notDeepEqual(result.Rotation[2].center,result.Rotation[6].center);
  assert.deepEqual(result.LastRow.map(f=>f.indices),[[1,2,3],[3,1,2],[1,2,3]]);
  assert.deepEqual(result.LastRow.map(f=>f.states.slice(-3).map(id=>id.split('::').at(-1))),[
    ['clip-1','clip-1','clip-0'],['clip-0','clip-1','clip-1'],['clip-1','clip-1','clip-0']]);
  assert(result.Globals[1].colors.length>1);
  assert(result.Globals[1].colors.every(c=>JSON.stringify(c)==='[1,0,0,1]'));
  assert.deepEqual(result.Globals[0].colors,result.Globals[2].colors);
  assert.notDeepEqual(result.Globals[0].colors,result.Globals[1].colors);
  assert.deepEqual(result.ExitPulse.at(-1).labels,['child-text','changed-from-child']);
}
await writeFile(output??(phase?'test/evidence/phase-routes.json':'test/evidence/model-routes.json'),
  JSON.stringify({commit,sources,preview:preview.evidence.sha256,frames},null,2)+'\n');
console.log('Verified',Object.keys(sources).length,'model scenarios including nested factories and typed listener copies');
