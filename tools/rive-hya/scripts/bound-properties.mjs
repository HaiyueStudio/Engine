// Source paths use unsigned varints: model index followed by property indices.
const scalarTypes = new Map([
  ['Number', ['number', 0]],
  ['AssetImage', ['number', -1]],
  ['String', ['string', '']],
  ['Boolean', ['boolean', false]],
  ['Trigger', ['trigger', false]],
  ['Color', ['color', [0, 0, 0, 1]]],
  ['Enum', ['enum', 0]],
]);

function customEnumDomains(records) {
  const domains = [];
  let active;
  for (const {visit, fields} of records) {
    if (['DataEnumCustom', 'DataEnumSystem', 'DataEnum'].includes(visit.sourceName)) {
      active = visit.sourceName === 'DataEnumCustom' ? {id:'rive-enum-'+domains.length,values:[]} : null;
      domains.push(active);
    } else if (active && visit.sourceName === 'DataEnumValue') {
      const key = fields.key;
      if (typeof key !== 'string' || !key || (fields.value && fields.value !== key) ||
          active.values.some(v=>v.key===key)) {
        active = null;
        domains[domains.length-1] = null;
      } else active.values.push({key,value:active.values.length});
    } else active = null;
  }
  return domains;
}
export function riveBindingPath(field) {
  if (field?.type !== 'bytes') return [];
  const path = [];
  let value = 0,
    shift = 0;
  for (const character of atob(field.base64)) {
    const byte = character.charCodeAt(0);
    if (shift === 28 && byte > 15) return [];
    value += (byte & 127) * 2 ** shift;
    if (byte & 128) shift += 7;
    else {
      path.push(value);
      value = shift = 0;
    }
  }
  return shift ? [] : path;
}

// Layout outputs are produced by the evaluated node, including when one owner
// has several consecutive DataBindContext records.
export function geometryBindings(records) {
  const axes=new Map([[864,0],[865,1],[810,2],[811,3]]);
  const groups=new Map();
  let owner;
  for (const row of records) {
    if (row.visit.sourceName!=='DataBindContext') { owner=row; continue; }
    if (!owner || row.fields.flags!==1 || row.fields.converterId!==undefined) continue;
    const type=owner.visit.sourceName, key=row.fields.propertyKey;
    const world=type==='Node' && (key===808 || key===809);
    const axis=world ? key-808 : type==='LayoutComponent' || (type==='Shape' && (key===864 || key===865)) ? axes.get(key) :
      ['Rectangle','Ellipse'].includes(type) && (key===20 || key===21) ? key-18 : undefined;
    if (axis===undefined) continue;
    const id=owner.visit.neutralObjectId;
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push({axis,...(world && {world:true}),field:row.fields.sourcePathIds,id:row.visit.neutralObjectId});
  }
  return groups;
}

