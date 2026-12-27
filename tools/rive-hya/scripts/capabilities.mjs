import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { FROZEN_OBJECTS, FROZEN_PROPERTIES, RIVE_OBJECTS as objects, RIVE_PROPERTIES as fields, RIVE_READER_REGISTRY as readerRegistry, FROZEN_REGISTRY_IDENTITY as identity } from '../dist/import/index.js';
import { capabilities } from './capability-map.mjs';
import { corpus, sample, scanFixtures, scanUpstream, sourceDigest } from './capability-scan.mjs';
import { playbackEvidence } from './capability-playback.mjs';

const url = path => new URL('../'+path,import.meta.url);
const read = path => JSON.parse(readFileSync(url(path)));
const snapshot = 'test/evidence/capability-scan.json', playback = 'test/evidence/capability-playback.json';
const statuses = ['已映射','部分','未证实','外部','烘焙'];
const total = (rows,key) => rows.reduce((sum,r)=>sum+r[key],0);
const fieldName = p => p.owner+'.'+p.name;
const byKey = new Map(fields.map(f=>[f.key,f]));
const targets = ['0.3.0','candidate'];

export function inventory(scan, rows=capabilities) {
  assert.equal(scan.baseline.ref,identity.publicCommit);
  assert.equal(scan.baseline.registrySha256,identity.coreRegistrySha256);
  assert.equal(scan.baseline.objects.count,FROZEN_OBJECTS.length);
  assert.equal(scan.baseline.properties.count,FROZEN_PROPERTIES.length);
  assert.equal(scan.sourceDigest,sourceDigest(),'转换代码已变化，请用 --refresh 更新样本');
  assert.deepEqual(scan.samples.map(s=>[s.id,s.inputSha256]),corpus.map(a=>[a.id,a.sha256]));
  const ids = new Set(), assigned = new Map();
  for (const row of rows) {
    assert(row.scope && row.title && row.evidence.length && !ids.has(row.id),'Invalid or duplicate feature '+row.id);
    ids.add(row.id);
    assert(statuses.includes(row.published) && statuses.includes(row.candidate),row.id);
    for (const path of row.evidence) assert(existsSync(url(path)),'Missing review anchor '+path);
    for (const type of row.types) {
      assert(!assigned.has(type),'Duplicate type '+type);
      assigned.set(type,row.id);
    }
  }
  assert.deepEqual([...assigned.keys()].sort(),objects.map(o=>o.name).sort(),'Incomplete registry classification');
  const byType = new Map(objects.map(o=>[o.typeKey,o]));
  const {fixtures} = scan;
  assert.equal(fixtures.ref,scan.upstream.ref);
  assert.equal(fixtures.conversions.length,fixtures.accepted);
  assert.equal(new Set(fixtures.conversions.map(r=>r.file)).size,fixtures.accepted);
  for (const result of fixtures.conversions) {
    assert.match(result.inputSha256,/^[a-f0-9]{64}$/);
    if (result.error) assert.equal(result.composition,undefined);
    else assert(typeof result.composition==='boolean' && Number.isInteger(result.diagnostics));
  }
  const groups = Object.values(fixtures.results);
  assert.equal(groups.reduce((n,r)=>n+(r.read??0),0),fixtures.accepted);
  assert.equal(groups.flatMap(r=>Object.values(r)).reduce((n,c)=>n+c,0),fixtures.count);
  assert.equal(fixtures.rejectedFields.length,fixtures.count-fixtures.accepted);
  assert.equal(new Set([...fixtures.conversions,...fixtures.rejectedFields].map(r=>r.file)).size,fixtures.count);
  for (const [version,group] of Object.entries(fixtures.results))
    for (const [code,count] of Object.entries(group)) if (code!=='read')
      assert.equal(fixtures.rejectedFields.filter(r=>r.version===version && r.code===code).length,count);
  assert(Object.keys(fixtures.first).every(k=>byType.has(+k)));
  for (const s of scan.samples) {
    assert(s.types.every(k=>byType.has(k)) && s.fields.every(k=>byKey.has(k)),s.id);
    for (const key of targets) {
      const t = s.targets[key];
      assert.equal(Object.values(t.byType).reduce((x,y)=>x+y,0),t.diagnostics);
      assert.equal(Object.values(t.bindingFields).reduce((x,y)=>x+y,0),t.bindingWarnings);
      assert.equal(t.bindingGroups.reduce((n,g)=>n+g[4],0),t.bindingWarnings);
      assert(Object.keys(t.bindingFields).every(id=>byKey.has(+id)));
    }
  }
  const seen = (key,id) => scan.samples.filter(s=>s[key].includes(id)).map(s=>s.id);
  const properties = fields.map(p=>({...p,observed:seen('fields',p.key)}));
  const types = objects.map(o=>({...o,feature:assigned.get(o.name),observed:seen('types',o.typeKey),
    propertyKeys:fields.filter(f=>o.lineage.includes(f.owner)).map(f=>f.key)}));
  const counts = key => Object.fromEntries(statuses.map(k=>[k,rows.filter(r=>r[key]===k).length]));
  const summary = {features:rows.length,published:counts('published'),candidate:counts('candidate'),
    objects:types.length,properties:properties.length,serialized:properties.filter(p=>p.serialized).length,
    observedTypes:types.filter(t=>t.observed.length).length,observedProperties:properties.filter(p=>p.observed.length).length};
  return {schema:1,identity,readerRegistry,summary,capabilities:rows,types,properties,...scan};
}

