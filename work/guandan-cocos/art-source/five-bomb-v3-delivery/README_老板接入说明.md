# 五炸 Bomb II｜V03 程序化交付

AE 视觉母版：`TUTU_BOMB_05_V03_SMOKE_BELOW_PARTICLES`  
Canvas：1280×720 / 30fps / 34f  
Runtime duration：1.133333s  
爆点：AE 左上角坐标 `[630,297]`；1280×720 居中 Cocos 根节点内为 `[-10,63]`。

沿用已交付四炸 V09 的 TypeScript 4.9.5、Cocos Creator 3.8.8、AuthoredEffectRuntime schema 1。V03 美术未改，14 颗固定椭圆和 Glow 全部保留并在运行时由代码生成。

## 怎么接入

1. 将 `src/effects/Bomb05*.ts`（含 meta）加入项目 `assets/scripts/effects/`；将 `assets/five-bomb-v3`（含目录 meta）加入 `assets/game-assets/effects/`。
2. 前置依赖为项目现有 Phase00 `AuthoredEffectRuntime`、`EffectHandle`、`EffectRenderContext`、`EffectAssetCatalog`、`TransientEffectNodePool`、`LegacyCoordinateAdapter`、`GameAssetLoader`。包内 `src/effects/authored/` 与四炸母版一致；已接入时复用，不覆盖现有通用代码。
3. 对现有资源目录调用 `catalog.register(BOMB05_ASSET_MANIFEST)`；登记 `new Bomb05EffectRenderer()`。五张炸弹的 profile key 指向 `five-bomb-v3`，durationMs 为 `34 / 30 * 1000`；四炸继续保持现有 `four-bomb-v2`。本包没有修改正式 mapping。
4. 使用项目统一 controller 预加载／播放，或调用以下单一入口。context 使用项目已有根节点、节点池、资源 catalog 和 targetWorldPosition，不需要手工逐层播放。

```ts
import { Bomb05EffectRenderer, playBomb05 } from './effects/Bomb05EffectRenderer'
const renderer = new Bomb05EffectRenderer()
// context.profile.key = 'five-bomb-v3'; event 若存在，必须为五张牌。
if (await renderer.prepare(context)) {
  const handle = playBomb05(context, renderer)
  // 需要替换时 handle.cancel('replaced')；宿主销毁时 renderer.dispose()。
}
```

正式依赖：7 张透明 PNG 图集／标题纹理 + 3 个 JSON；没有整段动画视频资源。主爆炸和后置烟雾均由 timeline 控制透明图集。14 颗粒共用一次性代码生成的 64×64 内存纹理，每次播放保持同一组参数。资源清单见 `src/effects/Bomb05AssetManifest.ts`，Recipe 见 `data/bomb05_recipe.json`。

## Preview / Test

直接播放 `preview/程序版五炸V03_局内单次.mp4` 或 `preview/程序版_vs_AE版.mp4`。后者左 AE、右实际 Cocos，每侧 1280×720，三次同步循环。另附引擎正常速度实录。

解压后运行 `npm ci --ignore-scripts`，再运行 `npm test`。`npm run build:manifest` 可从包内 AE 数据重建 manifest。需要实际引擎复测时，按 `docs/独立预览与测试.md` 生成全新的独立 Cocos 工程；不需要本机原开发目录或正式游戏项目。

## AE reference vs runtime approximation

34 个设计帧的 Position / Scale / Rotation 与 AE 数据一致，实际引擎节点误差为 0。帧间沿用母版的 30fps 密集采样插值，保留原 Ease 的逐帧形状，并非将 AE 关键帧直接改成 linear。60fps 等刷新率下仍有近似：240fps 抽查最大路径误差 3.94px、标题 Scale 0.629 个百分点；颗粒末帧保持导致消失前不足 1/30s 内的 Scale / Rotation / Opacity 差异，完整数值见 `docs/AE到程序映射.md`。

AE Blur 3px 经对版转换为源空间 Gaussian sigma 0.85px。图集缩采样和 GPU 抗锯齿仍有细微边缘差异；34 帧特效区域平均 RGB 误差 0.522 / 255。这不是逐像素无差异承诺。待人工验收 Glow、纹理边缘和高刷新率帧间表现。

本轮只交付文件包，未修改正式 GitHub / Cocos、未 commit / push、未上线。老板后续需要登记新增资源／renderer 并拆分 4 炸和 5 炸的 mapping；已有上述基础设施时无需升级公共 runtime。
