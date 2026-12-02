# 从 0.2.4 升级到 0.3.0

0.3.0 是下一条候选发布线。HYA 容器读写、编码参数和音频默认行为有兼容性变化。升级已有项目时，先用一份代表性素材验证导出和播放，再迁移其余素材。

## 包版本与运行环境

| npm 包 | 0.2.4 发布时的配套版本 | 本次候选 | 使用范围 |
| --- | --- | --- | --- |
| `@haiyue/engine` | 0.2.4 | 0.3.0 | 可独立使用。 |
| `@haiyue/animation-spec` | 0.2.2 | 0.3.0 | 可独立编解码 HYA v3。 |
| `@haiyue/extensions` | 0.2.4 | 0.3.0 | Engine 和 Animation Spec 两个 peer 均须满足 `>=0.3.0 <0.4.0`。 |
| `@haiyue/shader-language` | 0.2.3 | 0.3.0 | 按需安装的着色器构建工具。 |

使用 Extensions 的项目应在同一次依赖更新中升级两个 peer 并更新锁文件。首次升级可将三个包精确锁到 `0.3.0`。四个包声明的 Node.js 最低版本均为 22。0.3.x 补丁发布保留稳定入口的兼容性。行为树入口 `@haiyue/extensions/experimental/behavior-tree` 仍属实验 API。[API 稳定性策略](../for-ai/api-stability.md) · [浏览器与设备要求](./browser-requirements.md)

浏览器渲染依赖 WebGPU。正式硬件资格沿用两条可选路径，Windows 10 22H2+ 在独显上验证 Chrome 和 Edge，或 macOS 14+ 在 Apple Silicon／AMD GPU 上验证 Chrome 和 Metal。旧款 Intel 集显属于扩展兼容范围。[设备矩阵](../../config/release-matrix.json)

开发者可以按需接入可换肤 GUI 组件、Tiled 地形与镜头编排、网格寻路和 2D 灯光。[GUI 组件指南](./gui-library.md) · [Tiled 与镜头指南](./terrain-camera-inspection.md) · [巡逻与照明示例](./night-watch.md)

## HYA 迁移

HYA 创作源文件的 `version` 仍为 `"1.0"`。v3 是二进制容器版本，重新导出时可以沿用原源文件的版本号。

| 项目中使用的能力 | 升级动作 |
| --- | --- |
| 独立 HYA 文件或共享素材库 | 从创作源文件重新导出为 HYA v3。HYAP 素材库格式仍为 v1，打包时每个条目都必须是 HYA v3。读取旧 HYA v1／v2 会返回 `E_ANIMATION_INVALID_BINARY`。仅有旧二进制的项目，应保留可运行的 0.2.x 工具链和锁文件，直至能从源文件重新导出。 |
| 自行调用编码器 | 使用默认选项时直接调用 `encodeAnimationBinary(document)`。接入过开发版 `AnimationEncodeOptions` 的工具改用 `AnimationParseOptions`，移除 `containerVersion`。 |
| 宿主提供 HYA 通用资源 | `HyaResourceSource` 的托管描述使用 `{ kind: 'hosted', key: '…' }`。接入过开发版 `slot` 写法的项目应迁移这个字段。参数化布局素材和矢量替换槽仍使用各自格式的 `slot`。 |
| 音效、配音和长音乐 | 省略 `playbackProfile` 时默认使用 `buffer`。需要流式播放的长音轨应显式指定 `playbackProfile: 'stream'`。多个场景可共享一个 `AnimationAudioResources`，由创建方在用户交互时解锁、在所有使用方退出后释放。 |

重新导出后，分别验证一个独立 HYA、一个从 HYAP 提取的条目以及实际使用的音频模式。编码和资源共享示例见 [HYA 素材指南](./hya-resources.md)，格式边界见 [ADR 0146](../for-ai/adr/0146-hya-current-format-only.md)。

若动画由编辑器导出，应将导出器和游戏播放器一起升级，并用导出文件做播放验证。已锁定 0.2.x 的游戏可以继续使用原配套版本。使用 npm 别名或本地 vendor 包的项目，升级时也要对齐这些入口的版本。
