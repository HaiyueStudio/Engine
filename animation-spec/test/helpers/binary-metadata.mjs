export function compactMetadata(buffer){const h=new DataView(buffer);return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,h.getUint32(8,true),h.getUint32(12,true))))[0];}
export function rewriteCompactMetadata(buffer,update){
 const h=new DataView(buffer),envelope=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,h.getUint32(8,true),h.getUint32(12,true))));update(envelope[0]);
 const metadata=new TextEncoder().encode(JSON.stringify(envelope)),fo=Math.ceil((48+metadata.length)/4)*4,fc=h.getUint32(20,true),bo=fo+fc*4,bl=h.getUint32(28,true),out=new ArrayBuffer(bo+bl),v=new DataView(out);
 new Uint8Array(out,0,48).set(new Uint8Array(buffer,0,48));v.setUint32(12,metadata.length,true);v.setUint32(16,fo,true);v.setUint32(24,bo,true);v.setUint32(32,out.byteLength,true);
 new Uint8Array(out,48,metadata.length).set(metadata);new Uint8Array(out,fo,fc*4).set(new Uint8Array(buffer,h.getUint32(16,true),fc*4));new Uint8Array(out,bo,bl).set(new Uint8Array(buffer,h.getUint32(24,true),bl));return out;
}
