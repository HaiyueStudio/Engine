// Lower serialized layout units before the converter resolves percent/fill extents.
// The player only sees source-independent border boxes, not Yoga objects or Rive IDs.
const axes = ['width', 'height'];
const sides = ['Left', 'Right', 'Top', 'Bottom'];
const key = (e, index) => e.scopeKey + '#' + index;
const length = (value, unit) =>
  !Number.isFinite(value) ? undefined : unit === 2 ? { percent: value } : unit === 1 ? value : undefined;

// Encode percentage channels explicitly so their unit survives sparse zero-valued styles.
export function layoutChannelName(name,fields={}) {
  if (/^grid(Column|Row)(Span)?$/.test(name)) return name;
  if (!/^(?:(?:padding|margin|border|position)(?:Left|Right|Top|Bottom)|gapHorizontal|gapVertical|flexBasis|aspectRatio|width|height|minWidth|maxWidth|minHeight|maxHeight)$/.test(name)) return;
  if(fields[name+'UnitsValue']===2 && !name.startsWith('border') && name!=='aspectRatio')return 'percent.'+name;
  if ((fields[name+'UnitsValue']??1)!==1) return;
  return name;
}

function flowStyle(fields, style, horizontal, nested) {
  const direction =
    ['column', 'column-reverse', 'row', 'row-reverse'][style.flexDirectionValue ?? 2] ?? 'row';
  const row = direction.startsWith('row'),
    align = style.layoutAlignmentType ?? 0;
  const positions = ['start', 'center', 'end'];
  const main = row ? align % 3 : Math.floor(align / 3);
  const cross = row ? Math.floor(align / 3) : align % 3;
  const out = {
    direction,
    justifyContent: align >= 9 ? 'space-between' : (positions[main] ?? 'start'),
    alignItems: positions[align >= 9 ? align - 9 : cross] ?? 'start',
    shrink: 0,
  };
  out.alignContent = out.alignItems;
  if (style.directionValue === 2) out.writingDirection = 'rtl';
  if (style.flexWrapValue) out.wrap = style.flexWrapValue === 2 ? 'wrap-reverse' : 'wrap';
  if (style.positionTypeValue === 2) out.position = 'absolute';
  if (style.aspectRatio > 0) out.aspectRatio = style.aspectRatio;
  for (const axis of axes) {
    const name = axis === 'width' ? 'Width' : 'Height';
    const scale = nested ? fields['instance' + name + 'ScaleType'] : style['layout' + name + 'ScaleType'];
    const unit = nested ? fields['instance' + name + 'UnitsValue'] : style[axis + 'UnitsValue'];
    if (scale === 1 && out.position !== 'absolute') {
      if (horizontal === (axis === 'width'))
        out.grow = out.shrink = Math.max(0, fields['fractional' + name] ?? 1);
      else out.alignSelf = 'stretch';
    } else if (scale === 1) out[axis] = { percent: 100 };
    else if (scale !== 2) {
      const size = length(fields[axis], unit ?? 1);
      if (size !== undefined) out[axis] = size;
    }
    for (const prefix of ['min', 'max']) {
      const k = prefix + name,
        value = length(style[k], style[k + 'UnitsValue']);
      if (value !== undefined) out[k] = value;
    }
  }
  const basis = length(style.flexBasis, style.flexBasisUnitsValue);
  if (basis !== undefined) out.basis = basis;
  for (const [source, target] of [
    ['gapHorizontal', 'columnGap'],
    ['gapVertical', 'rowGap'],
  ]) {
    // Yoga resolves negative gutters to zero. Negative margins remain valid.
    const v = length(Math.max(0,style[source]), style[source + 'UnitsValue'] ?? 1);
    if (v !== undefined) out[target] = v;
  }
  for (const prefix of ['margin', 'padding', 'position', 'border'])
    for (const side of sides) {
      const k = prefix + side,
        unit = style[k + 'UnitsValue'] ?? (prefix === 'position' ? 0 : 1);
      // Rive omits a zero offset from the stream independently of its
      // unit. Explicit left/right or top/bottom pins establish a definite
      // axis for descendants even when both offsets are zero.
      const v = length(style[k] ?? (prefix==='position' && out.position==='absolute' ? 0 : undefined), unit);
      if (v !== undefined && (prefix !== 'border' || typeof v === 'number'))
        (out[prefix === 'position' ? 'inset' : prefix] ??= {})[side.toLowerCase()] = v;
    }
  return out;
}

