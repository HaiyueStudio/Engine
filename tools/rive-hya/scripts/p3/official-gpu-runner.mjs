// Test-only bridge to the unmodified upstream browser scripting runner. It
// implements the native heap/call seam, not the script's animation or shader.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {importFrozenRiv,RIVE_READER_REGISTRY} from '../../dist/import/index.js';
import {sha256} from '../conversion.mjs';

export async function buildReference(repo,out) {
  const revision=RIVE_READER_REGISTRY.publicCommit;
  const read=file=>execFileSync('git',['-c','safe.directory='+repo.replaceAll('\\','/'),'-C',repo,'show',revision+':'+file],{windowsHide:true});
  const hashes={},dir=join(out,'official');
  mkdirSync(dir);
  for(const id of ['script_runner','module_imports','lane_imports','shared_lane','shared_layout','parallel','lane']) {
    const file='rive_'+id+'.mjs',source=read('src/wasm/web/'+file);
    hashes[file]=sha256(source);
    writeFileSync(join(dir,file),source);
  }
  const {installRiveScripting}=await import(pathToFileURL(join(dir,'rive_script_runner.mjs')));
  const abi=read('src/wasm/web/rive_module_imports.mjs').toString();
  const ops=new Map(Array.from(abi.matchAll(/(rive_\w+): want\([\s\S]*?\}\)\(hostCall\((\d+)\)\)/g),m=>[+m[2],m[1]]));
  // Fixed source provenance only. This host must never run arbitrary user bytes.
  const fixtures=new Map();
  for(const [name,path] of Object.entries({
    grid:'tests/web_scripting/stress/gpu_canvas.riv',texture:'tests/web_scripting/fixture/lane_shaded.riv',
    nested:'tests/web_scripting/fixture/lane_shader.riv',raw:'tests/web_scripting/fixture/raw_shader.riv',
    signed:'tests/unit_tests/assets/animascript_shader_signed.riv',
  })) {
    const bytes=read(path);
    hashes[path]=sha256(bytes);
    fixtures.set(name,{bytes,parsed:await importFrozenRiv(bytes)});
  }
  assert.deepEqual(Buffer.from(fixtures.get('nested').parsed.assets[0].bytes),fixtures.get('texture').bytes);
  return {revision,hashes,fixtures,open:name=>open(installRiveScripting,ops,fixtures.get(name).parsed)};
}

