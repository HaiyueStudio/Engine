# Rive → HYA 研发工作区

这里维护离线转换器、样本清单和 SDK 消费测试。研发分支为 `feature/rive-development`。公开 Engine 继续执行 ADR 0104 的 `release:no-rive` 检查。

## 运行

使用 Node.js 22 或更新版本，在本目录执行以下命令。

```sh
npm ci
npm test
npm run convert -- input.riv output-directory --artboard Main
npm run corpus -- /path/to/rive-runtime
```

转换命令要求一个新的输出目录。成功后可读取 `animation.hya`、`manifest.json`、`conversion-report.json` 和素材所需的资源与 sidecar。省略画板名时选第一画板。语料命令使用清单中的画板、动画和状态机，先逐份核对输入长度和 SHA-256，再运行转换。Windows 上本轮验证使用 `D:\HaiyueStudio\.tmp-rive-runtime-g10`。其他机器可按 [八个样本的不可变地址和哈希](test/corpus.json) 准备相同目录结构。第三方素材留在参考工作区。

## 2026-12-03 基线

| 项目 | 结果 |
| --- | --- |
| SDK | npm 官方 `@haiyue/animation-spec`、`@haiyue/engine`、`@haiyue/extensions` 均锁定为 0.3.0。转换器依赖 Animation Spec，消费测试使用 Engine 和 Extensions。 |
| 历史来源 | 从 G10 提交 `40926b9eda6aa55d35066aba134b021fa981fad6` 取严格读取器、注册表、转换管线和能力映射。旧构建目录和引擎私有源码导入已移除。 |
| 输入与格式 | 输入范围为冻结的 Rive 7.3。8/8 个正式样本都生成 HYA 二进制容器 v3，并通过编译器注册的能力校验和二进制回读。原始 Rive 输入、HYA 输出哈希及默认组件的诊断见 [本地实测](artifacts/sdk-corpus.json)。 |
| SDK 默认组件 | Text Style Background、Double Library with Image 两项可由 `Animation2DComponent` 直接加载。Police Files、Inventory、Joystick、Eight Planets、Text Fit 首先报告状态机 v2 未注册，Grid Placement 首先报告数据绑定未注册。加载结果只证明构造和解析。 |
| 画面与行为 | 本轮尚无 0.3.0 同帧像素或交互通过记录。历史 G10 的 Inventory 在 `8a8dab2` 有 0/34 个像素比较通过，Text Fit 在 `402261f` 有 26/34 个通过。两份不同提交的证据分别保留。 |
| 侧车能力 | 私有编译器复用公开 SDK 的布局、状态机、数据、交互、语义和音频校验器。独立的 vector-visual、参数化 rig、sandbox-script 侧车遇到缺少公开校验入口时显式失败。普通可执行矢量组件继续走 HYA 核心校验。 |

同一源文件内的已解析资源字节直接传给转换器，避免再次解析或把资源提取记作官方渲染器验证。内嵌素材无已知权利声明时记为 `NOASSERTION`。冻结样本跑批使用各自清单中的来源和许可。归类账本中的 `native-semantic` 是旧适配器的映射声明，仍需逐条验证。

## 迭代顺序

| 阶段 | 工作 | 完成条件 |
| --- | --- | --- |
| 1 · 先接通播放 | 用 `@haiyue/animation-spec/hya-production` 和 `@haiyue/extensions/hya-player` 将布局、状态机、绑定、交互和资源接入公开组合播放器。用 Grid Placement 验证数据写入，用 Joystick 验证输入和状态变化。核对 HYA 相对资源地址与释放时机。 | 两个样本可执行已知输入，结果随输入变化。其余六个逐项记录成功或具名拒绝。缺少处理器应产生诊断。素材消费者无需导入 Rive。 |
| 2 · 去除样本特判，重建对照 | 优先处理 `evaluate.mjs` 中按 Inventory、Dossier 名称分支及 `org.haiyue.rive-*` 播放协议。将这些行为映射到来源无关的 HYA 能力。固定官方 `@rive-app/webgl2@2.40.0`，重放同一时间、输入、DPR 和 viewport。 | 改名后的自有素材和同结构新样本行为一致。8 个原样本、11 个通道均有可复现记录，可追踪首个不一致帧。转换两次的产物哈希一致。 |
| 3 · 修画面 | 先修 Text Fit 的 resize、字形边缘和 Text Style 的背景合成，再拆解 Inventory 的 Feather、渐变及分隔线。最后处理 Police Files、Eight Planets 的嵌套状态时钟、绘制顺序和悬停过渡。 | 逐次提交对比同一帧的官方图、HYA 图和差分，复跑不应受影响的样本。沿用 M07 原有像素阈值、11 通道和完整样本数。 |
| 4 · 接入编辑器与准入 | AnimationEditor 提供画板、时间线和状态机选择，展示不支持项，重新导入时复用稳定资产 ID，失败时保留上次成功的产物。按 M07 既定矩阵，在两台 Windows 物理机的 Chrome 和 Edge 重放。 | 导入、修改源文件、重导入、撤销及场景播放全部可复测。记录加载时间、包大小、资源释放和浏览器闭包，再评审可公开的能力范围。 |

兼容其他 Rive minor 时另建 tuple 和样本。现有 7.3 通过项保留其原始身份。

## 历史工作区与恢复

- G10 的严格读取器、转换器与求值器都在本工具内。差分运行器、像素及行为通道校验器位于 [scripts/oracle](scripts/oracle/)，附有八个样本的输入步骤。运行 `npm test` 会覆盖读取、异常输入、双端重放和差分证据校验；真实画面的进展见上方基线。
- 在本工作区用 `git for-each-ref refs/archive/engine-workspaces-20261203` 可列出 15 个旧工作区的本地历史。用 `git show refs/archive/engine-workspaces-20261203/Engine-g10-feather/head:<仓库内路径>` 可取旧实现。旧审计现场的 79 项改动在 `refs/archive/engine-workspaces-20261203/Engine-audit-fixes-20261125/working`。这些引用与工作区共用本机 Engine 的 Git 对象库。
- 历史构建、未跟踪文件和验收附件归档在 `F:\HaiyueStudioArchives\Workspace\engine-retirement-20261203`。其中 `verified.json` 记录归档 SHA-256 和各工作区文件数。`extract.py` 可按原相对路径恢复单个文件，例如在归档目录运行下列命令（目标文件须尚未创建）。

  ```powershell
  python extract.py Engine-g10-feather artifacts/rive-g10-clean-8a8dab2/inventory/trace.json "$env:TEMP\g10-inventory-trace.json"
  ```
- `.tmp-rive-runtime-g10` 是上游参考副本，提交为 `621f2a2`，与正式 oracle 的源码提交 `5266258` 各自标识。稀疏检出保留八份经哈希核对的样本和渲染参考源码。`git sparse-checkout disable` 可从保留的 Git 对象重新展开。
- G07 的 Cubism 证据按原工作区名归档。G10 更早的 npm 安装目录保存在 `F:\HaiyueStudioArchives\Workspace\rive-workspaces-20261203`，此前十五批差分附件保存在相邻的 `artifact-retention\Engine-g10-feather--artifacts`。