export function scalarBindings(records, { unbound = false, partial = false, modelIndex, scope } = {}) {
  const models = records.filter((r) => r.visit.sourceName === 'ViewModel');
  const index = modelIndex ?? (models.length === 1 ? 0 : -1),
    modelRow = models[index];
  if (!modelRow) return null;
  const start = records.indexOf(modelRow),
    end = models[index + 1] ? records.indexOf(models[index + 1]) : records.length;
  const members = records.slice(start + 1, end);
  const instances = members.filter((r) => r.visit.sourceName === 'ViewModelInstance');
  if (!instances.length || (!partial && instances.length !== 1)) return null;
  const declarations = members.filter((r) => /^ViewModelProperty/u.test(r.visit.sourceName));
  const domains = customEnumDomains(records);
  const propertyDomains = declarations.map(r=>r.visit.sourceName==='ViewModelPropertyEnumCustom'
    ? domains[r.fields.enumId] : undefined);
  const types = declarations.map((r,i) => {
    if (r.visit.sourceName.startsWith('ViewModelPropertyEnum'))
      return propertyDomains[i]?.values.length ? scalarTypes.get('Enum') : undefined;
    return scalarTypes.get(r.visit.sourceName.slice('ViewModelProperty'.length));
  });
  if ((!declarations.length && !unbound) || (!partial && types.some((type) => !type))) return null;
  const names = declarations.map((r) => r.fields.name);
  if (names.some((name) => typeof name !== 'string' || !name) || new Set(names).size !== names.length)
    return null;
  const values = Object.create(null);
  const metadata = new Set([modelRow, instances[0]]);
  for (const [i, name] of names.entries())
    if (types[i]) {
      values[name] = types[i][1];
      metadata.add(declarations[i]);
    }
  const defaults = members.slice(
    members.indexOf(instances[0]) + 1,
    instances[1] ? members.indexOf(instances[1]) : members.length,
  );
  for (const row of defaults.filter((r) => /^ViewModelInstance./.test(r.visit.sourceName))) {
    const i = row.fields.viewModelPropertyId ?? 0,
      name = names[i];
    if (!types[i] && partial) continue;
    const type = scalarTypes.get(row.visit.sourceName.slice('ViewModelInstance'.length));
    if (!type && partial) continue;
    if (!name || type !== types[i]) return null;
    values[name] = type[0]==='trigger' ? false : row.fields.propertyValue ?? type[1];
    if (type[0] === 'enum' && !propertyDomains[i]?.values.some(v=>v.value===values[name])) return null;
    metadata.add(row);
  }
  const entries = [], writes = [];
  let owner;
  for (const r of records) {
    if (r.visit.sourceName !== 'DataBindContext') {
      owner = r;
      continue;
    }
    if (scope && !scope.has(r.visit.neutralObjectId)) continue;
    const path = riveBindingPath(r.fields.sourcePathIds);
    if (
      !owner ||
      path.length !== 2 ||
      path[0] !== index ||
      !types[path[1]] ||
      (r.fields.flags && !(partial && r.fields.flags === 1 && owner.visit.sourceName.startsWith('BindableProperty'))) ||
      r.fields.converterId !== undefined
    ) {
      if (partial) continue;
      return null;
    }
    (r.fields.flags === 1 ? writes : entries).push({
      owner,
      record: r,
      property: names[path[1]],
      kind: types[path[1]][0],
      key: r.fields.propertyKey,
    });
  }
  if (!entries.length && !unbound) return null;
  const model = modelRow.fields.name,
    instance = instances[0].fields.name || instances[0].visit.neutralObjectId;
  if (!model || !instance) return null;
  const document = {
    format: 'haiyue-data-binding',
    version: 1,
    extension: 'org.haiyue.data-binding@1',
    enums: [...new Set(propertyDomains.filter(d=>d?.values.length))],
    models: [
      {
        id: model,
        defaultInstance: instance,
        properties: names.flatMap((id, i) =>
          types[i] ? [{ id, kind: types[i][0], defaultValue: values[id], ...(propertyDomains[i] && {enum:propertyDomains[i].id}) }] : [],
        ),
      },
    ],
    instances: [{ id: instance, model, scope: 'default', values }],
    bindings: [],
    converters: [],
    propertyGroups: [],
    components: [],
  };
  const bind = (id, property, target, targetPath, converter) =>
    document.bindings.push({
      id,
      direction: 'read',
      source: { mode: 'explicit', instance, path: [property] },
      target,
      targetPath,
      ...(converter ? { converter } : {}),
    });
  return { entries, writes, document, bind, metadata, modelIndex:index,
    declarations:names.map((property,i)=>({property,kind:types[i]?.[0]})) };
}

