# 抖音优化 (douyin-userscript)

基于 [WhiteSevs/TamperMonkeyScript](https://github.com/WhiteSevs/TamperMonkeyScript) 中的「抖音优化」油猴脚本独立维护并持续重构优化。所有运行时依赖均已内联打包进单文件产物，不依赖第三方 `@require` CDN，安装后即可自动检查更新。

[![GitHub 直连安装](https://img.shields.io/badge/%E6%B2%B9%E7%8C%B4%E4%B8%80%E9%94%AE%E5%AE%89%E8%A3%85-GitHub%20Raw-brightgreen?style=for-the-badge&logo=tampermonkey)](https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)
[![国内镜像安装 jsDelivr](https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%95%9C%E5%83%8F%E5%AE%89%E8%A3%85-jsDelivr%20Fastly-orange?style=for-the-badge&logo=jsdelivr)](https://fastly.jsdelivr.net/gh/ccisnoxx/douyin-userscript@main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)
[![国内镜像安装 ghfast](https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%95%9C%E5%83%8F%E5%AE%89%E8%A3%85-ghfast%20%E4%BB%A3%E7%90%86-teal?style=for-the-badge&logo=cloudflare)](https://ghfast.top/https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-blue?style=for-the-badge)](LICENSE)

## 快速安装

### 1. 安装脚本管理器扩展

建议在桌面端使用完整的浏览器脚本管理器扩展（API 完整且稳定）：

- **Chrome / Edge**：[Tampermonkey（篡改猴）](https://microsoftedge.microsoft.com/addons/detail/%E7%AF%A1%E6%94%B9%E7%8C%B4/iikmkjmpaadaobahmlepeloendndfphd?hl=zh-CN) / [ScriptCat（脚本猫）](https://microsoftedge.microsoft.com/addons/detail/%E8%84%9A%E6%9C%AC%E7%8C%AB/liilgpjgabokdklappibcjfablkpcekh?hl=zh-CN) / [Violentmonkey（暴力猴）](https://microsoftedge.microsoft.com/addons/detail/%E6%9A%B4%E5%8A%9B%E7%8C%B4/eeagobfjdenkkddmbclomhiblgggliao?hl=zh-CN)
- **Firefox**：[Tampermonkey](https://addons.mozilla.org/zh-CN/firefox/addon/tampermonkey/) / [ScriptCat](https://addons.mozilla.org/zh-CN/firefox/addon/scriptcat/) / [Violentmonkey](https://addons.mozilla.org/zh-CN/firefox/addon/violentmonkey/)
- **Safari**：[Stay](https://apps.apple.com/cn/app/stay-for-safari-%E6%B5%8F%E8%A7%88%E5%99%A8%E4%BC%B4%E4%BE%A3/id1591620171)

### 2. 安装「抖音优化」脚本

- **方式一（推荐）**：直接点击上方任意一键安装按钮（国内网络建议优先选择 **jsDelivr Fastly** 或 **ghfast 代理**），在弹出的脚本管理器安装页面点击 **安装**。
- **方式二（通过 URL 安装）**：打开油猴管理面板 -> **实用工具** -> **从 URL 安装**，任选下方一条链接粘贴并安装：

| 线路                        | 安装链接                                                                                                                                                                                   | 说明                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| GitHub Raw（官方源）        | `https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js`                    | 实时同步，需直连 GitHub                |
| jsDelivr Fastly（国内镜像） | `https://fastly.jsdelivr.net/gh/ccisnoxx/douyin-userscript@main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js`                       | 国内访问稳定，CDN 缓存可能有数小时延迟 |
| ghfast 代理（国内实时镜像） | `https://ghfast.top/https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js` | 实时拉取最新版（第三方公共代理）       |

### 3. 自动更新

脚本默认内置指向 GitHub Raw 的 `@downloadURL` 与 `@updateURL`。仓库发布新版本后，脚本管理器会自动检查更新；若当前网络环境无法直连 `raw.githubusercontent.com`，可在油猴该脚本的「设置 -> 更新 -> 更新 URL」中替换为上方 `jsDelivr Fastly` 镜像链接（或在需要更新时直接点击镜像安装按钮覆盖升级）。

## 使用说明

1. 安装完成后，访问抖音网页版（`https://www.douyin.com`）或直播页（`https://live.douyin.com`）。
2. 点击浏览器右上角的脚本管理器图标 -> 在「抖音优化」菜单中点击 **设置**，即可打开可视化配置面板。
3. **多数屏蔽与增强功能默认按需开启**，请按个人习惯在面板中逐项勾选（修改后大多数样式与功能即时生效，部分网络拦截类配置刷新页面后生效）。
4. **过滤规则详细字段与自定义函数示例**，请查阅 [scripts-vite/抖音优化/README.md](scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/README.md)。

### 主要功能

- **视频过滤与解析**：按作者、文案、时长、互动数、广告/直播/短剧/图文等属性自定义过滤规则，支持无水印视频/图文/音频解析下载与评论时间戳点击跳转。
- **播放器增强**：记忆清晰度与固定倍速、沉浸模式、双击网页全屏/全屏、自动隐藏底栏与右侧工具栏、完整显示点赞/评论/收藏/分享具体数值、禁止自动播放与自动连播。
- **直播间优化**：直播画质记忆、自动网页全屏、自动关闭聊天室、弹幕/礼物/入场消息过滤、显示直播间精确在线人数、屏蔽礼物特效与小黄车、禁用滚轮切房。
- **页面净化与手机模式**：按需屏蔽顶栏、侧栏、搜索悬浮条、评论区与右键菜单项，支持竖屏/窄屏手机模式与评论分屏自适应。
- **快捷键管理**：支持自定义通用/视频/直播功能快捷键（首次录入即刻生效、输入框焦点自动豁免、跨分组冲突检测），并可按需禁用抖音原生单键快捷键（不误拦系统 `Ctrl/Cmd` 组合键）。
- **其他工具**：关闭登录弹窗与伪装登录、私信自动续火花、去除页面禁止缩放限制。

### 相对上游的重点优化

- 统一生命周期管理（`DouYinLifecycle`）与共享 `MutationObserver` 调度器（`DouYinMutationScheduler`），减少重复观察与内存占用。
- 加固 SPA 路由切换隔离（首页、推荐、搜索、用户主页、单个视频、笔记、直播间 `/root/live/` 与 `live.douyin.com/ucenter/`），防止样式、观察器、事件监听与手势返回跨页残留。
- 修复多处异步等待竞态、组合菜单重复监听以及自定义快捷键录入/冲突/焦点误触问题。
- 所有依赖内联打包进 `dist/抖音优化.user.js`，安装和更新不再受第三方 CDN 可用性影响。

## 仓库目录

- `scripts-vite/抖音优化`：抖音优化脚本源码、`README.md` 与 `dist` 构建产物
- `script-components/components`：共享设置面板、规则管理、快捷键与基础工具组件
- `lib`：脚本依赖的本地静态资源

## 本地开发与构建

环境要求：Node.js `>= 22.13.0`、pnpm `>= 10.17.1`。

```bash
# 安装依赖
pnpm install

# 构建生产产物（输出至 scripts-vite/抖音优化/dist）
pnpm build
```

进入脚本目录进行本地开发或类型检查：

```bash
cd scripts-vite/抖音优化

# 开发调试
pnpm dev

# 类型检查
pnpm exec vue-tsc --noEmit
```

构建脚本会优先读取当前仓库的 `origin` 远端与默认分支，自动生成对应的 `@namespace`、`@supportURL`、`@downloadURL` 与 `@updateURL`。

## 致谢与许可证

- 本项目源码衍生自 [WhiteSevs/TamperMonkeyScript](https://github.com/WhiteSevs/TamperMonkeyScript)，感谢原作者 **WhiteSevs** 的开源贡献。
- 脚本遵循 `GPL-3.0-only` 许可证发布，详见 [LICENSE](LICENSE)。
