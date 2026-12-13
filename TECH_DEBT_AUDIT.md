# Engine 技术债审计 · HYA 修复状态

更新日期：2026-12-13。审计基线为 `a4591c2fbaa2f32246f5dd9d6e3c613d6ee595ba`，修复结果对应其后的当前工作树。消费者审查基线为 Games `2e47de14b9c5d09198425bc4d44fa512de7520d7`。

## 当前执行摘要

- **HY01–HY11 均为 RESOLVED。** 本轮审计反例已落实源码修复和行为回归；下方保留的修复前原文不再代表当前缺陷状态。
- 特效实例可移除后重新加入，旧代际 warmup 不会覆盖新实例；静态缓存只由已提交的生产录制发布。[生命周期](engine/src/postprocess/ImageEffectPass.ts#L54) · [缓存](extensions/src/animation/HyaImageEffectsSystem.ts#L101)
- HYA 时间线拥有其粒子时钟，慢帧、速度、暂停、预热、seek、loop 与最终 hold 使用同一时间域；独立 Engine/状态机粒子保留原有策略。[时钟](extensions/src/animation/Particle2DDescriptorAdapter.ts#L44)
- 粒子数值按 Float32 存储边界准入，随机帧默认值、预热、内部容量处理和打包分配均已修复；永久 stream 失败可观察且停止忙重试。[数值](engine/src/components/ParticleDynamics2D.ts#L35) · [音频](extensions/src/animation/AnimationAudioClip.ts#L164)
- Terser 已更新至 **5.51.4**，真实输入 source map 的 privacy 回归通过；两仓当前锁文件的官方 npm audit 均为 **0 条已知漏洞**。[Engine audit](artifacts/tech-debt-audit/20261213/fix-engine-audit.json) · [Games audit](../Games/artifacts/tech-debt-audit/20261213/fix-games-audit.json)
- Engine 全仓类型检查、全仓 **3,250 项测试**、**116 个示例构建**与本轮 **54 项定向回归**通过。四包及 **70 个实际安装消费者**检查通过，所有原包体预算保持不变。消费端原生浏览器验证记录于 Games 本轮报告，不据此声称跨设备发布资格。

## 修复与回归映射

| ID | 当前状态 | 精确修复位置与行为 | 回归与证据 |
| --- | --- | --- | --- |
| HY01 | **RESOLVED** | [ImageEffectPass.ts:54](engine/src/postprocess/ImageEffectPass.ts#L54) 重建已释放的 owner/参数银行，失败准备可回滚重试；[代际 warmup:88](engine/src/postprocess/ImageEffectPass.ts#L88) 拒绝迟到的旧代际管线。 | [image-effect-pass.test.mjs:36](engine/test/image-effect-pass.test.mjs#L36) 用公开 renderer 对三种真实效果执行移除/重加，销毁后 GPU 计数归零；[旧 warmup:53](engine/test/image-effect-pass.test.mjs#L53)、[准备失败:77](engine/test/image-effect-pass.test.mjs#L77) 覆盖代际隔离与异常重试。 |
| HY02 | **RESOLVED** | [时间线:343](extensions/src/animation/Animation2DRuntime.ts#L343) 计算组合工作量预算，[私有适配器:44](extensions/src/animation/Particle2DDescriptorAdapter.ts#L44) 按本地 elapsed 推进并防止独立系统二次推进；[setSpeed:115](extensions/src/animation/Animation2DComponent.ts#L115) 触发应用以落实零速暂停。 | [慢帧对照:55](extensions/test/animation-stream-continuity.test.mjs#L55) 比较 500ms 与 5×100ms 的 age/count/位置并保留独立 clamp；[速度/暂停/seek/loop/hold:67](extensions/test/animation-stream-continuity.test.mjs#L67)、[粗步预算:83](extensions/test/animation-stream-continuity.test.mjs#L83)、[正常 renderer 查询与实例上传:93](extensions/test/animation-stream-continuity.test.mjs#L93) 均通过。 |
| HY03 | **RESOLVED** | [HyaImageEffectsSystem.ts:101](extensions/src/animation/HyaImageEffectsSystem.ts#L101) 保留候选生产者身份、缓存 revision 与纹理代际，仅在 afterSubmit 后发布；取消和无提交边界的编码不发布候选。 | [未提交前驱:69](extensions/test/hya-image-effects.test.mjs#L69)、[失效后旧生产者:82](extensions/test/hya-image-effects.test.mjs#L82)、[无提交边界:92](extensions/test/hya-image-effects.test.mjs#L92) 覆盖交错录制与取消。 |
| HY04 | **RESOLVED** | [prepare/resize:116](extensions/src/animation/HyaImageEffectsSystem.ts#L116) 复用同设备/格式的主 pass；[准备代际:137](extensions/src/animation/HyaImageEffectsSystem.ts#L137) 异步预热尺寸相关 blur，ready 跟随最新准备，未就绪时不进入绘制。 | [resize:98](extensions/test/hya-image-effects.test.mjs#L98) 断言恢复绘制后无新增同步管线创建；[连续 resize:110](extensions/test/hya-image-effects.test.mjs#L110)、[销毁:123](extensions/test/hya-image-effects.test.mjs#L123)、[失败:132](extensions/test/hya-image-effects.test.mjs#L132)、[旧录制保活:141](extensions/test/hya-image-effects.test.mjs#L141) 覆盖准备/资源边界。未据此声明真实设备编译耗时或 FPS 改善。 |
| HY05 | **RESOLVED** | [Spec:35](animation-spec/src/particle-dynamics.ts#L35) 与 [Engine:35](engine/src/components/ParticleDynamics2D.ts#L35) 限制 Float32 可存储范围，近面按舍入后的深度校验；[出生旋转:287](engine/src/components/ParticleEmitter2D.ts#L287) 与积分旋转按周期规范化。 | [Spec 边界/二进制:43](animation-spec/test/image-effects.test.mjs#L43) 在播放前拒绝原反例；[实例有限值:147](engine/test/particle2d.test.mjs#L147) 覆盖大但有效的旋转/角速度及安全近面。 |
| HY06 | **RESOLVED** | [出生帧:290](engine/src/components/ParticleEmitter2D.ts#L290) 由 random-frame 模式本身决定出生随机帧，不再要求额外 randomStart=true。 | [默认随机帧:157](engine/test/particle2d.test.mjs#L157) 验证省略 randomStart 时覆盖8帧、同 seed 一致，随后推进仍保持各自出生帧。 |
| HY07 | **RESOLVED** | [首次时间线:44](extensions/src/animation/Particle2DDescriptorAdapter.ts#L44) 在首次应用时重建本地时间零点，包括预热；后续连续应用只推进增量。 | [首次预热:67](extensions/test/animation-stream-continuity.test.mjs#L67) 默认构造+update(0,0) 即得到一次预热，重复零 delta 不再执行。[状态机独立推进:173](extensions/test/animation-state-machine-channel-mixing.test.mjs#L173) 保留既有独立语义。 |
| HY08 | **RESOLVED** | [打包:327](engine/src/components/ParticleEmitter2D.ts#L327) 固定复制8个标量，保留原 CPU 快照与64-byte GPU流。 | [热路径:167](engine/test/particle2d.test.mjs#L167) 实测100粒子×60帧新增 subarray view 从6,000降为0，并验证同一缓冲和内容一致；没有将分配下降宣传为已测得的帧率或听感改善。 |
| HY09 | **RESOLVED** | [媒体错误:42](extensions/src/animation/AnimationAudioClip.ts#L42)、[播放拒绝:156](extensions/src/animation/AnimationAudioClip.ts#L156)、[幂等失败:164](extensions/src/animation/AnimationAudioClip.ts#L164) 将永久格式/解码失败计数一次并停止后续 play，销毁时移除处理器；autoplay/Abort 仍可恢复。 | [stream 行为回归:108](extensions/test/animation-stream-continuity.test.mjs#L108) 覆盖永久失败后的多帧零重试、媒体事件去重、NotAllowedError/AbortError 恢复，以及零速暂停后恢复。此条修复的是既有路径，未回写为本提交引入。 |
| HY10 | **RESOLVED** | [自动发射:170](engine/src/components/ParticleEmitter2D.ts#L170) 正常消费 carry，只按空余容量出生，处理子步边界舍入；公开 emit(count) 保持严格输入校验。 | [容量/分段:137](engine/test/particle2d.test.mjs#L137) 覆盖 rate×delta 超容量、已满时更新、显式越界拒绝与累计出生数。 |
| HY11 | **RESOLVED** | [锁版本:1892](package-lock.json#L1892) 使用 Terser 5.51.4。 | [build-sourcemap-privacy.test.mjs:5](engine/test/build-sourcemap-privacy.test.mjs#L5) 真实调用 minify，输入包含 sourcesContent，includeSources=false 时源标记不进入输出 map；[官方 audit](artifacts/tech-debt-audit/20261213/fix-engine-audit.json) 为0。[正式包与映射消费门禁](artifacts/hya-audit-fixes-package/public-packages.json) 已通过。 |

## 本轮已完成的验证

- `npm run typecheck` 全仓通过：[fix-engine-typecheck.log](artifacts/tech-debt-audit/20261213/fix-engine-typecheck.log)。
- `npm test` 全仓 **3,250/3,250** 通过：Shader Language 183、Engine 1,607、Spec 170、Extensions 1,282、catalog 7、audition 1：[fix-engine-tests.log](artifacts/tech-debt-audit/20261213/fix-engine-tests.log)。
- 核心定向回归 **54/54** 通过：[fix-engine-focused.log](artifacts/tech-debt-audit/20261213/fix-engine-focused.log)。
- 当前 Engine 锁文件官方 npm audit 为 **0**：[fix-engine-audit.json](artifacts/tech-debt-audit/20261213/fix-engine-audit.json)。Games 的独立锁文件结果见其审计报告。
- 全仓 build 通过，116 个示例新构建完成：[fix-engine-build.log](artifacts/tech-debt-audit/20261213/fix-engine-build.log)。
- 四包重复打包、真实安装、70 个消费者及 Node/TypeScript/导出/CLI/provenance 验证通过：[public-packages.json](artifacts/hya-audit-fixes-package/public-packages.json)。Engine 2,095,676 / 2,100,000 B，Extensions **654,563 / 655,000 B**，Spec 181,909 / 190,000 B，Shader Language 152,307 / 175,000 B。未提高任何预算。
- Extensions 打包只追加安全的死代码清理、未使用局部清理、变量声明合并与表达式序列压缩，保留函数/类名；最终产物的 **1,282 项 Extensions 回归全部通过**：[fix-extensions-optimized-tests.log](artifacts/tech-debt-audit/20261213/fix-extensions-optimized-tests.log)。输入 source map 隐私回归和包映射检查均保留。
- API 基线、文档、工作区/模块边界和 Engine 合同检查通过：[API](artifacts/tech-debt-audit/20261213/fix-api-final.log) · [文档](artifacts/tech-debt-audit/20261213/fix-docs.log) · [边界与合同](artifacts/tech-debt-audit/20261213/fix-contracts.log)。包策略回归 15/15：[fix-package-policy.log](artifacts/tech-debt-audit/20261213/fix-package-policy.log)。

## 仍需保留的边界

- HYA 连续推进优先使用1/60秒子步，每次最多120步，组合 capacity×steps 不超过200万；超过预算会使用较粗子步、保留完整 elapsed，因此极端时间跳跃的轨迹是有界近似。离散 seek/初始预热最多3600步且受同一工作量约束。[公开策略](docs/api/hya-effects.md#L13)
- 这轮没有修改独立 Engine/状态机发射器的预热构造合同或休眠保护。HY07 关闭的是普通 HYA 首次挂载缺口，不代表底层构造现在自动预热。
- RTT 包装宿主的设备丢失转发/原位恢复仍需要目标化原生验证；此前只登记为开放问题，未将结构推断升级为已复现缺陷。[RttEngine](engine/src/rtt/RttEngine.ts#L142)
- 外部 Wallpaper Engine 的 noise、发射分布与云雾重建仍受既有近似边界约束，未承诺逐帧像素一致。跨设备发布压力与正式冻结候选资格尚不能从本轮 Node/audit-counter 回归推定。
- Games 宿主显存准入与消费者发布依赖由 [Games 审计](../Games/TECH_DEBT_AUDIT.md) 独立跟踪，不在两仓重复计项。

---

## 修复前审计原文 · 仅作历史证据

以下保留原始审计与当时的建议/状态，`NEW` 及未勾选项均属于修复前记录。当前结果以上述 RESOLVED 表和本轮证据为准。

# Engine 技术债审计 · HYA 特效与连续播放

日期：2026-12-13。基线：`a4591c2fbaa2f32246f5dd9d6e3c613d6ee595ba`；消费者审查基线为 Games `2e47de14b9c5d09198425bc4d44fa512de7520d7`。

范围：本次 HYA effects、粒子动态、音频连续播放、相关格式/着色器合同及其直接调用链。`NEW` 表示本轮首次登记，其中 HY09/HY10 明确属于既有路径，HY11 为保留依赖版本；不把它们归为本提交引入。原 F01–F56 的修复结论保留在历史区，未重新裁定无关模块。产品代码、生成文件、包、API 基线和预算未因本轮审查改变。

## 执行摘要

- **HY01 / High：特效关掉再加回会抛错。** ImageEffectPass 的一次性 prepare 与公开 PostProcessRenderer 已有复用生命周期不一致。[prepare](engine/src/postprocess/ImageEffectPass.ts:54) · [renderer](engine/src/postprocess/PostProcessRenderer.ts:269)
- **HY02 / Medium：连续慢帧会丢粒子时间。** 单次 500ms 后动画为 0.5s，粒子仅 0.25s；控制组五次 100ms 正常推进到 0.5s。[运行时](extensions/src/animation/Animation2DRuntime.ts:337) · [粒子截断](engine/src/systems/Particle2DSystem.ts:28)
- **HY03 / Medium：跨未提交录制复用缓存不安全。** `record A → record B → cancel A → submit B` 使 B 读取尚未生成的静态缓存。[发布缓存](extensions/src/animation/HyaImageEffectsSystem.ts:97)
- **HY04 / Medium：resize 后首帧同步创建管线。** 同设备/同格式 resize 重建 pass，首次 record 新增两次同步 pipeline 创建。[resize](extensions/src/animation/HyaImageEffectsSystem.ts:114)
- **HY05 / Medium：通过校验的数值能生成非有限 GPU 属性。** 大旋转以及深度的 Float32 舍入边界分别产生 Infinity、NaN。[粒子写入](engine/src/components/ParticleEmitter2D.ts:287)
- **HY06/HY07 / Medium：random-frame 默认不随机、零 delta 首次初始化忽略 prewarm。** 转换器显式设置 randomStart、游戏显式 seek(0)，只规避了这两条特定消费者路径。[帧初始化](engine/src/components/ParticleEmitter2D.ts:290) · [首次应用](extensions/src/animation/Animation2DRuntime.ts:334)
- **HY08 / Low：实例打包存在可移除的临时 view。** 100 粒子×60帧产生 6,000 个 subarray view；尚未据此证明 FPS/听感回归。[热路径](engine/src/components/ParticleEmitter2D.ts:326)
- **HY09/HY10 / Medium：两条既有异常路径仍需处理。** 永久 stream 失败反复重试且无失败计数；自动发射量超过容量会抛错。[音频](extensions/src/animation/AnimationAudioClip.ts:136) · [发射](engine/src/components/ParticleEmitter2D.ts:170)
- **HY11 / Medium：构建依赖 Terser 处于公告影响范围。** 官方 audit 报告 1 个 Moderate；尚未证明当前发布产物泄露源码。[锁版本](package-lock.json:1891)
- 配套宿主另有整体效果显存准入缺口：4K/16 效果的分配描述合计约 1.79 GiB。此项统一登记为 [Games JP02](../Games/TECH_DEBT_AUDIT.md)，避免两仓重复计算。

## 架构模型与定位方法

Engine、animation-spec 和 shader-language 是独立基础：核心负责 ECS/渲染/GPU 生命周期，规范负责来源无关数据和验证，着色器工具在构建期生成生产 WGSL。Extensions 经公共包入口把 HYA 文档变成实体、粒子与音频，并持有异步资源租约。图像特效由 Engine 的 ImageEffectPass 实现，Extensions 只解释描述符并编排内容/合成阶段。这一模型与 README、ADR0149–0151 及工作区规则一致。[架构合同](config/architecture-boundaries.json:1) · [ADR0149](docs/for-ai/adr/0149-hya-image-effects-particle-dynamics.md:1)

热点是时间线推进、粒子 SoA 更新与 GPU 实例打包，以及跨录制上下文的资源/静态缓存状态。慢帧时，时间线和独立粒子系统各有时间处理规则；生命周期上，独立效果对象和 renderer 的 pass 管理合同必须一致。本轮问题集中于这些交界处，不需要推翻现有层次。[时间线](extensions/src/animation/Animation2DRuntime.ts:334) · [粒子系统](engine/src/systems/Particle2DSystem.ts:25) · [特效编排](extensions/src/animation/HyaImageEffectsSystem.ts:74)

已读取最近 200 条和近六个月提交统计。共计 3,173 个跟踪代码文件、436,120 行，包含测试、工具及生成代码；前 20 排序排除生成目录。大小/变更频率名单交集包含 Animation2DRuntime（1,551 行/17 次）、validation（1,467/11）、binary（1,460/10）、Animation2DRenderSystem（1,417/13）、Render3DSystem、GuiSystem 和 animation-runtime tests。只对本轮切片展开审查，没有把大文件本身认定为架构缺陷。[完整名单](artifacts/tech-debt-audit/20261213/orientation.json) · [200 条历史](artifacts/tech-debt-audit/20261213/history-200.txt) · [六个月历史](artifacts/tech-debt-audit/20261213/history-six-months.txt)

## 发现表

S/M/L 表示局部、跨几个职责、较大调整的相对工作量；严重度按本项目的触发条件和影响判断。

| ID | Category | File:Line | Severity | Effort | Description | Recommendation |
| --- | --- | --- | --- | --- | --- | --- |
| **HY01 NEW** | 生命周期 / 公开 API | [prepare:54](engine/src/postprocess/ImageEffectPass.ts:54)；[destroy:125](engine/src/postprocess/ImageEffectPass.ts:125)；[renderer:269](engine/src/postprocess/PostProcessRenderer.ts:269) | High | M | 公开 renderer 执行 `run([effect]) → run([]) → run([effect])`，最后一步稳定抛 `ImageEffectPass must be prepared once`。renderer 会销毁移出的 pass，并重新 prepare 加回的实例；已有生命周期测试要求支持这种复用。 | 恢复 released 实例的可初始化状态和资源 owner，或在现有生命周期帮助层统一处理。用 generation 隔离迟到 warmup，补真实 ImageEffectPass 的移除/重加测试。 |
| **HY02 NEW** | 时钟合同 / 正确性 | [continuousDelta:337](extensions/src/animation/Animation2DRuntime.ts:337)；[maxDelta:28](engine/src/systems/Particle2DSystem.ts:28)；[应用:53](extensions/src/animation/Animation2DSystem.ts:53) | Medium | M | 新连续播放分支不再为慢帧重建粒子，但默认粒子系统仍只推进最多 0.25s。500ms 更新产生 animation=.5 / simulation=.25 / count=2；五次100ms为 .5 / .5 / count=5，丢失时间持续到显式 seek/loop。现有连续播放测试只断言没有 seek。 | 给 HYA 时间域定义有界子步推进/追赶策略，保留独立粒子系统对休眠标签页的保护。断言累计 age/count、播放速度与墙钟关系，不能只移除 seek。 |
| **HY03 NEW** | GPU 录制 / 缓存正确性 | [record:90](extensions/src/animation/HyaImageEffectsSystem.ts:90)、[cacheValid:97](extensions/src/animation/HyaImageEffectsSystem.ts:97) | Medium | M | 两个未提交录制先后产生时，A 编码即发布 cacheValid，B 只复制 cached texture 并跳过 contrast；取消 A 后提交 B，缓存生产者从未执行。探针为 draws=1/cachedFrames=1，B 只含 static-content copy。 | 在生产录制提交后发布缓存，或跟踪 producer 身份，仅允许同录制内的有序复用。加入前驱取消、后继已编码的交错回归。 |
| **HY04 NEW** | 性能 / 管线准备 | [prepare:102](extensions/src/animation/HyaImageEffectsSystem.ts:102)、[resize:114](extensions/src/animation/HyaImageEffectsSystem.ts:114)；[同步回退:122](engine/src/postprocess/ImageEffectPass.ts:122) | Medium | M | 同设备/同格式 resize 重建所有 pass，没有 warmup；初始 async=2/sync=0，resize 后首次 record 变 async=2/sync=2。没有测量实际浏览器停顿时长。 | 同格式仅更换尺寸相关纹理，复用管线；需要重建时公开明确的异步 readiness/warmup，在就绪前避免把编译藏进热路径。 |
| **HY05 NEW** | 数值准入 / GPU 合同 | [Spec:33](animation-spec/src/particle-dynamics.ts:33)、[76](animation-spec/src/particle-dynamics.ts:76)；[存储:287](engine/src/components/ParticleEmitter2D.ts:287)、[投影:314](engine/src/components/ParticleEmitter2D.ts:314) | Medium | M | rotation=[1e40,1e40] 可解析却写成 -Infinity。depth range=[-99999.998,-99999.998] / distance=100000 通过近面检查，Float32 存储后 z=-100000，投影除零，实例位置 NaN、尺寸 Infinity。 | 按实际精度转换后的值验证近面余量；旋转在存储前规范化/限制。对每个接受的边界输入，从 parser 到 emitter 断言有效实例的全部属性有限。 |
| **HY06 NEW** | 默认值 / 文档合同 | [出生帧:290](engine/src/components/ParticleEmitter2D.ts:290)；[播放相位:328](engine/src/components/ParticleEmitter2D.ts:328)；[模式语义](docs/api/hya-effects.md:7) | Medium | S | 合法 `mode:'random-frame'` 省略 randomStart 时，32 个粒子全部使用第0帧；显式 true 覆盖8帧。模式所承诺的出生固定随机帧被另一个可选字段决定。转换器恰好显式设置，掩盖了默认路径。 | random-frame 独立采样出生帧，保留 seeded determinism；测试省略/显式 randomStart 的模式组合。 |
| **HY07 NEW** | 初始化 / HYA 预热 | [首次判断:334](extensions/src/animation/Animation2DRuntime.ts:334)、[重建:362](extensions/src/animation/Animation2DRuntime.ts:362) | Medium | S | 默认 component + `world.update(0,0)` 不应用 authored prewarm。prewarm1/rate10 时 count=0/time=0，显式 seek(0) 对照为 count=9/time=1。Games 手工 seek(0) 规避，但通用 HYA 挂载仍不符合描述符。 | 时间线首次物化粒子时应用一次预热，包括零 delta；之后正常帧不重建。补默认构造和显式 seek 的等价性回归。 |
| **HY08 NEW** | 热路径分配 | [打包:326](engine/src/components/ParticleEmitter2D.ts:326) | Low | S | 新打包代码每粒子每帧为8值复制创建 subarray view；100粒子×60帧实测6,000个临时 view。没有据此宣称存在可感知 GC/音频卡顿。 | 固定循环或直接写8个标量，保留8-float快照和64-byte GPU ABI。以代表性粒子数复测分配与 CPU 时间。 |
| **HY09 NEW · 既有路径** | 音频失败 / 可观察性 | [onFailure:24](extensions/src/animation/AnimationAudioClip.ts:24)、[stream:31](extensions/src/animation/AnimationAudioClip.ts:31)、[play:136](extensions/src/animation/AnimationAudioClip.ts:136)、[catch:148](extensions/src/animation/AnimationAudioClip.ts:148) | Medium | M | stream 不使用 buffered 分支的 onFailure。确定性后端永久拒绝 NotSupportedError 时，5帧尝试5次，failedResourceCount/pendingResourceCount 均为0；无效资源会呈现成功载入并持续重试。此路径早于本提交。 | 分开 autoplay 拒绝、取消与永久解码/资源失败；永久失败只记一次并停止逐帧重试。保留用户手势解锁的恢复行为，补 stream 与 buffered 的错误合同对照。 |
| **HY10 NEW · 既有路径** | 自动发射 / 容量边界 | [公开 emit:154](engine/src/components/ParticleEmitter2D.ts:154)、[累计:170](engine/src/components/ParticleEmitter2D.ts:170)、[调用:173](engine/src/components/ParticleEmitter2D.ts:173) | Medium | S | 接受 maxParticles4/emissionRate60，却在 advance(.25) 计算15次出生并调用公开 emit(15)，抛容量范围异常。合理自动发射应在容量满时丢弃出生；此行为早于本提交。 | 内部调度按可用容量限制实际 spawn，正常消费 emission carry。保留显式 emit(count) 的输入校验，覆盖 rate×delta 大于容量及已满场景。 |
| **HY11 NEW · 既有版本** | 构建依赖 / 安全卫生 | [terser](package-lock.json:1891) | Medium | S | 官方 npm audit 报告一个 Moderate，锁文件的 Terser 在 sourcemap sourcesContent 泄露公告范围内。未证明本次正式包泄露；当前包体/映射验证的结论不能替代工具升级。 | 更新到公告修复版本并复跑生产着色器/包出包和 source-map 消费检查，尤其是输入自带 sourcesContent 且 includeSources=false 的情况。 |

## 优先五项与改动轮廓

1. **HY01：对齐可复用 pass 生命周期。** 将设备资源的激活/释放状态与逻辑配置分开；释放后再次 prepare 新建 owner 与参数银行，warmup 回调使用代际身份。把真实效果加入现有 postprocess removal/re-addition 测试。
2. **HY02：统一 HYA 的时间推进。** `timeline elapsed → 有界固定子步 → emitter age/emission`，追赶超出预算时采用明确的 seek/重建策略；声音继续沿现有墙钟传输，不恢复120ms的高频纠偏。验证一段500ms与五段100ms在合同允许误差内一致。
3. **HY03：缓存带生产者身份。** 录制中的候选缓存与已提交缓存分开；没有有效已提交缓存时，后续 recording 重算前缀。取消只撤回对应候选，不发布未初始化 GPU 内容。
4. **HY04：resize 保留管线。** 同设备/同格式仅调用尺寸相关资源替换，参数快照和 submission retirement 保持原契约。使用 audit counter 断言 resize 后首次绘制没有新增同步 pipeline 创建。
5. **HY05：检查实际精度边界。** 深度先按最终 Float32 值验证分母安全余量，旋转规范化后存储；用已复现的两个合法描述符做端到端有限值断言。

## Quick wins

- [ ] HY06：random-frame 的出生随机选择独立于 randomStart，覆盖省略字段的默认路径。
- [ ] HY07：首次物化粒子时执行预热，覆盖 update(0,0)。
- [ ] HY10：只限制内部实际出生数，保留公开 emit 的严格验证。
- [ ] HY11：定点更新 Terser 并验证输入 source map 不会意外保留源内容。
- [ ] HY08：消除逐粒子临时 view；先验证分配下降，不把它提前宣传成帧率提升。

## 看起来可疑但实际上合理

- **两套效果 uniform bank 有必要。** bloom extraction 与 combine 不能读取同一最后写入值；不能为了少一个 buffer 合并掉快照。[参数银行](engine/src/postprocess/ImageEffectPass.ts:30)
- **录制中的纹理/lease 延迟释放是正确约束。** 正常提交/取消能回到资源基线；立即 destroy 会伤害未提交 command buffer。[释放](extensions/src/animation/HyaImageEffectsSystem.ts:128)
- **原生2D使用 encoded 色彩、在3D边界转换符合已确认的颜色流程。** 没有发现需要把所有附件改为 sRGB 的依据。[ADR0150](docs/for-ai/adr/0150-hya-color-and-continuous-playback.md:5)
- **8-float CPU快照和16-float GPU流分别承担兼容接口和反射 ABI。** 不应无证据地删掉其中一套。[打包](engine/src/components/ParticleEmitter2D.ts:324)
- **Spec 与 Engine 分别验证参数符合独立基础层边界。** 改进重点是相同有效输入的行为一致性，而不是让基础层互相依赖以减少重复。[工作区合同](config/architecture-boundaries.json:1)
- **出生方向噪声和连续力分开是正确的语义改进。** 外部 noise field 与球形采样近似已披露，不能把未承诺的跨引擎逐像素一致列为代码缺陷。[ADR0151](docs/for-ai/adr/0151-particle-birth-direction-noise.md:5)

## 验证、覆盖与证据边界

- 本轮 Engine 核心类型检查、公共 API 与工作区依赖边界通过。核心/Extensions/Spec 相关定向测试 **25/25** 通过。[类型](artifacts/tech-debt-audit/20261213/typecheck.log) · [API](artifacts/tech-debt-audit/20261213/api.log) · [边界](artifacts/tech-debt-audit/20261213/boundaries.log) · [测试](artifacts/tech-debt-audit/20261213/focused-tests.log)
- 特效探针实际使用公开 PostProcessRenderer、真实生产 prepare 路径及共享 versioned audit GPU；记录了 re-add、resize、录制取消和效果资源成本。[脚本](artifacts/tech-debt-audit/20261213/agent-effects/probe.mjs) · [原始输出](artifacts/tech-debt-audit/20261213/agent-effects/observations.json)
- 粒子/音频使用真实已构建组件、确定性 World 更新和注入音频后端。数值、时间、发射、默认随机与分配次数为实测；没有宣称极端参数下的原生 GPU 崩溃或听感。[脚本](artifacts/tech-debt-audit/20261213/agent-particles/probe.mjs) · [原始输出](artifacts/tech-debt-audit/20261213/agent-particles/observations.json)
- 现有连续播放测试只检查没有重新 seek；现有缓存取消测试在 A 取消之后才录 B，因此都遗漏本轮交错/时间反例。[stream 测试](extensions/test/animation-stream-continuity.test.mjs:1) · [缓存测试](extensions/test/hya-image-effects.test.mjs:54)
- npm 官方锁文件 audit 报告 **1 Moderate**，记录在 [npm-audit](artifacts/tech-debt-audit/20261213/npm-audit.json)。[官方 Terser 公告](https://github.com/advisories/GHSA-6jpm-p5cq-9q44) 说明输入 source map 带 sourcesContent 时，旧版本可能在 includeSources=false 下仍保留源内容，5.51.3/4.8.2 为修复版本。本报告没有断言当前包已经泄露。
- 已检查九个审计维度；没有确认新的源码循环依赖、Shader ABI 不一致、任意来源 shader 执行或稳态每帧新建 GPU 纹理。统一覆盖率命令未配置，本轮没有覆盖率百分比。knip/madge/depcheck 未安装，没有临时安装或据此猜测死代码。
- 本轮为针对提交与调用链的风险审查，未重跑全仓发布压力/跨设备资格，也没有把本机 audit counter 当作正式 GPU 性能证据。

## 待维护者明确的问题

- Games 的 HYA 宿主预算与通用格式上限应如何分工？整体效果准入登记于 [JP02](../Games/TECH_DEBT_AUDIT.md)；通用 Spec 不应直接硬编码某个拼图设备的显存档。
- RTT 宿主的设备恢复应转发注册并原位重建，还是由应用从持久化状态恢复？当前 RttEngine 的包装与设备资源归属需要一次目标化原生 device-loss 验证；本轮没有将仅结构判断的路径升级为确定失败。[RttEngine](engine/src/rtt/RttEngine.ts:142)
- 裸 Engine emitter 的 prewarm 是否由构造时自动执行？HYA 默认挂载缺口已复现；底层构造策略应单独写清，避免扩大 HY07 的修复范围。

---

# Engine 技术债现状（保留的历史记录）

## F43–F56 修复结果

| 范围 | 修复结论 | 回归依据 |
|---|---|---|
| F43–F44 · HYA 音频 | 状态机与时间线共用缓冲资源管理逻辑，构造失败可回滚并重试。第五段声音进入播放区间后可在任一解码槽释放时启动，等待期间销毁会注销回调，永久失败只计一次。 | 默认、buffer、stream 均实际调用播放后端一次。五份不同 WAV 覆盖默认并发 4、等待中销毁及解码中销毁。[公开入口测试](extensions/test/animation-audio-admission.test.mjs) |
| F45–F46 · 导航和 Tiled | 高度场平滑按真实端点检查途经网格及拐角。图集的垂直方向标记贯穿直接导入、克隆和后绑定。 | 2×2 障碍的正反向路径均保留转角；Windows 原生 WebGPU 读到地砖顶部 RGB(136,196,157)、底部 RGB(42,59,73)，与源图一致。[导航测试](engine/test/navmesh.test.mjs) · [像素门禁](scripts/verify-terrain-camera-inspection.mjs) |
| F47–F50 · 播放、瓦片和行为树 | 程序化光栅支持越过第 36,000 帧及双向跳转；视觉属性更新保留碰撞实体；绘制异常按所有权关闭 pass；高优先级探测失败可继续原动作，交接异常会清理双方。 | 覆盖远跳后回跳、碰撞实体身份、自有与借用 pass、双重取消异常。[Worker](extensions/test/procedural-raster.test.mjs) · [瓦片](extensions/test/tiled-room-camera.test.mjs) · [行为树](extensions/test/behavior-tree.test.mjs) |
| F51–F53 · GUI 和格式 | Tree 绘制与点击共用展开符位置；Select 在读取和重绘时解析当前选项；HYA 编码按资源字段解释 data URI。 | 覆盖自定义内边距与嵌套行、选项原位替换和删除、对白与媒体同文及无效媒体。[GUI](engine/test/gui-button-tree-visual.test.mjs) · [二进制往返](animation-spec/test/resource-container.test.mjs) |
| F54–F56 · 生命周期 | 空 BVH 诊断返回零次三角形测试；销毁相机 Director 会释放相机、跟随目标与镜头；已取消帧在光照上传前被拒绝。 | 覆盖三种空几何、持有 Director 时的弱引用回收、关闭帧零上传及销毁后零 GPU 残留。[BVH](engine/test/raycast-bvh-inspector.test.mjs) · [相机](extensions/test/tiled-room-camera.test.mjs) · [光照](extensions/test/lighting2d.test.mjs) |

全仓类型检查、3,188 项测试和 116 个示例构建通过。四个 npm 包重复打包、实际安装和 70 个消费者检查通过。Extensions 首次出包为 655,245 B。启用布尔字面量压缩后，最终修复版为 **653,975／655,000 B**，余量 1,025 B。新 Tiled 像素回归已接入 `verify:engine-render`。本轮结果对应当前工作树，正式发布仍需绑定冻结候选。[全仓测试](artifacts/tech-debt-audit/20261130/tests-final.log) · [四包报告](artifacts/tech-debt-audit/20261130/verified/public-packages.json)

## 2026-11-30 发布前复审

审计对象为 Engine 的 `master` 工作树，基准提交 `b6c23f096ff6`。包含尚未提交的地形、相机、诊断、网格寻路、照明、行为树及出包改动。F01–F42 沿用已归档的修复结论。以下 NEW 表示本轮首次登记，其中也有既有实现的问题。

### 修复前的发布判断

- **建议冻结候选前修 F43–F46。** 默认音频能使状态机逐帧抛错，时间线上第五个独立音效可能永远无声，高度场会交付穿墙路径，Tiled 导入会画反非对称图块。四项均有正常业务输入的确定性复现。
- **长篇 HYA 若采用程序化画面，追加 F47。** 当前二进制合法的 601 秒素材在 60 FPS 下跨过第 36,000 帧后失效。修复前可选择拆分素材，验收时应明确支持的播放长度。
- 其余问题按影响列于下表。F48 和 F51 在编辑器、换肤和实时地图场景尤其容易遇到。工时按熟悉模块的开发者估算，S 约半天以内，M 约 1–2 人日，含定向回归。

### 架构与检查范围

Engine 核心拥有 ECS、导航和 WebGPU 帧的提交生命周期。Extensions 经公开入口接入格式、播放、GUI 和 2D 渲染。HYA 文档可以依次经过 animation-spec 的 JSON 校验、二进制转换、Extensions 的时间线或状态机以及独立 Worker。同一份素材能经过多条入口，单测覆盖其中一条，不能保证其余入口给出相同结果。

本轮统计了四个包的 `src` 中 1,269 个实现文件、192,031 行，排除了生成、vendor、dist 目录及声明文件。按大小与近六个月提交频率分别取前 20，两份名单交集为 HYA 的 binary、validation、Animation2DRuntime、Animation2DRenderSystem，以及 Engine 的 GuiSystem、Render3DSystem。结合本轮差异重点检查跨模块数据传递、失败后的资源归属、用户输入与绘制的一致性，另审查发布入口、依赖和测试覆盖。这是风险导向的抽查。

### 修复前的复现与验收条件

| ID | 类别 | 源码位置 | 严重度 | 工作量 | 已复现的触发与影响 | 建议与验收条件 |
|---|---|---|---|---|---|---|
| **F43 NEW** | HYA 状态机／生命周期 | [VisualRuntime:33](extensions/src/animation/Animation2DStateMachineVisualRuntime.ts#L33) · [AudioClip:31](extensions/src/animation/AnimationAudioClip.ts#L31) · [挂载:199](extensions/src/animation/Animation2DRuntime.ts#L199) | High | M | 一个状态、一段音效即可复现。默认及显式 `buffer` 下，两次 `World.update()` 都抛出缺少共享音频资源的错误，宿主的子节点数从 1 增至 2。改为 `stream` 后两次更新均成功，子节点始终为 1。 | 状态机与时间线共用音频资源管理逻辑。构造成功再挂树，或在构造失败时回滚。覆盖默认、显式 buffer、stream、失败重试及借用资源销毁。 |
| **F44 NEW** | HYA 时间线／解码调度 | [预取:269](extensions/src/animation/Animation2DRuntime.ts#L269) · [并发拒绝:28](extensions/src/animation/AnimationAudioResources.ts#L28) · [一次性获取:9](extensions/src/animation/AnimationBufferedAudioClip.ts#L9) | High | M | 六秒内顺序播放五个各不相同的 46 B WAV。并发 4 时只解码四个，队列清空后跳到第五段，播放启动次数为 0，组件失败计数也为 0。同输入、并发 5 时第五段启动一次。 | 让尚未到期的 clip 延迟申请，或使用有界等待队列。保留并发 4，验证第五段可播、等待可取消、销毁后不会迟到启动，永久错误能在组件上查询。 |
| **F45 NEW** | 高度场导航／几何 | [通行判定:398](engine/src/navigation/HeightfieldNavBackend.ts#L398) · [写入实际端点:428](engine/src/navigation/HeightfieldNavBackend.ts#L428) | High | M | 2×2 平地、行优先通行掩码 `[1,1,1,0]`、半径 0。从 `[1.75,0,.75]` 到 `[.5,0,1.5]` 返回仅含两点的 `complete`。线段中点 `[1.125,0,1.125]` 被同一 NavMesh 判为禁行。此例走既有高度场后端。 | 按实际起终点校验穿过的每一格和跨角条件，捷径不通就保留转角。对端点偏离格心、贴角、反向和半径约束做回归。 |
| **F46 NEW** | Tiled 图集／渲染 | [导入:68](extensions/src/tilemap/TiledMap.ts#L68) · [归一化:31](extensions/src/tilemap/TilemapState.ts#L31) · [生成 UV:42](extensions/src/tilemap/TilemapGeometry.ts#L42) | High | S | 导入器给出 `flipY:true`，归一化丢弃该字段。对 4×4 单图块，直接导入、克隆、稍后绑定纹理时，实际上传的底／顶 V 都为 `0.125/0.875`，与显式关闭翻转相同。预期为 `0.875/0.125`。非对称美术会与按 Tiled 坐标导入的碰撞错位。 | 在归一化时保留该布尔值。对三条入口加顶点断言，再用上下双色图块做一次原生像素对照。 |
| **F47 NEW** | HYA 程序化光栅／协议 | [文档准入:189](animation-spec/src/validation.ts#L189) · [主线程:35](extensions/src/animation/AnimationProceduralRaster.ts#L35) · [Worker:30](extensions/src/animation/AnimationProceduralRasterWorker.ts#L30) | Medium | M | 官方 2×2 素材改为 601 秒、60 FPS，可编码和解码。真实 WASM 执行到 600 秒正常，跳到 600.02 秒触发 `E_PROCEDURAL_PROTOCOL`，再跳回 0 仍失败。 | 对齐组件、编码和 Worker 的合法帧范围。在维持上限的方案中，导入时标出越界组件及其可播放范围。覆盖第 36,000／36,001 帧以及无光栅节点的长片。 |
| **F48 NEW** | Tilemap／物理失效范围 | [调色板:178](extensions/src/tilemap/Tilemap2DComponent.ts#L178) · [广播:39](extensions/src/tilemap/TilemapState.ts#L39) · [碰撞同步:59](extensions/src/tilemap/TileCollision.ts#L59) | Medium | M | 只换调色板，两个静态碰撞体 ID 从 `[1,2]` 变为 `[3,4]`，ECS 结构版本增加 4。该分支释放全部刚体并遍历全图。单格擦除的对照保留另一刚体。 | 区分图像与碰撞几何的失效通知。换色、换图集时断言刚体身份和世界结构版本稳定，格值或尺寸变化仍更新相应碰撞。 |
| **F49 NEW** | Tilemap／渲染异常清理 | [开启和绘制:29](extensions/src/tilemap/Tilemap2DRenderSystem.ts#L29) · [结束:38](extensions/src/tilemap/Tilemap2DRenderSystem.ts#L38) · [纹理校验:64](extensions/src/tilemap/Tilemap2DRenderer.ts#L64) | Medium | S | 4×4 图集描述绑定 2×2 纹理，尺寸校验按预期抛错。捕获后取消帧，审计设备仍记录 1 次开启、0 次结束；规格正确的新帧为 1／1。 | 对系统自己开启的 pass 用 `finally` 结束，借用的 pass 继续由调用者结束。分别覆盖两种所有权的异常路径。 |
| **F50 NEW** | 实验行为树／动作交接 | [动作执行:66](extensions/src/experimental-behavior-tree.ts#L66) · [取消:73](extensions/src/experimental-behavior-tree.ts#L73) · [父节点决策:82](extensions/src/experimental-behavior-tree.ts#L82) | Medium | M | 高优先序列中动作成功、后续条件失败，连续两帧最终都选巡逻。第二帧巡逻仍收到 `cancel → tick`。另一个对照中，旧动作的取消回调抛错，已启动的新动作资源在 reset 后仍未释放。 | 到最终运行分支确定时交接活动动作，异常路径保留已启动候选的清理责任。连续选同一动作时应零取消，交接抛错后资源应归零。 |
| **F51 NEW** | GUI Tree／自定义样式 | [点击区域:136](engine/src/gui/components/GuiTree.ts#L136) · [画符号:233](engine/src/gui/components/GuiTree.ts#L233) | Medium | S | 左内边距 0 时点击绘制出的加号中心 `(13,14)` 正常展开。设为 28 后，中心移至 `(41,14)`，点击只选中该行。现有测试检查加减号的笔画中心。 | 由同一函数产生局部展开按钮矩形，绘制和点击共同使用。覆盖自定义 inset、嵌套行和两个展开状态。 |
| **F52 NEW** | GUI Select／缓存一致性 | [公开选项:65](engine/src/gui/components/GuiSelect.ts#L65) · [缓存:91](engine/src/gui/components/GuiSelect.ts#L91) · [绘制:231](engine/src/gui/components/GuiSelect.ts#L231) | Medium | S | 读出当前选项 A 后，在公开数组中原位替换为同值标签 A2，再移除。两次 `displayText` 都读出 A。换为新数组才显示占位文本。 | 先保证现有可变数组的可观察语义，替换／删除后读取和重绘都应取当前选项。若提供显式替换 API，保留对既有调用方的兼容测试。 |
| **F53 NEW** | HYA 二进制／文本合同 | [字符串表:149](animation-spec/src/binary.ts#L149) · [资源打包:16](animation-spec/src/binary-resources.ts#L16) | Medium | M | 合法文档名 `data:text/plain;base64,abc` 可经 JSON 解析，转 v3 时普通名称被当作媒体解码并抛 `E_ANIMATION_INVALID_FORMAT`。 | 仅在已知资源字段解释媒体字节。覆盖普通名称、对白文本、真实资源以及文本与 URI 同文的复用场景。 |
| **F54 NEW** | BVH／诊断一致性 | [空树快照:68](engine/src/math/RaycastBVHInspector.ts#L68) · [诊断:90](engine/src/math/RaycastBVHInspector.ts#L90) · [生产查询:279](engine/src/math/Ray.ts#L279) | Low | S | 空几何、单顶点或空索引的生产查询返回无命中；同一射线在 Inspector 中抛出快照与追踪不匹配。 | 空树提前结束遍历。断言生产／诊断均无命中、零次三角形测试、所有诊断步骤均能映射到快照。 |
| **F55 NEW** | 2D 相机／销毁 | [镜头表:21](extensions/src/camera2d/CameraShots.ts#L21) · [目标回调:34](extensions/src/camera2d/CameraShots.ts#L34) · [销毁:61](extensions/src/camera2d/CameraShots.ts#L61) | Medium | S | 调用方继续持有已销毁 Director 时，相机实体与目标回调捕获对象在 Node 的 10 轮 GC／事件循环后仍可访问。同条件下，单独使用底层 Controller，两对象可回收。 | 由 Director 自己幂等释放镜头表、活动镜头、相机和回调。若需在销毁后查询最后状态，只留值快照。 |
| **F56 NEW** | 2D 光照／异常租约 | [租约登记:39](extensions/src/tilemap/TilemapGpuOwner.ts#L39) · [帧检查:188](engine/src/core/RenderCommandContext.ts#L188) · [上传:66](extensions/src/lighting2d.ts#L66) | Low | S | 首次向已取消帧录制时，先上传再登记租约，回调注册抛错。销毁光照层和目标后，两张纹理仍剩一张。正常录制后取消或提交，两组都归零。 | 尽早拒绝关闭的帧，注册中断时回滚租约，让后续销毁可回收已分配资源。 |

### 审计时的设计与基线

- Extensions 正式安装包为 **654,726／655,000 B**，剩余 **274 B**；这是发布余量风险。四包重复打包和实际安装、70 个消费者检查已通过。仅凭这个数字无法判断功能代码重复，下一候选应按正式出包方式复测。[包体策略](config/engine-package-budget.json#L91) · [同日出包报告](artifacts/night-watch/verified-packages/public-packages.json)
- LOD／GUI 的按需诊断每个读取者最多保留 32 条记录；本轮观察支持继续使用现有上限。行为树单列实验入口符合当前首个消费者的成熟度。[记录上限](engine/src/core/InspectionTrace.ts#L24) · [ADR 0147](docs/for-ai/adr/0147-grid-lighting-behavior-entries.md#L7)
- 2D 灯光的静态帧可复用纹理。既有原生像素报告验证了移灯、开门和 HUD 常亮；光场发生变化时的 CPU 整图重算仍是公开说明的成本。此次没有持续移动多灯的性能数据。[指南](docs/engine-guide/night-watch.md) · [像素记录](artifacts/night-watch/pixels.json)

### 验证与证据边界

- 本轮运行 25 项相关回归、32 项文档与归档测试、公共 API、612 个核心模块边界、职责边界和同步 prepare 检查，均通过。npm 官方 audit 对当前锁文件报告 0 条已知漏洞。项目未配置统一覆盖率，未计算覆盖率百分比。
- 对前四项均通过实际构建产物做了 A/B 或几何反例。音频并发使用注入的确定性 WebAudio 上下文，瓦片读取审计 GPU 的实际顶点上传，GUI 读取绘制指令再向其中心分派点击。光栅使用真实 WASM 和 Node Worker 的浏览器消息适配。专项探针成功结束表示复现过程完成。[可重新执行的主要探针](artifacts/tech-debt-audit/20261130/reproduce.mjs) · [原始输出](artifacts/tech-debt-audit/20261130/observations.txt)
- 同日上轮 Engine 全仓 typecheck、3,174 项测试、116 个示例构建已通过。正式包报告标记工作树为 dirty。本次审计沿用这些结果作为背景，未重跑正式压力、Mac／iPhone 或发布演练；候选冻结后仍需绑定最终提交与包哈希。

## 2026-11-28 修复记录 · F01–F42

2026-11-28。本轮按 F33 → F36 → F37 → F38 → F39 → F40 → F41 → F42 顺序修复。此前 F01–F32、F34–F35 的修复继续保留。本轮未调整公共 API、依赖、生产着色器族配置、基线或预算，未提交、推送或发布。

## 问题、方法、结论

| 项目 | 原问题 | 修复方法与结论 |
| --- | --- | --- |
| **F33 RESOLVED** | specialization 第三个 formatter 遗漏，合法 `1e21` 默认值／override 仍生成非法 WGSL。 | [specialization](D:/HaiyueStudio/Engine/shader-language/src/specialization.ts:71)复用已有浮点 formatter；普通整数输出保持。5 项新增回归及 10 组原生编译通过，原两后端修复保留。 |
| **F36 RESOLVED** | Spine 分页加载失败、取消或 runtime 初始化失败，纹理／缓冲没有 owner。 | [GPU owner](D:/HaiyueStudio/Engine/extensions/src/spine/Spine2DGpuRenderer.ts:141)在交付前负责 atlas 与缓冲，失败逐项回滚；图片取消会移除监听并结算请求，返回后检查 renderer 身份。11 项回归通过；原生上传后的失败、取消与成功销毁均回到初始资源计数。 |
| **F37 RESOLVED** | 创建 action 中途 binding 冲突，保留前面成功 retain 的引用。 | [Mixer](D:/HaiyueStudio/Engine/extensions/src/animation3d/runtime/mixer/Mixer.ts:90)逆序退还本次成功 retain，失败 action 不进入索引；3 项回归覆盖新 binding、共享引用、合法重试和最后释放。 |
| **F38 RESOLVED** | QR／Notification 同步 invalidation 回调销毁 owner 后，仍发布候选资源。 | [QR](D:/HaiyueStudio/Engine/extensions/src/gui-assets/QRCode.ts:17)在通知前登记候选 lease，保留旧 committed lease，通知后核验请求身份并回滚；[Notification](D:/HaiyueStudio/Engine/extensions/src/gui-overlays/notification.ts:18)在挂树前登记 entry，处理取消、同 key 重入和定时器结算。9 项新增回归与原生生命周期对照通过；租约精确释放，借用内容可再次使用。 |
| **F39 RESOLVED** | 卸载／destroy 抛错，跳过其余 owner，留下无法重试的半销毁状态。 | [Scene](D:/HaiyueStudio/Engine/engine/src/scene/Scene.ts:137)、[Engine](D:/HaiyueStudio/Engine/engine/src/core/Engine.ts:396)、World、PluginHost、SceneAssets、Entity 与 SceneFlow 先失效、逐项清理、完成解绑后报告错误；私有 Cleanup 仅异常时分配错误数组。5 项新增回归覆盖插件、共享 System、层级组件、世界资源和保留场景。单个错误原样保留，多项错误聚合；借用 target 不扩大释放范围。 |
| **F40 RESOLVED** | IR 接受越界 i32／u32／f32；合法 i32 最小值却生成非法 WGSL。 | [共享数值准入](D:/HaiyueStudio/Engine/shader-language/src/numericValue.ts:1)贯穿 IR 标量／向量、外部 IR、Graph 和 specialization；f32 保持既有舍入口径，越界拒绝。WGSL 下界采用等价合法表达式，不拒绝合法值。17 项新增回归和含 F33 的 21 组原生编译通过。 |
| **F41 RESOLVED** | payload 覆盖内部 version／id／type，回包与 pending 身份不一致。 | [WorkerChannel](D:/HaiyueStudio/Engine/engine/src/async/WorkerChannel.ts:136)最后写入协议字段；2 项新增回归证明请求可完成、可取消、可销毁，无 pending 残留，调用方 payload 不变。未知迟到回包继续丢弃。 |
| **F42 RESOLVED** | 在结构、未知字段和聚合限额检查前完整 structuredClone。 | [parser](D:/HaiyueStudio/Engine/animation-spec/src/state-machine-v2/parser.ts:28)先只读准入，之后复制并复核实际快照，复用同一校验器避免两套规则漂移。5 项新增回归证明超额普通 JSON、4,096 channels、16 MiB 未知字段及跨 clip track 超额都在 clone 前拒绝；合法文档复制一次，调用方不被冻结，输出保持隔离并深度冻结。 |

## 验证

- 完整类型检查、**3,067 项测试（新增 57）**、全量构建通过；116 个示例目标已重建。Spine 最后职责调整另经 Extensions 完整类型检查复核。
- 原 Shader Language 静态／生成检查与 **Stage 14 全部 25 节点**通过，双后端像素差 **0,0,0,0**；另补 21 组原生 WGSL、8 组原生 GLSL 边界编译。
- 原生生命周期 8 项通过；GUI 的深色、浅色、日历和 Tour 四组原有像素／交互门禁通过，像素预算保持。
- 正式四包重复打包 SHA-256、实际安装消费者、类型／Node／CLI／浏览器 bundle 与原包体预算通过，共 68 个消费者。开发目录原始 pack 的 sourcemap 诊断失败单独保留，不替代正式 staging 结果。
- 公共 API、602 模块依赖、职责边界和同步 prepare 检查通过；93 份生成文件逐项哈希不变。


本轮共新增 **57 项回归**。原生资源对照使用实际 Chrome WebGPU 和 HTMLImageElement，故障只在图片完成／错误与取消时机注入；共享审计 GPU 的单元计数仍与原生证据分别保存。Shader 原生验证是编译正确性，不是新性能基线。

F42 使用同一只读校验器在复制前准入、复制后验证快照，以防宿主／可执行输入在两次读取之间改变。没有据此宣称合法文档解析更快、峰值堆内存下降或常态 FPS 提升。

完整命令、输入哈希、原失败与限制见 [修复证据](artifacts/tech-debt-audit/20261128/f33-f42/completion.json)。修复前的独立复现见 [复审证据](artifacts/tech-debt-audit/20261128/re-audit-02/completion.json)；其中探针 exit 0 代表成功复现原缺陷，不能解释为修复通过。

## 保留的设计与开放问题

- List 呈现／绑定分离、布局与交互可见性分工、GPU 录制快照、latest-wins 的取消与身份检查均保持。
- 满额 Worker 队列仍先执行背压，不改成优先替换旧请求；这一优先级尚无明确合同，继续作为开放问题，不并入 F41 修复。
- 历史发布记录保留当时的版本和身份。Mac／iPhone、正式压力测试与发布资格不在本次修复验证范围。

## 历史资料

- [F33 残留及 F36–F42 修复前审计原文](review/archive/tech-debt-audit-findings-f36-f42-20261128.zip)／[逐文件 SHA-256](review/archive/tech-debt-audit-findings-f36-f42-20261128.json)：20,315 B 原字节已压缩并回读验证。
- [F01–F35 修复至本轮复审前的完整原文](review/archive/tech-debt-audit-through-f35-20261128.zip)／[校验清单](review/archive/tech-debt-audit-through-f35-20261128.json)。F33 的旧完成判定以后续残留及本轮补修结论为准，不删除旧记录。
- [更早 F01–F26 原文及清单](review/archive/tech-debt-audit-through-20261126.json)；[F27–F29](artifacts/tech-debt-audit/20261128/f27-f29/completion.json)、[F30–F32](artifacts/tech-debt-audit/20261128/f30-f32/completion.json)、[F33 两后端及 F34–F35](artifacts/tech-debt-audit/20261128/f33-f35/completion.json)的原修复证据保持原路径。
