# Inventory 圆角羽化与播放性能复测

2026-12-26，Windows 10.0.19045、GeForce GTX 1070 Ti。基线为[上一轮 .19](RIVE-PLAYBACK-21.md)，本轮为 `0.1.5-workspace.20`。正式参考沿用 Rive WebGL2 2.40.0。

**本机正式验收仍为 8/16。** Chrome 和 Edge 各比较 274 帧，各有 160 帧通过全分辨率检查。未通过项均为画面差异。Inventory 超差像素减少 29.7%，但 34 帧仍各有至少一个超差像素。[正式验收](test/evidence/pass22/acceptance.json)与[逐帧结果](test/evidence/pass22/fidelity.json)沿用原门槛。

## 对照 Rive 找到的差异

对照素材集固定的 Rive 源码版本 `3e488f072ff3047f61e22b42b398f244978157bb`，包括 `renderer/src/gpu.cpp`、`renderer/src/shaders/draw_path_common.glsl` 与 `renderer/src/rive_render_path.cpp`。

- Rive 的高斯积分纹理使用 512 个半精度值，每项由 7 个采样点积分，居中后在两端各处理 8 项。本机重新计算的 512 个值与 Rive 一致。全局替换卷积会增加偏差，因此仅在近直角连接处分别还原相交边和四点积分的贡献。
- 圆弧切线外侧的直边沿法线计算覆盖率。原先的扫描线卷积仍会混入弧段，引起暗边。本轮在最小羽化宽度保留直边结果，较宽羽化在一个设备像素内过渡。这是引擎对参考条带的近似，未按素材名称或屏幕坐标打补丁。
- 完全透明的向量保留绘制次序、遮罩身份和版本信息，延迟到可见时再生成和上传位图。初始化时建立动画节点与状态机输入索引。显式来源的纯格式转换沿用已有失效机制，同帧写入、重新绑定和失败回滚均有对应处理，依赖时间或外部调用的转换继续逐帧执行。

## 画面结果

每款浏览器分别统计两次回放，同一像素任一通道差大于 2 计一次。两款浏览器的结果一致，Inventory 的 34 帧参考像素与上一轮完全相同。

| 分辨率 | 每次回放帧数 | .19 每帧超差 | .20 每帧超差 |
| --- | ---: | ---: | ---: |
| 1280 × 720 | 1 | 43 | 11 |
| 1600 × 1200 | 1 | 22 | 14 |
| 1170 × 2532 | 15 | 8 | 7 |

[按坐标复核](test/evidence/pass22/inventory.json)从 370 降到 260，修复 110 个，新增 0 个。最大通道差仍为 4，该档由 18 个降至 4 个，其余 256 个差 3。Alpha 超差为 0。首帧 (962, 343) 和竖屏 (1012, 1440) 已达标。早期实验中恢复的首帧 (1053, 412) 在最终方案下仍差 3，保留这项缺口以避免其他分辨率回退。

优先排查 1170 × 2532 的 7 个重复位置，合计 210/260。它们是 (795, 1024)、(779, 1078)、(779, 1080)、(1061, 1108)、(519, 1261)、(884, 1440)、(959, 1440)。其余 7 份素材的 SDK 输出逐帧未变。Eight Planets、Police Files 与 Text Fit 分别仍有 62、34、36 个超差点。每款浏览器总超差 392，其中 Inventory 占 66.3%。详见[像素分布](test/evidence/pass22/surfaces.json)和[回放差异](test/evidence/pass22/replay-delta.json)。

## 首帧与慢帧

[新旧包交替复测](test/evidence/pass22/inventory-timing.json)每次启动采集 120 帧，按单次启动计算指标，再取多次启动的中位数。Edge 每版 12 次，Chrome 每版 6 次。所有配对的三项指标都缩短。单位为毫秒。

| 浏览器 | 指标 | .19 | .20 | 耗时降幅 |
| --- | --- | ---: | ---: | ---: |
| Edge | 首帧 | 7851.01 | 7526.79 | 4.1% |
| Edge | 帧耗时中位数 | 38.62 | 32.88 | 14.9% |
| Edge | CPU P95 | 49.88 | 40.08 | 19.6% |
| Chrome | 首帧 | 7677.99 | 7232.58 | 5.8% |
| Chrome | 帧耗时中位数 | 38.90 | 32.62 | 16.2% |
| Chrome | CPU P95 | 51.22 | 43.09 | 15.9% |

正式单次 Edge 首帧为 7577.25 毫秒、CPU P95 为 41.21 毫秒。首帧仍超过 7 秒。以上结果反映完整播放器在本机上的变化，无法把全部提速归因于某一项修改。

```sh
node scripts/p4/summarize-sdk-timing.mjs test/evidence/pass22 official-inventory-demo-v2 3 test/evidence/pass22/inventory-timing.json
```

## 验证

[源码](test/evidence/phase-coverage.json)及[安装包](test/evidence/pass22/coverage.json)各扫描 644 份素材，可转换的 614 份全部通过播放回归。[编辑器往返](test/evidence/pass22/editor.json) 8/8 与独立转换逐字节一致。[双版本 Rive 对照](test/evidence/pass22/compare.json)和[音频调度](test/evidence/pass22/schedule.json)通过。调度验证不涵盖扬声器声学延迟。

引擎类型检查、测试、构建、边界和公开 API 验证通过。扩展 1353 项、编辑器 120 项、转换器 370 项测试通过。
