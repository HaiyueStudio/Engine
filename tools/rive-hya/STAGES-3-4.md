# 第三、四阶段验收

适用范围为本工作区的候选播放器和离线转换器。已发布的 0.3.0 与候选播放器分开验证。使用 `--sdkTarget candidate` 生成的包应搭配相同版本的候选播放器。

## 布局、列表、文字和骨骼

[序列化组合素材](test/fixtures/rig-list.mjs)分别生成横向、纵向列表。每个列表有两条初始记录，第三个位置由 `listCapacity=3` 预留。每条记录驱动一段文字、两处共享样式和一条骨骼链。中间的白色文字保持独立。

| 输入 | 转换结果 | 限制 |
|---|---|---|
| 模型间距 | 水平、垂直点值间距随模型更新，行蒙版跟随最终位置 | 动态列表主轴限正向、起点对齐、不换行。百分比间距未覆盖 |
| 多片段文字 | 同一样式映射到多个 run 的颜色、字号、字距，允许单独改值 | 组合回放验证了改色、字号和内容。没有覆盖任意字体排版 |
| FK 骨长 | 父骨长度投影到每个直接子骨的局部 X 位置 | 发现 IK、蒙皮或目标写入冲突时保留诊断 |

[22 帧回放](test/evidence/rig-list.json)检查每个端点的位置和 6×6 像素面积、各色文字、换序、插入、删除、恢复初值和资源释放。两次恢复均比较整帧哈希。这个用例验证 HYA 端的行为预期。另见 [8 份指定素材的官方采样对照](test/evidence/phase-replay.json)及[全库双帧冒烟测试](test/evidence/phase-coverage.json)。

## 如何交付脚本素材

| 交付方式 | 使用条件 | 运行时依赖 |
|---|---|---|
| 原生 HYA | 已知回调可映射，且目标 SDK 支持。用 `--scriptPolicy native-only` 禁止未解决脚本进入输出目录 | HYA 播放器 |
| 宿主编写的控制与绘制 | 业务方可显式描述数值运算、条件和少量图形 | 工具包 `script-runner`、公开模型端口，绘制时另需 Canvas 2D 和 Path2D |
| 附带源文件 | 需保留动态脚本。指定具名画板、状态机和 `--includeLiveSource`，不选时间轴，资源全部内嵌 | 宿主显式开启兼容 Rive 运行时。仍受平台、模块和脚本权限限制 |
| 固定序列烘焙 | 输入、尺寸、帧率和时长已确定，接受失去交互 | 导出时用官方运行时。交付后用 HYA 播放采样画面 |

默认策略 `report` 保留可生成的内容和诊断。含脚本的 CLI 输出目录提供 `script-delivery.json`，编辑器调用 `convertRive` 时可传 `onScriptDelivery` 获取相同信息。清单按整个源文件计算，包含未选画板。仅有脚本资产记录记作 `metadata`，没有相关记录记作 `none`。未完全解决的回调计入 `unresolved`，其中明确只覆盖部分行为的数量记在 `partial`。严格策略拒绝部分映射、未映射、仅有资产记录及附带源文件。该策略只检查脚本范围，其他转换诊断仍须另查。

普通转换不执行任意 Luau 或 Wasm。宿主程序需要显式编写，不会自动从 Rive 字节码生成。宿主自行管理画布清空、变换、叠放顺序和生命周期。控制程序最多 4096 条指令，绘制程序最多 1024 个图元，数值表达式总预算 16384 个节点，嵌套深度上限 24。模型写入经 HYA 事务提交，依赖新值的绘制应在播放器提交后执行。

```js
import {createHyaScriptHost, createScriptRunner, createScriptDrawing}
  from '@haiyue-research/rive-editor-kit/script-runner';

const host = createHyaScriptHost(player.data, instance);
const gap = {read:['gap']};
const runner = createScriptRunner([{
  op:'if', test:{op:'<',left:gap,right:6},
  then:[{op:'compute',path:['gap'],value:{op:'+',left:gap,right:6}}]
}], host);
const draw = createScriptDrawing([{
  type:'rect', values:[gap,0,{read:['rows',0,'reach']},8],
  color:{read:['rows',0,'ink']}
}], host);
runner.advance(0);
runner.dispose();
// 在宿主每次完成播放器更新后调用 draw(context)。
```

[脚本清单](test/evidence/script-coverage.json)与全库播放按原始报告哈希关联。[三条交付路径](test/evidence/script-delivery.json)分别记录签名子画板脚本的 7 帧像素对照、打包工具加载 Inventory 的 9 组交互、相同签名输入的 9 帧烘焙。原生对照的活动状态名和可见边界匹配，完整保真度仍标为 `unobserved`。烘焙另外移除脚本验证可见贡献。三个结果不能互相替代。

## 复跑

从 `tools/rive-hya` 运行，使用本地固定版本的 rive-runtime 仓库、Engine 主仓及 Chrome WebGPU 环境。每次导出使用新目录。

```sh
npm run build
node scripts/p3/verify-rig-list.mjs <Engine>
node scripts/p3/verify-corpus-playback.mjs <rive-runtime> <Engine>
node scripts/p3/summarize-corpus-playback.mjs <corpus-player目录>/report.json
node scripts/p1/verify.mjs --p2 --preview --compare-2.57.1 <rive-runtime> <Engine> draw-motion
npm run pack:editor -- <工具包输出目录>
node scripts/p2/verify-live-inventory.mjs <inventory_demo_test_v2.riv> <Engine> <解包后的package目录>
node scripts/export-script-drawing.mjs <draw-motion.riv> <烘焙目录> --artboard Stage --animation Idle --stateMachine Live --width 400 --height 96 --fps 60 --frames 9 --engine <Engine>
node scripts/p3/verify-script-delivery.mjs <rive-runtime> <解包后的package目录> <draw-motion对照JSON> <live-inventory报告JSON> <烘焙目录>
node scripts/capabilities.mjs
npm test
```

使用 `test/fixtures/live-script.mjs` 的 `signedControl(repo,'draw-motion')` 生成上述输入字节。更换播放器或转换器后还需同步重跑[模型专项](README.md)的 routes、edges 与 replay，测试会检查播放器及转换器哈希。
