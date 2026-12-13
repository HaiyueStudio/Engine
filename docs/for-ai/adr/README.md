# Architecture Decision Records

ADR 用于记录会长期约束多个包或多个工作流的设计决策。

## 状态

- Proposed：尚在讨论，不能作为实现依据。
- Accepted：已接受，后续实现必须遵守。
- Superseded：已被另一份 ADR 替代，保留用于解释历史。
- Rejected：已否决。

## 规则

1. 文件名使用四位递增编号和短标题。
2. Accepted ADR 不直接改写结论；方向变化时新建 ADR，并将旧 ADR 标记为 Superseded。
3. ADR 记录“为什么”和约束，不替代具体 API 文档。
4. 当前项目没有历史兼容负担。ADR 引起破坏式变更时，应在同一阶段全仓迁移，不保留旧 API 兼容层。

## 索引

- [0001：3D 优先的产品与技术方向](./0001-3d-first-product-direction.md)
- [0002：统一包命名与发布边界](./0002-package-naming-and-release-boundaries.md)
- [0003：公共 API 稳定性分层](./0003-api-stability-levels.md)
- [0004：生命周期与资源所有权模型](./0004-lifecycle-and-resource-ownership.md)
- [0005：场景与导出数据版本策略](./0005-data-format-versioning.md)
- [0006：RenderPipeline pass 调度契约](./0006-render-pipeline-pass-contract.md)
- [0007：海月品牌与包作用域](./0007-haiyue-brand-and-package-scope.md)
- [0008：统一错误与不可信数据边界](./0008-error-and-untrusted-data-contract.md)
- [0009：设备恢复与 GPU owner scope](./0009-device-recovery-and-owner-scopes.md)
- [0010：Scene、插件与渲染边界](./0010-scene-plugin-render-boundaries.md)
- [0011：编辑器状态、事件与工作流](./0011-editor-state-events-workflows.md)
- [0012：可观测性、统计基准与真实渲染回归](./0012-observability-benchmarks-render-regression.md)
- [0013：分层资产管线与受信任脚本 capability](./0013-asset-pipeline-and-trusted-script-capabilities.md)
- [0014：RenderProfile、PBR 产品闭环与 manifest 交付契约](./0014-render-product-and-delivery-contract.md)
- [0015：Scene 普通用户黄金路径与帧阶段契约](./0015-scene-golden-path.md)
- [0016：Scene Render Environment 帧快照](./0016-scene-render-environment.md)
- [0017：WGSL Shader Feature Composer](./0017-wgsl-feature-composer.md)
- [0018：统一 Scene Frame Uniform ABI](./0018-scene-frame-uniform-abi.md)
- [0019：Pipeline 异步编译与预热生命周期](./0019-pipeline-async-compilation-and-warmup.md)
- [0020：PBR Clearcoat 能力与资产契约](./0020-pbr-clearcoat-capability.md)
- [0021：灯光与阴影规模化由真实游戏基准驱动](./0021-benchmark-driven-lighting-shadow-scale.md)
- [0022：BVH Mesh LOD 的资源与空间索引边界](./0022-bvh-mesh-lod.md)
- [0023：稳定 API 边界重置](./0023-stable-api-boundary-reset.md)
- [0024：MaterialDescriptor 与 glTF Extension Adapter 边界](./0024-material-descriptor-and-gltf-extension-adapters.md)
- [0025：OrbitControl 使用归一化 viewport 输入区域](./0025-orbit-control-viewport-input-region.md)
- [0026：World 逻辑帧与 FrameData 阶段修订分离](./0026-world-frame-phase-epoch.md)
- [0027：RenderViewFamily 多视图执行模型](./0027-render-view-family-execution.md)
- [0028：最多四个独立纹理层的 Toon 材质](./0028-four-layer-toon-material.md)
- [0029：视图级时域抗锯齿与后处理帧上下文](./0029-temporal-antialiasing.md)
- [0030：网页动效使用独立可扩展运行时中间格式](./0030-web-animation-intermediate-format.md)
- [0031：动效 sprite、矢量路径与 alpha 合成运行时](./0031-animation-vector-and-compositing-runtime.md)
- [0032：动效 text/audio 与引擎原生粒子边界](./0032-animation-media-and-engine-particles.md)
- [0033：引擎原生 3D 粒子使用 view-local billboard 协议](./0033-native-3d-particle-runtime.md)
- [0034：动态模糊使用按需的 view-local motion-vector buffer](./0034-view-local-motion-blur.md)
- [0035：根稳定入口只保留 30 个黄金路径概念](./0035-root-golden-path-entrypoint.md)
- [0036：地形 NavMesh 使用共享高度场与查询期代理净空](./0036-terrain-navmesh-and-dynamic-obstacles.md)
- [0037：大型模块按运行时职责边界拆分](./0037-large-module-responsibility-boundaries.md)
- [0038：2D 物理采用统一门面和可替换 Backend SPI](./0038-physics2d-backend-spi.md)
- [0039：HYA 质量与性能由固定真实 Lottie 语料共同度量](./0039-hya-real-lottie-corpus.md)
- [0040：3D 物理复用 Backend SPI 边界并采用 Rapier adapter](./0040-physics3d-backend-spi.md)
- [0041：PBR Transmission 与 Volume 场景颜色路径](./0041-pbr-transmission-volume.md)
- [0042：Animation3D 采用来源无关的 Clip/Pose/Mixer 公共契约](./0042-animation3d-public-contract.md)
- [0043：异步 CSG 使用最小 Worker 门面与显式 Worker 失败语义](./0043-async-csg-worker-public-facade.md)
- [0044：Engine、Editor、Player 与导出 Runtime 使用统一 WebGPU-only 兼容契约](./0044-webgpu-only-compatibility-contract.md)
- [0045：逐三角形顶点分离采用非索引 Geometry3D 转换](./0045-non-indexed-triangle-separation.md)
- [0046：经纬图反射在加载阶段转换为现有 cubemap 契约](./0046-equirectangular-reflection-map.md)
- [0047：通用网格细分采用线性共享边中点转换](./0047-linear-triangle-subdivision.md)
- [0048：通用网格简化采用受约束 QEM 边折叠](./0048-constrained-qem-geometry-simplification.md)
- [0049：PBR 多方向光阴影使用固定容量 depth texture array](./0049-fixed-capacity-multi-directional-shadows.md)
- [0050：Shader 组合采用 Typed IR 与多 Authoring Frontend](./0050-typed-shader-ir-and-authoring-frontends.md)
- [0051：内置 Shader 使用构建期产物与私有 Runtime Adapter](./0051-build-time-shader-artifacts-and-runtime-adapter.md)
- [0052：预编译 Shader Artifact V2 显式表达多 Group 与 Layout 所有权](./0052-precompiled-shader-artifact-v2-and-layout-ownership.md)
- [0053：内置后处理采用 Module Family 与 Artifact V2 批量迁移](./0053-builtin-postprocess-module-family-and-production-migration.md)
- [0054：2D/UI 与 simple-3D 采用 Module Family 生产迁移](./0054-2d-ui-simple3d-shader-module-family-migration.md)
- [0055：Production Deformation 必须作为完整 Pass Family 原子迁移](./0055-atomic-production-deformation-pass-family.md)
- [0056：Production Material Lighting 必须共享生成期 Family 与 ABI](./0056-atomic-production-material-lighting-family.md)
- [0057：Specialized Rendering 与固定纹理 Utility 采用同一生成期 Family](./0057-specialized-rendering-family-and-fixed-texture-utilities.md)
- [0058：Typed Compute 副作用与生产 Compute Family](./0058-typed-compute-effects-and-production-family.md)
- [0059：GLSL ES 3.00 后端只验证 Typed IR 可移植性](./0059-glsl-es300-backend-feasibility-boundary.md)
- [0060：AO 后处理采用共享 depth/normal 与算法 family](./0060-ambient-occlusion-postprocess-family.md)
- [0061：Experimental 聚合入口拆为有预算的责任子路径](./0061-focused-experimental-entrypoints.md)
- [0062：Material Graph 编译器只进入编辑器 Worker 能力](./0062-editor-material-graph-authoring-worker.md)
- [0063：可选能力统一归入 Extensions Workspace](./0063-optional-capabilities-extensions-workspace.md)
- [0064：NavMesh 局部表面采样与第一人称移动](./0064-navmesh-surface-holes-and-first-person-controls.md)
- [0065：实体级多平面渲染裁剪](./0065-entity-multi-plane-render-clipping.md)
- [0066：大型能力采用真实产品证据准入](./0066-evidence-driven-large-capability-admission.md)
- [0067：原生 3D HYA 使用必需扩展与独立工程模式](./0067-native-3d-hya-extension-and-project-mode.md)
- [0068：首发公共包、应用分发与版本边界](./0068-first-public-release-surface.md)
- [0069：Node.js 支持范围为 22 及以上](./0069-nodejs-22-plus-support.md)
- [0070：首批 Extensions 转正与只读 Diagnostics 门面](./0070-first-public-extensions-and-readonly-diagnostics.md)
- [0071：第二批 Extensions 转正与 Feature Freeze 范围纠偏](./0071-second-public-extensions-and-feature-freeze-correction.md)
- [0072：首发 Windows 最低支持 Windows 10 22H2](./0072-windows-10-first-release-support.md)
- [0073：渲染性能改用同机跨引擎可移植证据](./0073-portable-cross-engine-performance-evidence.md)
- [0074：0.1 发布候选前插入 Runtime Convergence](./0074-pre-release-runtime-convergence-sequencing.md)
- [0075：Production Shader 收敛为单一生成事实源](./0075-production-shader-single-source-convergence.md)
- [0076：RenderGraph 计划、RenderPipeline 执行与参数化 Renderer Core](./0076-render-plan-execution-and-parameterized-renderer-core.md)
- [0077：Versioned WorkerChannel 与统一 Async Ownership](./0077-versioned-worker-channel-and-async-ownership.md)
- [0078：Compute、GUI 数据布局与资源合同](./0078-compute-gui-data-and-resource-contracts.md)
- [0079：SceneBatch/WASM 仅以真实收益证据保留](./0079-evidence-gated-scene-batch-and-wasm.md)
- [0080：首发正确性按浏览器与真实硬件 WebGPU 验收](./0080-hardware-webgpu-browser-correctness-matrix.md)
- [0081：0.1 首发浏览器支持收敛为 Windows](./0081-windows-first-0-1-browser-support.md)
- [0082：HaiyueStudio 按产品边界拆分为多仓库](../../../../milestones/docs/for-ai/adr/0082-multi-repository-product-boundaries.md)
- [0083：Live2D 等可变形 2D 素材离线转换为来源无关 HYA](./0083-source-neutral-deformable-animation-delivery.md)
- [0084：Ray tracing 使用可卸载的 WebGPU compute extension](./0084-webgpu-compute-ray-tracing-extension.md)
- [0085：公共 API 与包体预算按已准入能力归因](./0085-capability-attributed-public-api-and-package-budgets.md)
- [0086：游戏存档使用来源无关信封与可替换存储后端](./0086-game-save-envelope-and-storage-backends.md)
- [0087：Rive 以不可信 build-time source 转换为来源无关 HYA](./0087-rive-hya-source-neutral-full-fidelity.md)
- [0088：修正 Rive 7.3 property census 并显式冻结 runtime-null object](./0088-rive-7-3-census-and-runtime-null-object-addendum.md)
- [0089：Rive coverage 分离 source census、binary evidence 与 behavioral evidence](./0089-rive-coverage-evidence-eligibility-addendum.md)
- [0090：Rive 正式素材使用多 evidence role 与 revision-pinned production adapter](./0090-rive-evidence-roles-and-production-adapter-boundary.md)
- [0091：Rive 正式证据接受 Node.js 22+ 与任意 Windows 10+ 物理设备](./0091-rive-formal-runtime-and-windows-device-policy.md)
- [0092：Rive binary wire coverage 与官方 behavioral evidence 分离](./0092-rive-generated-binary-coverage-and-behavioral-assets.md)
- [0093：MUGEN 来源运行时与受限通用能力边界](./0093-mugen-source-runtime-and-bounded-capabilities.md)
- [0094：paint-local vector Feather 使用可追加、来源无关的 HYA 契约](./0094-paint-local-vector-feather-binary-contract.md)
- [0095：运动重投影、独立深度历史与视图级时域生命周期](./0095-motion-reprojected-temporal-antialiasing.md)
- [0096：场景线性 HDR 与统一输出阶段](./0096-scene-linear-hdr-output.md)
- [0097：辅助缓冲 MRT 与帧资源依赖](./0097-auxiliary-mrt-and-frame-resource-dependencies.md)
- [0098：GPU-driven 间接绘制命令复用](./0098-gpu-driven-indirect-bundle-submission.md)
- [0099：先按视图选择灯光，再评估 clustered](./0099-view-light-selection-before-clustering.md)
- [0100：Native GUI 字体栅格化注入](./0100-native-gui-font-rasterization.md)
- [0101：Extensions 虚拟摇杆 controls](./0101-virtual-joystick-extension-controls.md)

