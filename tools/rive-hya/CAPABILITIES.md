# Rive → HYA 能力对照与开发顺序

由 [清单脚本](scripts/capabilities.mjs) 生成。范围为 .riv 素材转换与播放，覆盖兼容注册表的全部对象和属性，并补充跨类型行为。编辑器绘图工具、协作、云服务和各平台 SDK 的每个方法不计入。功能分组参照 [Rive 功能支持](https://rive.app/docs/feature-support) 与 [官方文档目录](https://rive.app/docs/llms.txt)。

此前的 Windows 候选在[正式 P2 回放](test/evidence/p2-candidate-replay.json)中有 8/8 份官方素材通过，274/274 对帧满足 64×64 采样、预乘 RGBA 通道容差 2/255。在 8 份具名样本中，公开目标有 8 份生成组合入口，候选有 8 份。候选仍有 0 条未映射绑定诊断。

Inventory 的九个分类图标按各自行实例读取枚举，与父菜单枚举比较。绑定专项验证了两行同时高亮、互不串写和还原后的像素。

## P0 验收范围

| 项目 | 已验证 | 边界 |
| --- | --- | --- |
| P0.1 · Police Files | 仅导出可见目标的绑定。两种播放器均能改写和恢复一行案号，其他七行保持原值。 | 0.3.0 使用真实播放器的 evaluate 模式，render 首帧资源仍超时。候选另验了 WebGPU 画面变化与恢复。 |
| 列表与标量绑定 | Police Files 的八个内置头像可逐行替换、清空和随行换序。Inventory 的列表、槽位几何回写、分类图标、详情文本和数量文本按挂载实例取值。 | 物品图片选择覆盖该文件内的 ImageBase 与清空。[47 条诊断、六组逐帧对照及写入测试](test/evidence/list-scalar-bindings-47.json)。 |
| P0.2 · 列表与条件 | Police Files 悬停取反、点击回写父级编号、删除后命中、重插和换序。Inventory 的装备槽标记、医疗槽透明度、图标灯光和分类枚举按实例更新。换序后继续向原实例写入，复核数据、画面和行绘制顺序。[106 条标量诊断及专项回放](test/evidence/scalar-collections-106.json)。 | 只复用已展开的实例。剪辑不完整时仅保留动作全部可执行的独立模型监听器。Police Files 的 NEW 标记可随行写入、换序和恢复。Inventory 的四处 iconLight 跨模型引用已按官方默认实例行为归为无效条件。数字相等／不等条件支持同一实例或父模型与子实例的两个操作数。Inventory 物品禁用时叠加素材自带的前景，换序后仍按原实例读写。Police Files 整行状态尚需支持动画中的左外边距和展开后点击区域。当前转换诊断见逐素材扫描表。[分组与逐帧复验](test/evidence/scalar-collections-followup.json)。 |
| P0.3 · 兼容读取 | 分版验证 7.0–7.6，补布局父级适配、旧枚举字段、文件级转换器输入以及画板内模型实例的索引。 | 只读入已知结构。未知类型、属性、错误归属、字段类型冲突和超限仍拒绝。 |

用 [绑定复测脚本](scripts/p2/verify-scoped-bindings.mjs) 单独运行浏览器实测。以下清单刷新只做转换，画面变化与恢复检查不代表逐像素匹配官方参考。

## 组合回归与脚本交付

[组合回放](test/evidence/rig-list.json)覆盖横向与纵向列表，共 22 帧。检查模型间距、行裁剪、共享文字样式、FK 骨长、模型驱动的宿主绘制和恢复初值。

[默认选择的脚本清单](test/evidence/script-coverage.json)按整个源文件统计。完全映射 11 份，部分映射 1 份，未映射 165 份，只有资产记录 2 份，其余 435 份没有这些脚本记录。映射只说明转换器找到了对应实现。

[交付验证](test/evidence/script-delivery.json)覆盖特定子画板脚本的 7 帧原生像素对照、官方运行时的 9 组实时交互及 9 帧固定序列。详见[适用范围与复跑方式](STAGES-3-4.md)。

## 模型与状态机专项

本轮[全库播放结果](test/evidence/phase-coverage.json)记录了 614/614 份可转换素材。逐份检查 128×128 画面的首帧、推进 1/60 秒、RGBA 回读、错误和资源释放。其中 135 份仍有未映射绑定或嵌套状态机诊断，文件名和数量见记录末尾。播放检查不评估所有画面的像素差异或交互分支。

与[前次默认入口扫描](test/evidence/model-coverage.json)相比，未映射绑定从 417 条变为 342 条，嵌套状态机不完整诊断从 59 条变为 46 条。缺少字体时保留静态文本和语言信息，并报告缺失字形。

[交互回归](test/evidence/phase-routes.json)覆盖 25 组输入。连续点击按旋转后的坐标重新命中，角度由 0° 变为 36° 和 72°。三行列表换序后，最后一行的状态切换到对应实例。另验了多行全局底色同步与恢复、退出状态时触发的跨层文字写入。

与官方 WebGL2 2.57.1 比较了 90 个公式文字结果和 3 组图表改值后的稳定值。总数依次为 253、303、240，同时核对总占比和六项占比。另在 HYA 侧检查了 14 个实例绑定和 5 个带固定前缀的文字值。[复验脚本](scripts/p3/verify-computed-bindings.mjs) · [输入哈希与结果](test/evidence/computed-bindings.json)。

默认选择下未映射最多的目标（属性编号与诊断数）为 TextValueRun #268 × 32、SolidColor #37 × 20、ArtboardComponentList #800 × 19、BindablePropertyBoolean #634 × 19、BindablePropertyNumber #636 × 15、FormulaTokenValue #777 × 9、Shape #781 × 8、BindablePropertyArtboard #823 × 6、CubicMirroredVertex #83 × 6、FollowPathConstraint #363 × 6。

固定版本的 644 份素材中，614 份生成组合，219 份组合无诊断。默认选择仍有 118 份素材的 342 条绑定未映射，另有 29 份素材的 46 个嵌套状态机映射不完整。两组可能重叠。

bidirectional_binding_source 的 62 层在 Chrome 中复测了布尔与数字写入、进入退出态及再次激活。仍有 0 条绑定未映射，涉及 costume_db_artboard 的嵌套画板切换。transition_self_comparator_test 验证同帧变化、隔帧触发、等值写入、列表增删和嵌套的布尔、文字、颜色条件。复用相同动画名的图层另用 HYA 轨迹检查。

[模型逐帧对照](test/evidence/model-binding-replay.json)使用官方 WebGL2 2.57.1，10 组共 106／106 对 64×64 RGBA 采样帧通过，最大通道差 2/255。按相同输入分别回放两轮，检查模型读数、事件和资源释放。另用同版官方 Canvas 追踪延迟提交的绘制对象，将 HYA 的相机视口换算到画布坐标，96 对可见帧核对绘制顺序。事件专用素材没有可见几何。

复跑命令为 `node scripts/p1/verify.mjs --p2 --preview --compare-2.57.1 <rive-runtime> <Engine> model-binding-`。动态时长按实例推进，混合中修改时长保留原进度。位置动画回写会同步更新数字文本。

[索引文字对照](test/evidence/model-index-replay.json)使用同一命令的 `model-index-` 入口，20／20 对帧通过。原两份时长素材隐藏文字，数字公式无法直接写入文字字段。解除隐藏的副本仍显示作者原文。列表副本另选文件内已有的公式与字符串转换组，按零基索引显示 1、101、201 等，前两项换序后检查全部 12 行。

事件按来源画板和事件 ID 解析。扫描中 5 个监听输入缺少事件 ID，关联 1 条不可触发的绑定动作。另有 2 条数字公式缺少字符串转换。这些记录独立保留诊断，不计为可执行映射。

[事件 ID 对照](test/evidence/event-identity.json)使用 `event-identity` 入口，24／24 对帧通过。单监听器与分组监听器在下一帧各报告一次 reply。目标没有接收者时仅报告给宿主，不回送给发送者。缺失 ID 的同名监听器不触发。

默认选择的[全库转换](test/evidence/phase-coverage.json)分别统计未选画板、已挂载但未启用的状态机与映射不完整的实例。引用环仅断开环内边，保留环外入口与无环子树。能够生成组合不代表所有行为均已复现。

[浏览器记录](test/evidence/phase-routes.json)覆盖空入口、分层触发、模型条件、过渡写入、嵌套触发、子项点击、异构行及文字／颜色复制。播放时传入 listCapacity 范围内的行数据，类型不合法时回滚整笔事务。模型展开限制为 32 层，单次创建最多 16,384 个实例。

模型挂载按实例路径解析，支持跨层引用和独立组件的私有状态。递归类型按实际实例分层展开，遇到实例环或 64 层上限会报告截断。运行时新增行仍受 32 层限制。数字转换器可为绘制、文本和计算结果读取动态操作数。多级插值分别保留进度，双向算术链逆序回写，不可逆或找不到目标的绑定保留诊断。

用 node scripts/p3/verify-binding-projections.mjs <rive-runtime> 检查五份官方素材的源地址、读写方向与组件隔离。默认入口片段可将数字关键帧写入模型，并按实例路径触发嵌套回调。条件重入、混合时钟和工作区裁剪未纳入这条路径。

运行 node scripts/p3/summarize-corpus-playback.mjs <全库播放报告> 汇总默认转换，运行 node scripts/p3/verify-model-routes.mjs <rive-runtime> <Engine> test/evidence/phase-routes.json --phase 复核 Chrome 行为。当前[官方播放器逐帧对照](test/evidence/phase-replay.json)覆盖 8 份素材，274/274 对帧通过，最大通道差 2/255。用 node scripts/p3/verify-model-replay.mjs --phase <rive-runtime> <完整回放报告> [超时重测报告...] 核对播放器、素材、场景、两次构建哈希、逐帧结果和资源释放。

当前[绑定边缘对照](test/evidence/phase-edges.json)使用 Rive WebGL2 2.57.1，覆盖列表动画、行索引条件、数字格式、颜色透传、焦点元素初始画面、指针离开、嵌套触发、图片替换、零时长插值和列表坐标回写。另对照了 Solo 嵌套布局切换，并验证索引越界、名称与枚举选择、折叠分支的写回时机。33 帧逐像素检查全部 256×256 RGBA，超差像素合计 0，最大通道差 2/255。

运行 `node scripts/p3/verify-corpus-playback.mjs <rive-runtime> <Engine>` 检查所有可转换素材的首帧、推进一帧及资源释放。运行 `node scripts/p3/verify-binding-edges.mjs <rive-runtime> <Engine> test/evidence/phase-edges.json` 检查动态绑定，并对 11 份素材逐像素对照。interpolation_zero_duration 仍保留 BindablePropertyNumber #636 的绑定诊断，画面验证范围限定为本次输入序列。两项结果分别写入 artifacts 下独立目录，像素容差保持 2/255。

## 动画、布局与画面保真度

历史[双轴摇杆、路径跟随、距离约束、父时间线、复合遮罩、混合、布局与网格](test/evidence/spatial-motion.json)共 292 对帧，最大通道差 2/255。每个场景回放两次，检查全图、状态、非空画面、运动与资源释放。

用 node scripts/p1/verify.mjs --p2 --preview --shared-target <rive-runtime> <Engine> <专项> 分别采集 dual-axis、spatial-motion、timed-child、animated-masks、dual-collision、paint-mix、mesh-space、percent-layout、grid-layout，再用 node scripts/p3/verify-spatial-motion.mjs <九个报告路径> 核验。

动态参数、布局、滚动条、分区平铺及轮廓网格另有转换和运行时测试。测试范围见 [P1 用例](test/p1-fidelity-extensions.test.mjs)、[集合与绑定](test/collection-runtime.test.mjs)及[网格](test/mesh-constraint-conversion.test.mjs)。这些测试只覆盖所列组合。

## 建议迭代

独立资源与绘制专项覆盖字体、Blob、外部画板替换、Manifest、WGSL 模块、签名字符过滤及虚线。官方 GridBoxLayout 的两个固定视口各回放 12 帧，其中一组含两次行列数修改。两组最大通道差均为 0。输入回执、脚本移除对照和原始报告哈希见[专项记录](test/evidence/independent-resources-and-drawing.json)。

父时间线驱动两个独立子状态机时，布尔和数值输入均经过两轮回放。两个用例共 40 对帧，最大通道差 1/255。Police Files 头像列表和 Inventory 槽位另有 72 对帧，最大通道差 2/255。[素材、报告哈希与结果](test/evidence/nested-input-collections.json)。

| 顺序 | 工作 | 验收方式 |
| --- | --- | --- |
| P1.1 | 对齐独立 HYA 绘制（V03–V08、T01、L01） | Eight Planets、Police Files 和 Inventory 的逐帧像素与绘制顺序见[当前候选证据](test/evidence/p2-candidate-replay.json)。[绘制与输入专项](test/evidence/p1-draw-text-input.json)记录绘制目标切换、嵌套遮罩、逐字变换、沿折线排版、可编辑字形及四组 Inventory 回归。 |
| P1.2 | 集合行为与脚本复用（C01–C05、L05–L06） | 已验证多格占用、交换回滚、取消、悬停渐显与横纵两份素材的惯性。未知脚本保留降级诊断，不执行任意源码。 |
| P2 | 嵌套状态机与动画混合（A04、S03）；后续扩展转换器（D06–D08） | [专项回放](test/evidence/p2-state-blends.json)覆盖逐实例输入与触发器、直接和一维混合、退出时间与中途反向。[增量验证](test/evidence/model-rig-path-audio.json)覆盖模型权重。嵌套布尔转换器链的奇偶回写已按行实例对照两轮，见[本轮专项](test/evidence/state-converters-and-events.json)。 |
| P3 | 时间轴事件与音频（S07–S08） | [专项记录](test/evidence/p3-timeline-events.json)覆盖嵌套与目标事件、静态载荷和浏览器音频生命周期。[本轮专项](test/evidence/state-converters-and-events.json)补验瞬时切换、400 ms 混合和重入初始状态的事件顺序和三种 WAV 编码的实际输出波形。 |
| 后续 | 补逐顶点动画、组合路径效果、文本输入与可访问性（R01–R02、V07、T02–T03、S05–S06） | 按能力建立单项素材与组合压力样本。验证极限姿态、路径长度、中文预编辑、焦点与辅助技术。 |
| 持续 | 跟踪格式与脚本协议（I01、C06–C07） | 为新增类型、字段、模块和着色器建立最小样本、资源限制与拒绝路径，验证后才扩展白名单。 |

GPU Canvas 使用固定官方 JS 运行器和测试宿主执行原始 Wasm，再用 WebGPU 回放指令。动态网格、图片采样和同步嵌套画板共 84 帧，256×256 逐通道差异为 0。另查最终画布可见性。[脚本参考与像素验证](test/evidence/gpu-canvas.json)保留了旧版 shader_module_new 的拒绝记录。未覆盖完整 C++ 播放器和进程隔离。

## 支持范围

对照目标为已发布 0.3.0 SDK 和本工作区候选播放器，均从研发工具导出。候选能力尚未据此认定为公开发布。按功能行计数，一行可能涉及多个类型，不计算笼统的兼容率。

| 状态 | 0.3.0 | 候选 | 含义 |
| --- | --- | --- | --- |
| 已映射 | 2 | 2 | 可独立执行本行明确列出的语义，画质另验 |
| 部分 | 30 | 49 | 有独立映射，受属性、拓扑、样本或保真度限制 |
| 未证实 | 19 | 0 | 缺少可执行映射或充分证据，按未支持规划 |
| 外部 | 2 | 2 | 依赖官方运行时与宿主 |
| 烘焙 | 1 | 1 | 离线固定序列，运行时不可重新求值 |

共 54 行。能力结论由 [人工映射表](scripts/capability-map.mjs) 维护，脚本核验类型、证据路径和转换快照。源码链接用于定位审核依据。未证实行链接到检查过的入口或注册定义。仅解析、样本命中、账本声明和零警告都不能证明播放正确。

## 上游素材读取

对上游 [621f2a2e2](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/include/rive/generated/core_registry.hpp) 的 tests/unit_tests/assets 目录逐个读取 Git 中的 .riv 原件。427 份中 407 份通过严格二进制读取，涉及 261 种类型。此处不执行脚本、状态机或渲染。测试库含旧版与边界用例，比例不代表用户素材成功率。

| 文件版本 | 总数 | 读取成功 | 首先触发的拒绝原因 |
| --- | --- | --- | --- |
| 7.0 | 306 | 287 | E_RIVE_UNKNOWN_PROPERTY × 7、E_RIVE_UNKNOWN_OBJECT × 11、E_RIVE_TOC_INVALID × 1 |
| 7.1 | 23 | 23 | — |
| 7.2 | 40 | 39 | E_RIVE_TOC_INVALID × 1 |
| 7.3 | 58 | 58 | — |

### 默认选区转码

对读取通过的 407 份原件，直接使用首画板和候选目标，不传外部附件、许可清单或手工选区。399 份生成 HYA v3，其中 399 份带组合入口，174 份没有转换诊断。逐份结果与输入哈希见 JSON 的 fixtures.conversions。

| 未生成组合的样本 | 首个错误或组合诊断 | 位置 |
| --- | --- | --- |
| [library_scope_edge_test.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/library_scope_edge_test.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=0].contents |
| [nested_library_scope_test.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/nested_library_scope_test.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=0].contents |
| [hosted_image_file.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/hosted_image_file.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=45008].contents |
| [out_of_band/walle.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/out_of_band/walle.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=370].contents |
| [hosted_audio_file.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/hosted_audio_file.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=55368].contents |
| [hosted_font_file.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/hosted_font_file.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=43276].contents |
| [layout/matrix/matrix_font.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/layout/matrix/matrix_font.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=1].contents |
| [layout/matrix/matrix_image.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/layout/matrix/matrix_image.riv) | E_RIVE_ASSET_LICENSE | $.riv.assets[id=2].contents |

E_RIVE_ASSET_LICENSE 表示需要先提供外部资源的不可变清单与权利记录。E_RIVE_CONVERT_FORMAT 需用默认画板最小复现。下方八素材另有明确选区，同名文件的默认结果和具名结果要分开看。

### 各版本读取失败的最小定位

| 版本 | 上游样本 | 首个失败对象 | 属性 | 拒绝原因 |
| --- | --- | --- | --- | --- |
| 7.0 | [looping_timeline_events.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/looping_timeline_events.riv) | Event #128 | 396 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [shapetest.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/shapetest.riv) | $.riv.objects[typeKey=9][index=10] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [dependency_test.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/dependency_test.riv) | $.riv.objects[typeKey=9][index=11] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [two_artboards.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/two_artboards.riv) | $.riv.objects[typeKey=9][index=6] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [trim_path_linear.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/trim_path_linear.riv) | $.riv.objects[typeKey=9][index=13] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [circle_clips.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/circle_clips.riv) | $.riv.objects[typeKey=9][index=24] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [draw_rule_cycle.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/draw_rule_cycle.riv) | $.riv.objects[typeKey=9][index=6] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [fix_rectangle.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/fix_rectangle.riv) | $.riv.objects[typeKey=9][index=14] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [component_stateful_vm_instance.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/component_stateful_vm_instance.riv) | Artboard #1 | 951 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [juice.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/juice.riv) | $.riv.objects[typeKey=9][index=15] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.2 | [stateful_component_image_test.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/stateful_component_image_test.riv) | LayoutComponent #409 | LayoutComponent.width #7 | E_RIVE_TOC_INVALID |
| 7.0 | [off_road_car.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/off_road_car.riv) | $.riv.objects[typeKey=9][index=27] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [tape.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/tape.riv) | $.riv.objects[typeKey=112][index=52] | — | E_RIVE_UNKNOWN_OBJECT |
| 7.0 | [component_stateful_vm_instance_2.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/component_stateful_vm_instance_2.riv) | Artboard #1 | 951 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [component_stateful.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/component_stateful.riv) | Artboard #1 | 951 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [list_focus_order.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/list_focus_order.riv) | Artboard #1 | 951 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [focus_traversal.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/focus_traversal.riv) | Artboard #1 | 951 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [library_with_text_and_image.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/library_with_text_and_image.riv) | $.riv.header.toc.fieldTypes | DataConverterToString.colorFormat #766 | E_RIVE_TOC_INVALID |
| 7.0 | [echo_show_demo.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/echo_show_demo.riv) | Fill #20 | 712 | E_RIVE_UNKNOWN_PROPERTY |
| 7.0 | [jellyfish_test.riv](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/tests/unit_tests/assets/jellyfish_test.riv) | $.riv.objects[typeKey=112][index=800] | — | E_RIVE_UNKNOWN_OBJECT |

先核对新增字段的默认值和布局语义。已知编号若出现在不匹配的声明者上，应与官方读取行为对照，避免直接放宽整类检查。记录仅覆盖每个文件的首处失败。

## 八素材双目标转换

使用 [样本清单](test/corpus.json) 锁定的源哈希和选区，统一传入参考配置 2.57.1 / webgl2。表中统计实际转换输出，本步骤不启动浏览器。诊断总数包含绑定警告，每条诊断按出现次数统计。

| 素材 | 出现类型 | 出现属性 | 组合 公开／候选 | 诊断 公开／候选 | 绑定 公开／候选 | 历史像素通过／比较 |
| --- | --- | --- | --- | --- | --- | --- |
| game-menu-ad-police-files | 68 | 123 | 有 / 有 | 41 / 0 | 31 / 0 | 0 / 34 |
| inventory-demo-v2 | 102 | 177 | 有 / 有 | 229 / 36 | 195 / 0 | 0 / 34 |
| joystick-databound-keyframe | 27 | 51 | 有 / 有 | 1 / 0 | 0 / 0 | 0 / 34 |
| grid-placement-bound | 11 | 29 | 有 / 有 | 0 / 0 | 0 / 0 | 34 / 34 |
| eight-planets-grid | 72 | 175 | 有 / 有 | 23 / 7 | 0 / 0 | 0 / 36 |
| text-fit | 25 | 52 | 有 / 有 | 7 / 0 | 0 / 0 | 24 / 34 |
| text-style-background | 11 | 12 | 有 / 有 | 0 / 0 | 0 / 0 | 0 / 34 |
| double-library-with-image | 6 | 11 | 有 / 有 | 0 / 0 | 0 / 0 | 22 / 34 |

### 候选未映射绑定，按目标属性排序

| 属性键 | 声明位置 | 条数 | 素材与条数 |
| --- | --- | --- | --- |

### 重复出现的绑定组合

按素材、模型源路径、目标对象和读写方向统计。下表列出次数最多的十组，完整分组见[扫描数据](test/evidence/capability-scan.json)。

| 素材 | 模型源路径 | 目标 | 方向 | 次数 |
| --- | --- | --- | --- | --- |

### 历史画面与交互证据

表末列来自 [冻结 P2 对照](test/evidence/p2-fidelity.json)，参考 2.40.0，64×64 采样有 80 / 274 对在预算内。旧结果保留原构建身份，不能替代当前候选的整轮复测。

本轮 [Windows 回放与校验摘要](test/evidence/rig-bindings-semantics.json) 记录了八份官方素材的 274 对采样帧、IK 与蒙皮的 70 对全画面、列表绑定专项、状态事件顺序和编辑器包哈希。

[后续浏览器实测摘要](test/evidence/capability-playback.json) 按源文件、播放器与交付包校验同一背包实例。独立 HYA 在 9 条手势、166 帧的模型对照中通过。在 512×288 的 55 帧中模型一致，每帧仍有 127123–139479 个像素至少一个 RGBA 分量不同。该数值不反映差异幅度。

官方 WebGL2 2.57.1 托管背包画布及其 GPU 纹理均与参考逐像素一致。另有 9 份脚本素材的 108 帧 256×256 纹理复制无差异。两组证据仅覆盖已测素材和宿主。[集合验证](scripts/p2/verify-native-collections.mjs) · [纹理验证](scripts/p2/verify-live-textures.mjs)

## 能力矩阵

### [导入与交付](https://rive.app/docs/feature-support)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| I01 | 二进制与版本 | 部分 | 部分 | 按字段读取 7.0–7.6。只接收归属明确的文件级脚本输入。526 按空对象记录。未知类型与错误字段拒绝。 | [1](src/import/read-riv.ts) [2](test/rive-import-adversarial.test.mjs) |
| I02 | 画板、节点、原点与层级 | 部分 | 部分 | 按选区构建父子关系与本地变换。文件组织节点不保证可编辑往返。 | [1](scripts/evaluate.mjs) |
| I03 | 嵌入资源与外部附件 | 部分 | 部分 | 按源对象关联字节与许可。已验证外部字体解析、嵌入 Blob 与按哈希提供的外部 HYA 画板。外部依赖由调用方提供。 | [1](src/import/import-frozen-riv.ts) [2](editor-kit/conversion.mjs) [3](scripts/p3/verify-resource-script.mjs) |
| I04 | 清单、二进制载荷 | 未证实 | 部分 | 交付包可读 Manifest 名称、属性路径和水印配置；Blob 保留原始字节并支持替换。跨清单自动解析依赖仍待验证。 | [1](consumer/rive-assets.mjs) [2](test/resource-assets.test.mjs) |
| I05 | HYA v3 与组合包 | 部分 | 部分 | 核心可生成。组合须独立检查扩展注册、目标引用、播放器实例化和销毁。 | [1](src/convert/compiler.ts) [2](test/composition.test.mjs) |
| I06 | 实时源文件交付 | 外部 | 外部 | 可显式附带原稿，或直接传原始字节。需官方 WebGL2 宿主，可投到画布与 WebGPU 纹理。 | [1](editor-kit/delivery.mjs) [2](editor-kit/playback.mjs) |
| I07 | 固定输入序列烘焙 | 烘焙 | 烘焙 | 将脚本画面导出到图集，限 300 帧、120 FPS 和总像素预算。运行时只能重放录制轨迹。 | [1](scripts/export-script-drawing.mjs) [2](test/drawing-bindings.test.mjs) |

### [画面、路径与合成](https://rive.app/docs/editor/fundamentals/shapes-and-paths-overview)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| V01 | 基本形状 | 已映射 | 已映射 | 转换矩形、椭圆、三角形、多边形和星形的静态轮廓。形变轨道见 A03。 | [1](scripts/evaluate.mjs) |
| V02 | 自由路径与复合轮廓 | 部分 | 部分 | 处理直线与三类三次顶点、闭合与复合路径。动态列表生成的轮廓仍需验证。 | [1](scripts/evaluate.mjs) |
| V03 | 填充、描边与渐变 | 部分 | 部分 | 纯色、线性与径向渐变、填充规则、端帽、连接和固定线宽有映射。候选允许模型更新渐变端点和有序色标。图像或画板作为画笔未证实。 | [1](scripts/evaluate.mjs) |
| V04 | 边缘、透明合成与羽化 | 部分 | 部分 | 候选支持顺时针填充、非矩形内羽化的独立覆盖与零模糊偏移。核心矢量绘制支持滤色与正片叠底。候选矢量绘制新增叠加、变暗、变亮、颜色减淡与加深、强光、柔光、差值、排除、色相、饱和度、颜色和明度。需要单采样、可读的 RGBA8／BGRA8 目标、自有绘制通道、少于八层遮罩且没有独立滤镜。 | [1](scripts/evaluate.mjs) [2](test/p4-repair.test.mjs) |
| V05 | 图像与裁剪 | 部分 | 部分 | 内嵌图像、UV 裁剪和多层相交遮罩可转。已对照移动父节点与内层奇偶孔洞；反向裁剪、同一来源多个轮廓各自动画仍待验证。 | [1](scripts/evaluate.mjs) |
| V06 | Solo 与绘制顺序 | 部分 | 部分 | 支持 Solo、嵌套插槽与 DrawRules 在绘制目标前后切换。沿节点祖先查找规则，按目标依赖排序，并按当前规则值缓存绘制顺序。 | [1](scripts/evaluate.mjs) |
| V07 | 路径裁切、虚线和效果组 | 未证实 | 部分 | 候选已有路径裁切、定长虚线和描边宽度动画。直线专项覆盖五档线宽，20 对帧的全图像素与可见边界均通过。状态机可组合先裁切再虚线，关键帧可改变起止、偏移与各段长度。百分比虚线与脚本效果组仍有限制。 | [1](scripts/evaluate.mjs) [2](test/fixtures/stroke-effects.mjs) [3](test/evidence/stroke-mesh-constraints.json) |
| V08 | 位图缓存、动态遮罩 | 未证实 | 部分 | 两层遮罩的父节点动画、孔洞及边缘透明度已有整帧对照。已提交的静态几何遮罩可复用位图；动画更新后重绘。复合裁剪轮廓支持子路径和子节点变换同步采样，奇偶填充可形成反向孔洞。拓扑变化与外部纹理尚未覆盖。 | [1](scripts/evaluate.mjs) |

### [文字、布局和组件](https://rive.app/docs/editor/layouts/grid-and-stack)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| T01 | 文本段、字体和背景 | 部分 | 部分 | 支持多段、背景色与描边、换行与尺寸拟合。候选转换器用 HarfBuzz 按嵌入字体的实际字轴排版，播放器复用匹配的完整文本段。改写、重新断行或缺字时仍用宿主字体路径。 | [1](scripts/evaluate.mjs) [2](scripts/font-metrics.mjs) [3](test/harfbuzz.test.mjs) [4](test/text-observations.test.mjs) |
| T02 | 字形特性和修改器 | 未证实 | 部分 | 单个样式 run 支持静态字符范围、位移、旋转、缩放、沿折线或三次曲线排版，以及状态机驱动的逐字透明度。三次曲线路径已通过官方播放器整帧像素与墨迹边界对照。动态范围与多样式组合仍待覆盖。 | [1](scripts/glyph-transform.mjs) [2](scripts/font-metrics.mjs) [3](test/draw-input.test.mjs) |
| T03 | 可编辑文本、光标与选区 | 未证实 | 部分 | 可将内嵌字体的普通输入框转为 HYA 可编辑布局，复用原编辑器的预编辑、选区与光标。单行密码字段分别保存编辑值和掩码显示。多行密码及真实输入需单独验收。 | [1](scripts/editable-text.mjs) [2](test/draw-input.test.mjs) |
| L01 | 行列、内在尺寸与自适应 | 部分 | 部分 | 支持行列、反向、换行、RTL、绝对定位、百分比、填充、最小／最大约束。文字与宽高绑定能触发重排。状态机可驱动像素单位的四边间距、定位、边框、行列间隙、宽高约束、宽高比和弹性基准。百分比宽高、间距、定位、最小与最大尺寸、弹性基准可按原单位动画。动态切换单位和部分布局枚举仍受限。 | [1](scripts/evaluate.mjs) [2](scripts/flow-layout.mjs) [3](scripts/p2/verify-flow-layout.mjs) [4](test/flow-layout.test.mjs) |
| L02 | Grid、跨格与位置绑定 | 部分 | 部分 | 可执行已识别的轨道、位置和跨度绑定。候选静态放置支持负索引、跨格、循环隐式轨道和自动避让；关键帧可改变行、列、跨度和从尾部计数的放置位置。可动画调整显式轨道尺寸，位置与跨度变化会增删隐式轨道并重排自动子项。尚不支持运行时替换整套显式轨道定义。 | [1](scripts/bound-properties.mjs) [2](scripts/evaluate.mjs) |
| L03 | 嵌套画板与尺寸适配 | 部分 | 部分 | 支持子实例、叶画板经 Solo／Bone 查找父级和布局适配。布局型嵌套画板可将文字内在尺寸变化传到外层及兄弟节点。运行时任意替换模板待验证。 | [1](scripts/evaluate.mjs) [2](scripts/flow-layout.mjs) [3](scripts/p2/verify-flow-layout.mjs) [4](test/source-graph.test.mjs) |
| L04 | 九宫拉伸 | 部分 | 部分 | 支持按轴切分和部分路径变形。静态图片支持按区拉伸、平铺、裁去末块超额 UV 与隐藏。矢量轮廓支持动态切线与目标尺寸。位图切线偏移和图像缩放可重建索引、顶点与 UV，包括平铺数量变化和局部不足一个单位时跳过该块。动态切换单位或分块模式仍受限。 | [1](scripts/evaluate.mjs) |
| L05 | 实例列表、增删与排序 | 部分 | 部分 | 候选支持已展开实例按身份增删改移和命中重定位，含不换行的异尺寸列表与主轴居中、末端对齐。显式设置 listCapacity 后，单轴非换行列表支持嵌套模型的动态创建、换序、替换、写回和回收。异构列表通过 {template,fields} 选择 listSlots 中的模板，整个列表共享容量。递归模型和行内嵌套列表仍受限。 | [1](scripts/nested-bindings.mjs) [2](test/live-list.test.mjs) [3](test/mixed-list.test.mjs) |
| L06 | 滚动与滚动条 | 未证实 | 部分 | 候选支持单轴横向或纵向滚动、拖动取消、衰减惯性、滚轮、视口裁剪和固定行命中。同一画板的嵌套视口支持深层优先、边界剩余滚轮位移传递，以及拖动释放后吸附到子行。关联的滚动条会随内容位置更新，可按视口比例调整滑块大小，拖动反向驱动内容，取消时还原。 | [1](scripts/collection-programs.mjs) [2](scripts/p2/verify-native-collections.mjs) |

### [关键帧、变形与骨骼](https://rive.app/docs/editor/animate-mode/animate-mode-overview)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| A01 | 时间轴、工作区与时钟 | 部分 | 部分 | 支持动画选择、变换与透明度。候选支持独立时间轴跳转并保留状态机时钟。 | [1](scripts/evaluate.mjs) [2](test/source-graph.test.mjs) |
| A02 | 插值、保持与离散键 | 部分 | 部分 | 支持保持、线性、部分三次缓动和弹性标量键。分量曲线与全部离散类型尚缺逐键对照。 | [1](scripts/evaluate.mjs) |
| A03 | 路径形变与文字轨道 | 部分 | 部分 | 支持部分作用域内顶点采样与文字布局轨道。需覆盖任意运动路径和跨循环跳转。 | [1](scripts/evaluate.mjs) |
| A04 | 嵌套动画与输入 | 部分 | 部分 | 候选按画板实例路由父级监听器的布尔、数字和触发输入；支持多层实例。父时间轴逐帧写入子输入仍有限制。 | [1](scripts/evaluate.mjs) [2](scripts/source-graph.mjs) |
| A05 | 摇杆映射 | 部分 | 部分 | 支持静态把手与特定绑定时间轴。任意双轴混合、极值和回中需独立对照。 | [1](scripts/bound-timeline.mjs) [2](test/evidence/p4-repairs.md) |
| R01 | 骨骼、蒙皮与网格 | 未证实 | 部分 | 候选支持刚性骨链的父末端定位与长度动画。刚性链 10 对帧通过。闭合填充可使用父子骨骼、每点最多四个权重，以及贝塞尔入柄和出柄各自的权重。双骨位移、子骨旋转、独立控制柄形变共 30 对帧通过。带显式 UV 和三角索引的图片网格、斜边与双骨蒙皮另有 30 对帧通过。贴图网格支持逐顶点 X／Y 关键帧及蒙皮前形变，两种网格的 244 对帧通过。轮廓顶点沿用网格的索引、UV 与权重，骨架和蒙皮可共享非根父级。可在同一实例内跨父级转换骨骼与网格坐标，支持动态父变换。遇到不可逆的网格父矩阵会拒绝该姿态。 | [1](scripts/evaluate.mjs) [2](test/fixtures/textured-mesh.mjs) [3](test/evidence/stroke-mesh-constraints.json) [4](test/evidence/rig-motion.json) |
| R02 | IK 与空间约束 | 未证实 | 部分 | 一／二骨 IK 支持同父坐标系内的动态目标、反向弯曲及静态混合强度。单链、共享链的多目标顺序、混合强度和祖先空间目标均有逐帧对照。单条长链按骨骼顺序求解。三骨、反向四骨、部分强度六骨使用 60 Hz 连续回放，逐帧核对末端位置、朝向和轮廓。单路径跟随和距离约束通过两轮官方播放器对照，共 36 对帧。按源帧率采样并映射回父空间，多轮廓和列表路径跟随仍待补充。 | [1](src/import/generated/frozen-registry.ts) [2](scripts/bone-constraints.mjs) [3](test/fixtures/bone-chain.mjs) [4](test/fixtures/long-ik.mjs) [5](test/evidence/stroke-mesh-constraints.json) [6](test/evidence/rig-motion.json) |

### [状态机、交互与事件](https://rive.app/docs/editor/state-machine/listeners)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| S01 | 状态机与分层转移 | 部分 | 部分 | 可转入口、任意、退出、动画态及部分条件组。候选支持父时间线给独立子实例的布尔／数字输入赋值。定时布尔分支通过双实例回放。无动画入口可等待事件，模型写入支持状态进入、退出及过渡开始、结束。有通配转移的退出态可再次激活。列表行和嵌套实例可以各自绑定过渡时长，混合中改写保留已有进度。未展开的子图保留诊断。 | [1](scripts/source-graph.mjs) [2](test/source-graph.test.mjs) |
| S02 | 数字、布尔与触发输入 | 已映射 | 已映射 | 普通输入和对应比较可执行。复杂条件组合仍受状态图支持范围约束。 | [1](scripts/source-graph.mjs) [2](scripts/state-inputs.mjs) |
| S03 | 直接混合、1D 混合和过渡 | 未证实 | 部分 | 候选支持固定或输入百分比直接混合、数值输入 1D 混合、退出时间和提前中断。数值 ViewModel 驱动的直接与一维混合也已通过专项回放。双轴摇杆可分别驱动两条变换时间线，支持反向和内部关键点。父时间线可驱动子状态机布尔和数字输入。双轴同写一个属性时按官方 Joystick 的 X、Y 顺序应用，Y 最后写入。外层动画状态仍按其原权重混合。 | [1](scripts/source-graph.mjs) |
| S04 | 指针监听与对齐 | 部分 | 部分 | 支持进入、离开、按下、抬起、移动和点击的部分动作。候选另支持部分对齐和嵌套命中。 | [1](scripts/source-graph.mjs) |
| S05 | 键盘、文本事件与手柄 | 未证实 | 部分 | 候选可导出键盘阶段及修饰键、焦点和文本监听、原始手柄按钮和轴。可按采样快照的标准映射标记匹配按钮及轴。浏览器回归已验证肩键往返和标准 X 事件。设备连接事件与物理手柄遍历待验。 | [1](scripts/source-graph.mjs) [2](test/draw-input.test.mjs) |
| S06 | 焦点、语义与减少动效 | 未证实 | 部分 | 可输出具有显式描述的静态节点、标题、对话框、三态与父子关系。带独立输入目标的控件可区分点击和语义操作；遍历、清焦、真实辅助技术输出和系统动效偏好仍待验证。 | [1](scripts/semantic-nodes.mjs) [2](test/semantic-nodes.test.mjs) |
| S07 | 事件、回调与外部动作 | 未证实 | 部分 | 候选支持时间轴回调、嵌套实例及目标事件，保留名称和静态数值、布尔、字符串载荷。URL 交宿主处理。支持零混合时长层的状态进入／退出事件和普通过渡的开始／完成事件，可引用同一音频资源。定时混合支持在切换帧触发源退出、目标进入及过渡开始，在混合结束时触发完成。支持通过第二次定时混合重入初始状态。动态载荷待验证。 | [1](scripts/source-graph.mjs) |
| S08 | 音频资源与播放事件 | 未证实 | 部分 | 已解析的 PCM／浮点以及 G.711 A-law／μ-law WAV 音频事件通过现有 HYA 播放接口调度。Windows Chrome 已验证循环、暂停恢复、跳转与销毁。转换命令支持本地外置 WAV，按清单核验字节后封装。其他编码与原生宿主待验证。 | [1](scripts/event-audio.mjs) [2](test/event-routing.test.mjs) [3](test/evidence/model-rig-path-audio.json) |

### [数据模型与绑定](https://rive.app/docs/editor/data-binding/overview)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| D01 | 模型、实例与引用 | 部分 | 部分 | 支持默认模型、嵌套路径及部分引用替换。候选按列表项身份和组件挂载位置隔离模型，可沿祖先路径引用其他子实例。递归类型按有限实例展开，循环实例保留诊断。任意跨模板别名仍受限。 | [1](scripts/nested-bindings.mjs) [2](test/drawing-bindings.test.mjs) |
| D02 | 标量与目标写入 | 部分 | 部分 | 数字、布尔、字符串与颜色可写入选定目标。形状坐标支持独立分量，监听器可复制文字、颜色及同类型图片标识，命中区域跟随已提交的变换。候选可更新已解析的空文本段并重定位后续段。首次透明绘制依赖播放器能力。 | [1](scripts/bound-properties.mjs) [2](test/drawing-bindings.test.mjs) |
| D03 | 枚举 | 部分 | 部分 | 保留已解析的自定义枚举顺序和默认值。系统枚举、别名和越界值不作通用承诺。 | [1](scripts/bound-properties.mjs) [2](test/live-semantics.test.mjs) |
| D04 | 绑定路径、方向与回写 | 部分 | 部分 | 按目标属性解析路径、读写与初值。位置、缩放、旋转、透明度及自定义颜色支持双向绑定。区分模型优先和属性优先，嵌套动画回写后同步刷新格式化文字。排除隐藏目标。候选保留可独立执行的嵌套模型写入。单个内嵌清单的名称路径从当前作用域向父级查找，无法解析的路径保留诊断。未投影图层与无法执行的目标保留诊断。 | [1](scripts/bound-properties.mjs) [2](scripts/nested-bindings.mjs) |
| D05 | 模型条件比较 | 部分 | 部分 | 支持数字比较、布尔和自定义枚举相等或不等。候选支持字符串和颜色相等性、数字属性间有序比较、生成列表的行索引、同帧触发器及已解析的资源和画板标识比较。任意组件引用仍需验证。 | [1](scripts/live-conditions.mjs) [2](test/live-semantics.test.mjs) |
| D06 | 触发器与自定义属性组 | 未证实 | 部分 | 候选支持模型触发脉冲、监听器写入和静态事件属性组的层级载荷；已验证跨层单次消费与子实例转发，动态属性组仍受限。候选按属性和图层处理同帧变化条件，列表插入和删除触发变化条件。支持模型属性监听、触发器转发、数值递增、级联写入与事件派发。普通状态机触发见 S02。 | [1](scripts/bound-properties.mjs) |
| D07 | 图像、字体、Blob 和画板绑定 | 未证实 | 部分 | 支持已解析的内置图片与画板切换，字体、Blob 与按哈希提供的外部画板可替换。候选可迁移兼容模型、列表顺序及同构状态机过渡。宿主按提交帧同步外部画板，子实例独立。已验证换序、旧行解绑和画板重挂；未覆盖任意嵌套工厂。 | [1](editor-kit/delivery.mjs) [2](editor-kit/artboard-slot.mjs) [3](scripts/p3/resource-script-browser.mjs) [4](scripts/p3/artboard-handoff-browser.mjs) |
| D08 | 转换器、链与公式 | 未证实 | 部分 | 候选支持布尔取反、布尔转数值、字符串透传、整数与列表长度按指定位数显示的有序组合，可绑定到嵌套文本段。列表计数公式支持括号与可精确表示的整数加减乘。监听器写回支持布尔取反及其组合的逆变换。候选可按数值生成有界列表。候选数字文本支持千分位分组、单精度加减乘除和正余数、括号、固定位数及去尾零。计算值支持动态时长、连续重定时与插值后公式。嵌套数值属性支持可逆加减乘除链的反向写入。内置幂、平方根、指数、对数和三角运算支持官方反向语义。自定义公式按官方回写规则再次求值，取整等有损运算反向透传。数字目标与数字文本可读取同一作用域的动态参数，分级插值有独立状态。未支持任意脚本转换及插值链逆运算。 | [1](scripts/bound-properties.mjs) [2](scripts/converted-text.mjs) [3](test/converted-text.test.mjs) [4](test/live-semantics.test.mjs) |

### [脚本与自定义绘制](https://rive.app/docs/scripting/protocols/overview)

| 编号 | 能力 | 0.3.0 | 候选 | 可用范围及缺口 | 核对位置 |
| --- | --- | --- | --- | --- | --- |
| C01 | 脚本资产、参数与身份 | 部分 | 部分 | 共享模块按文件顺序关联脚本入口，普通导入不执行 Wasm。只为已核验的程序组生成特定 HYA 行为。脚本名、任意代码和相同输入类型都不能证明可执行。 | [1](scripts/live-conditions.mjs) [2](test/live-semantics.test.mjs) |
| C02 | 脚本条件和监听动作 | 部分 | 部分 | 有指定布尔条件映射。候选另支持指定指针横坐标回写，未知条件不能退化为无条件跳转。 | [1](scripts/live-conditions.mjs) [2](test/source-graph.test.mjs) |
| C03 | 节点脚本和动态子画板 | 部分 | 部分 | 支持已知的子画板位置切换，候选可推进部分新建子画板的默认状态机。任意绘制可选 I06 或 I07。 | [1](scripts/script-artboard.mjs) [2](scripts/live-conditions.mjs) |
| C04 | Inventory 集合脚本 | 未证实 | 部分 | 候选支持签名素材的分类图标、仓库裁剪、余额和容量绑定、悬停渐显、单格与 2×2 背包占用、双向交换、冲突回退和取消。画面仍有边缘及材质差异。 | [1](scripts/collection-programs.mjs) [2](scripts/p2/compare-inventory-model.mjs) [3](scripts/p2/scoped-bindings-browser.mjs) |
| C05 | 布局、路径效果、转换与过渡脚本 | 未证实 | 部分 | 已逐帧对照签名网格布局的行列更新及内边距动画、共享路径效果的三次贝塞尔控制点交换、静态间隔虚线和字符过滤转换。2.57.1 缺少回调时验证线性回退。两份固定内容的幂函数支持过渡、数值转换、参数重绑和统一继承的布局缩放，数值对照官方 C++ 断言。任意 Luau 仍不执行。 | [1](scripts/power-curves.mjs) [2](scripts/p3/verify-power-curves.mjs) [3](scripts/live-conditions.mjs) [4](scripts/converted-text.mjs) [5](scripts/p1/verify.mjs) [6](test/evidence/independent-resources-and-drawing.json) |
| C06 | WGSL 着色器 | 未证实 | 部分 | RSTB v4 的 WGSL 入口、反射绑定和有序绘制已验证，交换两次绘制的顺序会改变结果。候选支持已核验 GPU Canvas 动态网格、图片采样及同步嵌套画板，复用顶点流、统一缓冲和纹理。其他模块与旧 shader_module_new 保留诊断。 | [1](editor-kit/shader-schedule.mjs) [2](editor-kit/shader-scene.mjs) [3](scripts/p3/resource-script-browser.mjs) [4](editor-kit/gpu-canvas.mjs) [5](scripts/p3/verify-gpu-canvas.mjs) [6](test/evidence/gpu-canvas.json) |
| C07 | 通用脚本、实时列表与输入 | 外部 | 外部 | 浏览器会话由官方运行时执行受支持脚本。可读写标量、操作列表、传指针与滚轮。需另验平台、脚本权限与模块依赖。 | [1](scripts/live-script-session.mjs) [2](scripts/p2/verify-live-textures.mjs) |

## 注册表与上游变动

参考播放器的 [冻结定义](src/import/generated/frozen-registry.ts) 与官方源码 [526625850](https://github.com/rive-app/rive-runtime/blob/526625850eaf34fc1263d181808ffca10cae6ac1/include/rive/generated/core_registry.hpp) 的工厂名称、类型键、属性声明者及属性键逐项吻合。另与本地上游快照 [621f2a2e2](https://github.com/rive-app/rive-runtime/blob/621f2a2e295f79a52c5fcf8c617327803f28d3c7/include/rive/generated/core_registry.hpp) 对照。这里固定提交，不推断线上最新版本。

| 项目 | 冻结 | 上游快照 | 新增 | 移除 |
| --- | --- | --- | --- | --- |
| 对象 | 288 | 288 | ScriptModuleAsset #1071 | Folder #102 |
| 属性 | 618 | 622 | TextInput.alignValue #222、ScriptModuleAsset.language #1087、TextInput.verticalAlignValue #1094、TextInput.obscured #1095、NestedArtboardLeaf.fitToLayoutParent #1098 | SemanticData.isMixed #999 |

格式读取器采用 [3e488f072](https://github.com/rive-app/rive-runtime/blob/3e488f072ff3047f61e22b42b398f244978157bb/include/rive/generated/core_registry.hpp) 的 304 种对象和 699 个字段，另保留旧版 Folder 和只读 isMixed。与上表的冻结参考播放器分别记录。新对象归入对应功能组，组内的支持状态不保证每种新对象均能播放。

[7.4–7.6 专项](test/evidence/format-76.json)扫描 644 份文件，读入 622 份。每份新版文件和最初挑选的 16 份素材去重后共 99 份生成组合入口。外部字体和图片取自该提交的测试附件。格式验证不执行 Wasm，也不判定逐帧画质。

| 版本 | 读入 | 拒绝 |
| --- | --- | --- |
| 7.0 | 289 | 20 |
| 7.1 | 23 | 0 |
| 7.2 | 39 | 1 |
| 7.3 | 185 | 1 |
| 7.4 | 21 | 0 |
| 7.5 | 32 | 0 |
| 7.6 | 33 | 0 |

八样本的原始文件出现过 137 / 305 种工厂类型及 273 / 700 个属性键。全部文件按解析结果计数，包含未选画板。640 个字段标记为可序列化，其余 60 个以 * 标识。

## 复现与更新

在本工具目录安装依赖后，运行下列命令。默认使用已保存的摘要，可离线重建。上游比较只读指定 Git 仓库的 HEAD。刷新需要同时具备冻结提交对象和八份样本。

```sh
npm run capabilities
npm run capabilities:check
node scripts/capabilities.mjs --json
node scripts/capabilities.mjs --upstream <rive-runtime>
node scripts/generate-registry-76.mjs <rive-runtime> --check
node scripts/p3/verify-format-76.mjs <rive-runtime>
node scripts/capabilities.mjs --refresh <rive-runtime>
node scripts/capabilities.mjs --playback <模型报告> <集合GPU报告> <纹理报告>
```

默认写入本页和本地 artifacts/rive-capabilities.json。--json 仅输出 JSON，--upstream 仅输出最新检出与冻结表的差异。--refresh 会重跑双目标转换并更新快照，--playback 可独立更新历史浏览器摘要。先构建再直接调用脚本。更改转换器后需重采，语义变更还须人工复核能力表。

## 完整索引

按编号查询上方的支持边界。属性按声明者列一次，继承链与各类型可见的属性键见 JSON 的 lineage 和 propertyKeys。命中数为八素材中出现该类型的样本数。末列给出严格读取通过且包含此类型的最小上游样本，供补测选材。

<details><summary>对象工厂 · 305 项</summary>

| 类型键 | 对象 | 能力 | 命中样本 | 父类型 | 最小上游样本 |
| --- | --- | --- | --- | --- | --- |
| 1 | Artboard | I02 | 8 | LayoutComponent | library_scope_edge_test.riv |
| 2 | Node | I02 | 4 | TransformComponent | rotation_constraint.riv |
| 3 | Shape | V01 | 4 | Drawable | rotation_constraint.riv |
| 4 | Ellipse | V01 | 2 | ParametricPath | distance_constraint.riv |
| 5 | StraightVertex | V02 | 3 | PathVertex | trim.riv |
| 6 | CubicDetachedVertex | V02 | 2 | CubicVertex | reuse_path_in_effect.riv |
| 7 | Rectangle | V01 | 4 | ParametricPath | rotation_constraint.riv |
| 8 | Triangle | V01 | 0 | ParametricPath | oneshotblend.riv |
| 16 | PointsPath | V02 | 3 | PointsCommonPath | trim.riv |
| 17 | RadialGradient | V03 | 1 | LinearGradient | solar-system.riv |
| 18 | SolidColor | V03 | 6 | Component | library_scope_edge_test.riv |
| 19 | GradientStop | V03 | 2 | Component | scroll_test.riv |
| 20 | Fill | V03 | 6 | ShapePaint | library_scope_edge_test.riv |
| 22 | LinearGradient | V03 | 2 | ContainerComponent | scroll_test.riv |
| 23 | Backboard | I02 | 8 | Core | library_scope_edge_test.riv |
| 24 | Stroke | V03 | 4 | ShapePaint | trim.riv |
| 25 | KeyedObject | A01 | 5 | Core | test_elastic.riv |
| 26 | KeyedProperty | A01 | 5 | Core | test_elastic.riv |
| 27 | Animation | A01 | 0 | Core | — |
| 28 | CubicEaseInterpolator | A02 | 3 | CubicInterpolator | layout/animated_cubic_participant.riv |
| 30 | KeyFrameDouble | A01 | 5 | InterpolatingKeyFrame | test_elastic.riv |
| 31 | LinearAnimation | A01 | 5 | Animation | library_export_animation_test.riv |
| 34 | CubicAsymmetricVertex | V02 | 1 | CubicVertex | parity/Tom_Morello.riv |
| 35 | CubicMirroredVertex | V02 | 1 | CubicVertex | follow_path.riv |
| 37 | KeyFrameColor | A02 | 3 | InterpolatingKeyFrame | bindable_artboard_child.riv |
| 40 | Bone | R01 | 1 | SkeletalComponent | ik_over_distance_constraint.riv |
| 41 | RootBone | R01 | 1 | Bone | ik_over_distance_constraint.riv |
| 42 | ClippingShape | V05 | 2 | Component | svg_clip_test.riv |
| 43 | Skin | R01 | 1 | ContainerComponent | complex_ik_dependency.riv |
| 44 | Tendon | R01 | 1 | Component | complex_ik_dependency.riv |
| 45 | Weight | R01 | 1 | Component | complex_ik_dependency.riv |
| 46 | CubicWeight | R01 | 1 | Weight | coin.riv |
| 47 | TrimPath | V07 | 1 | Component | trim.riv |
| 48 | DrawTarget | V06 | 1 | Component | opaque_hit_test.riv |
| 49 | DrawRules | V06 | 1 | ContainerComponent | opaque_hit_test.riv |
| 50 | KeyFrameId | A02 | 2 | InterpolatingKeyFrame | follow_path_solos.riv |
| 51 | Polygon | V01 | 0 | ParametricPath | follow_path_solos.riv |
| 52 | Star | V01 | 1 | Polygon | component_list_grouped.riv |
| 53 | StateMachine | S01 | 5 | Animation | library_export_state_machine_test.riv |
| 56 | StateMachineNumber | S02 | 1 | StateMachineInput | oneshotblend.riv |
| 57 | StateMachineLayer | S01 | 5 | StateMachineComponent | test_elastic.riv |
| 58 | StateMachineTrigger | S02 | 0 | StateMachineInput | stroke_name_test.riv |
| 59 | StateMachineBool | S02 | 1 | StateMachineInput | light_switch.riv |
| 61 | AnimationState | S01 | 5 | AdvanceableState | test_elastic.riv |
| 62 | AnyState | S01 | 5 | LayerState | test_elastic.riv |
| 63 | EntryState | S01 | 5 | LayerState | test_elastic.riv |
| 64 | ExitState | S01 | 5 | LayerState | test_elastic.riv |
| 65 | StateTransition | S01 | 5 | StateMachineLayerComponent | test_elastic.riv |
| 68 | TransitionTriggerCondition | S02 | 0 | TransitionInputCondition | stroke_name_test.riv |
| 70 | TransitionNumberCondition | S02 | 1 | TransitionValueCondition | animation_reset_cases.riv |
| 71 | TransitionBoolCondition | S02 | 1 | TransitionValueCondition | light_switch.riv |
| 73 | BlendStateDirect | S03 | 0 | BlendState | blend_test.riv |
| 75 | BlendAnimation1D | S03 | 0 | BlendAnimation | oneshotblend.riv |
| 76 | BlendState1DInput | S03 | 0 | BlendState1D | oneshotblend.riv |
| 77 | BlendAnimationDirect | S03 | 0 | BlendAnimation | blend_test.riv |
| 78 | BlendStateTransition | S03 | 0 | StateTransition | blend_test.riv |
| 81 | IKConstraint | R02 | 0 | TargetedConstraint | ik_over_distance_constraint.riv |
| 82 | DistanceConstraint | R02 | 0 | TargetedConstraint | ik_over_distance_constraint.riv |
| 83 | TransformConstraint | R02 | 0 | TransformSpaceConstraint | transform_constraint.riv |
| 84 | KeyFrameBool | A02 | 1 | InterpolatingKeyFrame | semantic/tabtest.riv |
| 87 | TranslationConstraint | R02 | 1 | TransformComponentConstraintY | translation_constraint.riv |
| 88 | ScaleConstraint | R02 | 0 | TransformComponentConstraintY | scale_constraint.riv |
| 89 | RotationConstraint | R02 | 1 | TransformComponentConstraint | rotation_constraint.riv |
| 92 | NestedArtboard | L03 | 3 | Drawable | library_export_test.riv |
| 95 | NestedStateMachine | A04 | 3 | NestedAnimation | library_export_state_machine_test.riv |
| 96 | NestedSimpleAnimation | A04 | 0 | NestedLinearAnimation | library_export_animation_test.riv |
| 98 | NestedRemapAnimation | A04 | 0 | NestedLinearAnimation | joystick_nested_remap.riv |
| 100 | Image | V05 | 3 | Drawable | hosted_image_file.riv |
| 102 | Folder | I02 | 0 | Asset | — |
| 105 | ImageAsset | I03 | 3 | DrawableAsset | hosted_image_file.riv |
| 106 | FileAssetContents | I03 | 6 | Core | custom_image_name.riv |
| 108 | MeshVertex | R01 | 0 | Vertex | — |
| 109 | Mesh | R01 | 0 | ContainerComponent | — |
| 111 | ContourMeshVertex | R01 | 0 | MeshVertex | bad_skin.riv |
| 114 | StateMachineListenerSingle | S04 | 4 | StateMachineListener | state_machine_triggers.riv |
| 115 | ListenerTriggerChange | S04 | 0 | ListenerInputChange | state_machine_triggers.riv |
| 117 | ListenerBoolChange | S04 | 1 | ListenerInputChange | light_switch.riv |
| 118 | ListenerNumberChange | S04 | 0 | ListenerInputChange | sound.riv |
| 122 | NestedTrigger | A04 | 0 | NestedInput | smi_test.riv |
| 123 | NestedBool | A04 | 1 | NestedInput | smi_test.riv |
| 124 | NestedNumber | A04 | 1 | NestedInput | smi_test.riv |
| 126 | ListenerAlignTarget | S04 | 1 | ListenerAction | interpolation_zero_duration.riv |
| 127 | CustomPropertyNumber | D06 | 0 | CustomProperty | event_on_listener.riv |
| 128 | Event | S07 | 0 | CustomPropertyGroup | vm_listener_fire_event.riv |
| 129 | CustomPropertyBoolean | D06 | 0 | CustomProperty | event_on_listener.riv |
| 130 | CustomPropertyString | D06 | 0 | CustomProperty | library_data_enum_test.riv |
| 131 | OpenUrlEvent | S07 | 0 | Event | event_on_listener.riv |
| 134 | Text | T01 | 5 | Drawable | hosted_font_file.riv |
| 135 | TextValueRun | T01 | 5 | Component | hosted_font_file.riv |
| 137 | TextStylePaint | T01 | 5 | TextStyle | hosted_font_file.riv |
| 138 | CubicValueInterpolator | A02 | 0 | CubicInterpolator | cubic_value_test.riv |
| 141 | FontAsset | I03 | 5 | FileAsset | hosted_font_file.riv |
| 142 | KeyFrameString | A02 | 0 | InterpolatingKeyFrame | component_based_conditions.riv |
| 144 | TextStyleAxis | T01 | 4 | Component | hosted_font_file.riv |
| 147 | Solo | V06 | 2 | Node | layout/solo_legacy_child.riv |
| 148 | Joystick | A05 | 1 | Component | joystick_nested_remap.riv |
| 158 | TextModifierRange | T02 | 0 | ContainerComponent | rewards_demo.riv |
| 159 | TextModifierGroup | T02 | 0 | ContainerComponent | rewards_demo.riv |
| 162 | TextVariationModifier | T02 | 0 | TextShapeModifier | — |
| 163 | CubicInterpolatorComponent | A02 | 0 | Component | modifier_test.riv |
| 164 | TextStyleFeature | T02 | 0 | Component | — |
| 165 | FollowPathConstraint | R02 | 0 | TransformSpaceConstraint | follow_path_path_0_opacity.riv |
| 168 | ListenerFireEvent | S07 | 0 | ListenerAction | vm_listener_fire_event.riv |
| 169 | StateMachineFireEvent | S07 | 1 | StateMachineFireAction | focus_bounds_moving_host.riv |
| 171 | KeyFrameCallback | S07 | 0 | KeyFrame | timeline_event_test.riv |
| 174 | ElasticInterpolator | A02 | 1 | KeyFrameInterpolator | test_elastic.riv |
| 406 | AudioAsset | S08 | 1 | ExportAudio | hosted_audio_file.riv |
| 407 | AudioEvent | S08 | 1 | Event | hosted_audio_file.riv |
| 409 | LayoutComponent | L01 | 5 | Drawable | layout/list_in_group_joins_layout.riv |
| 420 | LayoutComponentStyle | L01 | 6 | LayoutSizingStyle | layout/list_in_group_joins_layout.riv |
| 426 | ViewModelInstanceColor | D02 | 2 | ViewModelInstanceValue | scripted_color.riv |
| 427 | ViewModelInstanceListItem | L05 | 2 | Core | scripted_graph.riv |
| 428 | ViewModelInstanceValue | D01 | 0 | Component | — |
| 429 | ViewModelComponent | D01 | 0 | Core | — |
| 430 | ViewModelProperty | D01 | 0 | ViewModelComponent | — |
| 431 | ViewModelPropertyNumber | D02 | 4 | ViewModelProperty | data_converter_interpolator_reset.riv |
| 432 | ViewModelInstanceEnum | D03 | 1 | ViewModelInstanceValue | scripted_enum.riv |
| 433 | ViewModelInstanceString | D02 | 2 | ViewModelInstanceValue | scripted_string.riv |
| 434 | ViewModelPropertyList | L05 | 2 | ViewModelProperty | viewmodel_runtime_file.riv |
| 435 | ViewModel | D01 | 6 | ViewModelComponent | vm_listener_fire_event.riv |
| 436 | ViewModelPropertyViewModel | D01 | 1 | ViewModelProperty | viewmodel_runtime_file.riv |
| 437 | ViewModelInstance | D01 | 6 | ContainerComponent | vm_listener_fire_event.riv |
| 438 | DataEnumCustom | D03 | 1 | DataEnum | scripted_enum.riv |
| 439 | ViewModelPropertyEnumCustom | D03 | 1 | ViewModelPropertyEnum | scripted_enum.riv |
| 440 | ViewModelPropertyColor | D02 | 2 | ViewModelProperty | scripted_color.riv |
| 441 | ViewModelInstanceList | L05 | 2 | ViewModelInstanceValue | scripted_graph.riv |
| 442 | ViewModelInstanceNumber | D02 | 4 | ViewModelInstanceValue | data_converter_interpolator_reset.riv |
| 443 | ViewModelPropertyString | D02 | 2 | ViewModelProperty | scripted_string.riv |
| 444 | ViewModelInstanceViewModel | D01 | 1 | ViewModelInstanceValue | multitouch.riv |
| 445 | DataEnumValue | D03 | 1 | Core | scripted_enum.riv |
| 446 | DataBind | D04 | 0 | Core | — |
| 447 | DataBindContext | D04 | 4 | DataBind | scripted_color.riv |
| 448 | ViewModelPropertyBoolean | D02 | 3 | ViewModelProperty | scripted_boolean.riv |
| 449 | ViewModelInstanceBoolean | D02 | 3 | ViewModelInstanceValue | scripted_boolean.riv |
| 450 | KeyFrameUint | A02 | 3 | InterpolatingKeyFrame | layout/layout_alignment.riv |
| 451 | NestedArtboardLeaf | L03 | 3 | NestedArtboard | solo_nested_artboard_leaf.riv |
| 452 | NestedArtboardLayout | L03 | 2 | NestedArtboard | layout/solo_nested_artboard_layout.riv |
| 471 | BindablePropertyString | D02 | 0 | BindableProperty | transition_self_comparator_test.riv |
| 472 | BindablePropertyBoolean | D02 | 2 | BindableProperty | rapid_pointer_events.riv |
| 473 | BindablePropertyNumber | D02 | 2 | BindableProperty | time_based_interpolation.riv |
| 474 | BindablePropertyEnum | D03 | 1 | BindableProperty | custom_property_enum.riv |
| 475 | BindablePropertyColor | D02 | 0 | BindableProperty | time_based_interpolation.riv |
| 479 | TransitionPropertyViewModelComparator | D05 | 2 | TransitionPropertyComparator | bindable_artboard_child.riv |
| 481 | TransitionValueBooleanComparator | D05 | 2 | TransitionValueComparator | rapid_pointer_events.riv |
| 482 | TransitionViewModelCondition | D05 | 2 | TransitionCondition | bindable_artboard_child.riv |
| 483 | TransitionValueColorComparator | D05 | 0 | TransitionValueComparator | component_based_conditions.riv |
| 484 | TransitionValueNumberComparator | D05 | 1 | TransitionValueComparator | transition_artboard_condition_test.riv |
| 485 | TransitionValueEnumComparator | D05 | 1 | TransitionValueIdComparator | custom_property_enum.riv |
| 486 | TransitionValueStringComparator | D05 | 0 | TransitionValueComparator | component_based_conditions.riv |
| 487 | ListenerViewModelChange | D04 | 2 | ListenerAction | bindable_artboard_child.riv |
| 489 | DataConverterRounder | D08 | 0 | DataConverter | reset_phase.riv |
| 490 | DataConverterToString | D08 | 1 | DataConverter | library_data_enum_test.riv |
| 491 | NSlicerTileMode | L04 | 0 | Component | — |
| 493 | NSlicer | L04 | 0 | ContainerComponent | image_fit_alignment_2.riv |
| 494 | AxisY | L04 | 1 | Axis | n_slice_triangle.riv |
| 495 | AxisX | L04 | 1 | Axis | n_slice_triangle.riv |
| 496 | TransitionPropertyArtboardComparator | D05 | 0 | TransitionPropertyComparator | transition_artboard_condition_test.riv |
| 497 | TransitionArtboardCondition | D05 | 0 | TransitionViewModelCondition | transition_artboard_condition_test.riv |
| 498 | DataConverterGroupItem | D08 | 1 | Core | formula_random.riv |
| 499 | DataConverterGroup | D08 | 1 | DataConverter | formula_random.riv |
| 500 | DataConverterOperationValue | D08 | 0 | DataConverterOperation | artboard_opacity_and_transform_test.riv |
| 501 | ViewModelInstanceTrigger | D06 | 1 | ViewModelInstanceValue | vm_listener_fire_event.riv |
| 502 | ViewModelPropertyTrigger | D06 | 1 | ViewModelProperty | vm_listener_fire_event.riv |
| 503 | BindablePropertyTrigger | D06 | 0 | BindablePropertyInteger | bindable_artboard_child.riv |
| 504 | DataConverterTrigger | D08 | 2 | DataConverter | bindable_artboard_child.riv |
| 505 | TransitionValueTriggerComparator | D05 | 0 | TransitionValueComparator | bindable_artboard_child.riv |
| 506 | DashPath | V07 | 0 | ContainerComponent | stacked_path_effects.riv |
| 507 | Dash | V07 | 0 | Component | stacked_path_effects.riv |
| 508 | NSlicedNode | L04 | 1 | Node | n_slice_triangle.riv |
| 509 | ViewModelPropertyEnum | D03 | 0 | ViewModelProperty | — |
| 510 | DataEnum | D03 | 0 | Core | — |
| 511 | ViewModelPropertyEnumSystem | D03 | 0 | ViewModelPropertyEnum | — |
| 512 | DataEnumSystem | D03 | 0 | DataEnum | — |
| 513 | ForegroundLayoutDrawable | V06 | 1 | Drawable | layout/layout_fixed_fill.riv |
| 514 | DataConverterSystemDegsToRads | D08 | 0 | DataConverterOperationValue | artboard_opacity_and_transform_test.riv |
| 515 | DataConverterSystemNormalizer | D08 | 1 | DataConverterOperationValue | hide_test.riv |
| 516 | DataConverterOperation | D08 | 0 | DataConverter | — |
| 517 | DataConverterOperationViewModel | D08 | 0 | DataConverterOperation | — |
| 519 | DataConverterRangeMapper | D08 | 0 | DataConverter | data_binding_test_2.riv |
| 521 | ScrollConstraint | L06 | 2 | DraggableConstraint | layout/scroll_participant.riv |
| 522 | ScrollBarConstraint | L06 | 1 | DraggableConstraint | inventory_demo_test_v2.riv |
| 524 | ClampedScrollPhysics | L06 | 0 | ScrollPhysics | scroll_test.riv |
| 525 | ElasticScrollPhysics | L06 | 2 | ScrollPhysics | layout/scroll_participant.riv |
| 528 | BlendState1DViewModel | S03 | 0 | BlendState1D | db_health_tracker.riv |
| 529 | ScriptAsset | C01 | 1 | TextAsset | library_scope_edge_test.riv |
| 530 | DataConverterStringPad | D08 | 0 | DataConverter | data_binding_test_2.riv |
| 531 | DataConverterStringRemoveZeros | D08 | 0 | DataConverter | script_string_converter_test.riv |
| 532 | DataConverterStringTrim | D08 | 0 | DataConverter | data_binding_test.riv |
| 533 | Feather | V04 | 2 | ContainerComponent | coin.riv |
| 534 | DataConverterInterpolator | D08 | 1 | DataConverter | data_converter_interpolator_reset.riv |
| 535 | DataConverterBooleanNegate | D08 | 1 | DataConverter | nested_artboard_origin_override_test.riv |
| 536 | DataConverterFormula | D08 | 0 | DataConverter | formula_random.riv |
| 537 | FormulaToken | D08 | 0 | Core | — |
| 538 | FormulaTokenArgumentSeparator | D08 | 0 | FormulaToken | formula_random.riv |
| 539 | FormulaTokenParenthesis | D08 | 0 | FormulaToken | — |
| 540 | FormulaTokenParenthesisClose | D08 | 0 | FormulaTokenParenthesis | formula_random.riv |
| 541 | FormulaTokenOperation | D08 | 0 | FormulaToken | formula_random.riv |
| 542 | FormulaTokenFunction | D08 | 0 | FormulaTokenParenthesis | formula_random.riv |
| 543 | FormulaTokenValue | D08 | 0 | FormulaToken | formula_random.riv |
| 544 | FormulaTokenParenthesisOpen | D08 | 0 | FormulaTokenParenthesis | data_binding_test.riv |
| 545 | FormulaTokenInput | D08 | 0 | FormulaToken | formula_random.riv |
| 547 | TextFollowPathModifier | T02 | 0 | TextTargetModifier | text_follow_path_shape_length.riv |
| 548 | CustomPropertyGroup | D06 | 0 | ContainerComponent | interpolation_zero_duration.riv |
| 559 | ArtboardComponentList | L05 | 2 | Drawable | layout/list_in_group_joins_layout.riv |
| 564 | ViewModelPropertySymbolListIndex | L05 | 1 | ViewModelPropertySymbol | transition_index_condition.riv |
| 566 | ViewModelInstanceSymbolListIndex | L05 | 1 | ViewModelInstanceSymbol | transition_index_condition.riv |
| 567 | BindablePropertyInteger | D02 | 0 | BindableProperty | transition_index_condition.riv |
| 568 | DataConverterNumberToList | D08 | 0 | DataConverter | layout/layout_animation_component_list.riv |
| 569 | TextInput | T03 | 0 | Drawable | text_input.riv |
| 571 | TextInputCursor | T03 | 0 | TextInputDrawable | text_input.riv |
| 572 | TextInputText | T03 | 0 | TextInputDrawable | text_input.riv |
| 573 | TextStyle | T01 | 0 | TextStyleReference | text_input.riv |
| 574 | TextInputSelection | T03 | 0 | TextInputDrawable | text_input.riv |
| 575 | TextInputSelectedText | T03 | 0 | TextInputDrawable | — |
| 584 | ViewModelPropertyAsset | D07 | 0 | ViewModelProperty | — |
| 585 | ViewModelPropertyAssetImage | D07 | 1 | ViewModelPropertyAsset | viewmodel_runtime_file.riv |
| 586 | ViewModelInstanceAsset | D07 | 0 | ViewModelInstanceValue | — |
| 587 | ViewModelInstanceAssetImage | D07 | 1 | ViewModelInstanceAsset | bidirectional_binding_target_1.riv |
| 588 | BindablePropertyAsset | D07 | 0 | BindablePropertyId | image_binding_with_listener.riv |
| 590 | BindablePropertyList | L05 | 0 | BindableProperty | transition_self_comparator_test.riv |
| 591 | DataConverterListToLength | D08 | 1 | DataConverter | transition_self_comparator_test.riv |
| 592 | CustomPropertyColor | D06 | 0 | CustomProperty | custom_property_enum.riv |
| 593 | TransitionSelfComparator | D05 | 0 | TransitionComparator | layout_order_pointer_test.riv |
| 597 | BindablePropertyArtboard | D07 | 0 | BindablePropertyId | recursive_data_bind.riv |
| 598 | ViewModelPropertyArtboard | D07 | 1 | ViewModelProperty | databind_null_artboard_swap.riv |
| 599 | ViewModelInstanceArtboard | D07 | 1 | ViewModelInstanceValue | databind_null_artboard_swap.riv |
| 601 | TransitionValueIdComparator | D05 | 0 | TransitionValueComparator | — |
| 602 | TransitionValueAssetComparator | D05 | 0 | TransitionValueIdComparator | viewmodel_based_condition.riv |
| 603 | ScriptedDrawable | C03 | 1 | Drawable | keyboard_event_to_script.riv |
| 606 | ArtboardComponentListOverride | L05 | 0 | Component | artboard_list_overrides.riv |
| 611 | ScriptInputNumber | C01 | 0 | CustomPropertyNumber | listener_action_inputs.riv |
| 612 | ScriptInputViewModelProperty | C01 | 0 | CustomProperty | scripted_memory_leak.riv |
| 613 | CustomPropertyTrigger | D06 | 0 | CustomProperty | custom_property_enum.riv |
| 614 | StateMachineFireTrigger | S07 | 1 | StateMachineFireAction | inventory_demo_test_v2.riv |
| 616 | CustomPropertyEnum | D06 | 0 | CustomProperty | custom_property_enum.riv |
| 617 | DataConverterToNumber | D08 | 0 | DataConverter | bidirectional_binding_target_1.riv |
| 618 | ScriptInputTrigger | C01 | 0 | CustomPropertyTrigger | script_inputs_test_1.riv |
| 619 | ListPath | V02 | 0 | PointsCommonPath | list_to_path.riv |
| 621 | ScriptInputArtboard | C01 | 1 | CustomProperty | data_bind_artboard_input.riv |
| 625 | ListFollowPathConstraint | R02 | 0 | FollowPathConstraint | component_list_follow_path_distance.riv |
| 626 | ScriptInputColor | C01 | 0 | CustomPropertyColor | script_inputs_test_1.riv |
| 627 | ScriptInputString | C01 | 0 | CustomPropertyString | listener_action_inputs.riv |
| 629 | ScriptedDataConverter | C05 | 0 | DataConverter | script_color_data_test.riv |
| 630 | TransitionValueArtboardComparator | D05 | 0 | TransitionValueIdComparator | databind_artboard.riv |
| 631 | ScriptInputBoolean | C01 | 0 | CustomPropertyBoolean | listener_action_inputs.riv |
| 637 | ScriptedLayout | C05 | 0 | ScriptedDrawable | data_global_repro.riv |
| 640 | ScriptedPathEffect | C05 | 0 | ContainerComponent | reuse_path_in_effect.riv |
| 642 | ManifestAsset | I04 | 0 | FileAsset | bidirectional_binding_target_1.riv |
| 643 | DataBindPath | D04 | 0 | Core | bidirectional_binding_source.riv |
| 644 | TargetEffect | V07 | 0 | Component | reuse_path_in_effect.riv |
| 645 | GroupEffect | V07 | 0 | ContainerComponent | reuse_path_in_effect.riv |
| 646 | ScriptedListenerAction | C02 | 0 | ListenerAction | listener_action_inputs.riv |
| 647 | ScriptedTransitionCondition | C02 | 0 | TransitionCondition | scripted_transition_condition.riv |
| 648 | ArtboardListMapRule | L05 | 1 | Component | artboard_list_map_rules.riv |
| 649 | BlobAsset | I04 | 0 | FileAsset | data_bind_blob_test.riv |
| 652 | FocusActionTarget | S06 | 0 | FocusAction | focus_bounds_moving_host.riv |
| 653 | FocusData | S06 | 0 | Component | focus_bounds_moving_host.riv |
| 654 | StateMachineListener | S04 | 0 | StateMachineComponent | vm_listener_fire_event.riv |
| 658 | ListenerInputType | S04 | 0 | Core | semantic/tabtest.riv |
| 659 | ListenerInputTypeEvent | S07 | 0 | ListenerInputType | multi_listeners.riv |
| 660 | ListenerInputTypeViewModel | D04 | 0 | ListenerInputType | vm_listener_fire_event.riv |
| 662 | BindablePropertyViewModel | D01 | 0 | BindablePropertyId | scripted_viewmodel_cache.riv |
| 663 | UserInput | S05 | 0 | Core | — |
| 664 | KeyboardInput | S05 | 0 | UserInput | text_input_event.riv |
| 665 | ListenerInputTypeKeyboard | S05 | 0 | ListenerInputType | text_input_event.riv |
| 666 | ListenerInputTypeText | S05 | 0 | ListenerInputType | text_input_event.riv |
| 667 | TransitionPropertyComponentComparator | D05 | 0 | TransitionPropertyComparator | focus_test.riv |
| 668 | SemanticData | S06 | 0 | Component | solo_index_test.riv |
| 669 | ListenerInputTypeSemantic | S06 | 0 | ListenerInputType | semantic/tabtest.riv |
| 670 | SemanticInput | S06 | 0 | UserInput | semantic/tabtest.riv |
| 672 | FocusActionTraversal | S06 | 0 | FocusAction | gamepad_inputs_test.riv |
| 970 | ShaderAsset | C06 | 0 | TextAsset | scope_probe.riv |
| 972 | ScriptedInterpolator | C05 | 0 | KeyFrameInterpolator | — |
| 973 | ListenerInputTypeGamepad | S05 | 0 | ListenerInputType | gamepad_inputs_test.riv |
| 974 | GamepadInput | S05 | 0 | UserInput | gamepad_inputs_test.riv |
| 1034 | ViewModelPropertyAssetFont | D07 | 0 | ViewModelPropertyAsset | data_bind_font_test.riv |
| 1035 | ViewModelInstanceAssetFont | D07 | 0 | ViewModelInstanceAsset | data_bind_font_test.riv |
| 1037 | FocusActionClear | S06 | 0 | FocusAction | focus_test.riv |
| 1038 | TransitionFocusCondition | S06 | 0 | TransitionViewModelCondition | focus_test.riv |
| 1039 | ComponentOrigin | I02 | 0 | Component | layout/nested_artboard_origin_override.riv |
| 1043 | ViewModelPropertyAssetBlob | D07 | 0 | ViewModelPropertyAsset | data_bind_blob_test.riv |
| 1044 | ViewModelInstanceAssetBlob | D07 | 0 | ViewModelInstanceAsset | data_bind_blob_test.riv |
| 1057 | LayoutNodeStyle | L01 | 0 | LayoutSizingStyle | — |
| 1058 | GridTrack | L02 | 1 | Component | layout/hug_participant.riv |
| 1066 | LayoutParticipant | L01 | 0 | LayoutNodeStyle | layout/fixed_participant.riv |
| 1067 | KeyFrameInt | A02 | 0 | InterpolatingKeyFrame | — |
| 1068 | GridItemPlacement | L02 | 1 | Component | layout/grid_2x2.riv |
| 1069 | TextStyleBackground | T01 | 1 | ContainerComponent | text_background_feather_test.riv |
| 110 | ScriptedTransition | C05 | 0 | ScriptedDrawable | — |
| 113 | PaintImage | V05 | 0 | Component | — |
| 136 | BitmapCache | V08 | 0 | Component | — |
| 153 | SelectionStyle | T03 | 0 | Core | — |
| 154 | LayerMask | V08 | 0 | Component | — |
| 155 | ListenerInputTypePointerButton | S04 | 0 | ListenerInputType | — |
| 157 | StringTemplateArgumentString | D08 | 0 | StringTemplateArgument | — |
| 176 | StringTemplateArgumentNumber | D08 | 0 | StringTemplateArgument | — |
| 177 | DataConverterStringTemplate | D08 | 0 | DataConverter | — |
| 195 | ScriptInputBytes | C01 | 0 | CustomProperty | — |
| 198 | ScriptExport | C01 | 0 | CustomProperty | — |
| 199 | ScriptInputComponent | C01 | 0 | CustomProperty | — |
| 205 | ScriptInputVector | C01 | 0 | CustomProperty | — |
| 207 | TextStyleDecoration | T01 | 0 | ContainerComponent | — |
| 1071 | ScriptModuleAsset | C01 | 0 | FileAsset | — |
| 1089 | AngularGradient | V03 | 0 | LinearGradient | — |
| 1101 | TextStyleGlobal | T01 | 0 | TextStyleReference | — |

</details>

<details><summary>声明属性 · 700 项</summary>

| 声明者 | 键、名称与线类型 |
| --- | --- |
| AdvanceableState | 292 speed (double) |
| Animation | 55 name (string) |
| AnimationState | 149 animationId (uint) |
| Artboard | 11 originX (double) · 12 originY (double) · 236 defaultStateMachineId (uint) · 583 viewModelId (uint) |
| ArtboardComponentList | 800 listSource (uint) |
| ArtboardComponentListOverride | 856 instanceWidthUnitsValue (uint) · 858 artboardId (uint) · 859 instanceWidth (double) · 860 instanceHeight (double) · 861 instanceHeightUnitsValue (uint) · 862 instanceWidthScaleType (uint) · 863 instanceHeightScaleType (uint) |
| ArtboardListMapRule | 934 artboardId (uint) · 935 viewModelId (uint) |
| Asset | 203 name (string) |
| AudioEvent | 408 assetId (uint) |
| Axis | 675 offset (double) · 676 normalized (bool) |
| Backboard | 1148 runtimeFlags (uint) |
| BindablePropertyBoolean | 634 propertyValue (bool) |
| BindablePropertyColor | 638 propertyValue (color) |
| BindablePropertyEnum | 637 propertyValue (uint) |
| BindablePropertyId | 823 propertyValue (uint) |
| BindablePropertyInteger | 686 propertyValue (uint) |
| BindablePropertyList | 835 propertyValue (uint) |
| BindablePropertyNumber | 636 propertyValue (double) |
| BindablePropertyString | 635 propertyValue (string) |
| BitmapCache | 417 resolution (double) · 418 cacheFlags (uint) · 419 cacheEnabled (bool)\* · 420 dither (bool)\* |
| BlendAnimation | 165 animationId (uint) |
| BlendAnimation1D | 166 value (double) |
| BlendAnimationDirect | 168 inputId (uint) · 297 mixValue (double) · 298 blendSource (uint) |
| BlendState1DInput | 167 inputId (uint) |
| BlendStateTransition | 171 exitBlendAnimationId (uint) |
| Bone | 89 length (double) |
| ClippingShape | 92 sourceId (uint) · 93 fillRule (uint) · 94 isVisible (bool) |
| ColorChannels | 118 colorRed (uint)\* · 136 colorGreen (uint)\* · 210 colorBlue (uint)\* · 218 colorAlpha (uint)\* |
| Component | 4 name (string) · 5 parentId (uint) |
| ComponentOrigin | 1040 originX (double) · 1041 originY (double) |
| Constraint | 172 strength (double) |
| CubicAsymmetricVertex | 79 rotation (double) · 80 inDistance (double) · 81 outDistance (double) |
| CubicDetachedVertex | 84 inRotation (double) · 85 inDistance (double) · 86 outRotation (double) · 87 outDistance (double) |
| CubicInterpolator | 63 x1 (double) · 64 y1 (double) · 65 x2 (double) · 66 y2 (double) |
| CubicInterpolatorComponent | 337 x1 (double) · 338 y1 (double) · 339 x2 (double) · 340 y2 (double) |
| CubicMirroredVertex | 82 rotation (double) · 83 distance (double) |
| CubicWeight | 110 inValues (uint) · 111 inIndices (uint) · 112 outValues (uint) · 113 outIndices (uint) |
| CustomProperty | 449 nameId (uint) |
| CustomPropertyBoolean | 245 propertyValue (bool) |
| CustomPropertyColor | 836 propertyValue (color) |
| CustomPropertyEnum | 872 propertyValue (uint) · 873 enumId (uint) |
| CustomPropertyNumber | 243 propertyValue (double) |
| CustomPropertyString | 246 propertyValue (string) |
| CustomPropertyTrigger | 869 fire (uint)\* · 870 propertyValue (uint) |
| Dash | 692 length (double) · 693 lengthIsPercentage (bool) |
| DashPath | 690 offset (double) · 691 offsetIsPercentage (bool) |
| DataBind | 586 propertyKey (uint) · 587 flags (uint) · 660 converterId (uint) |
| DataBindContext | 588 sourcePathIds (bytes) |
| DataBindPath | 920 path (bytes) · 921 isRelative (bool) |
| DataConverter | 662 name (string) |
| DataConverterFormula | 887 randomModeValue (uint) |
| DataConverterGroupItem | 679 converterId (uint) |
| DataConverterInterpolator | 756 duration (double) · 757 interpolationType (uint) · 758 interpolatorId (uint) |
| DataConverterNumberToList | 816 viewModelId (uint) |
| DataConverterOperation | 682 operationType (uint) |
| DataConverterOperationValue | 681 operationValue (double) |
| DataConverterOperationViewModel | 711 sourcePathIds (bytes) |
| DataConverterRangeMapper | 713 interpolationType (uint) · 714 interpolatorId (uint) · 715 flags (uint) · 716 minInput (double) · 717 maxInput (double) · 718 minOutput (double) · 719 maxOutput (double) |
| DataConverterRounder | 669 decimals (uint) |
| DataConverterStringPad | 743 length (uint) · 744 text (string) · 745 padType (uint) |
| DataConverterStringTemplate | 485 openDelimiter (string) · 486 closeDelimiter (string) |
| DataConverterStringTrim | 746 trimType (uint) |
| DataConverterToString | 764 flags (uint) · 765 decimals (uint) · 766 colorFormat (string) |
| DataEnumCustom | 572 name (string) |
| DataEnumSystem | 709 enumType (uint) |
| DataEnumValue | 578 key (string) · 579 value (string) |
| DistanceConstraint | 177 distance (double) · 178 modeValue (uint) |
| DraggableConstraint | 722 directionValue (uint) |
| DrawRules | 121 drawTargetId (uint) |
| DrawTarget | 119 drawableId (uint) · 120 placementValue (uint) |
| Drawable | 23 blendModeValue (uint) · 129 drawableFlags (uint) · 450 additiveAmount (uint) · 1132 drawingPass (int) |
| DrawableAsset | 207 height (double) · 208 width (double) |
| ElasticInterpolator | 405 easingValue (uint) · 406 amplitude (double) · 407 period (double) |
| ElasticScrollPhysics | 728 friction (double) · 729 speedMultiplier (double) · 730 elasticFactor (double) |
| Event | 395 trigger (uint)\* |
| ExportAudio | 530 volume (double) |
| Feather | 748 spaceValue (uint) · 749 strength (double) · 750 offsetX (double) · 751 offsetY (double) · 752 inner (bool) |
| FileAsset | 204 assetId (uint) · 359 cdnUuid (bytes) · 362 cdnBaseUrl (string) |
| FileAssetContents | 212 bytes (bytes) · 911 signature (bytes) |
| Fill | 40 fillRule (uint) |
| FocusActionTarget | 952 targetId (uint) |
| FocusActionTraversal | 1011 traversalKind (uint) |
| FocusData | 953 canFocus (bool)\* · 954 canTouch (bool)\* · 955 canTraverse (bool)\* · 956 edgeBehaviorValue (uint) · 1033 focusFlags (uint) |
| FollowPathConstraint | 363 distance (double) · 364 orient (bool) · 365 offset (bool) |
| FormulaTokenFunction | 776 functionType (uint) |
| FormulaTokenOperation | 775 operationType (uint) |
| FormulaTokenValue | 777 operationValue (double) |
| GamepadInput | 1018 mapping (uint) · 1019 inputIndex (uint) · 1020 buttonPhase (uint) · 1021 kind (uint) |
| GradientStop | 38 colorValue (color) · 39 position (double) |
| GridItemPlacement | 1047 gridColumn (int) · 1048 gridRow (int) · 1049 gridColumnSpan (uint) · 1050 gridRowSpan (uint) |
| GridTrack | 1061 collection (uint) · 1062 trackType (uint) · 1063 trackValue (double) · 1064 trackMaxType (uint) · 1065 trackMaxValue (double) |
| IKConstraint | 174 invertDirection (bool) · 175 parentBoneCount (uint) |
| Image | 206 assetId (uint) · 380 originX (double) · 381 originY (double) · 974 fit (uint) · 975 alignmentX (double) · 976 alignmentY (double) · 1076 samplerFilter (uint) · 1077 samplerWrapX (uint) · 1078 samplerWrapY (uint) |
| ImageAsset | 1073 samplerFilter (uint) · 1074 samplerWrapX (uint) · 1075 samplerWrapY (uint) |
| InterpolatingKeyFrame | 68 interpolationType (uint) · 69 interpolatorId (uint) |
| Joystick | 299 x (double) · 300 y (double) · 301 xId (uint) · 302 yId (uint) · 303 posX (double) · 304 posY (double) · 305 width (double) · 306 height (double) · 307 originX (double) · 308 originY (double) · 312 joystickFlags (uint) · 313 handleSourceId (uint) |
| KeyFrame | 67 frame (uint) |
| KeyFrameBool | 181 value (bool) |
| KeyFrameColor | 88 value (color) |
| KeyFrameDouble | 70 value (double) |
| KeyFrameId | 122 value (uint) |
| KeyFrameInt | 1068 value (int) |
| KeyFrameString | 280 value (string) |
| KeyFrameUint | 631 value (uint) |
| KeyboardInput | 971 keyType (uint) · 972 keyPhase (uint) · 973 modifiers (uint) |
| KeyedObject | 51 objectId (uint) |
| KeyedProperty | 53 propertyKey (uint) |
| LayerMask | 455 maskModeValue (uint)\* · 456 isVisible (bool)\* · 457 sourceDraws (bool)\* · 458 resolution (double) · 459 sourceId (uint) · 460 maskFlags (uint) · 461 useCustomBounds (bool)\* · 462 boundsX (double) · 463 boundsY (double) · 464 boundsWidth (double) · 465 boundsHeight (double) |
| LayerState | 536 flags (uint) |
| LayoutComponent | 7 width (double) · 8 height (double) · 196 clip (bool) · 494 styleId (uint) · 706 fractionalWidth (double) · 707 fractionalHeight (double) |
| LayoutComponentStyle | 498 gapHorizontal (double) · 499 gapVertical (double) · 504 borderLeft (double) · 505 borderRight (double) · 506 borderTop (double) · 507 borderBottom (double) · 508 marginLeft (double) · 509 marginRight (double) · 510 marginTop (double) · 511 marginBottom (double) · 512 paddingLeft (double) · 513 paddingRight (double) · 514 paddingTop (double) · 515 paddingBottom (double) · 516 positionLeft (double) · 517 positionRight (double) · 518 positionTop (double) · 519 positionBottom (double) · 523 flexBasis (double) · 524 aspectRatio (double) · 589 animationStyleType (uint) · 590 interpolationType (uint) · 591 interpolatorId (uint) · 592 interpolationTime (double) · 597 positionTypeValue (uint) · 598 flexDirectionValue (uint) · 599 directionValue (uint) · 604 flexWrapValue (uint) · 605 overflowValue (uint) · 606 intrinsicallySizedValue (bool) · 609 borderLeftUnitsValue (uint) · 610 borderRightUnitsValue (uint) · 611 borderTopUnitsValue (uint) · 612 borderBottomUnitsValue (uint) · 613 marginLeftUnitsValue (uint) · 614 marginRightUnitsValue (uint) · 615 marginTopUnitsValue (uint) · 616 marginBottomUnitsValue (uint) · 617 paddingLeftUnitsValue (uint) · 618 paddingRightUnitsValue (uint) · 619 paddingTopUnitsValue (uint) · 620 paddingBottomUnitsValue (uint) · 621 positionLeftUnitsValue (uint) · 622 positionRightUnitsValue (uint) · 623 positionTopUnitsValue (uint) · 624 positionBottomUnitsValue (uint) · 625 gapHorizontalUnitsValue (uint) · 626 gapVerticalUnitsValue (uint) · 632 layoutAlignmentType (uint) · 639 linkCornerRadius (bool) · 640 cornerRadiusTL (double) · 641 cornerRadiusTR (double) · 642 cornerRadiusBL (double) · 643 cornerRadiusBR (double) · 705 flexBasisUnitsValue (uint) · 1045 justifyItemsValue (uint) · 1059 layoutTypeValue (uint) · 546 aspectRatioAxisValue (uint) |
| LayoutNodeStyle | 1057 fractionalWidth (double) · 1058 fractionalHeight (double) · 1066 width (double) · 1067 height (double) |
| LayoutSizingStyle | 500 maxWidth (double) · 501 maxHeight (double) · 502 minWidth (double) · 503 minHeight (double) · 596 displayValue (uint) · 607 widthUnitsValue (uint) · 608 heightUnitsValue (uint) · 627 minWidthUnitsValue (uint) · 628 minHeightUnitsValue (uint) · 629 maxWidthUnitsValue (uint) · 630 maxHeightUnitsValue (uint) · 655 layoutWidthScaleType (uint) · 656 layoutHeightScaleType (uint) · 1046 justifySelfValue (uint) · 451 hugUnbounded (bool) |
| LinearAnimation | 56 fps (uint) · 57 duration (uint) · 58 speed (double) · 59 loopValue (uint) · 60 workStart (uint) · 61 workEnd (uint) · 62 enableWorkArea (bool) · 376 quantize (bool) |
| LinearGradient | 33 startY (double) · 34 endX (double) · 35 endY (double) · 42 startX (double) · 46 opacity (double) · 1103 transformX (double) · 1104 transformY (double) · 1105 transformRotation (double) · 1106 transformScaleX (double) · 1107 transformScaleY (double) |
| ListFollowPathConstraint | 888 distanceEnd (double) · 889 distanceOffset (double) |
| ListPath | 874 listSource (uint) |
| ListenerAction | 980 flags (uint) |
| ListenerAlignTarget | 240 targetId (uint) · 541 preserveOffset (bool) |
| ListenerBoolChange | 228 value (uint) |
| ListenerFireEvent | 389 eventId (uint) |
| ListenerInputChange | 227 inputId (uint) · 400 nestedInputId (uint) |
| ListenerInputType | 965 listenerTypeValue (uint) |
| ListenerInputTypeEvent | 962 eventId (uint) |
| ListenerInputTypePointerButton | 468 pointerButtonValue (uint) |
| ListenerInputTypeViewModel | 963 viewModelPathIds (bytes) |
| ListenerNumberChange | 229 value (double) |
| ListenerViewModelChange | 453 inputValue (uint) · 454 inputValueIndex (uint) |
| Mesh | 223 triangleIndexBytes (bytes) |
| MeshVertex | 215 u (double) · 216 v (double) |
| NSlicedNode | 697 initialWidth (double) · 698 initialHeight (double) · 699 width (double) · 700 height (double) |
| NSlicerTileMode | 672 patchIndex (uint) · 673 style (uint) |
| NestedAnimation | 198 animationId (uint) |
| NestedArtboard | 197 artboardId (uint) · 582 dataBindPathIds (bytes) · 895 isPaused (bool) · 907 speed (double) · 908 quantize (double) · 1014 isStateful (bool) |
| NestedArtboardLayout | 663 instanceWidth (double) · 664 instanceHeight (double) · 665 instanceWidthUnitsValue (uint) · 666 instanceHeightUnitsValue (uint) · 667 instanceWidthScaleType (uint) · 668 instanceHeightScaleType (uint) |
| NestedArtboardLeaf | 538 fit (uint) · 644 alignmentX (double) · 645 alignmentY (double) · 1098 fitToLayoutParent (bool) |
| NestedBool | 238 nestedValue (bool) |
| NestedInput | 237 inputId (uint) |
| NestedLinearAnimation | 200 mix (double) |
| NestedNumber | 239 nestedValue (double) |
| NestedRemapAnimation | 202 time (double) |
| NestedSimpleAnimation | 199 speed (double) · 201 isPlaying (bool) |
| NestedTrigger | 401 fire (uint)\* |
| Node | 9 xArtboard (double)\* · 10 yArtboard (double)\* · 13 x (double) · 14 y (double) · 806 computedLocalX (double)\* · 807 computedLocalY (double)\* · 808 computedWorldX (double)\* · 809 computedWorldY (double)\* · 810 computedWidth (double)\* · 811 computedHeight (double)\* · 864 computedRootX (double)\* · 865 computedRootY (double)\* |
| OpenUrlEvent | 248 url (string) · 249 targetValue (uint) |
| PaintImage | 269 imageSamplerFilter (uint) · 270 imageSamplerWrapX (uint) · 271 imageSamplerWrapY (uint) · 368 imageScaleY (double) · 369 imageOffsetX (double) · 410 imageOffsetY (double) · 411 imageRotation (double) · 412 imageSizeMode (uint) · 415 imageAssetId (uint) · 416 imageScaleX (double) · 487 artboardId (uint) |
| ParametricPath | 20 width (double) · 21 height (double) · 123 originX (double) · 124 originY (double) |
| Path | 128 pathFlags (uint) · 770 isHole (bool) |
| PointsCommonPath | 32 isClosed (bool) |
| Polygon | 125 points (uint) · 126 cornerRadius (double) |
| Rectangle | 31 cornerRadiusTL (double) · 161 cornerRadiusTR (double) · 162 cornerRadiusBL (double) · 163 cornerRadiusBR (double) · 164 linkCornerRadius (bool) |
| RootBone | 90 x (double) · 91 y (double) |
| ScriptAsset | 893 generatorFunctionRef (uint) · 914 isModule (bool) · 1022 serializedImplementedMethods (uint) |
| ScriptExport | 1136 bytes (bytes) |
| ScriptInputArtboard | 876 artboardId (uint) |
| ScriptInputBytes | 1135 propertyValue (bytes) |
| ScriptInputComponent | 1138 componentId (uint) |
| ScriptInputVector | 1144 x (double) · 1145 y (double) · 1146 z (double) |
| ScriptInputViewModelProperty | 866 dataBindPathIds (bytes) |
| ScriptModuleAsset | 1087 language (uint) |
| ScriptedDataConverter | 892 scriptAssetId (uint) |
| ScriptedDrawable | 848 scriptAssetId (uint) |
| ScriptedInterpolator | 1015 scriptAssetId (uint) |
| ScriptedListenerAction | 930 scriptAssetId (uint) |
| ScriptedPathEffect | 912 scriptAssetId (uint) |
| ScriptedTransition | 273 activeComponentId (uint) · 414 listSource (uint) |
| ScriptedTransitionCondition | 931 scriptAssetId (uint) |
| ScrollBarConstraint | 725 scrollConstraintId (uint) · 734 autoSize (bool) |
| ScrollConstraint | 221 virtualizeBuffer (uint) · 724 snap (bool) · 726 physicsId (uint) · 727 physicsTypeValue (uint) · 759 scrollOffsetX (double) · 760 scrollOffsetY (double) · 761 scrollPercentX (double)\* · 762 scrollPercentY (double)\* · 763 scrollIndex (double)\* · 850 virtualize (bool) · 851 infinite (bool) · 891 interactive (bool) · 894 threshold (double) · 1023 velocityX (double)\* · 1024 velocityY (double)\* · 1025 scrollActive (bool)\* · 1029 dragMultiplier (double) · 1069 computedContentWidth (double)\* · 1070 computedContentHeight (double)\* · 466 scrollFlags (uint) · 467 wheelInteractive (bool)\* |
| ScrollPhysics | 731 constraintId (uint) |
| SelectionStyle | 447 highlightColor (color) · 448 cornerRadius (double) |
| SemanticData | 982 role (uint) · 983 label (string) · 984 value (string) · 985 hint (string) · 986 headingLevel (uint) · 987 traitFlags (uint) · 988 stateFlags (uint) · 989 isExpandable (bool)\* · 990 isSelectable (bool)\* · 991 isCheckable (bool)\* · 992 isToggleable (bool)\* · 993 isRequirable (bool)\* · 994 isEnablable (bool)\* · 995 isFocusable (bool)\* · 996 isExpanded (bool)\* · 997 isSelected (bool)\* · 998 isChecked (bool)\* · 999 isMixed (bool)\* · 1000 isToggled (bool)\* · 1001 isRequired (bool)\* · 1002 isDisabled (bool)\* · 1003 isFocused (bool)\* · 1004 isHidden (bool)\* · 1005 isLiveRegion (bool)\* · 1006 isReadOnly (bool)\* · 1007 isModal (bool)\* · 1008 isObscured (bool)\* · 1009 isMultiline (bool)\* |
| SemanticInput | 1010 actionType (uint) |
| Shape | 781 length (double)\* |
| ShapePaint | 41 isVisible (bool) · 747 blendModeValue (uint) · 452 additiveAmount (uint) · 1152 inkbleed (uint) |
| Skin | 104 xx (double) · 105 yx (double) · 106 xy (double) · 107 yy (double) · 108 tx (double) · 109 ty (double) |
| SolidColor | 37 colorValue (color) |
| Solo | 296 activeComponentId (uint) |
| Star | 127 innerRadius (double) |
| StateMachineBool | 141 value (bool) |
| StateMachineComponent | 138 name (string) |
| StateMachineFireAction | 393 occursValue (uint) |
| StateMachineFireEvent | 392 eventId (uint) |
| StateMachineFireTrigger | 871 viewModelPathIds (bytes) |
| StateMachineListener | 224 targetId (uint) · 535 phaseValue (uint) · 1137 listenerFlags (uint) |
| StateMachineListenerSingle | 225 listenerTypeValue (uint) · 399 eventId (uint) · 868 viewModelPathIds (bytes) |
| StateMachineNumber | 140 value (double) |
| StateTransition | 151 stateToId (uint) · 152 flags (uint) · 158 duration (uint) · 160 exitTime (uint) · 349 interpolationType (uint) · 350 interpolatorId (uint) · 537 randomWeight (uint) |
| StraightVertex | 26 radius (double) |
| StringTemplateArgument | 481 name (string) |
| StringTemplateArgumentNumber | 483 propertyValue (double) |
| StringTemplateArgumentString | 482 propertyValue (string) |
| Stroke | 47 thickness (double) · 48 cap (uint) · 49 join (uint) · 50 transformAffectsStroke (bool) · 470 position (uint) |
| TargetEffect | 922 targetId (uint) |
| TargetedConstraint | 173 targetId (uint) |
| Tendon | 95 boneId (uint) · 96 xx (double) · 97 yx (double) · 98 xy (double) · 99 yy (double) · 100 tx (double) · 101 ty (double) |
| Text | 281 alignValue (uint) · 284 sizingValue (uint) · 285 width (double) · 286 height (double) · 287 overflowValue (uint) · 366 originX (double) · 367 originY (double) · 371 paragraphSpacing (double) · 377 originValue (uint) · 683 wrapValue (uint) · 685 verticalAlignValue (uint) · 703 fitFromBaseline (bool) · 932 textRunListSource (uint) · 1026 verticalTrimValue (uint) · 1027 verticalTrimTopValue (uint)\* · 1028 verticalTrimBottomValue (uint)\* · 315 fitFontSizeResizesBox (bool) · 446 wordBreakValue (uint) · 1126 language (string) · 1127 languageId (uint) |
| TextAsset | 926 folderPath (string) |
| TextFollowPathModifier | 779 radial (bool) · 782 orient (bool) · 783 start (double) · 784 end (double) · 785 strength (double) · 786 offset (double) |
| TextInput | 817 text (string) · 818 selectionRadius (double) · 979 multiline (bool) · 222 alignValue (uint) · 489 maxCharacters (uint) · 490 maxLines (uint) · 1094 verticalAlignValue (uint) · 1095 obscured (bool) · 1099 selectAllOnFocus (bool) · 1124 language (string) · 1125 languageId (uint) |
| TextModifierGroup | 322 x (double) · 323 y (double) · 324 opacity (double) · 328 originX (double) · 329 originY (double) · 330 scaleX (double) · 331 scaleY (double) · 332 rotation (double) · 335 modifierFlags (uint) |
| TextModifierRange | 316 unitsValue (uint) · 317 falloffFrom (double) · 318 falloffTo (double) · 319 offset (double) · 325 typeValue (uint) · 326 modeValue (uint) · 327 modifyFrom (double) · 333 clamp (bool) · 334 strength (double) · 336 modifyTo (double) · 378 runId (uint) |
| TextStyle | 274 fontSize (double) · 279 fontAssetId (uint) · 370 lineHeight (double) · 390 letterSpacing (double) |
| TextStyleAxis | 288 axisValue (double) · 289 tag (uint) |
| TextStyleBackground | 1071 cornerRadius (double) |
| TextStyleDecoration | 1149 decorationTypeValue (uint) · 1150 thickness (double) · 1151 offset (double) |
| TextStyleFeature | 356 tag (uint) · 357 featureValue (uint) |
| TextStyleGlobal | 493 artboardId (uint) |
| TextTargetModifier | 778 targetId (uint) |
| TextValueRun | 268 text (string) · 272 styleId (uint) · 1128 language (string) · 1129 languageId (uint) |
| TextVariationModifier | 320 axisTag (uint) · 321 axisValue (double) |
| TransformComponent | 15 rotation (double) · 16 scaleX (double) · 17 scaleY (double) |
| TransformComponentConstraint | 182 copyFactor (double) · 183 minValue (double) · 184 maxValue (double) · 188 offset (bool) · 189 doesCopy (bool) · 190 min (bool) · 191 max (bool) · 195 minMaxSpaceValue (uint) |
| TransformComponentConstraintY | 185 copyFactorY (double) · 186 minValueY (double) · 187 maxValueY (double) · 192 doesCopyY (bool) · 193 minY (bool) · 194 maxY (bool) |
| TransformConstraint | 372 originX (double) · 373 originY (double) |
| TransformSpaceConstraint | 179 sourceSpaceValue (uint) · 180 destSpaceValue (uint) |
| TransitionInputCondition | 155 inputId (uint) |
| TransitionNumberCondition | 157 value (double) |
| TransitionPropertyArtboardComparator | 677 propertyType (uint) |
| TransitionPropertyComponentComparator | 977 objectId (uint) · 978 propertyKey (uint) |
| TransitionValueBooleanComparator | 647 value (bool) |
| TransitionValueColorComparator | 651 value (color) |
| TransitionValueCondition | 156 opValue (uint) |
| TransitionValueIdComparator | 653 value (uint) |
| TransitionValueNumberComparator | 652 value (double) |
| TransitionValueStringComparator | 654 value (string) |
| TransitionValueTriggerComparator | 689 value (uint) |
| TransitionViewModelCondition | 650 opValue (uint) |
| TrimPath | 114 start (double) · 115 end (double) · 116 offset (double) · 117 modeValue (uint) |
| Vertex | 24 x (double) · 25 y (double) |
| ViewModel | 981 viewModelType (uint) |
| ViewModelComponent | 557 name (string) |
| ViewModelInstance | 566 viewModelId (uint) |
| ViewModelInstanceArtboard | 846 propertyValue (uint) |
| ViewModelInstanceAsset | 824 propertyValue (uint) |
| ViewModelInstanceBoolean | 593 propertyValue (bool) |
| ViewModelInstanceColor | 555 propertyValue (color) |
| ViewModelInstanceEnum | 560 propertyValue (uint) |
| ViewModelInstanceList | 966 listSource (uint) |
| ViewModelInstanceListItem | 549 viewModelId (uint) · 550 viewModelInstanceId (uint) |
| ViewModelInstanceNumber | 575 propertyValue (double) |
| ViewModelInstanceString | 561 propertyValue (string) |
| ViewModelInstanceSymbolListIndex | 814 propertyValue (uint) |
| ViewModelInstanceTrigger | 687 propertyValue (uint) · 1016 fire (uint)\* |
| ViewModelInstanceValue | 554 viewModelPropertyId (uint) |
| ViewModelInstanceViewModel | 577 propertyValue (uint) |
| ViewModelProperty | 875 symbolTypeValue (uint) · 957 componentProps (uint) |
| ViewModelPropertyEnumCustom | 574 enumId (uint) |
| ViewModelPropertyEnumSystem | 708 enumType (uint) |
| ViewModelPropertyViewModel | 565 viewModelReferenceId (uint) |
| Weight | 102 values (uint) · 103 indices (uint) |
| WorldTransformComponent | 18 opacity (double) |

</details>
