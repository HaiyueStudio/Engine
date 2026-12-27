import {captureSDK} from './sdk.js';

const output = document.querySelector('#result');
const candidate = output.dataset.target === 'candidate';
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
async function capture(directory, edits, observe, intervals) {
  if (!candidate) {
    return captureSDK({directory,properties:[],async evaluateBindings(player,doc,viewport) {
      const bindings=doc.bindings.filter(b=>b.source.path[0]==='case_ID');
      const observations=[];
      for (const [i,edit] of edits.entries()) {
        edit(player.data,doc.instances[0].id,doc);
        const deadline=performance.now()+12000;
        while (!player.advance({sequence:i+1,viewport,dpr:1,deltaSeconds:0}).ready) {
          if (performance.now()>=deadline) throw Error('Evaluation pending');
          await new Promise(resolve=>setTimeout(resolve,10));
        }
        observations.push({bound:bindings.map(b=>player.data.readBinding(b.id)),...observe(player.data)});
      }
      return observations;
    }},[],{});
  }
  const result = await captureSDK({directory,properties:[],fidelityProbe:true,observeInventory:observe},
    edits.map((edit,i)=>({id:String(i),dt:intervals?.[i]??0,...(Array.isArray(edit)?{input:edit}:{edit})})), async pixels=>{
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',pixels));
      return [...hash].map(n=>n.toString(16).padStart(2,'0')).join('');
    });
  if (result.error || result.errors.length || result.leases || result.cacheEntries)
    throw Error(JSON.stringify({failure:result.failure,errors:result.errors,leases:result.leases,cache:result.cacheEntries}));
  return result.observations.map(({image,inventory})=>({image,...inventory}));
}
async function icons() {
  const keys=['Weapon','Shield','Tool'];
  const writes=keys.flatMap(key=>[0,1,2,3,0].map(value=>({key,value})));
  const owners={};
  // Let the authored inventory entrance finish before writing to an individual icon.
  const warm=Array.from({length:10},()=>()=>{});
  const samples=await capture('Inventory',[...warm,...writes.flatMap(({key,value})=>[(data,root,doc)=>{
    const domain=doc.enums.find(e=>e.values.some(v=>v.key==='Weapon') && e.values.some(v=>v.key==='Shield'));
    for(const name of keys) owners[name]='category-'+domain.values.find(v=>v.key===name).value+'-icon-model';
    data.run(w=>w.set(owners[key],['iconLight'],value));
  },()=>{}])],data=>({lights:keys.map(key=>owners[key] ? data.read(owners[key],['iconLight']):null)}),
    [...warm.map(()=>1/3),...writes.flatMap(()=>[1/60,1/3])]);
  const frames=samples.slice(warm.length).filter((_,i)=>i%2===1);
  const checks={};
  for(const [i,key] of keys.entries()) {
    const records=frames.slice(5*i,5*i+5);
    const images=[...new Set(records.map(f=>f.image))];
    checks[key]=samples[warm.length-1].image===samples[warm.length-2].image && same(records.map(f=>f.lights[i]),[0,1,2,3,0]) &&
      same(records.map(f=>images.indexOf(f.image)),key==='Weapon'?[0,0,0,0,0]:[0,1,2,2,0]);
  }
  return {checks,frames,samples};
}

async function portraits() {
  const path=['List property'];
  let ids, initial;
  const frames=await capture('ListMain',[
    (data,root)=>{ids=data.read(root,path); initial=data.read(ids[0],['PFP']);
      data.run(w=>{w.set(root,['is_selected_index'],1);w.set(ids[0],['click_open'],true);});},
    ()=>{},
    data=>data.run(w=>w.set(ids[0],['PFP'],data.read(ids[1],['PFP']))),
    (data,root)=>data.run(w=>w.move(root,path,0,1)),
    data=>data.run(w=>w.set(ids[0],['PFP'],-1)),
    (data,root)=>data.run(w=>{w.set(ids[0],['PFP'],initial);w.move(root,path,1,0);}),
  ],(data,root)=>({order:data.read(root,path),portrait:data.read(ids[0],['PFP'])}),[1/60,.5,0,0,0,0]);
  const checks={portraitRebinding:frames[1].image!==frames[2].image && frames[3].order[1]===ids[0] &&
    frames[3].image!==frames[4].image && same(frames[1],frames[5])};
  return {checks,frames};
}

