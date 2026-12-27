# Rive → HYA P4 准入结果

2026-12-04，正式准入 **0/32**。候选为 `1da0d533e0dd767ba07741eb13472cbc87d999c1`，使用发布版海月 0.3.0 与官方 WebGL2 2.40.0。设备 A 为 Windows 10 19045、GTX 1070 Ti，分别运行原生 D3D11 的 Chrome 158.0.8127.89 和 Edge 158.0.4370.45。设备 B 待回传。八份输入均通过固定来源、MIT 许可、长度和 SHA-256 校验。[完整矩阵](../../artifacts/p4-20261204/p4-qualification.json)

| 素材 | 单浏览器通过全分辨率像素的帧对／要求 | 现象与修复方向 |
| --- | ---: | --- |
| Police Files、Inventory、Text Fit、Text Style Background | 各 0/34 | 发布版播放器等到资源就绪截止仍未交付首帧。分别沿嵌入图像和字体的准备、提交与唤醒路径复现。 |
| Eight Planets Grid | 0/36 | SDK 在矢量描边求并时抛出 SweepLine 错误。首个排查位置为 `tessellateVectorStrokePath`。 |
| Joystick Databound Keyframe | 0/34 | 首帧可见范围相同，4.27% 的像素超出每通道容差，SSIM 为 0.98710。需核对杆与控制点的实际绘制。[首帧对照](../../artifacts/p4-20261204/joystick-databound-keyframe-first-frame.png) |
| Double Library With Image | 0/34 | 64×64 采样曾判 22 帧通过，原分辨率核对后全部超限。首帧官方全透明，SDK 在 x=281–291、y=3–13 有像素，应核对嵌套画板的初始可见性。[局部放大](../../artifacts/p4-20261204/double-library-with-image-first-frame.png) |
| Grid Placement Bound | 34/34 | 合同标为结构验证用的透明素材。像素一致，绘制、状态与输入仍有差异或缺少可比观测。 |

两个浏览器的结果相同。每个浏览器要求 274 帧对，其中 102 对实际取得双方 RGBA 并按冻结容差比较，34 对通过，68 对有像素差异，172 对缺双方画面。每次回放核对原视口、DPR、动作时钟和 SHA-256。原分辨率证据保留双方的无损数据和逐帧索引。[设备 A 原始记录](../../artifacts/p4-20261204/device-a/device.json) · [全分辨率索引](../../artifacts/p4-20261204/device-a/surfaces/index.json)

每个浏览器中，官方侧 6/8 组取得完整 30 个 GPU 计时，SDK 侧 0/8。三份能播放的 SDK 素材各完成 5 次预热和 120 帧，性能对照仍缺有效的 GPU 时间。内存字段测量浏览器 JS 堆，能耗字段积分采集期间的整卡功率。矩阵只把观测值用于定位。正式准入需要完整 11 通道及原合同的六条生命周期证据，当前候选尚未形成可通过该合同的记录。

## 复验入口

1. 在干净候选的 `tools/rive-hya` 内安装锁定的工具依赖与 `scripts/p0/reference` 的参考运行时，执行 `npm run build`。用 `node scripts/p4/prepare.mjs <rive-runtime-checkout> <Engine-build-tools> <new-kit-directory>` 生成设备包并记录 kit.json 的 SHA-256。包内带转换后的 HYA 与锁定的浏览器运行时，原始 .riv 从清单固定地址或本地参考仓库取得。
2. 本机运行 `node <kit>/device.mjs a <kit-sha256> <new-device-output> [rive-runtime-checkout]`。生成 finished.json 后用 `node scripts/p4/full.mjs <kit> <kit-sha256> <device-output> [rive-runtime-checkout]` 在同设备补采可成对绘制的全分辨率帧。退出码 1 表示存在失败，已完成记录仍可汇总。
3. 第二台 Windows 物理机解压[本候选设备 B 包](../../artifacts/p4-20261204/rive-p4-device-b-1da0d53.tar.gz)，运行 `START-P4-DEVICE-B.cmd`，回传统一打印的 `device-b-*.tar.gz`。需要 Node.js 22+、Chrome、Edge。下载八份素材时需要访问其固定的 GitHub 地址，离线时可用 `RIVE_P4_SOURCE` 指向已有参考仓库。包 SHA-256 为 `5f991851dbdb2d44ce0cf071333daa3825bfc415f3af691e9eb491620d334e14`。
4. 用 `node scripts/p4/collect.mjs <kit> <kit-sha256> <new-summary.json> <device-a> [device-b]` 从原始字节重新计算。汇总器拒绝相同物理机占用两个名额，校验候选、浏览器及附件身份。可按 `formal/<browser>/<asset>/trace.json` 及其相对附件提供原合同 trace，经原校验器重新计算后才能准入。

本轮 kit.json SHA-256 为 `8af7b7cfcdc6f7a56f7ebcf60940f55159d57aaf05346618bce4f8266641801c`。设备执行包内 111 份文件已回读校验。干净候选另存为本地增量 Git bundle，恢复所需父提交为 `405e91d3739cf8f849dea71f5132b96dac9db061`。[候选源码](../../artifacts/p4-20261204/qualification-source-1da0d53.bundle)