- [0102：GUI 滚动容器与可关闭帮助面板](./0102-gui-scroll-view-and-help-dialog.md)

- [ADR 0103: Engine GUI RGB color picker](0103-gui-color-picker.md)

- [0104：Rive 研发分支与 0.1.1 发布范围](./0104-rive-development-branch.md)

- [0105：UI 与 Engine 独立发布门禁](0105-independent-library-release-gates.md)
- [0106：0.2.0 能力范围与包体预算](0106-release-0.2.0-capability-budgets.md)
- [0107：Mac 与 Windows 原生 GPU 发布资格路径](0107-native-macos-release-qualification.md)

- [0108：0.2.1 GPU 实例与模拟接入](0108-gpu-instance-simulation-021.md)
- [0109：0.2.1 Deferred 与 Tiled 光照合同](0109-deferred-lighting-021-contract.md)
- [0110：Deferred 示例的 experimental profile facade](0110-deferred-example-profile.md)

- [0111：帧计划活跃根与后处理读写裁剪](./0111-framegraph-dependency-culling.md)

- [ADR 0112：临时纹理按使用区间复用](0112-transient-texture-lifetime-reuse.md)
- [ADR 0113：结构计划缓存与安全附件操作](0113-framegraph-plan-cache-and-attachment-operations.md)