async function inventoryBindings() {
  let grid,item,icon,original,other,slot,second,slots,owner;
  const imagePath=['propertyOfItemImagen','itemImage'];
  const menu=['propertyOfMenuGrid','itemList'];
  const warm=Array.from({length:12},()=>()=>{});
  const frames=await capture('Inventory',[...warm,(data,root)=>{
    const rows=data.read(root,menu);
    grid=data.read(rows[1],['type-16']);
    item=data.read(grid,['itemList'])[0];
    const icons=data.read(rows[0],['type-28','iconList']);
    icon=icons[0];original=data.read(icon,['id']);other=data.read(icons[1],['id']);
    owner=data.read(root,['propertyOfEquipment']);slots=['weaponList'];
    [slot,second]=data.read(owner,slots);
  },data=>data.run(w=>w.set(item,imagePath,2)),
  data=>data.run(w=>w.set(item,imagePath,-1)),
  data=>data.run(w=>w.set(icon,['id'],other)),
  data=>data.run(w=>w.set(icon,['id'],original)),
  data=>data.run(w=>w.move(owner,slots,0,1)),()=>{},
  data=>data.run(w=>w.move(owner,slots,1,0)),()=>{}],
  data=>item?{asset:data.read(item,imagePath),ordinal:data.read(icon,['id']),
    order:data.read(owner,slots),y:[slot,second].map(id=>data.read(id,['numPositionY']))}:{},
  [...warm.map(()=>.1),0,0,0,0,0,0,0,0,0]);
  const [initial,image,clear,menuIcon,reset,,moved,,restored]=frames.slice(warm.length);
  return {checks:{imageSelection:image.asset===2 && image.image!==initial.image && same(clear,initial),
    menuSelection:original!==other && menuIcon.ordinal===other && menuIcon.image!==initial.image && same(reset,initial),
    geometryWriteback:moved.order[1]===slot && same(moved.y,[initial.y[1],initial.y[0]]) &&
      initial.y[0]!==initial.y[1] && same(restored,initial)},frames};
}

async function inventoryText() {
  const warm=Array.from({length:9},()=>()=>{});
  let grid,list,item,title,count,original;
  const frames=await capture('Inventory',[...warm,(data,root,doc)=>{
    const rows=data.read(root,['propertyOfMenuGrid','itemList']);
    grid=data.read(rows[1],['type-16']);
    list=data.read(grid,['itemList']);item=list[0];original=data.read(item,['itemName']);
    count=doc.bindings.find(b=>b.source.path.at(-1)==='itemList' && b.targetPath.includes('text') && b.converter);
    if (!count) throw Error('Missing bound count text');
  },[{kind:'pointer-move',point:[245,340],pointerId:1,consumed:false}],()=>{},()=>{},(data,root,doc)=>{
    title=doc.bindings.find(b=>b.source.path.at(-1)==='itemName' && b.targetPath.includes('template') &&
      data.read(b.source.instance,['visible']) && data.read(b.source.instance,['boundItem'])===item);
    if (!title) throw Error('Missing visible item detail owner');
  },data=>data.run(w=>w.set(item,['itemName'],'INSPECT')),
  data=>data.run(w=>w.set(item,['itemName'],original)),
  [{kind:'pointer-move',point:[10,10],pointerId:1,consumed:false}],
  data=>data.run(w=>w.remove(grid,['itemList'],0)),data=>data.run(w=>w.insert(grid,['itemList'],0,item))],
  data=>count?{count:data.readBinding(count.id),title:title?data.readBinding(title.id):null}:{},
  [...warm.map(()=>.1),0,.01,.90,.75,0,0,0,0,0,0]);
  const [initial,,,,shown,edit,undo,,removed,back]=frames.slice(warm.length);
  return {checks:{detailText:edit.title==='INSPECT' && edit.image!==shown.image && same(undo,shown),
    listCount:Number(initial.count)===list.length && Number(removed.count)===list.length-1 && back.count===initial.count},frames};
}

