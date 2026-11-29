/** Independent checks of rendered pixels, including the transparent area and the gap outside a focused button. */
export function validateButtonTreePixels(image,{geometry,phase}){
  const errors=[],{width,height,data}=image;
  if(width!==640||height!==360||!geometry)return['Missing 640×360 native screenshot or geometry'];
  const pixel=(x,y)=>Array.from(data.subarray((Math.floor(y)*width+Math.floor(x))*4,(Math.floor(y)*width+Math.floor(x))*4+3));
  const distance=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i]))),background=[246,248,251],stripe=[220,238,255];
  const marker=row=>{
    const base=row.x+8,cy=row.y+row.height/2,xs=[];
    for(let x=Math.floor(base-4);x<base+15;x++)if(distance(pixel(x,cy-.5),[255,255,255])>100)xs.push(x-base);
    return xs;
  };
  const closed=marker(geometry.closed),open=marker(geometry.open);
  if(closed.length<8||JSON.stringify(closed)!==JSON.stringify(open))errors.push('Tree plus/minus horizontal extents differ');
  const r=geometry.button,ring=pixel(r.x-3,r.y+r.height/2);
  if(phase==='pointer'&&distance(ring,background)>4)errors.push('Pointer focus painted an extra outer border');
  if(phase==='keyboard'&&(ring[0]<150||ring[1]>100||ring[2]<140))errors.push('Keyboard focus ring is missing');
  const integrals=[];
  for(const [index,rect]of geometry.outlines.entries()){
    if(distance(pixel(rect.x+rect.width/2,rect.y+rect.height/2),stripe)>3)errors.push('Outline center is not transparent: '+index);
    const samples=[];for(const side of ['top','bottom','left','right']){
      const strengths=[],totals=[];
      for(let step=0;step<8;step++){
        const along=.35+.3*step/7,values=[];
        for(let offset=-3;offset<=5;offset++){
          const horizontal=side==='top'||side==='bottom',x=horizontal?rect.x+rect.width*along:rect.x+(side==='left'?0:rect.width)+offset,y=horizontal?rect.y+(side==='top'?0:rect.height)+offset:rect.y+rect.height*along;
          const color=pixel(x,y);if(color[0]<stripe[0]-3)errors.push('Transparent border has a dark color fringe: '+index+'/'+side);
          values.push(distance(color,stripe)/230);
        }
        strengths.push(Math.max(...values));totals.push(values.reduce((a,b)=>a+b,0));
      }
      if(Math.min(...strengths)<.35||Math.max(...strengths)-Math.min(...strengths)>.15)errors.push('Outline edge is faint or discontinuous: '+index+'/'+side);
      samples.push(totals.reduce((a,b)=>a+b,0)/totals.length);
    }
    integrals.push(samples.reduce((a,b)=>a+b,0)/samples.length);
  }
  if(integrals[1]<integrals[0]*1.6)errors.push('Caller 2.5px outline width was not preserved');
  return errors;
}