export function lowerBoundGrid(source, hierarchy) {
  if (!source || source.entries.length !== 2 || source.entries.some((e) => e.kind !== 'number')) return null;
  const [column, span] = [1047, 1049].map((key) => source.entries.find((b) => b.key === key));
  if (
    !column ||
    !span ||
    column.owner !== span.owner ||
    column.owner.visit.sourceName !== 'GridItemPlacement'
  )
    return null;
  const entries = hierarchy.entries,
    bySlot = new Map(entries.map((n) => [n.componentIndex, n]));
  const cell = bySlot.get(column.owner.fields.parentId),
    grid = bySlot.get(cell?.fields.parentId);
  if (
    cell?.sourceName !== 'LayoutComponent' ||
    grid?.sourceName !== 'LayoutComponent' ||
    grid.fields.parentId !== 0
  )
    return null;
  const tracks = entries.filter(
    (n) => n.sourceName === 'GridTrack' && n.fields.parentId === grid.componentIndex,
  );
  if (
    entries.some((n) => ['Shape', 'Text', 'Image', 'NestedArtboard'].includes(n.sourceName)) ||
    entries.some((n) => n.sourceName === 'LayoutComponent' && n !== grid && n !== cell) ||
    tracks.some((n) => n.fields.trackType !== 1 || !(n.fields.trackValue > 0))
  )
    return null;
  const columns = tracks.filter((n) => !n.fields.collection).map((n) => n.fields.trackValue);
  const rows = tracks.filter((n) => n.fields.collection === 1).map((n) => n.fields.trackValue);
  const count = columns.length,
    total = (values) => values.reduce((a, b) => a + b, 0);
  const width = grid.fields.width,
    height = grid.fields.height;
  // Materialize the bounded alternatives allowed by the SDK component replacement contract.
  if (
    !count ||
    (2 * count + 1) * (count + 1) + 1 > 128 ||
    !rows.length ||
    width !== total(columns) ||
    height !== total(rows) ||
    (column.owner.fields.gridRow ?? 0) > 1 ||
    (column.owner.fields.gridRowSpan ?? 1) > 1
  )
    return null;
  const point = (value) => ({ unit: 'point', value }),
    fill = { unit: 'fill' };
  const full = { width: fill, height: fill },
    artboards = [];
  const board = (id, nodes) => artboards.push({ id, width, height, root: 'root', nodes });
  const slot = (id, artboard) => ({
    id,
    parent: 'root',
    kind: 'component',
    style: full,
    component: { artboard, sizing: 'node' },
  });
  const root = { id: 'root', kind: 'container', style: full };
  const bounded = (id, min, max, offset = 0) => {
    const operations =
      min === max
        ? [{ op: 'formula', tokens: [{ kind: 'value', value: min }] }]
        : [
            { op: 'range-map', input: [min, max], output: [min, max], clamp: true },
            { op: 'round', decimals: 0 },
          ];
    if (offset)
      operations.push({
        op: 'formula',
        tokens: [
          { kind: 'input', value: 'value' },
          { kind: 'value', value: offset },
          { kind: 'operator', value: '+' },
        ],
      });
    operations.push({ op: 'to-string', decimals: 0 });
    source.document.converters.push({ id, version: 1, operations });
    return id;
  };
  board('grid', [root, slot('column', '0')]);
  source.bind(
    'select-column',
    column.property,
    'grid/column',
    ['artboard'],
    bounded('column-id', -count, count),
  );
  for (let line = -count; line <= count; line++) {
    const start = line < 0 ? count + line : Math.max(0, line - 1),
      base = count + 1 + (line + count) * count;
    board(String(line), [root, slot('span', String(base + 1))]);
    source.bind(
      'select-span-' + line,
      span.property,
      line + '/span',
      ['artboard'],
      bounded('span-id-' + line, 1, count, base),
    );
    for (let n = 1; n <= count; n++) {
      board(String(base + n), [
        {
          ...root,
          style: {
            ...full,
            display: 'grid',
            gridColumns: columns.map((value) => ({ min: point(value) })),
            gridRows: rows.map((value) => ({ min: point(value) })),
          },
        },
        {
          id: cell.objectId,
          parent: 'root',
          kind: 'leaf',
          style: {
            ...full,
            gridPlacement: { column: start, row: 0, columnSpan: Math.min(count - start, n), rowSpan: 1 },
          },
        },
      ]);
    }
  }
  return {
    format: 'haiyue-responsive-layout-2d',
    version: 1,
    extension: 'org.haiyue.layout-2d@1',
    shaping: {
      stack: 'haiyue-text-shaping@1',
      backendRevision: 'no-text',
      unicodeVersion: '15.1',
      graphemeRevision: 'uax29-43',
      bidiRevision: 'uax9-50',
    },
    assets: [],
    textStyles: [],
    textBlocks: [],
    artboards,
    instances: [{ id: 'placement', artboard: 'grid', fit: 'none', alignment: [-1, -1] }],
  };
}

