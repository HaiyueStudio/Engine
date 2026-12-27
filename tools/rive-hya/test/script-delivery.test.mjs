import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createScriptDrawing,createScriptRunner} from '../editor-kit/script-runner.mjs';
import {scriptDelivery} from '../editor-kit/script-policy.mjs';
import {riveWriter} from './fixtures/authored-control.mjs';
import {sha256} from '../scripts/conversion.mjs';
import {sourceDigest} from '../scripts/capability-scan.mjs';

test('script inventory and delivery evidence match the full playback and current adapter',()=>{
  const read=name=>JSON.parse(readFileSync(new URL('./evidence/'+name+'.json',import.meta.url)));
  const playback=read('phase-coverage'), scan=read('script-coverage'), proof=read('script-delivery');
  const policy=sha256(readFileSync(new URL('../editor-kit/script-policy.mjs',import.meta.url)));
  for(const record of [scan,proof]){
    assert.equal(record.sourceDigest,sourceDigest());
    assert.equal(record.player,playback.player);
    assert.equal(record.policy,policy);
  }
  assert.equal(scan.report,playback.report);
  assert.equal(Object.values(scan.files).reduce((n,v)=>n+v,0),playback.passed);
  assert.equal(new Set(scan.cases.map(r=>r.file)).size,playback.passed-scan.files.none);
  for(const row of scan.cases){
    assert.equal(row.lowered,Object.values(row.byType).reduce((n,v)=>n+v.lowered,0));
    assert.equal(row.unresolved,Object.values(row.byType).reduce((n,v)=>n+v.unresolved,0));
    assert(row.partial<=row.unresolved);
    if(row.coverage==='native')assert(row.lowered>0 && row.unresolved===0);
  }
  assert.equal(scan.cases.find(r=>r.file.endsWith('/inventory_demo_test_v2.riv')).coverage,'partial');
  assert.deepEqual(proof.packages.map(p=>[p.report.coverage,p.report.liveSourceIncluded]),[['native',false],['unmapped',true]]);
  assert.equal(proof.native.pixelStatus,'passed');
  assert(proof.native.maxDelta<=2/255);
  assert.equal(proof.live.runs.length,9);
  assert.equal(proof.live.session,sha256(readFileSync(new URL('../scripts/live-script-session.mjs',import.meta.url))));
  assert.equal(proof.baked.delivery.sourceSha256,proof.input);
  assert(proof.baked.delivery.fixedSequenceOnly && proof.baked.changedWithoutScript>0);
  assert.equal(proof.baked.maxDelta,0);
});

test('conditional programs resolve a branch once, then resume nested waits',()=>{
  let score=4;
  const host={read:()=>score,write:(_kind,path,n)=>{assert.deepEqual(path,['rows',0,'score']);score=n;}};
  const read={read:['score']};
  const branch={op:'if',test:{op:'>',left:read,right:0},
    then:[{op:'wait',seconds:1},{op:'compute',path:['rows',0,'score'],value:{op:'max',left:0,right:{op:'*',left:read,right:2}}}],
    else:[{op:'set',kind:'number',path:['rows',0,'score'],value:6}]};
  const runner=createScriptRunner([branch,branch],host);
  branch.else[0].value=9;
  assert.equal(runner.advance(.5),'running');
  score=-2;
  assert.equal(runner.advance(.5),'complete');
  assert.equal(score,6);
});

test('malformed or excessive scripts fail before writing or painting',()=>{
  let writes=0;
  const host={read:()=>NaN,write:()=>writes++};
  const set={op:'set',kind:'number',path:['x'],value:1};
  const cyclic={op:'if',test:{op:'==',left:1,right:1},then:[set]};
  cyclic.else=[cyclic];
  assert.throws(()=>createScriptRunner([set,cyclic],host),/limit/);
  assert.throws(()=>createScriptRunner([set,{...cyclic,else:Array(4096).fill(set)}],host),/limit/);
  assert.throws(()=>createScriptRunner([set,{...cyclic,else:[{op:'eval'}]}],host));
  const divide=createScriptRunner([{op:'compute',path:['x'],value:{op:'/',left:3,right:0}}],host);
  assert.throws(()=>divide.advance(0),/finite/);
  assert.equal(divide.state,'failed');
  const rect={type:'rect',values:[0,0,2,2],color:[1,0,0,1]};
  assert.throws(()=>createScriptDrawing([{...rect,type:'image'}],host));
  assert.throws(()=>createScriptDrawing([{...rect,type:'polygon'}],host));
  const draw=createScriptDrawing([rect,{...rect,color:{read:['ink']}}],host);
  assert.throws(()=>draw({save:()=>writes++}),/host color/);
  assert.equal(writes,0);
});

test('script policy separates unresolved callbacks from assets and packaged source',()=>{
  const native={type:'ScriptedPathEffect',id:'one',status:'lowered'};
  const unknown={type:'ScriptedDrawable',id:'two',status:'unresolved'};
  const asset={type:'ScriptAsset',id:'three',status:'asset'};
  const strict={scriptPolicy:'native-only'};
  assert.equal(scriptDelivery([asset,native],strict).coverage,'native');
  assert.equal(scriptDelivery([asset,native,unknown]).coverage,'partial');
  const partial={...unknown,reason:'Partial native script coverage (transfer-items)'};
  assert.equal(scriptDelivery([partial]).coverage,'partial');
  assert.throws(()=>scriptDelivery([partial],strict));
  assert.equal(scriptDelivery([asset]).coverage,'metadata');
  assert.equal(scriptDelivery([]).coverage,'none');
  assert.throws(()=>scriptDelivery([asset],strict));
  assert.throws(()=>scriptDelivery([unknown],strict),/two/);
  assert.throws(()=>scriptDelivery([native],{...strict,includeLiveSource:true}));
  assert.throws(()=>scriptDelivery([],{scriptPolicy:'automatic'}));
});

test('unknown drawing fails native-only CLI atomically and remains explicit by default',()=>{
  const dir=mkdtempSync(join(tmpdir(),'rive-policy-'));
  try {
    const {record,bytes}=riveWriter();
    record('Backboard');
    record('Artboard',{name:'Stage',width:32,height:32});
    record('ScriptedDrawable',{parentId:0});
    const input=join(dir,'stage.riv'),dest=join(dir,'out');
    writeFileSync(input,Uint8Array.from(bytes));
    const cli=(...args)=>execFileSync(process.execPath,['scripts/convert.mjs',input,dest,'--sdkTarget','candidate',...args],
      {cwd:new URL('../',import.meta.url),stdio:'pipe'});
    assert.throws(()=>cli('--scriptPolicy','native-only'),/Native-only/);
    assert.equal(existsSync(dest),false);
    cli();
    const report=JSON.parse(readFileSync(join(dest,'script-delivery.json')));
    assert.equal(report.coverage,'unmapped');
    assert.equal(report.unresolved,1);
    assert.equal(report.liveSourceIncluded,false);
    assert.equal(report.records[0].type,'ScriptedDrawable');
    assert.match(report.records[0].reason,/script drawing/i);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