- [ADR 0114：FrameGraph 按需单帧诊断](0114-framegraph-one-shot-diagnostics.md)
- [0115：可选国际化与 GUI 绑定](0115-optional-i18n-runtime.md)。
- [0116：可选剧情运行时](0116-optional-narrative-runtime.md)。

- [0117: CMYK color value through the existing color protocol](0117-cmyk-color-value.md)
- [0117：0.2.1 原生硬件验收范围](0117-native-021-hardware-scope.md)。
- [0118 分享内容生成与平台分享分层](0118-share-content-composition.md)。
- [0118 G09 冷启动与稳态的独立校准](0118-g09-cold-steady-sampling.md) — G09 准入前置部分已由 [ADR 0124](0124-g09-production-performance-acceptance.md) 取代，诊断协议保留。
- [0119 G09 扩展校准观察范围](0119-g09-extended-calibration-horizon.md) — G09 准入前置部分已由 [ADR 0124](0124-g09-production-performance-acceptance.md) 取代，诊断协议保留。
- [0120 G09 共同处理器电源条件](0120-g09-controlled-cpu-power.md) — G09 准入前置部分已由 [ADR 0124](0124-g09-production-performance-acceptance.md) 取代，诊断协议保留。
- [0121 可选成就规则与展示](0121-optional-achievements-runtime.md)
- [0121 G09 驱动与 Chrome GPU 电源条件](0121-g09-controlled-gpu-policy.md) — G09 准入前置部分已由 [ADR 0124](0124-g09-production-performance-acceptance.md) 取代，诊断协议保留。
- [0122：以能力结构和公开覆盖验收发布包](0122-package-capability-structure-review.md)
- [0123：动画文本 OpenType 按需准备](0123-animation-opentype-on-demand.md)
- [0124：GUI Toast 短消息](0124-gui-toast.md) — 发布版本由 [ADR 0128](0128-toast-in-021-release.md) 调整为 0.2.1。
- [0124：G09 以生产场景流畅度验收；取代 0118–0121 的发布前置关系](0124-g09-production-performance-acceptance.md)
- [0125：G05 固定预热后连续采样；保留全矩阵、冻结预算与历史结果](0125-g05-continuous-sampling.md)
- [0126：G05 稳定性作为调查项；按严格输入与产物哈希复核既有证据](0126-g05-stability-and-evidence-reuse.md)
- [0127：Forward CPU 5% 作为调查项；其余硬门禁保持](0127-forward-cpu-investigation.md)
- [0128：Toast 纳入 0.2.1；保留运行时合同并重新取得候选资格](0128-toast-in-021-release.md)
- [0129：readback 诊断修复后限定复核六组；完整正确性重新采样](0129-readback-repair-evidence-reuse.md)
- [0130：PBR Windows 独立整页参考；固定七组原始数据与修复字节后限定复核](0130-pbr-windows-reference-evidence-reuse.md)
- [0131：FrameGraph 下载策略绑定独立页面上下文；相同固定七组限定复核](0131-framegraph-download-context-evidence-reuse.md)
- [0132：0.2.2 共享布局、GUI 交互与 HYA 生产边界](0132-gui-layout-interaction-022.md)
- [0133：区域像素缓存与整帧工作集分别计量](0133-region-cache-working-set-accounting.md)
- [0134：HYA 公开能力与组合合同](0134-hya-production-composition-contract.md)
- [0135：按能力增长审查包体与 GUI 装配](0135-capability-growth-and-gui-assembly.md)
- [0136：先推进 G12，真实输入保留后补](0136-g12-before-physical-input-acceptance.md)
- [0137：0.2.2 动态 sparse-256 CPU 4 ms 作为调查项；原失败、全部样本及预热保持](0137-g05-moving-sparse256-cpu-investigation.md)
- [0138：GUI 独立 pass 包体准入；固定七报告哈希复核并完整重跑门禁](0138-selective-gui-bundle-admission.md)

