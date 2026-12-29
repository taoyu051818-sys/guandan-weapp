# 五炸 Bomb II｜V07 程序交付

视觉基准：`TUTU_BOMB_05_V07_NO_PARTICLES`。1280×720，30fps，34f，1.133333s。

当前五炸基于四炸 V09 runtime 升级，新增前景烟雾并应用 V07 主爆炸／标题参数；黄色 Ring 禁用，不包含旧的 14 颗实体粒子。

## 接入步骤

**前置依赖先选对，不要重复应用。** 引擎为 Cocos Creator 3.8.8，TypeScript 4.9.5；复用 Phase 00 `AuthoredEffectRuntime` 和正式四炸 V09。

|你的工程状态|本包中应使用的补丁|
|---|---|
|已经接入正式四炸 V09，尚未接入后续三带二／Tube|只用 `patch/bomb05-v07.patch`|
|仍为原始基线 `949004a63299999ecf9ce0009217cfa4312d5128`|先用 `patch/prerequisite-phase00-plus-four-v09.patch`，再用 `patch/bomb05-v07.patch`|
|只接入了 Phase 00，尚未接入四炸|先用 `patch/prerequisite-four-v09-only.patch`，再用 `patch/bomb05-v07.patch`|
|已经接入本机历史正式三带二＋Tube / Center Flow 交付|只用 `patch/bomb05-v07-after-tube.patch`；不要重新应用前置补丁|

两份五炸补丁只是目标工程上下文不同，五炸代码、Recipe、素材完全相同，**二选一**。其他已修改分支先检查，不能强行覆盖或重复应用。

1. 在你自己的干净审查副本、仓库根目录执行（将路径替换为解压位置；必要前置也按同样两行检查／应用）：

   ```sh
   DELIVERY='/path/to/五炸_BombII_V07_程序交付'
   git apply --check "$DELIVERY/patch/bomb05-v07.patch"
   git apply "$DELIVERY/patch/bomb05-v07.patch"
   ```

2. 补丁已包含二进制素材和 `.meta`，无需手工覆盖四炸公共资源。新文件进入 `work/guandan-cocos/assets/scripts/effects/Bomb05*.ts` 和 `assets/game-assets/effects/five-bomb-v7/`。
3. 正常出牌链路自动完成：4 张 → `four-bomb-v2`；5 张 → `five-bomb-v7`；6／7／8+ 映射不变。保留真实牌飞行，牌到达后从 F00 播放，无额外炸弹投掷。F00 音效、震动与桌牌反馈仅触发一次。
4. 在 Cocos 3.8.8 导入并预览；按 [接入检查清单](docs/接入检查清单.md) 验收。补丁附 `tests/bomb05-v07-regression.cjs`，工程目录内可运行 `node tests/bomb05-v07-regression.cjs`。尚未再改动这些文件时，可 `git apply --reverse --check` 后 reverse 对应五炸补丁。

## 一次调用

正式项目沿用既有 `EffectController` 和 `EffectPlaybackCoordinator`，不用分别启动烟雾／标题／爆炸。独立工具中可用：

```ts
const renderer = new Bomb05EffectRenderer()
await renderer.prepare(context) // 资源预热；context 由既有系统提供
const handle = playBomb05(context, renderer)
// 结束时自动清理；需要中断时 handle.cancel('skipped')
// 场景销毁 renderer.dispose()
```

Recipe：[assets/five-bomb-v7/bomb05-recipe.json](assets/five-bomb-v7/bomb05-recipe.json)。运行时实际读取其中 `timeline`，共享播放器用一个 update 时钟驱动所有图层。默认速率与整体尺寸均为 1，不散落独立 tween。完整模式为正式 V07 的 18 层；Reduced 沿用四炸降级原则，保留标题、主爆炸和新增前景烟雾共 3 层；Off 不创建视觉节点。

## 先看实测预览

- [程序版单次，1280×720 / 30fps](preview/五炸V07_程序版.mp4)
- [AE V07（左）与程序版（右），同步循环 3 次](preview/五炸V07_AE_vs_程序版.mp4)
- [Cocos 正常速度实录](preview/五炸V07_Cocos正常速度实录.mp4)

视频来自实际 Cocos WebGL 输出，仅供验收，不是运行时素材。Runtime 只含 3 张新 PNG＋2 个 JSON，并引用四炸已有 4 张 PNG。包内 `assets/four-bomb-v2` 仅供独立 Demo，正式五炸补丁不复制或覆盖它们。

## 独立运行 Demo

```sh
cd "$DELIVERY"
npm ci --ignore-scripts
npm test
node tools/creator-review/create-project.mjs /path/to/new-empty-bomb05-review
```

生成器拒绝非空目录。用 Cocos Creator **3.8.8** 打开新目录，以 `build-config.json` 构建 web-desktop；或指定你本机 Creator 可执行文件：

```sh
"$CREATOR" --project /path/to/new-empty-bomb05-review --build configPath=/path/to/new-empty-bomb05-review/build-config.json
python3 tools/creator-review/serve_review.py /path/to/new-empty-bomb05-review/build/bomb05-review /path/to/new-captures
```

访问 `http://127.0.0.1:8787/?capture=1`，将导出 34 帧、节点参数、清理测试和正常速度录屏；也可用页面按钮播放或逐帧检查。仅依赖本包、Node/npm、Python 3.9+ 和已安装的 Cocos，不依赖制作者工作目录。检查 PNG 和构建缓存写到你指定的新目录，不属于交付素材。

## 验收范围

34 个设计帧的活动节点 Position／Scale／Rotation／Opacity 与 Recipe 一致；F01 前景烟雾可见，F33 回到空特效牌桌，完成及取消各 15 次无残留。AE 与 Cocos 不是逐像素一致：纹理采样、透明边缘及高刷新率帧间插值有差别，详见 [AE／程序参数对应表](docs/AE_程序参数对应表.md)。手机／微信端性能和音震仍由接入方实机验收。

本次没有修改正式 GitHub／Cocos 工程，没有 commit、push 或上线。V07 AEP 完全未修改。完成后等待人工验收。

完整逐项结果：[24项交付报告](交付报告_24项.md)。