async function scopes(){
  let ids, original;
  const path = ['List property'];
  const text = ['case_ID'];
  const pointer = (kind,y)=>({kind:'pointer-'+kind,point:[200,y],button:0,pointerId:1,consumed:false});
  const click = y=>[pointer('move',y),pointer('down',y),pointer('up',y)];
  const police = await capture('ListMain',[
    (data,root,doc)=>{
      ids = doc.bindings.filter(b=>b.source.path[0]==='case_ID').map(b=>b.source.instance);
      original = data.read(ids[0],text);
    },
    data=>data.run(w=>w.set(ids[0],text,'--999')),
    data=>data.run(w=>w.set(ids[0],text,original)),
    ...candidate ? [
      (data,root)=>data.run(w=>w.remove(root,path,0)),
      (data,root)=>data.run(w=>w.insert(root,path,0,ids[0])),
      (data,root)=>data.run(w=>w.move(root,path,2,0)),
      (data,root)=>data.run(w=>w.move(root,path,0,2)),
      // Aim inside each row, below the fixed-height multiline description.
      click(367),click(399),[pointer('move',50)],
      (data,root)=>data.run(w=>{w.set(root,['is_selected_index'],0); w.remove(root,path,0);}),click(367),
    ] : [],
  ], (data,root)=>({values:ids.map(id=>data.read(id,text)),order:candidate?data.read(root,path):ids,
    ...candidate && {selected:data.read(root,['is_selected_index']),hover:ids.map(id=>data.read(id,['hover']))}}));
  const [a,b,c,d,e,f,g] = police;
  const checks = {
    independentRows:ids.length===8 && new Set(ids).size===8 && b.values[0]==='--999' && same(a.values.slice(1),b.values.slice(1)),
    ...candidate ? {textPixels:a.image!==b.image && same(a,c)} :
      {publicBindings:[a,b,c].every(row=>same(row.bound,row.values)) && same(a,c)},
  };
  let inventory;
  if (candidate) {
    checks.reinsert = same(a.order,ids) && same(d.order,ids.slice(1)) && a.image!==d.image && same(a,e);
    checks.move = same(f.order,[ids[2],ids[0],ids[1],...ids.slice(3)]) && f.image!==a.image && same(a,g);
    checks.clickWriteback = police[7].selected===1 && police[8].selected===2;
    checks.hoverToggle = police[7].hover[0] && !police[8].hover[0] && police[8].hover[1] && police[9].hover.every(v=>!v);
    checks.relocatedHit = police[10].selected===0 && police[11].selected===2 && police[11].hover[1] && !police[11].hover[0];
    const menu = ['propertyOfMenuGrid'], category = [...menu,'enumCategory'], list = [...menu,'itemList'];
    let grid, icons, items, initial;
    inventory = await capture('Inventory',[
      (data,root)=>{
        grid=data.read(root,menu);
        items=data.read(root,list);
        icons=data.read(data.read(items[0],['type-28']),['iconList']);
        initial=data.read(root,category);
      },
      (data,root)=>data.run(w=>{
        w.set(root,category,1);
        w.set(icons[0],['booleanProperty'],true);
        w.set(icons[0],['id'],2);
      }),
      data=>data.run(w=>{
        w.set(grid,['enumCategory'],initial);
        w.set(icons[0],['booleanProperty'],false);
        w.set(icons[0],['id'],0);
      }),
      (data,root)=>data.run(w=>w.remove(root,list,0)),
      (data,root)=>data.run(w=>w.insert(root,list,0,items[0])),
      (data,root)=>data.run(w=>w.set(root,category,1)),
      data=>data.run(w=>w.set(grid,['enumCategory'],initial)),
    ],(data,root)=>({order:data.read(root,list),parent:data.read(root,category),child:data.read(grid,['enumCategory']),
      highlights:[0,4].map(value=>data.read('category-'+value+'-selected-visual',['visible'])),
      rows:icons.map(id=>[data.read(id,['booleanProperty']),data.read(id,['id'])])}));
    const [before,changed,restored,hidden,shown]=inventory;
    checks.enumWriteback=initial!==1 && changed.parent===1 && changed.child===1 && restored.parent===initial && restored.child===initial;
    checks.scopedValues=same(changed.rows[0],[true,2]) && same(before.rows.slice(1),changed.rows.slice(1)) && same(restored,before) && before.image!==changed.image;
    checks.mixedSize=same(hidden.order,items.slice(1)) && hidden.image!==restored.image && same(shown,restored);
    checks.enumPixels=inventory[5].image!==before.image && same(inventory[5].rows,before.rows) && same(inventory[6],before);
    const rowEnum=await capture('Inventory',[
      ()=>{},
      data=>data.run(w=>w.set(icons[0],['id'],initial)),
      data=>data.run(w=>w.set(icons[0],['id'],0)),
    ],data=>({row:data.read(icons[0],['id']),parent:data.read(grid,['enumCategory']),
      highlights:[0,4].map(value=>data.read('category-'+value+'-selected-visual',['visible']))}));
    checks.liveRowEnum=same(rowEnum[0].highlights,[false,true]) && same(rowEnum[1].highlights,[true,true]) &&
      rowEnum[1].row===initial && rowEnum[1].parent===initial && rowEnum[1].image!==rowEnum[0].image && same(rowEnum[2],rowEnum[0]);
    inventory.push(...rowEnum);
    const pack=['propertyOfBackpackHealth'];
    const credit=['propertyOfTopData','credit','value'];
    const bags=[...pack,'backpackList'], medical=[...pack,'medicalList'];
    let bindings,lastBag,lastMedical;
    const counters=await capture('Inventory',[
      (data,root,doc)=>{
        bindings=doc.bindings.filter(b=>b.converter && b.targetPath.includes('text'));
        lastBag=data.read(root,bags).at(-1);
        lastMedical=data.read(root,medical).at(-1);
      },
      (data,root)=>data.run(w=>w.set(root,credit,12345)),
      (data,root)=>data.run(w=>w.set(root,credit,24500)),
      (data,root)=>data.run(w=>{w.remove(root,bags,15);w.remove(root,medical,3);}),
      (data,root)=>data.run(w=>{w.insert(root,bags,15,lastBag);w.insert(root,medical,3,lastMedical);}),
    ],(data,root)=>({values:Object.fromEntries(bindings.map(b=>[b.source.path.at(-1),data.readBinding(b.id)])),
      dimensions:['numWidth','numHeight'].map(key=>data.read(root,[key]))}));
    checks.displayDimensions=same(counters[0].dimensions,[1920,1080]);
    checks.creditText=counters[0].values.value==='24500' && counters[1].values.value==='12345' &&
      counters[0].image!==counters[1].image && same(counters[0],counters[2]);
    checks.listLengthText=counters[0].values.backpackList==='16' && counters[0].values.medicalList==='4' &&
      counters[3].values.backpackList==='15' && counters[3].values.medicalList==='3' &&
      counters[0].image!==counters[3].image && same(counters[0],counters[4]);
    checks.textRuns=counters[0].values.numActualBackpack==='0' && counters[0].values.nunActualMedical==='0';
    inventory.push(...counters);
    const at=(x,y)=>[{kind:'pointer-move',point:[x,y],pointerId:1,button:0,consumed:false}];
    const markers=['slot-large-0','slot-large-1'];
    let lamp;
    const scalar=await capture('Inventory',[
      (data,root,doc)=>{lamp=doc.instances.find(i=>i.model==='IconAmmo').id;},
      data=>data.run(w=>w.set(markers[0],['isAddOn'],false)),
      data=>data.run(w=>w.set(markers[0],['isAddOn'],true)),
      data=>data.run(w=>w.set(lamp,['iconLight'],1)),
      data=>data.run(w=>w.set(lamp,['iconLight'],2)),
      data=>data.run(w=>w.set(lamp,['iconLight'],0)),
      at(900,385),at(900,630),at(20,20),
    ],data=>({markers:markers.map(id=>data.read(id,['isAddOn'])),
      hover:markers.map(id=>data.read(id,['isHover'])),light:data.read(lamp,['iconLight'])}));
    checks.slotModelMarker=same(scalar[0].markers,[true,true]) && same(scalar[1].markers,[false,true]) &&
      scalar[0].image!==scalar[1].image && same(scalar[0],scalar[2]);
    checks.iconNumericPose=scalar[3].light===1 && scalar[4].light===2 &&
      new Set(scalar.slice(2,5).map(r=>r.image)).size===3 && same(scalar[2],scalar[5]);
    checks.slotHoverWrites=same(scalar[6].hover,[true,false]) && same(scalar[7].hover,[false,true]) && same(scalar[8].hover,[false,false]);
    inventory.push(...scalar);
    const pool=['propertyOfItemGrid','itemList'], glyph=['propertyOfCategoryIcon','enumProperty'];
    let first,second,base,other;
    const edited=await capture('Inventory',[
      ...Array.from({length:9},()=>()=>{}),
      (data,root)=>{[first,second]=data.read(root,pool);base=data.read(first,glyph);other=base===1?2:1;},
      (data,root)=>data.run(w=>w.move(root,pool,0,1)),
      data=>data.run(w=>w.set(first,glyph,other)),
      data=>data.run(w=>w.set(first,glyph,base)),
      (data,root)=>data.run(w=>w.move(root,pool,1,0)),
    ],(data,root)=>({order:data.read(root,pool).slice(0,2),glyph:first?data.read(first,glyph):null,
      sibling:second?data.read(second,glyph):null}));
    const [prev,moved,written,undo,back]=edited.slice(-5);
    checks.movedEnumGlyph=same(moved.order,[second,first]) && written.glyph===other && written.sibling===prev.sibling &&
      written.image!==moved.image && same(undo,moved) && same(back,prev);
    inventory.push(...edited.slice(-5));
  }
  return {checks,police,inventory};
}

try {
  const profiles={icons,portraits,inventoryBindings,inventoryText,scopes};
  output.textContent=JSON.stringify(await profiles[output.dataset.profile]());
  output.dataset.status='captured';
} catch(error) {
  output.textContent=String(error.stack??error);
  output.dataset.status='failed';
}