/** Bind only properties with a matching live SDK destination in this artboard. */
export function lowerBoundCore(source, slots, paintTargets, texts, runValues = false) {
  const nodes = new Map(),
    runsByText = new Map(),
    covered = new Set(),
    links = new Map();
  for (const n of slots.values()) {
    nodes.set(n.sourceObjectId, n);
    if (n.sourceName !== 'TextValueRun') continue;
    if (!runsByText.has(n.fields.parentId)) runsByText.set(n.fields.parentId, []);
    runsByText.get(n.fields.parentId).push(n);
  }
  const parentOf = (n) => slots.get(n?.fields.parentId);
  const textTarget = (text, path) =>
    text && text.nodeEligible !== false && texts.has(text.objectId)
      ? { target: text.objectId, path: ['components', '0', 'text', ...path] }
      : null;

  function targetFor(e) {
    const n = nodes.get(e.owner.visit.neutralObjectId);
    if (!n || n.nodeEligible === false) return null;
    if(runValues && e.kind==='number' && n.boundGaps?.[e.key] && parentOf(n)?.flowParticipant)
      return {target:parentOf(n).objectId,path:['layout',n.boundGaps[e.key]]};
    if(runValues && e.kind==='number' && e.key===89 && ['Bone','RootBone'].includes(n.sourceName)) {
      // FK length moves each direct child along the parent's local X axis.
      // IK solvers own their link lengths and cannot use this substitution.
      const children=[...slots.values()].filter(child=>child.sourceName==='Bone' && parentOf(child)===n);
      if(!children.length || children.some(c=>c.nodeEligible===false) ||
          [...slots.values()].some(c=>c.sourceName==='IKConstraint' || c.sourceName==='Skin')) return null;
      return children.map(child=>({target:child.objectId,path:['transform','position','0']}));
    }
    if (runValues && n.flowParticipant && e.kind==='number' && (e.key===7 || e.key===8))
      return {target:n.objectId,path:['layout',e.key===7?'width':'height']};
    if (e.kind === 'number' && n.transformTarget) {
      if (runValues && !n.flowParticipant && n.sourceName!=='Artboard' && [13,14,16,17].includes(e.key))
        return {target:n.objectId,path:['transform',e.key<16?'position':'scale',String(e.key===13||e.key===16?0:1)]};
      if (e.key === 18) return { target: n.objectId, path: ['opacity'] };
      if (e.key === 15) return { target: n.objectId, path: ['transform', 'rotation'] };
    }
    if (n.sourceName === 'TextValueRun' && e.key === 268 && e.kind === 'string') {
      const runs = runsByText.get(n.fields.parentId);
      if (runs.length === 1 || e.wholeText) return textTarget(parentOf(n), ['value']);
      // Empty authored runs have no SDK style span until the model supplies text.
      if (runValues && !n.fields.text && n.emptySpanStyle)
        return textTarget(parentOf(n), ['run', 'empty-'+runs.indexOf(n), 'value']);
      const index = runs.filter((r) => r.fields.text?.length).indexOf(n);
      return runValues && index >= 0 ? textTarget(parentOf(n), ['run', String(index), 'value']) : null;
    }
    if (runValues && ['LinearGradient','RadialGradient','GradientStop'].includes(n.sourceName)) {
      const paint=paintTargets.get(n.objectId);
      if(!paint || paint.owner.nodeEligible===false) return null;
      const field=paint.slot!==undefined ?
        e.key===38 && e.kind==='color' && paint.opacity===1 ? ['stop',String(paint.slot),'color'] :
        e.key===39 && e.kind==='number' ? ['stop',String(paint.slot),'offset'] : null :
        e.kind==='number' && ({42:['start','0'],33:['start','1'],34:['end','0'],35:['end','1']})[e.key];
      return field ? {target:paint.owner.objectId,path:['components',String(paint.index),'paint',paint.kind,'gradient',...field]} : null;
    }
    if (runValues && e.kind==='number') {
      const paint=paintTargets.get(n.objectId);
      const field=({114:'start',115:'end',116:'offset',690:'offset',692:'length'})[e.key];
      const effect=field && paint?.effects?.[field];
      if(effect && paint.owner.nodeEligible!==false)
        return {target:paint.owner.objectId,path:['components',String(paint.index),'paint','stroke',...effect.split('.')]};
    }
    const strokeWidth = n.sourceName === 'Stroke' && e.key === 47 && e.kind === 'number';
    const solidColor = n.sourceName === 'SolidColor' && e.key === 37 && e.kind === 'color';
    const paint = strokeWidth ? n : solidColor ? parentOf(n) : null;
    const vector = paintTargets.get(paint?.objectId);
    if (vector && vector.owner.nodeEligible !== false && (strokeWidth || vector.color === n.objectId)) {
      return {
        target: vector.owner.objectId,
        path: ['components', String(vector.index), 'paint', vector.kind, strokeWidth ? 'width' : 'color'],
      };
    }
    const style =
      n.sourceName === 'TextStylePaint'
        ? n
        : solidColor && paint?.sourceName === 'Fill'
          ? parentOf(paint)
          : null;
    if (style?.sourceName !== 'TextStylePaint') return null;
    const text = parentOf(style),
      runs = runsByText.get(text?.componentIndex);
    if (!runs?.length) return null;
    const field=solidColor?'color':e.kind==='number' && ({274:'fontSize',390:'tracking'})[e.key];
    if(!field) return null;
    const matches=r=>r.fields.styleId===style.componentIndex;
    if(runs.every(matches))return textTarget(text,[field]);
    if(!runValues || runs.some(r=>matches(r) && !r.fields.text))return null;
    return runs.filter(r=>r.fields.text).flatMap((r,i)=>matches(r)?[textTarget(text,['run',String(i),field])]:[]);
  }
  const groups=[];
  for (const entry of source.entries) {
    const destination = targetFor(entry);
    if (!destination) continue;
    const targets=Array.isArray(destination)?destination:[destination];
    if(!targets.length || targets.some(t=>!t))continue;
    const group={entry,targets};
    groups.push(group);
    for(const target of targets){
      const address=JSON.stringify(target);
      links.set(address,links.has(address)?null:group);
    }
  }
  for (const group of groups) {
    // Never claim a partially written shared style or branching bone.
    if(group.targets.some(t=>links.get(JSON.stringify(t))!==group))continue;
    const {entry,targets}=group,id=entry.record.visit.neutralObjectId;
    for(const [index,t] of targets.entries()){
      if(source.bindPart)source.bindPart(id,entry.property,t.target,t.path,index);
      else source.bind(index?id+'-part-'+index:id,entry.property,t.target,t.path);
    }
    covered.add(id);
  }
  return covered;
}