// Source cells are one-based. Negative indices count back from the explicit
// grid, while zero leaves that axis to the row-major placement algorithm.
export function resolveRiveGrid(tracks, placements) {
  const explicit = [0,1].map(axis=>tracks.filter(t=>(t.collection??0)===axis));
  const line = (v,n) => !v ? undefined : v>0 ? v-1 : n+v;
  const cells = placements.map(p=>({
    column:line(p?.gridColumn,explicit[0].length),row:line(p?.gridRow,explicit[1].length),
    columnSpan:Math.max(1,p?.gridColumnSpan??1),rowSpan:Math.max(1,p?.gridRowSpan??1),
  }));
  const before = [0,0], count=explicit.map(ts=>ts.length);
  for (const c of cells) for (const [axis,key] of ['column','row'].entries()) {
    const start=c[key], span=c[key+'Span'];
    if (start!==undefined) before[axis]=Math.max(before[axis],-start);
    count[axis]=Math.max(count[axis],(start??0)+span);
  }
  for (let axis=0;axis<2;axis++) count[axis]=Math.max(1,count[axis]+before[axis]);
  const occupied=new Set();
  const checkSize=()=>{if (count[0]*count[1]>65536) throw Error('Grid exceeds the 65536-cell layout budget');};
  checkSize();
  function visit(c,x,y,mark) {
    for(let j=y;j<y+c.rowSpan;j++) for(let i=x;i<x+c.columnSpan;i++) {
      const key=i+','+j;
      if (mark) occupied.add(key); else if (occupied.has(key)) return false;
    }
    return true;
  }
  for(const c of cells) {
    if(c.column!==undefined)c.column+=before[0];
    if(c.row!==undefined)c.row+=before[1];
    if(c.column!==undefined && c.row!==undefined) visit(c,c.column,c.row,true);
  }
  let cursor=0;
  for(const c of cells.filter(c=>c.row!==undefined && c.column===undefined)) {
    let x=0;
    while (!visit(c,x,c.row,false)) x++;
    count[0]=Math.max(count[0],x+c.columnSpan);checkSize();
    c.column=x;visit(c,x,c.row,true);
  }
  for(const c of cells.filter(c=>c.row===undefined)) {
    let y=Math.floor(cursor/count[0]),x=cursor%count[0];
    if(c.column!==undefined){if(c.column<x)y++;x=c.column;}
    while(x+c.columnSpan>count[0] || !visit(c,x,y,false)){
      if(c.column!==undefined)y++;else if(++x+c.columnSpan>count[0]){x=0;y++;}
      count[1]=Math.max(count[1],y+c.rowSpan);checkSize();
    }
    count[1]=Math.max(count[1],y+c.rowSpan);checkSize();
    c.column=x;c.row=y;visit(c,x,y,true);cursor=y*count[0]+x+c.columnSpan;
  }
  const axes=explicit.map((list,axis)=>{
    const implicit=tracks.filter(t=>t.collection===axis+2);
    return Array.from({length:count[axis]},(_,i)=>{
      const n=i-before[axis];
      if(n>=0 && n<list.length)return list[n];
      const index=n<0?n:n-list.length;
      return implicit.length ? implicit[((index%implicit.length)+implicit.length)%implicit.length] : {trackType:0};
    });
  });
  return {columns:axes[0],rows:axes[1],cells};
}

