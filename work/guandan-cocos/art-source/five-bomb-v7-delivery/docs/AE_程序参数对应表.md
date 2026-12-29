# AE 与程序参数对应

V07 只读副本重新导出；正式 AEP 未保存、未改写。原 Master 为 `TUTU_BOMB_05_V07_NO_PARTICLES_MASTER`。AE 索引由前至后，程序 `order` 由小至大绘制，18 个视觉层严格按原相对顺序排列。

|对象|AE V07／程序结果|
|---|---|
|画布／时间|1280×720，30fps，F00～F33；F34 / 1.133333s 完成|
|爆点|AE [630,297]；Cocos 1280×720 居中画布 [-10,+63]|
|主爆炸|`SOURCE_HD_EXPLOSION_TRIM_1p64s`，1500² / 60fps；F00～F18，F19 / 0.633333s 排他结束；31.5%，Anchor [785,1070]，Normal / Straight|
|主爆炸位置|最终合成位置 [630,297]；原生 local Position [640,360] 加原父级，已在 timeline 展平，不能再重复加父变换|
|主爆炸 Time Remap|保留原曲线；19 个 Master 采样对应源帧 0～34 的实际选帧，见 Recipe `explosion.sourceTiming`；峰值 F07 / 0.233333s|
|新增烟雾|1500² / 60fps / 54 帧，打包为逻辑 512² 的裁切图集；保留逻辑画布、Anchor [750,870]、Straight Alpha 与 Normal 混合|
|烟雾位置／大小|[630,337]，比爆点下移40px；Scale 27%；程序局部 [0,-40]|
|烟雾启动|F00 不渲染；F01 / 0.033333s 对应源 0006；F02 对应源 0008；sourceFrame=floor(masterSeconds×60+4)|
|烟雾终止|图层 [F01,F25)，源序列尾帧透明；不恢复源0000起播|
|烟雾层级|正式最前景，order 9900，大于标题和全部爆炸／火星／余辉|
|烟雾 Opacity|F01=16%；F03=38%；F07=48%；F15=48%；F21=35%；F25=16%；F26=0%；F25/26 关键帧在图层 outPoint 外，保留原记录|
|标题|独立静态“五炸”素材，原生描边、Glow、填色一起保留；Anchor [246,107]，Position [630,297]|
|标题 Scale|F00/0s=110%；F01/0.033333s=91.300003%；F04/0.133333s=110%；记录原 in/out ease 并以 AE 逐帧评估值驱动|
|整体退出|继承 V07 `CTRL_OVERALL_EXIT_F22_F33` 的父级影响，已展平到逐层 timeline；不要只看标题原生 Opacity=100 而忽略退出|
|原四炸资源|6 个 LIGHT_MOTE、6 个继承 SMOKE、IMPACT_FLASH、EXTRA_SPARKS、AFTERGLOW 均保留；使用 four-bomb-v2 公共资源 ID|
|黄色 Ring|`impactRingEnabled:false`；没有对应 runtime layer 或 sequence/sprite 映射|
|旧14颗实体粒子|`extraParticlesEnabled:false`；没有粒子代码、纹理、控制器或动画数据|

`curves` 保存原生 local keyframe、Frame、Seconds、in/out temporal ease 及空间切线；`timeline` 是包含父级／表达式结果的实际渲染输入。两者坐标语义不同，程序不要再次叠加父级。

## 实测误差

实际 Cocos 3.8.8 GPU 输出的全部 34 帧已与 AE V07 同桌比较。活动节点位置、缩放、旋转、取整后透明度误差均为 0。最后一帧与 AE 无特效牌桌像素相同。

特效区域逐帧平均 RGB 绝对差为 **0.514 /255**；全画面平均 **0.02496 /255**；最大单通道差 **43 /255**。独立纹理重采样和 GPU 抗锯齿／透明合成存在边缘差异，不能宣称 AE 与程序逐像素相等。

运行器遵循既有 schema 1：30fps 稠密变换之间线性插值，源图片及可见性按左采样保持。240fps 抽查标题：最大 Scale 误差 **0.629 个百分点**，Opacity 误差 **0.196 个百分点**。原生 Ease 完整记录在 Recipe；实际播放器没有新增另一套 AE 曲线解释器。高刷新率的帧间感觉仍需人工确认。

原烟雾 1500² 已用预乘方式过滤后还原 Straight，图集使用 512² 逻辑采样；在当前 405px 画面尺寸下做了实际比较。原 54 张 HD PNG 不重复装入 runtime 包，仍保存在已定稿 V07 美术包；本 Demo 不依赖它们。图集裁切／offset／原尺寸及 SHA 见 frame-map 和 asset_budget.json。

验收用 AE 全帧图和程序检查图仅用于本地验证，没有作为 runtime 资源或塞入 ZIP。
