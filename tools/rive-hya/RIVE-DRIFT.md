# Rive 与 HYA 实现对照

2026 年 12 月 23 日，Engine-rive-development，编辑器包 `0.1.5-workspace.8`。本轮只增加对照实验和证据检查，沿用[上一轮本机验收](SOLO-PLAYBACK.md)的转换产物、播放器与判定标准。

**已复现三类实现偏差，涉及字符串时间轴、嵌套写回时序、Solo 选项布局。另有两处版本分歧，涉及负索引和折叠初值。** 只检查输入值或在 HYA 内部比较切换前后的哈希，会漏掉其中一些问题。

## 基线与证据

- 本地 Rive 仓库 HEAD 为 `621f2a2e`。全量读取器和测试素材锁定 `3e488f07`，以下源码判断均用 git show 读取该提交。正式八份素材的 URL 固定在 `3f4047a8`，与全量库中对应文件的 SHA-256 全部相同。C++ 只做源码和上游测试对照，未把本地 C++ 编译成这两个发布版 WASM。
- [六份动态对照](test/evidence/runtime-drift/compare.json)在 Chrome 中使用同一安装版 HYA 包和 SDK，分别运行 Rive WebGL2 2.40.0 与 2.57.1。每版 75 帧，256×256，DPR 1，读取两侧模型值并统一为预乘 RGBA。数字容差 0.00001，画面每通道容差 2/255。两次 HYA 画面、输入和模型值全部一致。记录中的 rivePose 和 hyaPose 仅表示该画面在各自回放中首次出现的帧号。
- [八份正式素材的 Chrome 补充回放](test/evidence/runtime-drift/versions.json)使用原验收套件的播放器、输入序列和参考适配代码，仅替换 Rive JS 与 WASM。HYA 全部 274 帧哈希与上轮一致。2.40.0 来自已保存的验收记录，2.57.1 是本次重放。该实验没有覆盖 Edge 的新版 WASM，也不替换[原判定](test/evidence/solo-playback/acceptance.json)。

## 优先修复项

### 1. 字符串时间轴未驱动模型

`data_bind_solo` 的值从时间轴写入模型再驱动 Solo。两版 Rive 的 str 从 rect-1 依次更新到 rect-4，HYA 的 11 帧始终为 Initial value。数字 num 在容差内一致。从 0.4 秒开始，连续 7 帧各有 1,379 个像素超差。此处能直接区分字符串问题和数字插值问题。

