# Rive → HYA 修复复验

在 Windows 10 19045、GTX 1070 Ti 上，Chrome 和 Edge 各自采得全部 274/274 对原分辨率画面，各有 96 对满足原像素阈值。旧版每个浏览器采得 102 对，34 对通过。每个浏览器均按各素材原视口、DPR、动作和两次回放核对。[逐素材结果与哈希](p4-repairs.json) · [原始矩阵](../../artifacts/p4-repair-20261204/qualification.json) · [旧版验收](p4-qualification.md)

| 问题 | 修复方法 | 同一设备上的结果 |
| --- | --- | --- |
| Police Files、Inventory、Text Fit、Text Style Background 等待资源超时 | 把先前在源码预览验证过的纹理租约和异步就绪修复装入实际 Extensions tarball，再从独立 npm 消费者加载 | 四份都交付首帧并完成 120 个测量帧，播放器销毁后租约和缓存条目均为 0 |
| Eight Planets 的描边求并抛出 SweepLine 异常 | 本地包包含圆形端帽和描边主体共享精确切点的修复，并用短竖线验证重合顶点 | 两个浏览器都得到完整 36 对画面 |
| Joystick 的方块落在错误位置，指针移动后跟随错误 | 冻结的 Rive 2.40.0 使用序列化关键帧值，2.57.1 支持绑定值。转换时区分参考语义，将适用的根坐标对齐监听器编译为数值状态输入，按指针坐标和作者指定的杆长归一化。矩形用亚像素边缘覆盖绘制 | Chrome、Edge 均由 0/34 提升到 28/34。剩余 6 对每帧最多 4 个角点像素超限，最大通道差 6/255，门限 2/255 |
| Double Library With Image 参考首帧透明，随后图像边缘不同 | 等待官方加载器在浏览器图片 load 事件中安装纹理。HYA 线性采样矩形按像素足迹计算覆盖，图像裁剪边取相交覆盖的最小值 | 两个浏览器各由 0/34 提升到 34/34 |
| SDK 无 GPU 时间，官方侧两份仅清屏的素材也无计时 | 在原绘制配置请求可用的 WebGPU timestamp-query，WebGL2 在创建实际上下文时记录清屏队列 | 8 素材 × 2 浏览器 × 2 个运行时，共 32 组，每组均有 5 次预热、120 个测量帧和 30 个有效 GPU 时间 |

候选源码为 `043dc29`，实际安装包为 `@haiyue/extensions@0.3.1-rive.3`。核对了 396 个 npm 安装文件以及构建用的 524 个 Extensions、141 个 Shader Language 源文件。Engine 和 Animation Spec 使用 npm 发布版 0.3.0。[本地候选包](../../artifacts/p4-repair-20261204/haiyue-extensions-0.3.1-rive.3.tgz) · [构建和安装哈希](../../artifacts/p4-repair-20261204/provenance.json) · [本地候选 Git bundle](../../artifacts/p4-repair-20261204/source-043dc29.bundle)

完整 P4 资格仍为 0/32。Grid Placement、Double Library 各有 34/34 对像素通过。Police Files、Inventory、Eight Planets、Text Fit、Text Style Background 仍有全分辨率画面差异。组合中同时选择线性动画和状态机时，SDK 当前无法单独跳转该线性动画的时钟，这项输入保留为缺项。正式准入还需要 11 通道、生命周期证据及第二台物理机记录。[原分辨率索引](../../artifacts/p4-repair-20261204/device-a/surfaces/index.json) · [同候选第二台设备包](../../artifacts/p4-repair-20261204/rive-p4-device-043dc29.tar.gz)

全仓 `build`、`typecheck` 和 3,203 项测试通过，转换器 71 项测试通过。着色器生成器回读核验了同一族的六份输出，Stage 9 包体检查通过。使用发布版 0.3.0 的 P0 对照也已复跑，2.57.1 的 11 项全部通过，2.40.0 重现历史记录中 Grid 和 Joystick 的四项绑定差异。[测试及日志哈希](p4-repairs.json) · [冻结版 P0](../../artifacts/p4-repair-20261204/p0-frozen.json) · [新版 P0](../../artifacts/p4-repair-20261204/p0-modern.json)
