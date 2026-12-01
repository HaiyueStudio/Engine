# Engine Guide

本指南面向通过 TypeScript 使用海月引擎开发游戏的开发者。页面按开发任务组织；完整类型签名请查询 [API Reference](../api/README.md)。

[Tiled 关卡、镜头编排与对象诊断](./terrain-camera-inspection.md)

## 快速路径

1. [Getting started](./getting-started.md)：安装、创建第一个 3D 场景并运行。
2. [新用户黄金路径](./consumer-walkthrough.md)：install → render → load asset → animate → dispose。
3. [Render profiles](./render-profiles.md)：选择设备能力和降级策略。
4. [PBR、阴影与环境光](./pbr-rendering.md)：建立默认 3D 渲染产品路径。
5. [点击、拖拽与键盘交互](./interaction.md)：为场景加入拾取、拖拽和动作输入。
6. [后期处理效果](./post-processing.md)：接入、组合和扩展全屏效果链。
7. [glTF 模型、动画播放与切换](./gltf-models-and-animation.md)：加载角色模型并控制动画。
8. [2D 小游戏实战：打砖块](./2d-breakout-game.md)：通过代码搭建场景、编写游戏脚本并响应输入。
9. [3D 小游戏实战：水晶收集](./3d-roll-a-ball-game.md)：逐模块实现 3D 场景、PBR 光照、输入、碰撞和相机跟随。
10. [资产生命周期](./asset-lifecycle.md)：加载、持有和释放资源。
11. [浏览器与设备要求](./browser-requirements.md)：确定支持范围和 fallback。
12. [已知限制](./known-limitations.md)与[故障排查](./troubleshooting.md)：确认刻意上限并收集 issue 信息。

## 功能指南

- [用复合 GUI 组织设置页面](./gui-controls.md)

- [项目脚本运行时](./script-runtime.md)
- [插件开发](./plugin-authoring.md)
- [Device recovery](./device-recovery.md)
- [点击、拖拽与键盘交互](./interaction.md)
- [虚拟摇杆与角色移动](./virtual-joystick.md)
- [2D 小游戏实战：打砖块](./2d-breakout-game.md)
- [3D 小游戏实战：水晶收集](./3d-roll-a-ball-game.md)
- [后期处理效果](./post-processing.md)
- [NavMesh 与 RTS 寻路](./navigation.md)
- [2D 物理与可替换后端](./physics-2d.md)
- [3D 物理与 Rapier adapter](./physics-3d.md)
- [游戏存档](./game-saves.md)
- [Haiyue 0.1.0 首发候选说明](./release-notes-0.1.0.md)
- [Haiyue 0.2.0 发布候选说明](./release-notes-0.2.0.md)
- [Haiyue 0.2.1 发布候选说明](./release-notes-0.2.1.md)
- [Haiyue 0.2.2 发布候选说明](./release-notes-0.2.2.md)
- [从 0.2.4 升级到 0.3.0 候选](./release-notes-0.3.0.md)

## 可运行示例

- `examples/pbr-showcase`：PBR、阴影、环境光和材质变体。
- `examples/gltf-viewer`：glTF 资产加载。
- `examples/interactive`、`examples/box-selection`：3D 点击、Hover 与拖拽框选。
- `examples/orbit-control`：相机 pointer 与触摸手势。
- `examples/postprocess`：内置与自定义后期处理效果链。
- `examples/outline-postprocess`、`examples/sobel-postprocess`：轮廓和边缘效果。
- `examples/toon-layers`：四层 Toon 材质。
- `examples/taa-postprocess`、`examples/motion-blur`：时域抗锯齿和动态模糊。
- `examples/particle-2d`、`examples/particle-3d`：粒子运行时。
- `examples/physics3d-*`：刚体拖拽、关节、浮力、天体引力与布料。
- `examples/consumer-walkthrough`：公共 Engine 安装后的渲染、资产、动画与释放黄金路径。
- `examples/hya-samples`、`examples/hya-state-machine`：HYA Tween/SpriteSheet/Path/Particle 与单素材状态机。
- `games/sokoban-3d`、`games/billiards`：完整 3D/2D 游戏工作流。
- `Games/games/2048`：单槽 LocalStorage 自动存档的产品接入。

能力是否进入 stable 以 [API stability](../for-ai/api-stability.md) 和发布包 exports 为准，不应根据源码目录推断公共 API。

- [Scrollable GUI and rule help](./gui.md)
- [GUI component library](./gui-library.md)：展示／反馈、菜单／浮层、自定义部件与内容借用（下一 minor 开发能力）。

- [GPU 实例与模拟（experimental）](gpu-instances.md)
- [固定 GUI 与连续 3D 分区（0.2.2 开发候选）](region-rendering.md)
- [Deferred 多光源实验室（experimental）](deferred-lighting.md)
- [游戏国际化](i18n.md)：文字与艺术字图片的多语言切换。
- [分支剧情](narrative.md)：对话 GUI、插图、选项和存档恢复。

- [分享战绩和挑战](share-content.md)：生成内容并交给平台分享。
- [成就规则与展示](achievements.md)：事实、计数、最好成绩、存档与 GPU GUI（开发候选）。

- [Gameplay Kit](gameplay-kit.md)：0.2.3 候选的设置、加载、角色／相机、地图、集合 GUI 和音频组合。
- [0.2.3 候选说明](release-notes-0.2.3.md)：逐包版本、新能力和验收边界；尚未发布。
- [GUI 数据、表单与内容组合（开发中）](gui-data-content.md)：原生编辑器、虚拟行与共享浮层上的可定制组件。
- [GUI 专项组件（开发中）](gui-specialty.md)：日历时间、上传／二维码、页面组合、输入辅助及显式宿主接入。

- [交付 HYA 媒体和共享资源库](./hya-resources.md)

- [2D 巡逻、寻路和照明](night-watch.md)