[解析器](scripts/evaluate.mjs#L1724)的字符串关键帧分支只处理 TextValueRun。[入口时间轴](scripts/entry-model-tracks.mjs#L22)只将 CustomPropertyNumber 的 243 号属性投影为标量轨道，[运行时](../../extensions/src/animation/production/EntryModelTracks.ts#L5)也按数字键处理。建议端到端支持 CustomPropertyString 的 246 号属性及离散保持，在 Solo 选择前应用模型写入。应在 21、39、60 帧前后同时检查 str 和画面。

### 2. 嵌套位置写回晚一帧

按[上游折叠测试](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/tests/unit_tests/runtime/collapsed_nested_databind_test.cpp#L40)运行 `collapsed_nested_databind`，feed 设为 55，使用 0.016 秒步长。下表三元组依次为 neckY、deepY 和 echo，帧号从零开始。

| 步骤 | Rive 2.40.0 | Rive 2.57.1 | HYA |
| --- | --- | --- | --- |
| 0–9 初始折叠 | 0, 0, 0 | 1234, 4321, 777 | 1234, 4321, 777 |
| 10 展开首帧 | −70, −42, 55 | −70, −42, 55 | 1234, 4321, 777 |
| 11–19 展开后 | −70, −42, 55 | −70, −42, 55 | −70, −42, 55 |
| 20–29 再次折叠 | −70, −42, 55 | −70, −42, 55 | −70, −42, 55 |

[上游嵌套画板](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/nested_artboard.cpp#L1237)折叠时跳过绑定更新，[推进逻辑](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/nested_artboard.cpp#L1390)另有折叠检查。初始折叠时 HYA 与新版本及上游断言一致，应保持。首帧时序差异由实测发现，上游测试在每组十帧结束时才断言。30 帧画面比较均通过，模型值仍有差异。

[转换器](scripts/evaluate.mjs#L354)仅在挂载坐标一致时接入世界坐标输出，当前同帧写回主要面向纯文本接收方。[CoreGeometryOutputs](../../extensions/src/animation/production/CoreGeometryOutputs.ts#L43)将其他值保存为 pending，下一帧 flush。建议将没有反馈环的几何输出纳入本帧事务，保留反馈环延迟与失败回滚。另需验证折叠时子状态机时钟、事件和音频是否暂停。当前实验只验证位置和模型，不能据此认定整棵子树都已停止推进。

### 3. Solo 选择值正确时，布局仍可能错误

[上游 Solo](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/solo.cpp#L109)切换会触发布局重新收集，[布局遍历](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/layout_component.cpp#L107)仅暴露活动分支。[HYA 的嵌套布局同步](scripts/evaluate.mjs#L817)处理了填充尺寸，[分支轨道](scripts/evaluate.mjs#L4173)主要切换可见性。需要补齐切换后的活动子树测量和排版。

- `layout_solos` 按[上游遍历方式](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/tests/unit_tests/runtime/solo_test.cpp#L658)依次写入枚举 0–10，再回到 0。两版 Rive 与 HYA 的枚举读回全部一致，2.57.1 有 9/12 帧画面超差，2.40.0 有 10/12 帧超差。在 HYA 中 0、1、8 的画面哈希相同，3、4 也相同。两版 Rive 在这些位置都能区分。2.57.1 的第 8 项超差 44,075 个像素。应优先核对图片、文本的布局参与方式和尺寸，不能仅据画面确定是哪一个布局步骤。
- `solo_nested_layout_switch` 的 A → B → A 在 2.57.1 三帧都通过，在 2.40.0 的 B 帧有 49,152 个像素超差。保留新版对照，避免为兼容旧表现破坏已符合新版的切换。

## 版本和边界

- `solo_index_test` 先选 2 再输入 −1 或 −0.5，两版 WASM 都复现第 0 项画面，HYA 保留第 2 项。先选 1 再输入 −2 也存在此差异。正向越界 3 和 99 都保留原选择。[数字绑定](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/data_bind/context/context_value_number.cpp#L33)先 round 再转 size_t，[原生选择](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/solo.cpp#L156)与[上游测试](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/tests/unit_tests/runtime/solo_test.cpp#L508)规定过大索引不切换。该测试传入 SIZE_MAX，没有规定负浮点数在每个目标平台的转换结果。HYA 与源码注释意图一致，和实际 Web 行为有差异。建议明确 Web 兼容目标后再决定负数处理。
- [冻结提交的成员规则](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/solo.cpp#L22)排除 LayerMask、Constraint、ClippingShape、FocusData 和 SemanticData。旧工作目录没有 LayerMask 这一项。[HYA 筛选](scripts/evaluate.mjs#L4153)也漏了它，且[未入选子树处理](scripts/evaluate.mjs#L4231)会对未列入选项的元数据执行禁用，和上游传递 Solo 自身折叠状态的做法不同。[644 份输入扫描](test/evidence/runtime-drift/membership.json)成功读取 622 份，共 164 个 Solo，没有检出直接子级 LayerMask。其余 22 份读取失败。这里仅记录潜在兼容问题。读取阶段尚未剔除 8 份授权问题素材。
- `collapsable_data_binding` 的三帧各有一个像素超差，模型读回一致。该现象与上面的整片布局偏差分开跟踪。

## 八份正式素材

下表为 Chrome 整帧通过数和累计超差像素。帧数包括两次回放，累计像素会重复统计不同帧的同一坐标。参考 JS 与 WASM 一起切换，结果不能单独归因于 C++ 代码。

| 素材 | 2.40.0 通过 | 2.57.1 通过 | 2.40.0 超差像素 | 2.57.1 超差像素 |
| --- | ---: | ---: | ---: | ---: |
| Police Files | 0/34 | 0/34 | 890 | 1,482 |
| Inventory | 0/34 | 0/34 | 10,230 | 11,861 |
| Joystick | 34/34 | 0/34 | 0 | 3,568,074 |
| Grid Placement | 34/34 | 34/34 | 0 | 0 |
| Eight Planets | 0/36 | 0/36 | 1,242 | 1,484 |
| Text Fit | 0/34 | 0/34 | 580 | 1,571,266 |
| Text Style Background | 34/34 | 0/34 | 0 | 36 |
| Double Library | 34/34 | 34/34 | 0 | 0 |
| **合计** | **136/274** | **68/274** | **12,942** | **5,154,203** |

[重新统计原验收的双浏览器整帧](test/evidence/runtime-drift/surfaces.json)，每款浏览器四份未过素材的 12,942 个超差像素都在参考画面有局部变化的位置。判据为上下左右至少一个相邻像素与中心像素的任意通道差超过 2/255。未排除这些像素。Inventory 占约 79%。上游[渲染器](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/renderer/src/draw.cpp#L36)有基于变换和 Wang 公式计算细分的路径，HYA [曲线展开](../../extensions/src/animation/AnimationPathTessellator.ts#L608)有按距离容差递归细分的路径。应先用 Inventory 的相同绘制指令对照变换、细分、覆盖率与混合。仅从差异分布还无法唯一确定根因。若目标升级到 2.57.1，应单独检查 Joystick、Text Fit 的几何与布局变化。

## 音频

[Rive AudioEvent](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/src/audio_event.cpp#L9)取音频资源和画板音量的乘积，并根据触发上下文调用播放。[转换器](scripts/event-audio.mjs#L43)用资源音量生成 cue，Police Files 组合含 5 个音频资源、32 个 cue，引用其中 4 个资源。尚未证明上下文音量和实际触发时序等价。[正式比较器](scripts/p1/results.mjs#L142)发现音频资源即报告缺少两侧调度观测。当前结果不能证明有漏播或错播，也无法证明播放正确。下一步应记录两端事件、实际启动时刻、资源、增益和停止时刻。

## 离线复核

在本工具目录运行，输入沿用上轮已生成的本机产物。新实验写入 artifacts，不改正式验收记录。

```powershell
$b = 'artifacts/perf12'
$o = 'artifacts/drift13'
$ref = '../../../.tmp-rive-runtime-g10'
$all = Get-Content "$b/all.log" -TotalCount 1
$prev = Get-Content "$b/preview.log" -TotalCount 1
New-Item -ItemType Directory -Path $o -Force | Out-Null
node scripts/p3/audit-solo-membership.mjs $ref "$o/membership.json"
node scripts/p3/compare-rive-runtime.mjs $ref ../../../Engine $all $prev "$b/kit/site" "$o/compare.json"
node scripts/p4/analyze-rive-drift.mjs test/evidence/solo-playback/fidelity.json "$b/current-a" "$o/surfaces.json"
node scripts/p4/compare-reference-versions.mjs "$b/kit" test/evidence/solo-playback/fidelity.json "$b/current-a" $prev $ref "$o/versions.json"
node --test test/runtime-drift.test.mjs
```

最后一条命令核对仓库内保存的证据及其与上一轮验收的关联。对照脚本中显式保留两版差异，证据一致性检查通过不表示行为或画面一致。
