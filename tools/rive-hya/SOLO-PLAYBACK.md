# Solo 分支、嵌套状态机与本机复验

2026 年 12 月 23 日。工作区 `Engine-rive-development`，编辑器转换包 `0.1.5-workspace.8`。上一轮结果保存在 [PLAYBACK-FIXES.md](PLAYBACK-FIXES.md)。

## 转换器修复

- 将根画板内直接绑定的 Solo 编译为独立的 HYA 状态机层和离散可见性轨道。按子节点顺序解释数字，跳过约束、裁剪、焦点和语义节点。半整数向远离零的方向取整。字符串及自定义枚举按名称选择第一个匹配项。非法输入保留上一次有效选择。内部选择层不参与用户可见的根动画列表。
- 保留关键帧引用的嵌套画板，为 Solo 下的填充型嵌套布局传递父容器尺寸。对坐标系一致的嵌套节点使用现有几何输出通道。分支隐藏时停止位置写回，再次显示时在帧提交后更新。
- 将嵌套状态机的可表示内边距、矢量轮廓投影到播放器。只在状态轨道被接纳后移除重叠的时间轴形变。新增轮廓采样共享 48,000 个浮点数的预算。
- 保留原有 HYA 元数据上限。大型重复实例引用同一来源对象的首份原始字段。无绘制、无子节点的属性记录不再复制继承遮罩。[前后组合文件核对](test/evidence/solo-playback/masks.json)发现八份验收素材合计减少 2,560 处重复遮罩，删除这些字段后逐项相同。

## 动态与全量回归

[动态回放](test/evidence/phase-edges.json)包含 11 份参考对照素材的 33 帧。每帧检查 256×256 全部 RGBA，最大通道差 2/255，超差像素为零。新增的 `solo_nested_layout_switch` 三帧分别为 A、B、A。另有 5 组共 30 帧检查选择状态、画面哈希和模型值，这些行为断言不计入 33 帧参考对照。折叠测试中，显示分支后两层节点依次回写 −70 和 −42，输入 41 回传 41。隐藏分支后输入变为 63，回传值保持 41。

| 检查 | [上一轮](test/evidence/playback-fixes/preview.json) | [本轮预览](test/evidence/phase-coverage.json) | [本轮安装版](test/evidence/solo-playback/coverage.json) |
| --- | ---: | ---: | ---: |
| 输入 | 644 | 644 | 644 |
| 双帧播放与资源回收通过 | 614 | 614 | 614 |
| 无转换诊断 | 213 | 221 | 221 |
| 缺失绑定的素材 / 诊断 | 124 / 353 | 119 / 343 | 119 / 343 |
| 嵌套状态机不完整的素材 / 诊断 | 31 / 50 | 29 / 46 | 29 / 46 |

双帧检查的视口为 128×128，时间为 0 和 1/60 秒。两类诊断可能重叠。30 份输入在转换时被拒绝，涉及未知对象 13 份、未知属性 7 份、授权问题 8 份、目录表异常 2 份。两类缺口均未新增受影响素材。绑定诊断清零的素材为 `collapsable_data_binding`、`solo_index_test`、`collapsed_nested_databind`、`solo_nested_layout_switch`、`layout_solos`。嵌套状态机诊断清零的素材为 `component_list_default_state_machine` 和 `nested_collapse`。八大行星网格的默认画板仍有 6 条嵌套状态机诊断。

[编辑器回读与重导出](test/evidence/solo-playback/editor.json)覆盖 8 份正式素材，重开后全部导出包与独立 Node 转换的 SHA-256 一致。工具测试通过 353 项，AnimationEditor 测试通过 120 项，浏览器产品测试通过 10 组。

## 已知边界

- 直接模型选择限制为最多 32 个可执行选项。不会把缺少转换器、反向绑定、脚本选项或多重驱动的情况统一计为支持。大规模嵌套关键帧切换若额外内联超过 4,096 条源记录，则保留初始姿态和相应未映射诊断。
- `data_bind_solo` 仍有自定义字符串时间轴写回缺口。`databind_solo_to_enum` 仍有反向绑定和文本属性缺口。节点世界位置写回仅在嵌套挂载坐标系与根坐标系一致时采用。
- [补充比较](test/evidence/solo-playback/additional-pixels.json)中，`solo_index_test` 和 `collapsable_data_binding` 在 Rive 2.57.1 参考画面上仍有像素差异。前者在 −1 和 −0.5 两个索引处各有 4,239 个像素超差，需进一步核对参考版本的负数处理。本轮仅确认它们的选择与保持逻辑，没有将其计为像素对照通过。

## 本机正式验收

**[本轮判定](test/evidence/solo-playback/acceptance.json)仍为 8/16，整体验收未通过。** Windows 10.0.19045，NVIDIA GeForce GTX 1070 Ti，参考实现为 Rive WebGL2 2.40.0。[双浏览器原始指标汇总](test/evidence/solo-playback/fidelity.json)采用与上一轮相同的工作负载和阈值。Chrome 与 Edge 各通过采样 274/274 帧，整帧 136/274 帧，资源回收和性能采样完整性各 8/8。Police Files 音频调度仍未观测。

[对照前后两轮](test/evidence/solo-playback/replay-delta.json)，548 帧 SDK 图像哈希均相同。参考侧部分帧的哈希不同。两款浏览器的超差像素数相同。下表的像素数为每份素材最差单帧的值，阈值为每通道 2/255。CPU P95 单位为毫秒，箭头左侧是上一轮的本机测量。只有一轮前后比较，不能据此将所有变化归因于遮罩优化。

| 素材 | 每浏览器整帧通过 | 最多超差像素 | Chrome CPU P95 | Edge CPU P95 |
| --- | ---: | ---: | ---: | ---: |
| Police Files | 0/34 | 29 | 23.88 → 18.51 | 16.74 → 18.55 |
| Inventory | 0/34 | 357 | 63.03 → 58.52 | 80.63 → 59.62 |
| Joystick | 34/34 | 0 | 1.26 → 2.09 | 1.86 → 1.10 |
| Grid Placement | 34/34 | 0 | 1.70 → 1.60 | 2.23 → 1.56 |
| Eight Planets | 0/36 | 56 | 48.28 → 43.09 | 91.20 → 47.45 |
| Text Fit | 0/34 | 25 | 60.70 → 56.99 | 55.86 → 54.66 |
| Text Style Background | 34/34 | 0 | 0.84 → 1.17 | 1.14 → 0.63 |
| Double Library | 34/34 | 0 | 0.66 → 1.14 | 0.82 → 0.68 |

## 复核命令

在本工具目录用保留的原始记录重新计算。第一条 Node 命令会保存结果，因仍有未通过项而返回非零状态。

```powershell
$p = 'artifacts/perf12'
$sha = (Get-Content "$p/prepare.log" -Tail 1 | ConvertFrom-Json).kitSha256
$out = 'test/evidence/solo-playback'
$before = 'test/evidence/playback-fixes/fidelity.json'
node scripts/p4/current-pc.mjs "$p/kit" $sha "$p/current-a" $out $before
node scripts/p4/replay-delta.mjs $before artifacts/perf11/current-a $out "$p/current-a"
node scripts/p4/verify-mask-pruning.mjs artifacts/perf11/kit "$p/kit" "$out/masks.json"
```
