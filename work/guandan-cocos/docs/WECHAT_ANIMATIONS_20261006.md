# 四套动画的微信更新准备

用户在完成三带二、钢板、点击反馈与商城动画接入后，要求更新微信小游戏。目标 AppID 为 `wxa79bf8bc567765a1`，版本号 `2026.10.6.1`，沿用正式运行地址 `https://api.yutechhn.cn/guandan` 与 `wss://api.yutechhn.cn/guandan/weapp`。

2026-10-06 在本机从 Cocos 官方版本列表获取签名的 Creator 3.8.8，补齐构建环境。首次完整微信构建返回官方成功码 36，日志含 `build Task (wechatgame) Finished`。`finalize:wechat-build`、`verify:wechat-build` 通过；后者包括资源导入字节/哈希、构建包启动/牌局回归和退役边界检查。

首次构建统计：主包 3,381,585 bytes，game-assets 分包 14,120,786 bytes，总计 17,502,371 bytes（约 3.22 / 13.47 / 16.69 MiB）。所有新增运行图集与首帧均在 `game-assets` 分包，未放入主包；Creator 自动刷新了本机的服务信息，清掉历史表单链接中的会话参数，未据此赋予额外服务权限。

按仓库 `scripts/wechat-release.mjs` 继续准备 `20261006-authored-effects` 制品和固定日志。源码、构建和测试必须在同一提交上核验；不会把先前的未构建源码 ZIP 当成微信可上传包。

## 尚未完成

- 微信开发者工具已安装并打开，但未确认登录；本机登录页面未显示可用二维码，CLI 服务端口也关闭。
- `scripts/release-compatibility.mjs` 对 `/guandan/api/v1/capabilities` 的只读校验返回 HTTP 404，所需兼容接口尚未确认。此结果不说明整个服务器都不可用，也没有触发服务端部署或重启。
- 尚未上传开发版、选择体验版、提交审核或发布正式版；微信真机画面、输入和前后台效果尚未验收。

后续上传必须核实服务地址与兼容接口，并完成微信开发者身份登录。最终状态应以本轮发布制品的 `prepared.json`、`upload-result.json` 及微信平台可见结果为准，不能用本页替代上传证据。
