import {openLiveTexture} from './kit/delivery.mjs';
import {loadReferenceFile,waitForReferenceImages} from './kit/scripts/p0/load-file.mjs';

const out=document.querySelector('#result');
const size=256;
async function check(runtime,device,bytes,row) {
  const canvas=document.createElement('canvas'),copy=document.createElement('canvas');
  canvas.width=canvas.height=copy.width=copy.height=size;
  const ctx=copy.getContext('2d',{willReadFrequently:true});
  const images = [];
  const loader=new runtime.CustomFileAssetLoader({loadContents(asset,contents){
    if (asset.isImage && contents.length) images.push({asset, bytes:Uint8Array.from(contents)});
    return false;
  }});
  let file,board,machine,vm,renderer,session,buffer;
  try {
    file=await loadReferenceFile(runtime,bytes,loader);
    board=file.artboardByIndex(0);
    row.artboard=board.name;
    const def=board.stateMachineByIndex(0);
    row.machine=def.name;
    machine=new runtime.StateMachineInstance(def,board);
    if(file.viewModelCount()) vm=file.defaultArtboardViewModel(board)?.defaultInstance();
    if(vm) machine.bindViewModelInstance(vm);
    machine.advanceAndApply(0);
    renderer=runtime.makeRenderer(canvas,true);
    session=await openLiveTexture(runtime,device,bytes,size,size,{});
    buffer=device.createBuffer({size:size*size*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const signatures=new Set();
    let replacement, initialHash;
    if (row.replaceImage) {
      if (images.length !== 2) throw Error('Expected two independently addressable file images');
      const swatch = document.createElement('canvas');
      const ctx = swatch.getContext('2d');
      const original = await createImageBitmap(new Blob([images[0].bytes]));
      swatch.width = original.width; swatch.height = original.height;
      original.close();
      ctx.fillStyle = '#ed36a5'; ctx.fillRect(0,0,swatch.width,swatch.height);
      const png = await new Promise(resolve => swatch.toBlob(resolve,'image/png'));
      replacement = new Uint8Array(await png.arrayBuffer());
      row.replacements = [];
    }
    for(let i=0;i<12;i++) {
      const dt=i && !row.replaceImage ? 1/12 : 0;
      if (replacement && i >= 1 && i <= 4) {
        const {asset,bytes:original} = images[0], payload = i === 4 ? original : replacement;
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',payload)),
          v => v.toString(16).padStart(2,'0')).join('');
        const expected = ['applied','missing','integrity-failure','applied'][i-1];
        const outcome = await session.replaceImage(i===2 ? 'missing image' : asset.name,payload,i===3?'0'.repeat(64):digest);
        if (outcome !== expected) throw Error('Unexpected live replacement outcome ' + outcome);
        if (expected === 'applied') {
          const previouslyLoaded = new Set(runtime.images?.values() ?? []);
          const image = await new Promise(resolve=>runtime.decodeImage(payload,resolve));
          try {await waitForReferenceImages(runtime,previouslyLoaded); asset.setRenderImage(image);}
          finally {image.unref();}
        }
        row.replacements.push(outcome);
      }
      machine.advanceAndApply(dt);
      renderer.clear();
      renderer.save();
      renderer.align(runtime.Fit.contain,runtime.Alignment.center,{minX:0,minY:0,maxX:size,maxY:size},board.bounds);
      board.draw(renderer);
      renderer.restore();
      renderer.flush();
      runtime.resolveAnimationFrame();
      ctx.clearRect(0,0,size,size);
      ctx.drawImage(canvas,0,0);
      const rgba=ctx.getImageData(0,0,size,size).data;
      session.advance(dt);
      const encoder=device.createCommandEncoder();
      encoder.copyTextureToBuffer({texture:session.texture},{buffer,bytesPerRow:size*4},[size,size]);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      try {
        const pixels=new Uint8Array(buffer.getMappedRange());
        let visible=false;
        for(let j=0;j<pixels.length;j+=4){
          if(rgba[j+3]) visible=true;
          if(pixels[j]!==rgba[j]||pixels[j+1]!==rgba[j+1]||pixels[j+2]!==rgba[j+2]||pixels[j+3]!==rgba[j+3]){
            row.different++;
            row.first??={frame:i,x:j/4%size,y:Math.floor(j/4/size),rgba:[...rgba.slice(j,j+4)],gpu:[...pixels.slice(j,j+4)]};
          }
        }
        if (visible) row.visible++;
        row.frames++;
      } finally {buffer.unmap();}
      const signature = [...new Uint8Array(await crypto.subtle.digest('SHA-256',rgba))].join(',');
      if (row.replaceImage) {
        if (!i) initialHash = signature;
        else if ((i <= 3) === (signature === initialHash)) throw Error('Unexpected visible replacement state at frame '+i);
        if ((i===2 || i===3) && !signatures.has(signature)) throw Error('Rejected replacement changed the image');
      }
      signatures.add(signature);
    }
    row.distinct=signatures.size;
  } finally {
    session?.dispose();buffer?.destroy();machine?.delete();vm?.unref();renderer?.delete();board?.delete();file?.unref();loader.delete();
  }
}
try {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const runtime=await rive.RuntimeLoader.awaitInstance();
  const device=await (await navigator.gpu.requestAdapter()).requestDevice();
  const cases=await (await fetch('inputs.json')).json();
  const errors=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  try {
    for(const [i,row] of cases.entries()){
      Object.assign(row,{frames:0,visible:0,different:0});
      const bytes=new Uint8Array(await (await fetch(i+'.riv')).arrayBuffer());
      try {await check(runtime,device,bytes,row);}
      catch(error){row.error=String(error.stack??error);}
    }
    if(errors.length) throw Error(errors.join(', '));
  } finally {device.destroy();}
  out.textContent=JSON.stringify({size,cases});out.dataset.status='captured';
} catch(error){out.textContent=String(error.stack??error);out.dataset.status='failed';}
