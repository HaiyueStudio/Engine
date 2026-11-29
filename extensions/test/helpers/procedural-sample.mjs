// Reproducible source-neutral WASM example: time changes the first red channel.
export function proceduralSample({maxPages=1,unsafeImport=false}={}){
 const leb=n=>{const bytes=[];do{const b=n&127;n>>>=7;bytes.push(b|(n?128:0));}while(n);return bytes;};
 const utf=s=>[...leb(s.length),...new TextEncoder().encode(s)],section=(id,body)=>[id,...leb(body.length),...body];
 const types=section(1,[2,0x60,0,1,0x7f,0x60,1,0x7c,0]);
 const imports=unsafeImport?section(2,[1,...utf('evil'),...utf('fetch'),0,0]):[];
 const functions=section(3,[4,0,0,0,1]),memory=section(5,[1,1,1,...leb(maxPages)]),shift=unsafeImport?1:0;
 const exports=section(7,[5,...utf('memory'),2,0,...utf('parameters'),0,shift,...utf('output'),0,shift+1,...utf('dimensions'),0,shift+2,...utf('render'),0,shift+3]);
 const body=ops=>[...leb(ops.length+1),0,...ops],getter=n=>body([0x41,...leb(n),0x0b]);
 const ten=new Uint8Array(8);new DataView(ten.buffer).setFloat64(0,10,true);
 const code=section(10,[4,...getter(0),...getter(1024),...getter(2|(2<<16)),...body([0x41,...leb(1024),0x20,0,0x44,...ten,0xa2,0xab,0x3a,0,0,0x0b])]);
 const pixels=[0,80,200,255,40,80,200,255,80,80,200,255,120,80,200,255],data=section(11,[1,0,0x41,...leb(1024),0x0b,...leb(pixels.length),...pixels]);
 return new Uint8Array([0,97,115,109,1,0,0,0,...types,...imports,...functions,...memory,...exports,...code,...data]);
}
export function proceduralDocument(){return {format:'haiyue-animation',version:'1.0',canvas:{width:2,height:2,coordinateSystem:'screen-y-down'},duration:1,frameRate:30,extensionsUsed:['org.haiyue.procedural-raster@1'],extensionsRequired:['org.haiyue.procedural-raster@1'],nodes:[{id:'raster',components:[{type:'org.haiyue.procedural-raster@1',abi:'wasm32-rgba-v1',module:Buffer.from(proceduralSample()).toString('base64'),size:[2,2],position:[1,1],parameters:[],frameRate:30}]}]};}
