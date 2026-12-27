import {captureSDK} from './sdk.js';

const result=document.querySelector('#result');
const pointer=(kind,x,y)=>({kind:'pointer-'+kind,point:[x,y],button:0,pointerId:1,consumed:false});
const wheel=(dy,x=250)=>({kind:'wheel',point:[x,250],value:[0,dy],consumed:false});
const press=(x,y)=>[pointer('down',x,y),pointer('up',x,y)];
async function capture(directory,inputs,areas,viewport) {
  const steps=inputs.map((input,i)=>({id:String(i),dt:i?1/12:0,input,viewport}));
  const observations = await captureSDK({directory,fidelityProbe:true,observeCollection:true,properties:[],linkedModel:false},
    steps,async (pixels,width,height)=>{
      const values=[];
      for (const [x,y,w,h] of areas) {
        const region=new Uint8Array(w*h*4);
        for (let row=0;row<h;row++) {
          const offset=((row+y)*width+x)*4;
          region.set(pixels.subarray(offset,offset+w*4),row*w*4);
        }
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',region));
        values.push({hash:Array.from(hash,v=>v.toString(16).padStart(2,'0')).join(''),visible:region.some((v,i)=>i%4===3&&v),
          brightGreen:region.reduce((n,v,i)=>n+(i%4===1 && v>180 ? 1 : 0),0)});
      }
      return values;
    });
  if (observations.errors.length || observations.leases || observations.cacheEntries)
    throw Error(JSON.stringify({errors:observations.errors,leases:observations.leases,cache:observations.cacheEntries}));
  return observations.observations.map(({image,hits})=>({image,hits}));
}
try {
  const inventory=await capture('Inventory',[
    [],press(36,57),...Array.from({length:7},()=>[]),[pointer('down',36,57)],[pointer('move',80,72)],
    [pointer('move',122,115)],[pointer('up',122,115)],press(122,115),press(36,57),
  ],[[29,50,12,12],[117,110,12,12],[139,110,12,12],[75,67,10,10]],[256,160]);
  const scroll=await capture('Artboard',[
    [],press(250,60),[wheel(110)],press(250,60),[wheel(600,550)],[wheel(1000)],[wheel(90)],
    [wheel(-999)],press(250,560),[wheel(47)],press(250,125),
  ],[[0,40,500,500],[0,540,500,40]],[500,580]);
  const hash=(frames,i,j=0)=>frames[i].image[j].hash;
  const checks={
    gridAppears:hash(inventory,6)!==hash(inventory,8) && inventory[8].image[0].visible,
    initiallyHidden:!inventory[1].hits.includes('pool-item-0-hit'),
    moving:hash(inventory,8,3)!==hash(inventory,10,3),
    equipped:hash(inventory,8,1)!==hash(inventory,12,1),
    adjacentSlotStable:hash(inventory,8,2)===hash(inventory,12,2),
    sourceHit:inventory[9].hits.includes('pool-item-0-hit'),
    equippedHit:inventory[13].hits.includes('pool-item-0-hit'),
    oldPositionReleased:!inventory[14].hits.includes('pool-item-0-hit'),
    // All row paints are identical. One complete pitch moves hit ownership but repeats the pixels.
    fullPitchRepeated:hash(scroll,0)===hash(scroll,2),
    wheelChanged:hash(scroll,0)!==hash(scroll,9),
    partialRowHit:scroll[10].hits[0]===scroll[3].hits[0],
    rowHitMoved:scroll[1].hits.length===1 && scroll[3].hits.length===1 && scroll[1].hits[0]!==scroll[3].hits[0],
    outsideWheelIgnored:hash(scroll,3)===hash(scroll,4),
    lowerBound:hash(scroll,5)===hash(scroll,6) && hash(scroll,5)!==hash(scroll,2),
    restored:hash(scroll,7)===hash(scroll,0),
    clip:scroll.every(frame=>!frame.image[1].visible),
    outsideHitIgnored:!scroll[8].hits.length,
  };
  const momentum={};
  for (const dir of ['Artboard',...(result.hasAttribute('data-horizontal')?['Horizontal']:[])]) {
    const drag=(kind,v)=>dir==='Horizontal'?pointer(kind,v,250):pointer(kind,250,v);
    const frames=await capture(dir,[[],[drag('down',300)],[drag('move',235)],[drag('cancel',235)],
      [drag('down',300)],[drag('move',235)],[drag('up',235)],[],[],[],[],[],[],[]],
      [[0,40,500,500],[0,540,500,40]],[500,580]);
    momentum[dir]=frames.map(frame=>frame.image[0].hash);
    checks[dir+'Cancel']=hash(frames,2)!==hash(frames,0) && hash(frames,3)===hash(frames,0);
    checks[dir+'Inertia']=hash(frames,6)!==hash(frames,7) && hash(frames,12)===hash(frames,13);
    checks[dir+'Clip']=frames.every(frame=>!frame.image[1].visible);
  }
  // Quick Use's 32nd item has the authored X4 size. Scroll it into view
  // and exercise the actual routed player, without rewriting the pool.
  const actions=Array.from({length:9},()=>[]);
  actions.push([pointer('move',35,56)],[],[],[{...wheel(315,36),point:[36,70]}]);

  function drop(x,y,u,v,end='up') {
    actions.push([pointer('down',x,y)],[pointer('move',u,v)],[pointer(end,u,v)]);
  }
  drop(77,112,187,54);
  drop(194,61,229,54);
  drop(194,61,215,82,'cancel');
  drop(35,112,215,82);
  drop(194,61,215,82);
  const pool=await captureSDK({directory:'Inventory',properties:[],fidelityProbe:true,observeInventory(data,root) {
    const cells=Array.from({length:16},(_,i)=>data.read('slot-storage-'+i,['vmPropertyList'])[0]??null);
    return {cells,used:data.read(root,['propertyOfBackpackHealth','numActualBackpack']),
      position:data.read('pool-item-135-visual',['position']),
      alpha:data.read('item-info-7-visual',['reveal'])};
  }},actions.map((input,i)=>({id:String(i),input,viewport:[256,160],dt:i===9?.81:i?1/12:0,
    ...(i===8 && {edit:(data,root)=>data.run(w=>w.set(root,['propertyOfMenuGrid','enumCategory'],7))})})),
    async pixels=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels))).join('.'));
  if(pool.errors.length || pool.leases || pool.cacheEntries || pool.error)throw Error(JSON.stringify(pool.errors));
  const states=pool.observations.map(o=>o.inventory);
  const cells=i=>states[i].cells.map(id=>id?.slice(10)??'-').join(',');
  checks.detailFade=states[9].alpha>0 && states[9].alpha<states[10].alpha && states[10].alpha<states[11].alpha &&
    pool.observations[9].image!==pool.observations[10].image && states[12].alpha===0;
  checks.multiCell=cells(15)==='135,135,-,-,135,135,-,-,-,-,-,-,-,-,-,-';
  checks.usedSlots=states.every(row=>row.used===row.cells.filter(Boolean).length);
  // Scroll Quick Use halfway through its first row. The cut-off part must
  // neither paint over the STASH header nor receive the click above the clip.
  const clipped=await capture('Inventory',[
    ...Array.from({length:9},()=>[]),press(84,374),[],[wheel(50,130)],press(130,144),press(130,162),
  ],[[112,133,38,16],[112,152,38,22]],[960,540]);
  checks.categoryHit=clipped[9].hits.includes('category-7-hit');
  checks.gridClip=hash(clipped,10)===hash(clipped,11) && hash(clipped,10,1)!==hash(clipped,11,1);
  checks.gridHitClip=!clipped[12].hits.some(id=>id.startsWith('pool-item-')) &&
    clipped[13].hits.includes('pool-item-104-hit');
  // At half scale the first item icon fits in x=109..117, y=193..201.
  // Move its center to the viewport boundary at y=150, then out and back.
  const categories=[4,2,1,5,3,8,7,6];
  const icons=await capture('Inventory',[
    ...Array.from({length:9},()=>[]),...categories.map((_,i)=>press(84,181+30.5*i)),
    // Quick Use spans more than one viewport, so the scroll range is nonzero.
    press(84,374),[wheel(95,130)],[wheel(12,130)],[wheel(-107,130)],
  ],[[109,193,9,9],[108,204,15,3],[109,146,9,4],[109,150,9,4]],[960,540]);
  const iconRows=icons.slice(9,9+categories.length);
  checks.categoryPoses=iconRows.every((row,i)=>row.hits.includes('category-'+categories[i]+'-hit') &&
    row.image[0].brightGreen>0 && row.image[1].brightGreen===0) &&
    new Set(iconRows.map(row=>row.image[0].hash)).size===categories.length;
  const [before,partial,hidden,returned]=icons.slice(-4);
  checks.itemIconClip=before.image[0].brightGreen>0 && before.image[2].hash===partial.image[2].hash &&
    partial.image[3].brightGreen>0 && hidden.image[3].brightGreen===0 &&
    hidden.image[2].hash===before.image[2].hash && returned.image[0].hash===before.image[0].hash;
  checks.invalidAndCancel=[18,21].every(i=>cells(i)===cells(15) && String(states[i].position)===String(states[15].position));
  checks.swap=cells(24).split(',')[10]==='132' && cells(27)==='132,-,-,-,-,-,-,-,-,-,135,135,-,-,135,135';
  const comparison=globalThis.rive && await (await import('./compare-live-delivery.mjs')).compareLiveDelivery();
  result.textContent=JSON.stringify({checks,inventory,scroll,momentum,states,clipped,icons,comparison});
  result.dataset.status='captured';
} catch(error) {
  result.textContent=String(error.stack??error);
  result.dataset.status='failed';
}