export function compileFlowBoxes(hierarchy, boundDimensions = new Set()) {
  const entries = hierarchy.entries.filter((e) => e.nodeEligible !== false);
  const lookup = new Map(entries.map((e) => [key(e, e.componentIndex), e]));
  const types = new Set(['Artboard', 'LayoutComponent', 'NestedArtboardLayout']);
  const boxes = new Map(),
    parents = hierarchy.parentNodeByObjectId;
  for (const e of entries) {
    if (!types.has(e.sourceName)) continue;
    const style = lookup.get(key(e, e.fields.styleId))?.fields ?? {};
    e.layoutUnits=style;
    const parent = parents?.get(e.objectId) ?? lookup.get(key(e, e.fields.parentId))?.objectId;
    boxes.set(e.objectId, { entry: e, style, parent, children: [], texts: [], tracks: [] });
  }
  for (const b of boxes.values()) if (b.parent !== b.entry.objectId) boxes.get(b.parent)?.children.push(b);
  for (const e of entries) {
    const b = boxes.get(lookup.get(key(e, e.fields.parentId))?.objectId);
    if (!b) continue;
    if (
      e.sourceName === 'Text' &&
      (b.style.intrinsicallySizedValue || boundDimensions.has(b.entry.sourceObjectId))
    )
      b.texts.push(e);
    if (e.sourceName === 'GridTrack') {
      const axis=e.fields.collection??0;
      if(e.stateLayout && axis<=1)e.gridTrackKey='track.'+(axis?'rows':'columns')+'.'+b.tracks.filter(t=>(t.collection??0)===axis).length;
      b.tracks.push(e.fields);
    }
    if (e.sourceName === 'GridItemPlacement') b.placement = e.fields;
  }
  const plans = new Map();
  function visit(box, row, tree, order = 0) {
    const { entry: e, style: s, children, texts } = box;
    if (tree.has(e.objectId)) throw Error('Layout cycle at ' + e.objectId);
    const style = flowStyle(e.fields, s, row, e.sourceName === 'NestedArtboardLayout');
    if (s.layoutTypeValue === 1) {
      const grid = resolveRiveGrid(box.tracks,children.map(child=>child.placement));
      children.forEach((child,i)=>child.resolvedCell=grid.cells[i]);
      if(children.some(c=>c.entry.keyedLayoutSize) || e.keyedLayoutSize) {
        box.dynamicGrid={
          tracks:box.tracks.map(t=>[t.collection??0,t.trackType??0,t.trackValue??(t.trackType?0:1)]),
          cells:children.map(c=>[c.placement?.gridColumn??0,c.placement?.gridRow??0,
            c.placement?.gridColumnSpan??1,c.placement?.gridRowSpan??1])
        };
      }
      const track = (t) =>
        t.trackType === 1 ? Math.max(0, t.trackValue ?? 0) :
        t.trackType === 2 ? { percent: Math.max(0,t.trackValue??0) } : { fr: Math.max(1e-6, t.trackValue ?? 1) };
      style.display = 'grid';
      for (const [name, vertical] of [
        ['rows', true],
        ['columns', false],
      ]) {
        const tracks = (vertical ? grid.rows : grid.columns).map(track);
        style[name] = tracks.length ? tracks : [{ fr: 1 }];
      }
    }
    if (box.resolvedCell) style.placement = box.resolvedCell;
    else if (box.placement) {
      const p = box.placement;
      style.placement = {};
      for (const [k, v] of Object.entries({
        column: p.gridColumn,
        row: p.gridRow,
        columnSpan: p.gridColumnSpan,
        rowSpan: p.gridRowSpan,
      }))
        if (Number.isInteger(v) && v >= (k.endsWith('Span') ? 1 : 0)) style.placement[k] = v;
    }
    // A nested layout delegates its content to the referenced root at unit scale.
    if (e.sourceName === 'Artboard' && boxes.get(box.parent)?.entry.sourceName === 'NestedArtboardLayout') {
      const host = boxes.get(box.parent).entry.fields;
      style.width = host.instanceWidthScaleType === 2 ? 'auto' : { percent: 100 };
      style.height = host.instanceHeightScaleType === 2 ? 'auto' : { percent: 100 };
    }
    if (e.stateDisplay === false) style.display = 'none';
    const axesAuto = axes.some((axis) => style[axis] === undefined || style[axis] === 'auto');
    const record = {
      style,
      order,
      ...(box.dynamicGrid && {dynamicGrid:box.dynamicGrid}),
      ...(texts.length === 1 && texts[0].intrinsicWrapWidth !== undefined && { textMeasureWidth: texts[0].intrinsicWrapWidth }),
      ...(texts.length && (axesAuto || boundDimensions.has(e.sourceObjectId)) ? { measureText: true } : {}),
    };
    tree.set(e.objectId, record);
    children.forEach((child, i) => visit(child, style.direction.startsWith('row'), tree, i));
  }
  for (const b of boxes.values()) {
    if (boxes.has(b.parent) && b.parent !== b.entry.objectId) continue;
    const tree = new Map();
    visit(b, true, tree);
    const advanced = [...tree.values()].some(
      ({ style: s }) =>
        s.wrap === 'wrap-reverse' ||
        s.writingDirection ||
        s.aspectRatio ||
        s.minWidth !== undefined ||
        s.minHeight !== undefined ||
        s.maxWidth !== undefined ||
        s.maxHeight !== undefined,
    );
    const bound = [...tree.keys()].some((id) => boxes.get(id).entry.keyedLayoutSize || boundDimensions.has(boxes.get(id).entry.sourceObjectId));
    if (!advanced && !bound && ![...tree.values()].some((t) => t.measureText)) continue;
    for (const id of tree.keys()) boxes.get(id).entry.flowParticipant = true;
    const listParent = bound && entries.some(e=>e.sourceName==='ArtboardComponentList' &&
      tree.has(parents?.get(e.objectId)));
    if (advanced || listParent) tree.get(b.entry.objectId).resolveInitial = true;
    for (const [id, record] of tree) plans.set(id, record);
  }
  return plans;
}
