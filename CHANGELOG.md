# Changelog

## 0.3.0 （候选，未发布）

- Engine、Extensions、Animation Spec 和 Shader Language 的候选版本均为 `0.3.0`。Extensions 的两个 peer 依赖支持 `>=0.3.0 <0.4.0`。
- HYA 的读写统一采用 v3。使用 v1／v2 素材的项目需要从创作源文件重新导出，同时核对托管资源键和音频播放模式。[升级指南](docs/engine-guide/release-notes-0.3.0.md)
- 扩展可自定义主题的 GUI 组件库，加入组合、浮层、数据、表单、内容和专项组件，以及公开入口、示例和类型测试。
- 修复技术债审计至 F42 的资源生命周期、布局／文本增量、Worker 协议、HYA 输入准入与着色器数值边界问题。
- 补齐当前验收资料的保留规则，记录经过校验的 artifacts 冷归档清理。

## 0.2.4 - 2026-11-24

- 新增聚焦入口 `@haiyue/extensions/visual-novel`，装配分支台本、分层 HYA、阅读 GUI、历史配音、读档续读与隔离回看。
- 《雾港》示例展示中英文、三章和双结局。可用独立模板试做预设、特效与条件结局。
- [发布说明](docs/engine-guide/release-notes-0.2.4.md)列出配套版本与使用入口。

## 0.2.3 （候选，未发布）

- 新增场景预加载／切换、2D 角色与相机、动作重绑、长列表／树、图集分块地图和游戏音频 focused 能力。
- 原 Tabs 增强左右图标，并补 Breadcrumb、Badge、Collapse；复用原布局、输入、主题和资源 owner。
- 修复共享渲染系统在旧场景退出时提前释放 GPU 缓冲的问题；保持最后使用者释放与资源预算。
- [候选说明](docs/engine-guide/release-notes-0.2.3.md)列出逐包版本、使用方式与支持边界；G11 正在补齐整版和真实设备资格，尚未发布。

## 0.2.2 - 2026-10-31

