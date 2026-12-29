# 三带二、钢板与点击反馈接入

用户在 2026-10-06 要求先压缩再接入三套素材；商城素材不在本次范围。运行资源位于 `assets/game-assets/effects/authored-v1`，沿用 `game-assets` 分包加载，不引用 AE、预览影片、参考牌桌或参考扑克牌。

| 素材 | 运行时序 | 原始 PNG bytes | 压缩后 PNG + 清单 bytes | 减少 |
| --- | --- | ---: | ---: | ---: |
| 三带二 Center Flow v01 | 36 帧 / 30fps / 1.2 秒 | 711,585 | 560,686 | 21.21% |
| 钢板 V19 | 30 帧 / 30fps / 1 秒 | 1,740,706 | 1,171,316 | 32.71% |
| Tap Cycle 03 八款 | 各 13 帧 / 30fps / 13÷30 秒 | 737,832 | 528,343 | 28.39% |
| 合计 | 170 帧 | 3,190,123 | 2,260,345 | 29.15% |

压缩采取无损 RGBA 透明裁边、重复图形复用和 PNG 编码优化。每个可见边界外保留两像素，图集中另留两像素隔离；最多 1024×1024 的七张图集。完整原画布、裁边位置、空白帧和重复帧时序仍在清单内。压缩器重建全部 170 帧并验证 Alpha 与所有非透明 RGBA 像素完全一致，未缩放、减帧或改变颜色。透明度为零时不可见的 RGB 可被丢弃。

解码 RGBA 存储从 194,281,472 bytes 降至 24,117,248 bytes（约 87.59%）。此值是纹理像素存储对比，不是整机内存或 GPU 实测。每张图的 SHA-256、原帧来源与字节数见 `art-source/authored-effects-compression.json`；图片总预算由 6,291,456 调为 8,585,216 bytes，仅增加审核后的七张压缩图集预算，逐图清单及退役检查继续启用。

## 播放与生命周期

- `AuthoredEffectPolicy` 只新增 `authored-triple-with-pair-v1` 与 `authored-plate-v19`；旧 `triplewithpair`、`plate` 等占位特效键仍禁止注册。
- `EffectProfileResolver` 根据服务端认可的 `PlayType.TripleWithPair` / `PlayType.Plate` 选择素材。`AuthoredPlayEffectRenderer` 沿用牌型特效注册、飞牌落地、动作去重与取消机制。牌先全部显示，再播放装饰；不新增音效、震屏或输入锁。
- 三带二画布 512×256、居中锚点、50% 缩放，相对真实牌组中心向下 24 单位。钢板 960×576、55.357143402% 缩放；把 AE 左上锚点参考 `(352,0)` 转为相对牌组中心 `(640,274)` 的画布中心偏移，Cocos 为约 `(-22.2857,+114.5714)`。四个座位都从实际出牌组世界位置转换，再限制完整画布在可视区域内；小视口只做等比缩小，避免上家或左右出牌特效被裁掉。
- `SequenceFramePlayer` 用 delta time 按 30fps 取帧，保留末帧完整时长。`Sprite.trim=false` 加 `originalSize/offset` 恢复未裁边画布，避免跳位。两个牌型在 full/reduced 下保留原时序，off 不分配可见效果。
- `TapFeedbackController` 观察全局触摸开始，在 UI 触点播放 `♠ → ♥ → ♣ → ♦ → 發 → 福 → 吉 → 財`，随后回到黑桃；不停止事件传播。单个反馈 0.433333 秒，上限八个活跃节点，超限回收最早反馈。后台、关闭特效、组件禁用/销毁时取消；节点池、监听、加载任务和纹理引用都有释放路径。
- 新素材加载失败时沿用真实牌面与现有女声报牌，不阻塞操作；可在下一次调用重试。没有重新播放重连历史动作的入口。

## 重建压缩资源

需要 Python 3 + Pillow。输入只读取 ZIP 中选定的 PNG，不执行包内代码。先输出到临时目录，通过像素回验后再导入运行资源并更新图片审核清单与 Cocos `.meta`。

```sh
python3 scripts/compress-authored-effects.py \
  --triple-zip /path/to/delivery_triple_with_pair_centerflow_v01.zip \
  --tap-zip /path/to/Tap_Cycle_03_Final_Delivery.zip \
  --plate-zip /path/to/钢板_Plate_Final_Delivery.zip \
  --out /path/to/staging
```

## 验证

`pnpm test:authored-effects` 验证图集哈希、170 帧时序、透明留帧、原画布/偏移、钢板定位、共享加载、失败重试、异步销毁、落牌先显示、恢复回收、八款轮转、连点上限、触点坐标和后台/质量关闭/销毁的引用平衡。`pnpm typecheck:portable-runtime` 使用固定的官方 Creator 3.8.8 类型声明，无需本机安装编辑器；它不替代 Creator 构建。

`pnpm test:ci`、`pnpm verify:images` 与 `pnpm verify:retirement` 已通过。初次素材交付时本机没有 Creator 编辑器；后续微信更新请求已补齐官方 Creator 3.8.8，完成微信构建、导入资源哈希及构建回归检查，记录见 [微信更新准备](WECHAT_ANIMATIONS_20261006.md)。微信真机效果仍需验收：四席出牌、触点位置、遮挡、连点、前后台恢复。