async function open(install,ops,parsed) {
  const runner=install({}),heap=new Uint8Array(4<<20),numbers=new Float64Array(heap.buffer);
  const get=name=>parsed.assets.find(a=>parsed.report.objects.some(o=>o.neutralObjectId===a.objectId&&o.sourceName===name))?.bytes;
  const shader=get('ShaderAsset')?.slice(1),picture=get('ImageAsset'),child=get('BlobAsset');
  const strings=[],buffers=new Map(),groups=new Map(),names=new Map(),handles=new Map();
  let top=65536,next=100,view,canvas,rendererImage,vertex,group,pipeline,frame,pass;
  const alloc=n=>{const p=top;top+=Math.ceil(n/8)*8;assert(top<=heap.length);return p;};
  const words=(p,n)=>new Uint32Array(heap.buffer,p,n);
  const utf8=p=>Buffer.from(heap.subarray(p,heap.indexOf(0,p))).toString();
  function writeUtf8(s,p,n) {
    const b=Buffer.from(s).subarray(0,n-1);
    heap.set(b,p);heap[p+b.length]=0;
  }
  const text=(p,n)=>Buffer.from(heap.subarray(p,p+n)).toString('utf16le');
  function mint(type) {handles.set(++next,type);return next;}
  function dispatch(op,a,b,c,d,e,f,g) {
    switch(op) {
      case 'rive_rt_log':strings.push(text(b,c));break;
      case 'rive_rt_debug_enter':case 'rive_rt_debug_line':case 'rive_rt_debug_leave':
      case 'rive_rt_mark_needs_update':break;
      case 'rive_gpu_canvas_new':canvas=[a,b];return mint(op);
      case 'rive_gpu_canvas_color_view':assert.equal(c,4);words(b,c).set([...canvas,1,1]);return view=mint(op);
      case 'rive_gpu_canvas_image':return rendererImage=mint(op);
      case 'rive_gpu_shader_target':return 0;
      case 'rive_gpu_shader_asset_bytes':
        if(!shader)return 0;
        if(e>=shader.length)heap.set(shader,d);
        return shader.length;
      case 'rive_gpu_shader_asset_id':return 0;
      case 'rive_gpu_shader_module_from_rstb':assert.equal(b,0);return 0;
      case 'rive_gpu_shader_module_from_asset':assert(shader);return mint(op);
      case 'rive_gpu_pipeline_new':pipeline=mint(op);return pipeline;
      case 'rive_gpu_bind_group_layout_from_entries':case 'rive_gpu_sampler_new':
      case 'rive_gpu_image_view':case 'rive_image_from_asset':return mint(op);
      case 'rive_image_width':case 'rive_image_height':return picture?new DataView(picture.buffer,picture.byteOffset).getUint32(op.endsWith('width')?16:20):0;
      case 'rive_gpu_buffer_new': {
        const id=mint(op);
        assert(b>0&&b<=1<<20);
        buffers.set(id,new Uint8Array(b));return id;
      }
      case 'rive_gpu_buffer_update':buffers.get(a).set(heap.subarray(c,c+d),b);break;
      case 'rive_gpu_bind_group_new': {
        const id=mint(op);
        if(c) {
          assert.equal(c,16);assert.equal(words(b,4)[0],0);
          groups.set(id,words(b,4)[1]);
        } else {
          assert.deepEqual([e,g,words(d,2)[0],words(f,2)[0]],[8,8,0,1]);
          groups.set(id,'image');
        }
        return id;
      }
      case 'rive_gpu_pass_begin':
        assert(!pass&&d===32&&words(c,1)[0]===view);
        pass={clear:[...new Float32Array(heap.buffer,c+16,4)],draws:[]};
        return mint(op);
      case 'rive_gpu_pass_set_pipeline':assert.equal(b,pipeline);break;
      case 'rive_gpu_pass_set_vertex_buffer':assert.equal(b,0);vertex=c;break;
      case 'rive_gpu_pass_set_bind_group':assert.equal(b,0);group=groups.get(c);break;
      case 'rive_gpu_pass_draw':
        assert.deepEqual([c,e],[1,0]);
        pass.draws.push({count:b,first:d,...(group!=='image'&&{uniform:[...new Float32Array(buffers.get(group).buffer)]})});
        break;
      case 'rive_gpu_pass_finish':
        frame.pass=pass;
        if(vertex) frame.vertices=Buffer.from(buffers.get(vertex));
        pass=undefined;break;
      case 'rive_renderer_draw_image':
        assert.equal(b,rendererImage);assert.deepEqual([c,d,e],[9,3,1]);frame.image=true;break;
      case 'rive_blob_asset_bytes':return child.length;
      case 'rive_blob_asset_read':heap.set(child.subarray(d,d+f),e);return f;
      case 'rive_file_decode_apart':
        assert.deepEqual(heap.slice(a,a+b),child);
        words(e,1)[0]=0;return mint(op);
      case 'rive_file_loaded':case 'rive_file_isolation':return 0; // synchronous host fallback
      case 'rive_file_artboard':return mint(op);
      case 'rive_artboard_advance':frame.childDelta=b;return 1;
      case 'rive_artboard_draw':frame.childDraw=true;break;
      default:
        if(!op?.endsWith('_release'))throw Error('Unimplemented reference call '+op);
        handles.delete(a);
    }
    return 0;
  }
  runner.attach({hostCall:id=>(_vm,...args)=>dispatch(ops.get(id),...args),heapU8:()=>heap,heapF64:()=>numbers,
    stackSave:()=>top,stackRestore:p=>top=p,stackAlloc:alloc,malloc:alloc,free(){},utf8,writeUtf8,
    exports:{_rive_web_vm_module_export(){},_rive_web_vm_start_refusal:()=>0,_rive_web_vm_start_fuel:()=>0,_rive_web_vm_booting(){}}});
  function call(name,...args) {
    if(!names.has(name)){
      const addr=4096+128*names.size;
      assert(addr<30000);names.set(name,addr);writeUtf8(name,addr,128);
    }
    numbers.set(args,0);
    const status=runner.call(1,names.get(name),args.length,0,256,512,3000);
    if(status)throw Error(name+' '+status+' '+utf8(512));
    return numbers[32];
  }
  try {
    runner.register(1,get('ScriptModuleAsset').slice(1));
    await runner.prepare();
    assert.equal(runner.start(1),null);
    const L=call('host_newstate');
    for(const step of ['install_require','install_rive_math','install_rive_renderer','install_rive_data','install_rive_gpu','register_embedded','seal_env'])
      call('host_'+step,L);
    const entry=Buffer.from(parsed.report.scriptModuleReferences[0].entry+'\0','utf16le');
    heap.set(entry,32000);
    const p=call('malloc',entry.length);
    assert(runner.write(1,p,32000,entry.length));
    assert.equal(call('host_require',L,p),0);call('free',p);
    const generator=call('host_ref',L);call('host_settop',L,0);
    const self=call('host_obj_instantiate',L,generator,10),context=call('host_obj_context',L);
    assert(self&&context);
    assert.equal(call('host_obj_user_init',L,self,context),1);
    return {canvas,strings,advance(delta){
      frame={};
      call('host_obj_advance',L,self,Math.fround(delta));
      call('host_obj_update',L,self);
      call('host_obj_draw',L,self,99);
      return frame;
    },close(){runner.release(1);}};
  }catch(error){runner.release(1);throw error;}
}