function mdCell(value) { return String(value).replaceAll('|','\\|').replaceAll(/\r?\n/g,' '); }
const link = (title,path) => '['+title+']('+path+')';
const gitLink = ref => link(ref.slice(0,9),'https://github.com/rive-app/rive-runtime/blob/'+ref+'/include/rive/generated/core_registry.hpp');
const fmt = rows => rows.map(r=>r.name+' #'+r.key).join('、') || '无';
const ids = row => row.id.replace(/^official-/,'');
export function render(data) {
  const {summary:s,upstream:u,samples,types,properties,capabilities:rows,device:d,history:h,fixtures:f,candidateReplay} = data;
  const {qualified, assets, withinPixelBudget, expected} = candidateReplay;
  const fixtureLink = file => file ? link(file,'https://github.com/rive-app/rive-runtime/blob/'+f.ref+'/tests/unit_tests/assets/'+file.split('/').map(encodeURIComponent).join('/')) : '—';
  const out = [];
  const paragraph = line => out.push(line,'');
  function table(headers,body) {
    const line = cells => '| '+cells.map(mdCell).join(' | ')+' |';
    out.push(line(headers),line(headers.map(()=>'---')),...body.map(line),'');
  }
  const cases = samples.map(s=>s.targets.candidate);
  const encoded = f.conversions.filter(r=>!r.error);
  const bindings = new Map();
  for (const t of cases) for (const [k,n] of Object.entries(t.bindingFields)) bindings.set(+k,(bindings.get(+k)??0)+n);
  const ranked = [...bindings].sort((a,b)=>b[1]-a[1] || a[0]-b[0]);
  paragraph('# Rive → HYA 能力对照与开发顺序');
  paragraph('由 [清单脚本](scripts/capabilities.mjs) 生成。范围为 .riv 素材转换与播放，覆盖兼容注册表的全部对象和属性，并补充跨类型行为。编辑器绘图工具、协作、云服务和各平台 SDK 的每个方法不计入。功能分组参照 [Rive 功能支持](https://rive.app/docs/feature-support) 与 [官方文档目录](https://rive.app/docs/llms.txt)。');
  paragraph('此前的 Windows 候选在[正式 P2 回放](test/evidence/p2-candidate-replay.json)中有 '+qualified+'/'+assets+' 份官方素材通过，'+withinPixelBudget+'/'+expected+' 对帧满足 64×64 采样、预乘 RGBA 通道容差 2/255。在 '+samples.length+' 份具名样本中，公开目标有 '+samples.filter(a=>a.targets['0.3.0'].composition).length+' 份生成组合入口，候选有 '+cases.filter(t=>t.composition).length+' 份。候选仍有 '+total(cases,'bindingWarnings')+' 条未映射绑定诊断。');
  const inventoryBindings = samples.find(s=>s.id==='official-inventory-demo-v2')?.targets.candidate.bindingGroups ?? [];
  const iconReads = inventoryBindings.filter(([name,,key,mode]) => key===637 && mode==='读取模型' && ['VMCategoryMenuIcon.id','VMMenuGrid.enumCategory'].includes(name));
  if (iconReads.length) paragraph('Inventory 的嵌套枚举读取仍有 '+iconReads.map(([name,,,,count])=>name+' × '+count).join('、')+' 条诊断。切换分类与回收行时，需要验证每个图标实例的条件和姿态。计数标签已有集合脚本写入，通用文本转换会保留这项归属。');
  else if (samples.some(s=>s.id==='official-inventory-demo-v2')) paragraph('Inventory 的九个分类图标按各自行实例读取枚举，与父菜单枚举比较。绑定专项验证了两行同时高亮、互不串写和还原后的像素。');
  paragraph('## P0 验收范围');
  table(['项目','已验证','边界'],[
    ['P0.1 · Police Files','仅导出可见目标的绑定。两种播放器均能改写和恢复一行案号，其他七行保持原值。','0.3.0 使用真实播放器的 evaluate 模式，render 首帧资源仍超时。候选另验了 WebGPU 画面变化与恢复。'],
    ['列表与标量绑定','Police Files 的八个内置头像可逐行替换、清空和随行换序。Inventory 的列表、槽位几何回写、分类图标、详情文本和数量文本按挂载实例取值。','物品图片选择覆盖该文件内的 ImageBase 与清空。[47 条诊断、六组逐帧对照及写入测试](test/evidence/list-scalar-bindings-47.json)。'],
    ['P0.2 · 列表与条件','Police Files 悬停取反、点击回写父级编号、删除后命中、重插和换序。Inventory 的装备槽标记、医疗槽透明度、图标灯光和分类枚举按实例更新。换序后继续向原实例写入，复核数据、画面和行绘制顺序。[106 条标量诊断及专项回放](test/evidence/scalar-collections-106.json)。','只复用已展开的实例。剪辑不完整时仅保留动作全部可执行的独立模型监听器。Police Files 的 NEW 标记可随行写入、换序和恢复。Inventory 的四处 iconLight 跨模型引用已按官方默认实例行为归为无效条件。数字相等／不等条件支持同一实例或父模型与子实例的两个操作数。Inventory 物品禁用时叠加素材自带的前景，换序后仍按原实例读写。Police Files 整行状态尚需支持动画中的左外边距和展开后点击区域。当前转换诊断见逐素材扫描表。[分组与逐帧复验](test/evidence/scalar-collections-followup.json)。'],
    ['P0.3 · 兼容读取','分版验证 7.0–7.6，补布局父级适配、旧枚举字段、文件级转换器输入以及画板内模型实例的索引。','只读入已知结构。未知类型、属性、错误归属、字段类型冲突和超限仍拒绝。'],
  ]);
  paragraph('用 [绑定复测脚本](scripts/p2/verify-scoped-bindings.mjs) 单独运行浏览器实测。以下清单刷新只做转换，画面变化与恢复检查不代表逐像素匹配官方参考。');
  paragraph('## 组合回归与脚本交付');
  const scriptScan=read('test/evidence/script-coverage.json');
  const delivery=read('test/evidence/script-delivery.json');
  const rig=read('test/evidence/rig-list.json');
  const counts=scriptScan.files;
  paragraph('[组合回放](test/evidence/rig-list.json)覆盖横向与纵向列表，共 '+Object.values(rig.rows).reduce((n,r)=>n+r.frames.length,0)+
    ' 帧。检查模型间距、行裁剪、共享文字样式、FK 骨长、模型驱动的宿主绘制和恢复初值。');
  paragraph('[默认选择的脚本清单](test/evidence/script-coverage.json)按整个源文件统计。完全映射 '+(counts.native??0)+
    ' 份，部分映射 '+(counts.partial??0)+' 份，未映射 '+(counts.unmapped??0)+' 份，只有资产记录 '+(counts.metadata??0)+
    ' 份，其余 '+(counts.none??0)+' 份没有这些脚本记录。映射只说明转换器找到了对应实现。');
  paragraph('[交付验证](test/evidence/script-delivery.json)覆盖特定子画板脚本的 '+delivery.native.frames+' 帧原生像素对照、官方运行时的 '+
    delivery.live.runs.length+' 组实时交互及 '+delivery.baked.delivery.verifiedFrames+' 帧固定序列。详见[适用范围与复跑方式](STAGES-3-4.md)。');
  paragraph('## 模型与状态机专项');
  const evidence=(name,legacy='model-'+name)=>{
    const phase='test/evidence/phase-'+name+'.json';
    return existsSync(url(phase)) ? read(phase) : read('test/evidence/'+legacy+'.json');
  };
  const model=evidence('coverage'),routes=evidence('routes');
  const current=model.sourceDigest===sourceDigest();
  if(model.remaining) paragraph((current?'本轮':'历史')+'[全库播放结果](test/evidence/phase-coverage.json)记录了 '+
    model.passed+'/'+model.compositions+' 份可转换素材。逐份检查 128×128 画面的首帧、推进 1/60 秒、RGBA 回读、错误和资源释放。'+
    '其中 '+model.remaining.length+' 份仍有未映射绑定或嵌套状态机诊断，文件名和数量见记录末尾。播放检查不评估所有画面的像素差异或交互分支。');
  const {missingBinding,incompleteMachine}=model.totals;
  if(model.remaining) {
    const previous=read('test/evidence/model-coverage.json').totals;
    paragraph('与[前次默认入口扫描](test/evidence/model-coverage.json)相比，未映射绑定从 '+previous.missingBinding.diagnostics+
      ' 条变为 '+missingBinding.diagnostics+' 条，嵌套状态机不完整诊断从 '+previous.incompleteMachine.diagnostics+
      ' 条变为 '+incompleteMachine.diagnostics+' 条。缺少字体时保留静态文本和语言信息，并报告缺失字形。');
  }
  if(routes.frames.Rotation) paragraph('[交互回归](test/evidence/phase-routes.json)覆盖 '+Object.keys(routes.frames).length+
    ' 组输入。连续点击按旋转后的坐标重新命中，角度由 0° 变为 36° 和 72°。三行列表换序后，最后一行的状态切换到对应实例。另验了多行全局底色同步与恢复、退出状态时触发的跨层文字写入。');
  const computed=read('test/evidence/computed-bindings.json');
  paragraph('与官方 WebGL2 '+computed.runtime.version+' 比较了 '+computed.formulas+' 个公式文字结果和 '+computed.totals+' 组图表改值后的稳定值。总数依次为 '+computed.values.join('、')+'，同时核对总占比和六项占比。另在 HYA 侧检查了 '+computed.ports+' 个实例绑定和 '+computed.prefixes+' 个带固定前缀的文字值。[复验脚本](scripts/p3/verify-computed-bindings.mjs) · [输入哈希与结果](test/evidence/computed-bindings.json)。');
  paragraph('默认选择下未映射最多的目标（属性编号与诊断数）为 '+Object.entries(model.missingTargets).slice(0,10).map(([k,n])=>k+' × '+n).join('、')+'。');
  paragraph('固定版本的 '+model.files+' 份素材中，'+model.compositions+' 份生成组合，'+model.clean+' 份组合无诊断。默认选择仍有 '+missingBinding.files+' 份素材的 '+missingBinding.diagnostics+' 条绑定未映射，另有 '+incompleteMachine.files+' 份素材的 '+incompleteMachine.diagnostics+' 个嵌套状态机映射不完整。两组可能重叠。');
  paragraph('bidirectional_binding_source 的 '+routes.frames.Named[0].states.length+' 层在 Chrome 中复测了布尔与数字写入、进入退出态及再次激活。仍有 '+routes.sources.Named.warnings.filter(m=>m.startsWith('Binding ')).length+' 条绑定未映射，涉及 costume_db_artboard 的嵌套画板切换。transition_self_comparator_test 验证同帧变化、隔帧触发、等值写入、列表增删和嵌套的布尔、文字、颜色条件。复用相同动画名的图层另用 HYA 轨迹检查。');
  const probes=read('test/evidence/model-binding-replay.json');
  paragraph('[模型逐帧对照](test/evidence/model-binding-replay.json)使用官方 WebGL2 '+probes.runtime.version+'，'+probes.cases.length+' 组共 '+total(probes.cases,'passed')+'／'+total(probes.cases,'expected')+' 对 64×64 RGBA 采样帧通过，最大通道差 '+Math.max(...probes.cases.map(c=>c.maxDelta))+'/255。按相同输入分别回放两轮，检查模型读数、事件和资源释放。另用同版官方 Canvas 追踪延迟提交的绘制对象，将 HYA 的相机视口换算到画布坐标，'+total(probes.cases.filter(c=>c.geometry==='matched-visible-bounds-and-order'),'passed')+' 对可见帧核对绘制顺序。事件专用素材没有可见几何。');
  paragraph('复跑命令为 `node scripts/p1/verify.mjs --p2 --preview --compare-2.57.1 <rive-runtime> <Engine> model-binding-`。动态时长按实例推进，混合中修改时长保留原进度。位置动画回写会同步更新数字文本。');
  const indexProbe=read('test/evidence/model-index-replay.json');
  paragraph('[索引文字对照](test/evidence/model-index-replay.json)使用同一命令的 `model-index-` 入口，'+total(indexProbe.cases,'passed')+'／'+total(indexProbe.cases,'expected')+' 对帧通过。原两份时长素材隐藏文字，数字公式无法直接写入文字字段。解除隐藏的副本仍显示作者原文。列表副本另选文件内已有的公式与字符串转换组，按零基索引显示 1、101、201 等，前两项换序后检查全部 12 行。');
  paragraph('事件按来源画板和事件 ID 解析。扫描中 '+model.totals.inactiveEvent.diagnostics+' 个监听输入缺少事件 ID，关联 '+model.totals.inactiveAction.diagnostics+' 条不可触发的绑定动作。另有 '+model.totals.numericText.diagnostics+' 条数字公式缺少字符串转换。这些记录独立保留诊断，不计为可执行映射。');
  const eventProbe=read('test/evidence/event-identity.json');
  paragraph('[事件 ID 对照](test/evidence/event-identity.json)使用 `event-identity` 入口，'+total(eventProbe.cases,'passed')+'／'+total(eventProbe.cases,'expected')+' 对帧通过。单监听器与分组监听器在下一帧各报告一次 reply。目标没有接收者时仅报告给宿主，不回送给发送者。缺失 ID 的同名监听器不触发。');
  paragraph('默认选择的[全库转换](test/evidence/phase-coverage.json)分别统计未选画板、已挂载但未启用的状态机与映射不完整的实例。引用环仅断开环内边，保留环外入口与无环子树。能够生成组合不代表所有行为均已复现。');
  paragraph('[浏览器记录](test/evidence/phase-routes.json)覆盖空入口、分层触发、模型条件、过渡写入、嵌套触发、子项点击、异构行及文字／颜色复制。播放时传入 listCapacity 范围内的行数据，类型不合法时回滚整笔事务。模型展开限制为 32 层，单次创建最多 16,384 个实例。');
  paragraph('模型挂载按实例路径解析，支持跨层引用和独立组件的私有状态。递归类型按实际实例分层展开，遇到实例环或 64 层上限会报告截断。运行时新增行仍受 32 层限制。数字转换器可为绘制、文本和计算结果读取动态操作数。多级插值分别保留进度，双向算术链逆序回写，不可逆或找不到目标的绑定保留诊断。');
  paragraph('用 node scripts/p3/verify-binding-projections.mjs <rive-runtime> 检查五份官方素材的源地址、读写方向与组件隔离。默认入口片段可将数字关键帧写入模型，并按实例路径触发嵌套回调。条件重入、混合时钟和工作区裁剪未纳入这条路径。');
  const playback=evidence('replay');
  const replayMatches=current && playback.sourceDigest===model.sourceDigest && playback.player===routes.preview;
  const totalCounts=counts=>Object.values(counts).reduce((n,c)=>n+c,0);
  const lights=read('test/evidence/icon-light-replay.json');
  if(replayMatches && lights.player===routes.preview){
    const counts=id=>playback.cases.find(c=>c.id===id)?.diagnostics;
    const inventory=counts('official-inventory-demo-v2'), planets=counts('official-eight-planets-grid');
    if(inventory && planets) paragraph('Eight Planets 的数字分支、分轴缓动、轮廓显隐、星形内径和多轮廓蒙皮已接入候选。'+
      '正式场景仍有 '+totalCounts(planets)+' 条未选或未激活状态机提示。Inventory 的分类模板接管 Quick Use 默认实例，仍保留 '+totalCounts(inventory)+' 条范围、脚本及无效模型引用提示。'+
      '[分类图标专项](test/evidence/icon-light-replay.json)覆盖 Weapon、Shield、Tool、Quick Use，按 0 → 1 → 2 → 3 → 0 两轮写入灯光值，'+
      total(lights.cases,'passed')+'/'+total(lights.cases,'expected')+' 对帧通过，最大通道差 '+Math.max(...lights.cases.map(c=>c.maxDelta))+'/255。该结果限于上述场景，不代表任意脚本或全部行星的全部时间点。');
  }
  const frameCount=playback.cases.reduce((sum,c)=>sum+c.expected,0);
  const passedFrames=playback.cases.reduce((sum,c)=>sum+c.passed,0);
  const peak=Math.max(...playback.cases.map(c=>c.maxDelta));
  paragraph('运行 node scripts/p3/summarize-corpus-playback.mjs <全库播放报告> 汇总默认转换，运行 node scripts/p3/verify-model-routes.mjs <rive-runtime> <Engine> test/evidence/phase-routes.json --phase 复核 Chrome 行为。'+
    (replayMatches?'当前':'历史')+'[官方播放器逐帧对照](test/evidence/'+(replayMatches?'phase':'model')+'-replay.json)覆盖 '+playback.cases.length+' 份素材，'+passedFrames+'/'+frameCount+' 对帧通过，最大通道差 '+peak+'/255。'+
    (replayMatches?'':'当前转换器或播放器已变更，完整回放待复验。')+
    '用 node scripts/p3/verify-model-replay.mjs --phase <rive-runtime> <完整回放报告> [超时重测报告...] 核对播放器、素材、场景、两次构建哈希、逐帧结果和资源释放。');
  const edges=evidence('edges','binding-edges');
  const deltas=Object.values(edges.comparisons).flatMap(row=>row.frames);
  const sameEdges=current && edges.sourceDigest===model.sourceDigest && edges.player===routes.preview;
  paragraph((sameEdges?'当前':'历史')+'[绑定边缘对照](test/evidence/'+(sameEdges?'phase':'binding')+'-edges.json)使用 Rive WebGL2 '+edges.runtime.version+
    '，覆盖列表动画、行索引条件、数字格式、颜色透传、焦点元素初始画面、指针离开、嵌套触发、图片替换、零时长插值和列表坐标回写。'+
    (edges.solo?'另对照了 Solo 嵌套布局切换，并验证索引越界、名称与枚举选择、折叠分支的写回时机。':'')+
    deltas.length+' 帧逐像素检查全部 256×256 RGBA，超差像素合计 '+deltas.reduce((sum,d)=>sum+d.failedPixels,0)+
    '，最大通道差 '+Math.max(...deltas.map(d=>d.max))+'/255。');
  paragraph('运行 `node scripts/p3/verify-corpus-playback.mjs <rive-runtime> <Engine>` 检查所有可转换素材的首帧、推进一帧及资源释放。运行 `node scripts/p3/verify-binding-edges.mjs <rive-runtime> <Engine> test/evidence/phase-edges.json` 检查动态绑定，并对 '+Object.keys(edges.comparisons).length+' 份素材逐像素对照。interpolation_zero_duration 仍保留 BindablePropertyNumber #636 的绑定诊断，画面验证范围限定为本次输入序列。两项结果分别写入 artifacts 下独立目录，像素容差保持 2/255。');
  const spatial=read('test/evidence/spatial-motion.json');
  const currentSpatial=current && spatial.sourceDigest===model.sourceDigest && spatial.player===routes.preview;
  paragraph('## 动画、布局与画面保真度');
  paragraph((currentSpatial?'本轮':'历史')+'[双轴摇杆、路径跟随、距离约束、父时间线、复合遮罩、混合、布局与网格](test/evidence/spatial-motion.json)共 '+
    spatial.cases.reduce((sum,c)=>sum+c.frames,0)+' 对帧，最大通道差 '+Math.max(...spatial.cases.map(c=>c.maxDelta))+
    '/255。每个场景回放两次，检查全图、状态、非空画面、运动与资源释放。');
  paragraph('用 node scripts/p1/verify.mjs --p2 --preview --shared-target <rive-runtime> <Engine> <专项> 分别采集 dual-axis、spatial-motion、timed-child、animated-masks、dual-collision、paint-mix、mesh-space、percent-layout、grid-layout，再用 node scripts/p3/verify-spatial-motion.mjs <九个报告路径> 核验。');
  paragraph('动态参数、布局、滚动条、分区平铺及轮廓网格另有转换和运行时测试。测试范围见 [P1 用例](test/p1-fidelity-extensions.test.mjs)、[集合与绑定](test/collection-runtime.test.mjs)及[网格](test/mesh-constraint-conversion.test.mjs)。这些测试只覆盖所列组合。');
  paragraph('## 建议迭代');
  paragraph('独立资源与绘制专项覆盖字体、Blob、外部画板替换、Manifest、WGSL 模块、签名字符过滤及虚线。官方 GridBoxLayout 的两个固定视口各回放 12 帧，其中一组含两次行列数修改。两组最大通道差均为 0。输入回执、脚本移除对照和原始报告哈希见[专项记录](test/evidence/independent-resources-and-drawing.json)。');
  paragraph('父时间线驱动两个独立子状态机时，布尔和数值输入均经过两轮回放。两个用例共 40 对帧，最大通道差 1/255。Police Files 头像列表和 Inventory 槽位另有 72 对帧，最大通道差 2/255。[素材、报告哈希与结果](test/evidence/nested-input-collections.json)。');
  table(['顺序','工作','验收方式'],[
    ['P1.1','对齐独立 HYA 绘制（V03–V08、T01、L01）','Eight Planets、Police Files 和 Inventory 的逐帧像素与绘制顺序见[当前候选证据](test/evidence/p2-candidate-replay.json)。[绘制与输入专项](test/evidence/p1-draw-text-input.json)记录绘制目标切换、嵌套遮罩、逐字变换、沿折线排版、可编辑字形及四组 Inventory 回归。'],
    ['P1.2','集合行为与脚本复用（C01–C05、L05–L06）','已验证多格占用、交换回滚、取消、悬停渐显与横纵两份素材的惯性。未知脚本保留降级诊断，不执行任意源码。'],
    ['P2','嵌套状态机与动画混合（A04、S03）；后续扩展转换器（D06–D08）','[专项回放](test/evidence/p2-state-blends.json)覆盖逐实例输入与触发器、直接和一维混合、退出时间与中途反向。[增量验证](test/evidence/model-rig-path-audio.json)覆盖模型权重。嵌套布尔转换器链的奇偶回写已按行实例对照两轮，见[本轮专项](test/evidence/state-converters-and-events.json)。'],
    ['P3','时间轴事件与音频（S07–S08）','[专项记录](test/evidence/p3-timeline-events.json)覆盖嵌套与目标事件、静态载荷和浏览器音频生命周期。[本轮专项](test/evidence/state-converters-and-events.json)补验瞬时切换、400 ms 混合和重入初始状态的事件顺序和三种 WAV 编码的实际输出波形。'],
    ['后续','补逐顶点动画、组合路径效果、文本输入与可访问性（R01–R02、V07、T02–T03、S05–S06）','按能力建立单项素材与组合压力样本。验证极限姿态、路径长度、中文预编辑、焦点与辅助技术。'],
    ['持续','跟踪格式与脚本协议（I01、C06–C07）','为新增类型、字段、模块和着色器建立最小样本、资源限制与拒绝路径，验证后才扩展白名单。'],
  ]);
  paragraph('GPU Canvas 使用固定官方 JS 运行器和测试宿主执行原始 Wasm，再用 WebGPU 回放指令。动态网格、图片采样和同步嵌套画板共 84 帧，256×256 逐通道差异为 0。另查最终画布可见性。[脚本参考与像素验证](test/evidence/gpu-canvas.json)保留了旧版 shader_module_new 的拒绝记录。未覆盖完整 C++ 播放器和进程隔离。');
  paragraph('## 支持范围');
  paragraph('对照目标为已发布 0.3.0 SDK 和本工作区候选播放器，均从研发工具导出。候选能力尚未据此认定为公开发布。按功能行计数，一行可能涉及多个类型，不计算笼统的兼容率。');
  table(['状态','0.3.0','候选','含义'],statuses.map((k,i)=>[k,s.published[k],s.candidate[k],[
    '可独立执行本行明确列出的语义，画质另验','有独立映射，受属性、拓扑、样本或保真度限制','缺少可执行映射或充分证据，按未支持规划','依赖官方运行时与宿主','离线固定序列，运行时不可重新求值'][i]]));
  paragraph('共 '+s.features+' 行。能力结论由 [人工映射表](scripts/capability-map.mjs) 维护，脚本核验类型、证据路径和转换快照。源码链接用于定位审核依据。未证实行链接到检查过的入口或注册定义。仅解析、样本命中、账本声明和零警告都不能证明播放正确。');
  paragraph('## 上游素材读取');
  paragraph('对上游 '+gitLink(f.ref)+' 的 tests/unit_tests/assets 目录逐个读取 Git 中的 .riv 原件。'+f.count+' 份中 '+f.accepted+' 份通过严格二进制读取，涉及 '+Object.keys(f.first).length+' 种类型。此处不执行脚本、状态机或渲染。测试库含旧版与边界用例，比例不代表用户素材成功率。');
  table(['文件版本','总数','读取成功','首先触发的拒绝原因'],Object.entries(f.results).sort().map(([version,counts])=>[
    version,Object.values(counts).reduce((a,b)=>a+b,0),counts.read??0,
    Object.entries(counts).filter(([key])=>key!=='read').map(([key,n])=>key+' × '+n).join('、')||'—']));
  paragraph('### 默认选区转码');
  paragraph('对读取通过的 '+f.accepted+' 份原件，直接使用首画板和候选目标，不传外部附件、许可清单或手工选区。'+encoded.length+' 份生成 HYA v3，其中 '+encoded.filter(r=>r.composition).length+' 份带组合入口，'+encoded.filter(r=>!r.diagnostics).length+' 份没有转换诊断。逐份结果与输入哈希见 JSON 的 fixtures.conversions。');
  table(['未生成组合的样本','首个错误或组合诊断','位置'],f.conversions.filter(r=>!r.composition)
    .map(r=>[fixtureLink(r.file),r.error??r.compositionWarning??'缺少入口',r.path??'$.composition']));
  paragraph('E_RIVE_ASSET_LICENSE 表示需要先提供外部资源的不可变清单与权利记录。E_RIVE_CONVERT_FORMAT 需用默认画板最小复现。下方八素材另有明确选区，同名文件的默认结果和具名结果要分开看。');
  if (f.rejectedFields.length) {
    paragraph('### 各版本读取失败的最小定位');
    table(['版本','上游样本','首个失败对象','属性','拒绝原因'],f.rejectedFields.map(r=>{
      const owner = types.find(t=>t.typeKey===r.objectKey);
      const prop = byKey.get(r.propertyKey);
      const added = u.properties.added.find(p=>p.key===r.propertyKey);
      return [r.version,fixtureLink(r.file),owner?owner.name+' #'+r.objectKey:r.path,
        prop?fieldName(prop)+' #'+prop.key:added?fmt([added]):r.propertyKey??'—',r.code];
    }));
    paragraph('先核对新增字段的默认值和布局语义。已知编号若出现在不匹配的声明者上，应与官方读取行为对照，避免直接放宽整类检查。记录仅覆盖每个文件的首处失败。');
  }
  paragraph('## 八素材双目标转换');
  paragraph('使用 [样本清单](test/corpus.json) 锁定的源哈希和选区，统一传入参考配置 2.57.1 / webgl2。表中统计实际转换输出，本步骤不启动浏览器。诊断总数包含绑定警告，每条诊断按出现次数统计。');
  table(['素材','出现类型','出现属性','组合 公开／候选','诊断 公开／候选','绑定 公开／候选','历史像素通过／比较'],samples.map(a=>{
    const pair = fn => targets.map(k=>fn(a.targets[k])).join(' / ');
    const old=h.cases.find(r=>r.id===a.id && r.inputSha256===a.inputSha256);
    return [ids(a),a.types.length,a.fields.length,pair(t=>t.composition?'有':'缺'),pair(t=>t.diagnostics),pair(t=>t.bindingWarnings),old?old.pixelPassed+' / '+old.compared:'无'];
  }));
  for (const a of samples) if (!a.targets.candidate.composition) paragraph('**'+ids(a)+'** 的候选组合未生成。原始诊断为 `'+(a.targets.candidate.compositionWarning??'未提供')+'`。');
  paragraph('### 候选未映射绑定，按目标属性排序');
  table(['属性键','声明位置','条数','素材与条数'],ranked.map(([k,n])=>[k,fieldName(byKey.get(k)),n,samples.filter(a=>a.targets.candidate.bindingFields[k]).map(a=>ids(a)+' × '+a.targets.candidate.bindingFields[k]).join('、')]));
  paragraph('### 重复出现的绑定组合');
  paragraph('按素材、模型源路径、目标对象和读写方向统计。下表列出次数最多的十组，完整分组见[扫描数据](test/evidence/capability-scan.json)。');
  table(['素材','模型源路径','目标','方向','次数'],samples.flatMap(a=>a.targets.candidate.bindingGroups.map(
    ([path,owner,key,direction,count])=>[ids(a),path,owner+'.'+byKey.get(key).name,direction,count])).sort((a,b)=>b[4]-a[4]).slice(0,10));
  paragraph('### 历史画面与交互证据');
  paragraph('表末列来自 [冻结 P2 对照](test/evidence/p2-fidelity.json)，参考 '+h.reference.version+'，64×64 采样有 '+h.corpus.withinPixelBudget+' / '+h.corpus.pairedFrames+' 对在预算内。旧结果保留原构建身份，不能替代当前候选的整轮复测。');
  paragraph('本轮 [Windows 回放与校验摘要](test/evidence/rig-bindings-semantics.json) 记录了八份官方素材的 274 对采样帧、IK 与蒙皮的 70 对全画面、列表绑定专项、状态事件顺序和编辑器包哈希。');
  paragraph('[后续浏览器实测摘要](test/evidence/capability-playback.json) 按源文件、播放器与交付包校验同一背包实例。独立 HYA 在 '+d.gestures+' 条手势、'+d.modelFrames+' 帧的模型对照中通过。在 '+d.viewport.join('×')+' 的 '+d.frames+' 帧中模型一致，每帧仍有 '+d.min+'–'+d.max+' 个像素至少一个 RGBA 分量不同。该数值不反映差异幅度。');
  paragraph('官方 WebGL2 '+d.reference.version+' 托管背包画布及其 GPU 纹理均与参考逐像素一致。另有 '+d.textures.length+' 份脚本素材的 '+total(d.textures,'frames')+' 帧 '+d.textureSize+'×'+d.textureSize+' 纹理复制无差异。两组证据仅覆盖已测素材和宿主。[集合验证](scripts/p2/verify-native-collections.mjs) · [纹理验证](scripts/p2/verify-live-textures.mjs)');
  paragraph('## 能力矩阵');
  for (const [section,items] of Object.entries(Object.groupBy(rows,r=>r.section))) {
    paragraph('### '+link(section,items[0].docs));
    table(['编号','能力','0.3.0','候选','可用范围及缺口','核对位置'],items.map(r=>[r.id,r.title,r.published,r.candidate,r.scope,r.evidence.map((p,i)=>link(String(i+1),p)).join(' ')]));
  }
  paragraph('## 注册表与上游变动');
  paragraph('参考播放器的 [冻结定义](src/import/generated/frozen-registry.ts) 与官方源码 '+gitLink(identity.publicCommit)+' 的工厂名称、类型键、属性声明者及属性键逐项吻合。另与本地上游快照 '+gitLink(u.ref)+' 对照。这里固定提交，不推断线上最新版本。');
  table(['项目','冻结','上游快照','新增','移除'],[['对象',FROZEN_OBJECTS.length,u.objects.count,fmt(u.objects.added),fmt(u.objects.removed)],['属性',FROZEN_PROPERTIES.length,u.properties.count,fmt(u.properties.added),fmt(u.properties.removed)]]);
  const {summary:formats}=data.format76;
  paragraph('格式读取器采用 '+gitLink(readerRegistry.publicCommit)+' 的 '+readerRegistry.objects+' 种对象和 '+readerRegistry.properties+' 个字段，另保留旧版 Folder 和只读 isMixed。与上表的冻结参考播放器分别记录。新对象归入对应功能组，组内的支持状态不保证每种新对象均能播放。');
  paragraph('[7.4–7.6 专项](test/evidence/format-76.json)扫描 '+formats.count+' 份文件，读入 '+formats.read+' 份。每份新版文件和最初挑选的 16 份素材去重后共 '+formats.compositions+' 份生成组合入口。外部字体和图片取自该提交的测试附件。格式验证不执行 Wasm，也不判定逐帧画质。');
  table(['版本','读入','拒绝'],Object.entries(formats.versions).sort().map(([version,result])=>[version,result.read,result.rejected]));
  paragraph('八样本的原始文件出现过 '+s.observedTypes+' / '+s.objects+' 种工厂类型及 '+s.observedProperties+' / '+s.properties+' 个属性键。全部文件按解析结果计数，包含未选画板。'+s.serialized+' 个字段标记为可序列化，其余 '+(s.properties-s.serialized)+' 个以 * 标识。');
  paragraph('## 复现与更新');
  paragraph('在本工具目录安装依赖后，运行下列命令。默认使用已保存的摘要，可离线重建。上游比较只读指定 Git 仓库的 HEAD。刷新需要同时具备冻结提交对象和八份样本。');
  paragraph(['```sh','npm run capabilities','npm run capabilities:check','node scripts/capabilities.mjs --json','node scripts/capabilities.mjs --upstream <rive-runtime>','node scripts/generate-registry-76.mjs <rive-runtime> --check','node scripts/p3/verify-format-76.mjs <rive-runtime>','node scripts/capabilities.mjs --refresh <rive-runtime>','node scripts/capabilities.mjs --playback <模型报告> <集合GPU报告> <纹理报告>','```'].join('\n'));
  paragraph('默认写入本页和本地 artifacts/rive-capabilities.json。--json 仅输出 JSON，--upstream 仅输出最新检出与冻结表的差异。--refresh 会重跑双目标转换并更新快照，--playback 可独立更新历史浏览器摘要。先构建再直接调用脚本。更改转换器后需重采，语义变更还须人工复核能力表。');
  paragraph('## 完整索引');
  paragraph('按编号查询上方的支持边界。属性按声明者列一次，继承链与各类型可见的属性键见 JSON 的 lineage 和 propertyKeys。命中数为八素材中出现该类型的样本数。末列给出严格读取通过且包含此类型的最小上游样本，供补测选材。');
  paragraph('<details><summary>对象工厂 · '+s.objects+' 项</summary>');
  table(['类型键','对象','能力','命中样本','父类型','最小上游样本'],types.map(t=>[t.typeKey,t.name,t.feature,t.observed.length,t.lineage[1]??'—',f.first[t.typeKey]??'—']));
  paragraph('</details>');
  paragraph('<details><summary>声明属性 · '+s.properties+' 项</summary>');
  table(['声明者','键、名称与线类型'],Object.entries(Object.groupBy(properties,p=>p.owner)).sort(([a],[b])=>a<b?-1:a>b?1:0)
    .map(([owner,items])=>[owner,items.map(p=>p.key+' '+p.name+' ('+p.wireKind+')'+(p.serialized?'':'\\*')).join(' · ')]));
  out.push('</details>','');
  return out.join('\n');
}

