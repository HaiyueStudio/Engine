import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
import {convert,readRiv,sha256} from '../conversion.mjs';
import {riveBindingPath} from '../bound-properties.mjs';
import {readFrozenRiv} from '../../dist/import/read-riv.js';
import {RIVE_IMPORT_HARD_LIMITS} from '../../dist/import/index.js';

const runtime=process.argv[2];
if (!runtime) throw Error('Supply the official rive-runtime checkout');
const baseline=JSON.parse(await readFile(new URL('../../test/scalar-collection-baseline.json',import.meta.url)));
const corpus=JSON.parse(await readFile(new URL('../../test/corpus.json',import.meta.url)));
function cause(id,row) {
  if (id==='official-game-menu-ad-police-files') {
    if (row.property==='index' || row.property==='is_selected_index') return 'ancestor-row-number-comparison';
    if (row.property==='click_open') return 'row-click-open';
    return 'row-layout-state';
  }
  if (row.board==='LoadItemB' && row.property==='isWarning' && row.status==='inactive-in-source') return 'unreachable-loader-model';
  if (row.property==='iconLight') return row.declaredModel!==row.path[0]
    ? 'source-model-unreachable' : 'icon-light-animation';
  if (row.property==='enumProperty') return 'category-glyph-solo';
  if (row.property==='isBoxTransparent') return 'medical-slot-opacity';
  if (row.property==='isAddOn') return 'slot-marker';
  if (row.operation==='write') return 'row-pointer-writeback';
  if (row.propertyPath.join('/')==='propertyOfCategoryIcon/enumProperty') return 'category-controlled-value-visibility';
  if (['itemSizeProperty','itemSize'].includes(row.property)) return 'item-size-layout';
  if (row.property==='isWarning') return 'slot-warning-pose';
  if (['isHover','itemHover'].includes(row.property)) return 'row-hover-pose';
  return 'row-state-animation';
}
const report=[];
for (const [id,expected] of Object.entries(baseline)) {
  const asset=corpus.find(a=>a.id===id);
  const bytes=await readRiv(resolve(runtime,'tests/unit_tests/assets',basename(asset.source)));
  assert.equal(sha256(bytes),asset.sha256);
  const {objects}=readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{inputSha256:asset.sha256});
  const result=await convert(bytes,asset.selection,asset.license,'2.40.0','candidate');
  const missing=new Set(result.report.diagnostics.filter(d=>d.message.startsWith('Binding ') &&
    [634,636,637].includes(d.source?.propertyKey)).map(d=>Number(d.path.match(/\[(\d+)\]/)[1])));
  assert.ok([...missing].every(i=>expected.includes(i)),'New unmapped scalar');
  if (id === 'official-game-menu-ad-police-files') {
    assert.equal(missing.size, 0, 'Police Files row state, open, or selection binding regressed');
  }
  const inactive=new Set(result.report.diagnostics.filter(d=>/^Inactive (?:icon|loader) condition /.test(d.message)).map(d=>d.source.objectIndex));
  let board,declaredModel,model,owner,layer;
  const models=[],rows=[];
  for (const obj of objects) {
    const type=obj.source.name;
    const field=k=>obj.properties.find(p=>p.source.name===k);
    if (type==='ViewModel') models.push(model=[]);
    if (type.startsWith('ViewModelProperty')) model.push({name:field('name')?.stringValue,
      next:type==='ViewModelPropertyViewModel' ? field('viewModelReferenceId')?.numberValue??0 : undefined});
    if (type==='StateMachineLayer') layer=field('name')?.stringValue;
    if (type==='Artboard') {
      layer=undefined;
      board=field('name')?.stringValue;
      declaredModel=field('viewModelId')?.numberValue;
    }
    if (type!=='DataBindContext') {owner=type;continue;}
    if (!expected.includes(obj.sourceObjectIndex)) continue;
    const path=riveBindingPath(field('sourcePathIds')?.neutral.value);
    let ownerModel=path[0];
    const propertyPath=path.slice(1).map(slot=>{
      const field=models[ownerModel]?.[slot];
      assert.ok(field?.name,'Unresolved property in baseline path '+path.join('/'));
      ownerModel=field.next;
      return field.name;
    });
    const row={object:obj.sourceObjectIndex,board,declaredModel,owner,path,layer,propertyPath,property:propertyPath[0],
      flag:field('flags')?.numberValue??0,operation:field('flags')?.numberValue===1?'write':'read',status:missing.has(obj.sourceObjectIndex)?'unmapped':inactive.has(obj.sourceObjectIndex)?'inactive-in-source':'mapped'};
    row.cause=cause(id,row);
    rows.push(row);
  }
  assert.equal(rows.length,expected.length);
  const mismatches=rows.filter(row=>['source-model-unreachable','unreachable-loader-model'].includes(row.cause));
  assert.deepEqual([...inactive].sort((a,b)=>a-b),mismatches.map(row=>row.object));
  assert.ok(mismatches.every(row=>row.status==='inactive-in-source'));
  assert.ok(rows.filter(row=>row.property==='NEW_tag').every(row=>row.status==='mapped'));
  if (id==='official-inventory-demo-v2') {
    const loader=rows.filter(r=>r.board==='LoadItemB' && r.property==='isWarning');
    assert.equal(loader.length,2);
    assert.ok(loader.every(r=>r.path[0]===29 && r.status==='inactive-in-source'),'EquipmentTileB cannot supply the backpack model');
    assert.equal(missing.size,0,'Signed Inventory mounted bindings regressed');
    const disabled=rows.filter(row=>row.board==='Item' && row.property==='isDeactivate');
    assert.equal(disabled.length,2);
    assert.ok(disabled.every(row=>row.status==='mapped'),'Inventory disabled foreground regressed');
    const slotSize=rows.filter(row=>row.board==='BackPackMedicalItem' && row.cause==='item-size-layout');
    assert.equal(slotSize.length,2);
    assert.ok(slotSize.every(row=>row.status==='mapped'),'Inventory backpack slot size regressed');
  }
  const groups=Object.entries(Object.groupBy(rows,row=>row.cause)).map(([cause,members])=>({
    cause,total:members.length,inactive:members.filter(row=>row.status==='inactive-in-source').map(row=>row.object),mapped:members.filter(row=>row.status==='mapped').length,
    unmapped:members.filter(row=>row.status==='unmapped').map(row=>row.object)
  }));
  for (const group of groups.filter(g=>['category-glyph-solo','slot-marker','medical-slot-opacity','row-pointer-writeback','icon-light-animation'].includes(g.cause)))
    assert.deepEqual(group.unmapped,[],group.cause+' regressed');
  report.push({id,groups,source:asset.sha256,archive:sha256(result.packageBytes),before:expected.length,after:missing.size,rows});
}
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/scalar-collection-coverage.json',JSON.stringify(report,null,2)+'\n');
console.table(report.map(({id,before,after})=>({id,before,after})));
