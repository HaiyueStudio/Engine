// Rive ManifestSections and the RSTB v4 whole-module container use different integer encodings.
const utf8 = new TextDecoder('utf-8', {fatal:true});
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    this.at = 0;
  }
  get remaining() { return this.bytes.length - this.at; }
  take(n) {
    if (!Number.isSafeInteger(n) || n < 0 || n > this.remaining) throw RangeError('Truncated Rive asset');
    const start=this.at;
    this.at+=n;
    return this.bytes.subarray(start,this.at);
  }
  uint(n) {
    const start=this.at;
    this.take(n);
    return n===1 ? this.view.getUint8(start) : n===2 ? this.view.getUint16(start,true) : this.view.getUint32(start,true);
  }
  varuint() {
    let result=0;
    for(let i=0;i<8;i++) {
      const b=this.uint(1);
      result+=(b&127)*2**(7*i);
      if(!Number.isSafeInteger(result)) break;
      if(!(b&128)) return result;
    }
    throw RangeError('Manifest integer exceeds supported precision');
  }
}
export function decodeRiveManifest(bytes) {
  const file=new Reader(bytes), names=new Map(), paths=new Map();
  let watermark;
  while(file.remaining) {
    const type=file.varuint(), section=new Reader(file.take(file.varuint()));
    if(type===2) {
      if(section.varuint()===1) {
        const flags=section.varuint(), artboard=section.varuint();
        if(artboard>0xffffffff) throw RangeError('Invalid watermark artboard');
        watermark={enabled:!!(flags%2),artboard};
      }
      continue;
    }
    if(type!==0 && type!==1) continue;
    const count=section.varuint();
    if(count>65536 || count*2>section.remaining) throw RangeError('Manifest entry count exceeds budget');
    for(let i=0;i<count;i++) {
      const id=section.varuint(), size=section.varuint();
      if(type===0) names.set(id,utf8.decode(section.take(size)));
      else {
        if(size>65536 || size>section.remaining) throw RangeError('Invalid manifest path size');
        const path=[];
        for(let j=0;j<size;j++) path.push(section.varuint());
        paths.set(id,path);
      }
      if(names.size+paths.size>65536) throw RangeError('Manifest entry count exceeds budget');
    }
    if(section.remaining) throw Error('Unexpected trailing bytes in manifest section');
  }
  return {names,paths,watermark};
}

export function decodeRiveWgsl(bytes) {
  const file=new Reader(bytes);
  if(file.uint(1)&128) file.take(64);
  if(file.uint(4)!==0x52535442 || file.uint(2)!==4) throw Error('Expected RSTB version 4');
  const variants=file.uint(1), sections=file.uint(1), offsets=new Map(), pairs=[];
  for(let i=0;i<variants;i++) offsets.set(file.uint(1),[file.uint(4),file.uint(4)]);
  for(let i=0;i<sections;i++) {
    const tag=file.uint(1), payload=new Reader(file.take(file.uint(2)));
    if(tag!==1 || !payload.remaining) continue;
    const count=payload.uint(1);
    if(count*4>payload.remaining) throw RangeError('Truncated texture-sampler pairs');
    for(let j=0;j<count;j++) pairs.push({textureGroup:payload.uint(1),textureBinding:payload.uint(1),
      samplerGroup:payload.uint(1),samplerBinding:payload.uint(1)});
  }
  for(const [start,size] of offsets.values()) if(start+size>file.remaining) throw RangeError('Invalid shader variant offset');
  const wgsl=offsets.get(0);
  if(!wgsl) throw Error('Rive shader has no WGSL variant');
  const begin=file.at+wgsl[0], module=new Reader(bytes.subarray(begin,begin+wgsl[1]));
  const count=module.uint(1), entries=[], stages=['vertex','fragment','compute'];
  for(let i=0;i<count;i++) {
    const stage=stages[module.uint(1)];
    if(!stage) throw Error('Invalid WGSL stage');
    entries.push({stage,logical:utf8.decode(module.take(module.uint(2))),physical:utf8.decode(module.take(module.uint(2)))});
  }
  const code=utf8.decode(module.take(module.uint(4)));
  if(!entries.length || !code) throw Error('Empty WGSL module');
  return {code,entries,pairs};
}