export async function main(args) {
  const {values:v,positionals} = parseArgs({args,allowPositionals:true,options:{
    check:{type:'boolean'},json:{type:'boolean'},upstream:{type:'string'},refresh:{type:'string'},playback:{type:'boolean'}
  }});
  assert(Object.keys(v).length<=1 && positionals.length===(v.playback?3:0),'Choose one mode. --playback requires three reports.');
  if (v.upstream) return console.log(JSON.stringify(scanUpstream(v.upstream),null,2));
  const scan = v.refresh ? {sourceDigest:sourceDigest(),baseline:scanUpstream(v.refresh,true),
    upstream:scanUpstream(v.refresh),samples:await sample(v.refresh)} : read(snapshot);
  if (v.refresh) scan.fixtures = await scanFixtures(v.refresh,scan.upstream.ref);
  const device = v.playback ? playbackEvidence(...positionals) : read(playback);
  assert(scan.samples.some(s=>s.inputSha256===device.source),'Unexpected browser sample');
  const format76=read('test/evidence/format-76.json');
  assert.equal(format76.registry.publicCommit,readerRegistry.publicCommit);
  assert.equal(format76.sourceDigest,scan.sourceDigest,'请重跑 scripts/p3/verify-format-76.mjs');
  const data = {...inventory(scan),device,format76,history:read('test/evidence/p2-fidelity.json'),
    candidateReplay:read('test/evidence/p2-candidate-replay.json').corpus};
  if (v.json) return console.log(JSON.stringify(data,null,2));
  const file = url('CAPABILITIES.md'), md = render(data);
  if (v.check) {
    assert(readFileSync(file,'utf8').replaceAll('\r\n','\n')===md,'CAPABILITIES.md 已过时，请运行 npm run capabilities');
  } else {
    mkdirSync(url('artifacts/'),{recursive:true});
    if (v.refresh) writeFileSync(url(snapshot),JSON.stringify(scan)+'\n');
    if (v.playback) writeFileSync(url(playback),JSON.stringify(device,null,2)+'\n');
    writeFileSync(url('artifacts/rive-capabilities.json'),JSON.stringify(data,null,2)+'\n');
    writeFileSync(file,md);
  }
  console.log(v.check?'CAPABILITIES.md 校验通过':'已生成 CAPABILITIES.md 和 artifacts/rive-capabilities.json',data.summary);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) await main(process.argv.slice(2));