- [0139：0.2.3 游戏流程与 GUI 组件合同](0139-engine-023-gameplay-contracts.md)
- [0140：0.2.4 视觉小说与 HYA 舞台合同](0140-visual-novel-024.md)

- [0141：GUI 视觉底座与可覆盖的组件皮肤](0141-gui-visual-foundation.md)
- [0142：GUI P1 组件组合与共享浮层](0142-gui-p1-composition-and-overlays.md)
- [0143：GUI P2 数据、表单与内容组合](0143-gui-p2-data-forms-content.md)
- [0144：GUI P3 可选专项组件与显式宿主端口](0144-gui-p3-specialty-components.md)

- [0145：HYA 二进制资源池与共享资源库](0145-hya-binary-resource-pools.md)

- [0146：HYA 只保留当前格式与显式音频模式](0146-hya-current-format-only.md)

- [0147：2D 网格寻路、世界光照与实验性行为树](0147-grid-lighting-behavior-entries.md)
- [0148：游戏操作提示、地形笔刷、行为记录与交互配乐](0148-gameplay-authoring-utilities.md)
- [0149：HYA 图像效果与粒子动态能力](0149-hya-image-effects-particle-dynamics.md)
- [0150：HYA 色彩还原、静态缓存与连续音频播放](0150-hya-color-and-continuous-playback.md)
- [0151：粒子出生方向的相干噪声与持续加速度分离](0151-particle-birth-direction-noise.md)
