/** Screenshot assertions use fixed semantic regions, never stored platform/font baselines. */
export function validateGuiMotionPixels(captures){
 const failures=[];
 const check=(ok,message)=>{if(!ok)failures.push(message);};
 const pixel=(image,x,y)=>{x=Math.floor(x*image.width/640);y=Math.floor(y*image.height/480);return [...image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+3)];};
 const distance=(a,b)=>Math.max(...a.map((value,i)=>Math.abs(value-b[i])));
 for(const id of ['tree-expand','tree-collapse']){
  const {image,state}=captures[id],band=state.tree.band;
  check(band.height>4&&band.height<56,id+' has a genuinely intermediate subtree');
  const selected=pixel(image,band.x+band.width-25,band.y+2);
  const outside=pixel(image,band.x+band.width-25,band.y+band.height+3);
  check(selected[0]>selected[1]+6&&selected[0]>selected[2]+6,id+' renders the selected child');
  check(distance(outside,[255,255,255])<6,id+' clips the selected child at the moving sibling');
 }
 const green=color=>color[1]>140&&color[0]<30&&color[2]<90;
 for(const [id,expected]of [['select-hover',true],['select-disabled',false],['select-leave',false]]){
  const {image,state}=captures[id],p=state.select.popup;
  const y=p.y+state.select.itemHeight*(id==='select-disabled'?2.5:1.5);
  check(green(pixel(image,p.x+p.width-28,y))===expected,id+' paints the configured enabled-item hover only');
 }
 const wheel=captures['wheel-settled'];
 check(distance(pixel(wheel.image,230,290),[170,68,221])<7,'wheel scrolling repaints the visible content to Row 3');
 const full=captures['modal-full'],message=full.state.modal.message;
 const panel={x:message.x+message.width-10,y:message.y+message.height-3};
 const fullBackground=pixel(full.image,panel.x,panel.y),glyphs=[];
 for(let y=message.y;y<message.y+Math.min(message.height,30);y++)for(let x=message.x;x<message.x+Math.min(message.width,170);x++){
  const color=pixel(full.image,x,y);if(fullBackground[0]-color[0]>90)glyphs.push({x,y,color});
 }
 check(glyphs.length>20,'full modal contains the secondary-font text');
 for(const id of ['modal-enter','modal-leave']){
  const shot=captures[id],p=shot.state.modal.progress,background=pixel(shot.image,panel.x,panel.y);
  check(p>0.1&&p<0.9,id+' captures intermediate progress');
  const ratios=glyphs.map(glyph=>(background[0]-pixel(shot.image,glyph.x,glyph.y)[0])/(fullBackground[0]-glyph.color[0]));
  const average=ratios.reduce((a,b)=>a+b,0)/Math.max(1,ratios.length);
  check(Math.abs(average-p)<0.17,id+' fades secondary-font text with the entire dialog: '+average+' vs '+p);
  const backdrop=pixel(shot.image,610,450),fullBackdrop=pixel(full.image,610,450);
  check(Math.abs((255-backdrop[0])/(255-fullBackdrop[0])-p)<0.08,id+' fades the backdrop');
 }
 const gone=captures['modal-closed'];check(distance(pixel(gone.image,610,450),[255,255,255])<5,'closed modal leaves no backdrop');
 return failures;
}
