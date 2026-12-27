# Rive 行为差异修复与复验

本次使用 Engine-rive-development 和编辑器离线包 `0.1.5-workspace.9`。对照源为 [Rive 冻结提交](https://github.com/rive-app/rive-runtime/tree/3e488f072ff3047f61e22b42b398f244978157bb)，保留[上轮结果](RIVE-DRIFT.md)。行为修复以 WebGL2 2.57.1 为准。正式验收沿用原来的 2.40.0、原始视口和每通道 2/255 容差。

## 已验证的逻辑

1. 字符串关键帧作为离散值写入模型。播放器校验轨道内类型一致，按浮点时钟跨过键，最后一个键之后仍可接受外部写入。验证了时间轴、外部写入和未知名称保持上一有效选择。
2. 对无后续消费端的嵌套世界坐标，在本帧提交可用值。展开第一帧同步读到 −70、−42 和回传值。折叠期间停止回写，重新显示时读取新输入。
3. 选择序号跳过约束、裁剪、图层遮罩、焦点与语义元数据。数字绑定按两个 WebAssembly 参考的行为把负数映射到第 0 项，正向越界仍保持原选择。单个 Solo 独占弹性容器时，对候选项分别计算固定、填充或内容尺寸及对齐。图像按布局框处理等比适应和拉伸，文字保留字体实测小数宽度。多个并排流式兄弟的联动重排、网格和任意嵌套动态布局尚未得到这组测试的证明。
4. WebGL2 对照下，切换分支的实色矩形走轮廓覆盖路径，避免矩形快速路径在分数像素处合成出错误角点。布局图片对线性过滤器单独设置基础纹理层，采样器缓存键区分该模式。对已有曲线覆盖路径核查了 Wang 细分和极角采样。Inventory 前三帧保留原密度有 967 个超差像素，密度加倍为 5,893，关闭极角补点为 1,031。未采用这两种改法。
5. [双版本检查](scripts/p3/runtime-regression.mjs) 固定输入文件、WASM 和 JavaScript 哈希、时步及输入序列，复核模型值、选择顺序和 HYA 帧哈希。回归上限只用于发现新增差异。达到回归上限要求的帧仍按原有画面门槛计入通过或失败。

[专项测试](test/evidence/phase-edges.json) 与 [75 帧对照](test/evidence/drift-fixes/compare.json) 使用不同的输入和采样时间，不能相加作为独立样本。后一组每帧比较 256×256 全部预乘 RGBA。旧版初始折叠的 10 帧将坐标与回传值清零，新版和 HYA 保留模型初值。旧版的嵌套 B 分支、普通形状与等比图片也与新版不同。

## 在同一台设备上复跑双版本检查

保留本机安装版全量回放、预览回放及验收包目录。从 `tools/rive-hya` 执行以下 PowerShell 命令。回放目录是各自日志的第一行。输出写到本机临时实验目录，避免覆盖已签收的历史数据。

```powershell
$o = 'artifacts/drift14'
$ref = '../../../.tmp-rive-runtime-g10'
$all = Get-Content "$o/all.log" -TotalCount 1
$prev = Get-Content "$o/preview.log" -TotalCount 1
npm run test:rive-versions -- $ref ../../../Engine $all $prev "$o/kit/site" "$o/recheck.json"
node scripts/p4/compare-reference-versions.mjs "$o/kit" test/evidence/drift-fixes/fidelity.json "$o/current-a" $prev $ref "$o/recheck-versions.json"
node --test test/drift-fixes.test.mjs
```

最后一条命令核对仓库内保存的结果。它也会模拟少一帧、展开时回传延迟和新增超差像素，以检查回归判定能否拦截这些情况。

## 回归实测

[预览版](test/evidence/phase-coverage.json) 与[安装版](test/evidence/drift-fixes/coverage.json) 各处理 644 份输入。614 份完成双帧播放和资源回收。拒绝的 30 份包括 13 份未知对象、7 份未知属性、2 份无效目录和 8 份授权不满足要求。两次的诊断统计相同。[编辑器复验](test/evidence/drift-fixes/editor.json) 的八份导出包与独立转换逐字节相同。

缺失绑定由 119 份降至 118 份。仍有 29 份报告嵌套状态机不完整。完全无诊断的素材由 221 份变为 220 份。保留 Solo 的语义元数据后，`solo_index_test` 的对象 23 进入语义校验并产生一条不支持的语义节点告警。`data_bind_solo` 消除了一条缺失绑定诊断，仍有其他诊断。

| 每版 75 帧 | 模型差异帧 | 选择顺序差异帧 | 画面超差帧 | 累计超差像素 |
| --- | ---: | ---: | ---: | ---: |
| 2.57.1 上轮 | 12 | 6 | 35 | 148,793 |
| 2.57.1 本轮 | 0 | 0 | 1 | 15 |
| 2.40.0 上轮 | 22 | 6 | 37 | 174,223 |
| 2.40.0 本轮 | 10 | 0 | 3 | 112,245 |

两版共用同一组 HYA 输出。2.57.1 剩余差异是 `layout_solos` 的第 8 项，最大通道差 3/255。2.40.0 中，嵌套 B 分支有 49,152 个超差像素，布局第 7、8 项分别有 19,025 和 44,068 个。第 8 项旧版仍显示原尺寸图片，等比放大让该项与旧版的差异从 1,328 增至 44,068。当前策略优先匹配 2.57.1 的布局，不按对照版本切换播放器行为。

## 当前电脑验收

在 Windows 10.0.19045、NVIDIA GeForce GTX 1070 Ti 上使用同一套安装包重新采集。[正式结果](test/evidence/drift-fixes/acceptance.json) 为 8/16，未达标。两款浏览器各自采样通过 274/274，逐像素通过 136/274。各 8 个场景都完成了资源回收。Police Files 的音频通道缺少两端实际调度记录，当前无法判定触发、增益和停止时刻是否一致。

| 未通过素材 | 每款浏览器的超差像素 | Chrome CPU P95 毫秒 | Edge CPU P95 毫秒 |
| --- | ---: | ---: | ---: |
| Police Files | 890 | 18.39 | 20.38 |
| Inventory | 10,230 | 56.10 | 58.56 |
| Eight Planets | 1,242 | 45.98 | 43.93 |
| Text Fit | 580 | 55.24 | 54.76 |

[整帧统计](test/evidence/drift-fixes/surfaces.json) 和[上轮对比](test/evidence/drift-fixes/replay-delta.json) 显示每款浏览器累计超差 12,942 个像素。Inventory 仍占约 79%。CPU P95 逐素材有升有降，单次实测不证明整体加速。[两版整帧比较](test/evidence/drift-fixes/versions.json) 的 HYA 输出在全部 274 帧相同。2.57.1 的 Chrome 整帧通过 68/274，Joystick 和 Text Fit 仍有明显的参考版本差异。两版每份正式素材的超差像素总数均与上轮相同。切换参考版本无法解决这些偏差。