- 新增共享 `/layout` 与 `/gui-layout`：Flex／Grid 子集、显式文字测量、容器预设、分隔面板与稳定 ID 标签页；GUI 与 HYA 复用同一布局核心。
- GUI 增加输入归属、键盘／手柄焦点、固定 Unicode 字素编辑、真实宿主输入桥、三击全选、主题／九宫格、语义拖放及 hover cursor。
- 区域支持按需／单次／连续／禁用策略和有界像素缓存，静态 GUI 可复用，全部静止时停止呈现提交；工作附件与缓存分别计量。
- HYA 提供五个独立生产入口、组合事务、真实文字／图像绘制、增量求值及存储复用；不承诺任意 Rive 完整保真或通用脚本执行。
- 发布控制增加冻结四包、实时授权、接受后可见性等待、逐包下载哈希和中断恢复；设备验收及最终候选资格仍以 G13 记录为准。
- [0.2.2 发布说明](docs/engine-guide/release-notes-0.2.2.md)列出新增能力、升级方式与设备边界；四包已下载校验，[正式 Release](https://github.com/HaiyueStudio/Engine/releases/tag/v0.2.2)与[示例站点](https://haiyuestudio.github.io/Engine/)已发布，完整资格见 [G13 验收结论](review/engine-0.2.2/README.md)。

## 0.2.1 （候选，未发布）

- 新增稳定 `@haiyue/engine/gui` 的 `GuiToast`／`GuiToastOptions`，提供短提示显示与取消；图标由调用方拥有，不增加平台 SDK 依赖。
- 新增显式 experimental Deferred Reference / Tiled 多灯路径、完整灯表与容量诊断，以及可交互的多灯示例；默认 Forward 和稳定根入口保持原有边界。
- FrameGraph 接入真实资源依赖、无消费者步骤裁剪、临时纹理复用、有界计划缓存和按需检查器；修复运动向量、镜面及输出绑定组的诊断引用退休。
- GPU 实例支持外部状态缓冲、按视图剔除与三档 LOD、间接绘制和有界异步读回；设备恢复仍由应用重建状态。
- 多灯示例在进入交互前完成两次真实提交及 GPU 完成等待，加载时间单独保留；不在稳态逐帧等待 GPU。
- 动画文本按 `fontResource` 异步加载 OpenType 解析器，保留字体失败诊断、延迟刷新和销毁取消；收紧整组 loaders.gl 依赖范围。
- [0.2.1 候选说明](docs/engine-guide/release-notes-0.2.1.md)集中说明能力、升级和限制；[验收结论](review/engine-0.2.1/README.md)维护当前资格，历史过程资料已归档。尚未发布。

## 0.2.0 (候选，未发布)

- Engine 发布演练、CI 初始化、归档与验收器统一为四个 npm 包和 smoke/full 示例；诊断灯光与正式证据分离，独立校验候选命令、包哈希和完整产物。

- 0.2.0 发布资格新增 macOS 14+ Chrome/Metal 路径，与 Windows Chrome+Edge/独显路径二选一；正式灯光证据绑定干净提交与真实设备。修复灯光采样容量统计、Animation2D 辅助 pass 的相机反射可见性和旧测试数据布局；Shader 成本按能力重新评审。

- 当前候选为 **0.2.0**，尚未发布。用户已确认音频混音、多玩家输入、字体、动画交互和虚拟摇杆均进入本次范围；见 [0.2.0 候选说明](docs/engine-guide/release-notes-0.2.0.md)。
- 纳入 experimental `OwnerSafeAudioMixer`、`BrowserMultiplayerInput`，stable `GuiFontOptions`、`AnimationTextStyleRun` 与动画 `InteractionRuntime` 相关契约；按 ADR 0106 评审 API 基线与消费端预算。
- 新增 `@haiyue/extensions/controls` 虚拟摇杆：固定/浮动中心、区域命中、距离与死区、逐帧事件、2D/3D Entity 移动与朝向、Engine GUI 及完整输入清理；提供 Virtual Joystick 示例。本次以 0.2.0 minor 候选纳入发布。

- 0.1 首发正确性矩阵收敛为 Windows 10 22H2+ Chrome/Edge 与真实 GeForce/Radeon RX 独显；取消 Apple/Windows 集显的独立 required handoff，并将 Chrome/macOS 调整为 extended。软件与远程虚拟 adapter 继续禁止。
- 将 `@haiyue/extensions` 纳入公共 npm 包；在首批 `/animation3d`、`/gltf`、`/gltf-animation3d` 后，经 feature-freeze 漏审纠偏将 `/animation`、`/hya-state-machine`、`/spine`、`/tilemap`、`/canvas-text`、`/tween`、`/grid` 转正。glTF/Spine worker transport 与 parser 底层分别保留在 `/experimental/gltf-worker`、`/experimental/spine-worker`。
- 新增 stable `@haiyue/engine/extension-authoring` 窄 SPI，使独立渲染扩展不再依赖 engine experimental 声明；feature freeze 仍保持 active。
- 新增 stable `@haiyue/engine/diagnostics`，只返回深冻结的 frame 与 GPU resource 聚合快照；instrumentation、资源明细和 tracker 写协议继续留在 experimental。
- 冻结 `@haiyue/animation-spec` 的状态机 channel capability registry，以及 stable `/native3d` source-neutral parser/types；HYA core、binary container、2D/3D project schema 与 npm 版本继续独立演进。
- 补齐首发公共包安装/入口/lifecycle/error 文档、manifest 驱动的 Engine/HYA 黄金路径、WebGPU/灯光/NavMesh/HYA 支持边界、故障排查、贡献说明与 0.1.0 release-note candidate；不新增 WebGL2 fallback、完整 Lottie fidelity 或 mixed HYA 2D/3D 承诺。
- PBR 材质新增 `KHR_materials_transmission`/`KHR_materials_volume` 原生导入导出、编辑器持久化与基于不透明场景颜色快照的 WebGPU 折射/体积衰减路径。
- 恢复 editor 真实 gzip 门禁（初始入口 175,000 bytes），并为真实 renderer 与平面反射建立按 adapter 匹配的 P95/样本数预算、revision-bound 多设备证据和 release 聚合失败机制；未登记的 required Windows 设备不再被报告型配置伪装成绿色。
- 按运行时职责拆分 Render3DSystem、glTF loader、ResourcePool、player 与 runtime export；原入口保留编排/兼容导出，新增反向依赖与职责回流门禁。
- 将 `@haiyue/engine` 默认稳定入口从 427 个符号收敛为精确的 30 个黄金路径概念；高级能力保留在领域子入口，全仓 import 与编辑器 runtime project 生成器已原子迁移，API gate 禁止根名单漂移。
- 新增 9 个符号的稳定 `@haiyue/engine/navigation` 入口，提供共享高度场 NavMesh、代理查询、可复用路径结果和动态障碍；该能力不进入默认入口。
- 2D 物理改为可替换 backend SPI：新增 19 个符号的 `@haiyue/engine/physics/backend`，并以 opaque handle 取代 `Physics2DBody.body`、`Physics2DJoint.joint` 和公开 `physicsWorld` 对 Box2D 对象的直接暴露。这是有意的破坏式变更。
- 分离 World 逻辑帧与 FrameData 阶段修订：一次 `World.update()` 只递增一个 `frameId`，系统更新后的 Transform/Camera/Environment/SpatialIndex 通过 `phaseRevision` 统一失效，多个 RenderIntegration 共享无分配 `WorldFrameToken`。
- 建立 RenderViewFamily 多视图执行：一个 Render3DSystem 每帧只提取一次 WorldFrameState，各 view 独立完成相机、剔除、排序、uniform slot 与 LOD 选择；删除 RenderPipeline entry-local target，LOD 不再修改共享 Mesh3D。
- 修复 viewport-scissor 多相机与交互：四个 RenderView 共享一个 Render3DSystem，OrbitControl 通过归一化 `inputRegion` 直接绑定真实渲染 canvas，并让复用的 Camera3DFrameData 按 frameId/phaseRevision 刷新 SceneFrameUniform snapshot。
- 建立 importer-neutral `MaterialDescriptor` 与无状态 glTF Extension Adapter：Clearcoat、variants、纹理/UV 语义由统一 descriptor compiler 接入，支持每次加载的不可变自定义扩展集合。
- 破坏式重置 engine 稳定 API：根入口移除 serialization 聚合，core/assets/ecs/scene/systems 的实现型能力统一迁到 `@haiyue/engine/experimental`，并以逐入口预算和声明泄漏检查冻结新边界；不保留兼容 re-export。
- 修正方向光阴影 caster 正确性：caster 候选集不再依赖主相机可见列表，改由光源视锥二次裁剪；阴影 draw 共享 object table，并覆盖 Basic GPU morph/skinning 变体与 pipeline warmup。
- 固化灯光/阴影规模化的 benchmark-first 决策：Forward+/clustered、GPU light list 与级联阴影必须由真实 game、多灯和多 viewport 证据触发，当前不扩张渲染实现。
- PBR 增加 Clearcoat 双 pipeline 变体、`KHR_materials_clearcoat`、动态 UV/纹理生命周期、编辑器 inspector/runtime export，以及真实 WebGPU on/off 像素门禁。
- 普通场景统一为 `createScene → switchScene → run`；新增场景更新后的 `after-update` 帧 hook，并让 engine destroy 清理 active scene listeners 与 owner。

## 0.1.0 - 2026-07-13

- 建立海月 3D 优先的稳定包边界、生命周期、编辑器工作流、可观测性、资产管线和脚本 runtime。
- 用 `simple` / `batched` / `gpu-driven` / `diagnostic` RenderProfile 替换公开渲染布尔开关，并加入显式设备降级报告。
- 加入原生 glTF metallic-roughness PBR、directional shadow map、environment IBL、material variants 和可扩展材质 shader contract。
- examples/games 改为 manifest 驱动，统一 build policy、能力覆盖矩阵、真实 WebGPU 像素基线和 release gate。
