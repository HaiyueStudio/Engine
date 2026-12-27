# P2–P4 消费者验证

- 文本框语义仅关联已接入编辑布局的字段。密码值不写入语义描述。输入、焦点、选区复用 HYA 布局与交互能力。
- 通用脚本序列支持设置、复制、等待和事件。`createHyaScriptHost` 通过公开数据事务读写，无需 Rive 播放器。此接口不执行任意 Rive 脚本字节码。
- 格式扫描覆盖 644 份上游文件。622 份读取成功，99 份目标转换成功，16 份专项目标均成功。原有拒绝记录保留。
- 转换器测试 321 项通过。独立解包的编辑器包完成五个入口导入、转换和交付解析。
- 隔离 Engine 构建完成 shader-language、engine、animation-spec、extensions 的构建与类型检查。GUI、语义和绘制相关消费者测试 58 项通过。
- 隔离 AnimationEditor 使用本次打包的编辑器包完成类型检查、119 项测试和构建。构建仍有 harfbuzzjs 的 Node `module` 外部依赖提示。

复现时先运行 `npm run pack:editor`。`scripts/p4/verify-consumer.mjs` 验证包入口，`scripts/p4/verify-engine-build.mjs <Engine> <候选目录> --consumers` 验证引擎，`scripts/p4/verify-editor-build.mjs <Editor> <tarball>` 验证编辑器。

本轮未取得新的双物理机全分辨率逐帧资格。旧 P4 画面和性能记录继续保留，原 2/255 容差不变。一次更广的隔离测试在着色器阶段失败，未将其计为全仓通过。日志见 `artifacts/p2-p4-engine-full.log`。消费者验证日志见 `artifacts/p2-p4-engine-consumers.log` 和 `artifacts/p2-p4-editor-candidate.log`。
