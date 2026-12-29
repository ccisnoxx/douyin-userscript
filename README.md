# 抖音优化 (douyin-userscript)

面向抖音网页版（`www.douyin.com`）与抖音直播（`live.douyin.com`）的油猴增强脚本。所有运行时依赖均内联打包进单文件产物（无第三方 `@require` CDN 依赖），支持自动检查更新与自动化 CI 质量门禁。

[![DouYin Check](https://github.com/ccisnoxx/douyin-userscript/actions/workflows/douyin-check.yml/badge.svg)](https://github.com/ccisnoxx/douyin-userscript/actions/workflows/douyin-check.yml)
[![GitHub 直连安装](https://img.shields.io/badge/%E6%B2%B9%E7%8C%B4%E4%B8%80%E9%94%AE%E5%AE%89%E8%A3%85-GitHub%20Raw-brightgreen?style=for-the-badge&logo=tampermonkey)](https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)
[![国内镜像安装 jsDelivr](https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%95%9C%E5%83%8F%E5%AE%89%E8%A3%85-jsDelivr%20Fastly-orange?style=for-the-badge&logo=jsdelivr)](https://fastly.jsdelivr.net/gh/ccisnoxx/douyin-userscript@main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)
[![国内镜像安装 ghfast](https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E9%95%9C%E5%83%8F%E5%AE%89%E8%A3%85-ghfast%20%E4%BB%A3%E7%90%86-teal?style=for-the-badge&logo=cloudflare)](https://ghfast.top/https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-blue?style=for-the-badge)](LICENSE)

## 快速安装

### 1. 安装脚本管理器

建议优先使用桌面端完整脚本管理器扩展，以获得完整的 GM API 兼容与稳定性：

- **Chrome / Edge**：[Tampermonkey（篡改猴）](https://microsoftedge.microsoft.com/addons/detail/%E7%AF%A1%E6%94%B9%E7%8C%B4/iikmkjmpaadaobahmlepeloendndfphd?hl=zh-CN) / [ScriptCat（脚本猫）](https://microsoftedge.microsoft.com/addons/detail/%E8%84%9A%E6%9C%AC%E7%8C%AB/liilgpjgabokdklappibcjfablkpcekh?hl=zh-CN) / [Violentmonkey（暴力猴）](https://microsoftedge.microsoft.com/addons/detail/%E6%9A%B4%E5%8A%9B%E7%8C%B4/eeagobfjdenkkddmbclomhiblgggliao?hl=zh-CN)
- **Firefox**：[Tampermonkey](https://addons.mozilla.org/zh-CN/firefox/addon/tampermonkey/) / [ScriptCat](https://addons.mozilla.org/zh-CN/firefox/addon/scriptcat/) / [Violentmonkey](https://addons.mozilla.org/zh-CN/firefox/addon/violentmonkey/)
- **Safari**：[Stay](https://apps.apple.com/cn/app/stay-for-safari-%E6%B5%8F%E8%A7%88%E5%99%A8%E4%BC%B4%E4%BE%A3/id1591620171)

### 2. 安装「抖音优化」脚本

- **一键安装（推荐）**：点击顶部安装徽章或下方任一线路的 **安装抖音优化** 链接（国内网络优先选择 **jsDelivr Fastly** 或 **ghfast 代理**），在脚本管理器页面点击 **安装**。
- **通过 URL 安装**：右键复制下方任一 **安装抖音优化** 链接地址，打开脚本管理器 -> **实用工具** -> **从 URL 安装** 并粘贴安装。

| 线路                        | 安装链接                                                                                                                                                                                                 | 说明                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| GitHub Raw（官方源）        | [安装抖音优化](https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)                    | 实时同步，需直连 GitHub                |
| jsDelivr Fastly（国内镜像） | [安装抖音优化](https://fastly.jsdelivr.net/gh/ccisnoxx/douyin-userscript@main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js)                       | 国内访问稳定，CDN 缓存可能有数小时延迟 |
| ghfast 代理（国内实时镜像） | [安装抖音优化](https://ghfast.top/https://raw.githubusercontent.com/ccisnoxx/douyin-userscript/main/scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/dist/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96.user.js) | 实时拉取最新版（第三方公共代理）       |

### 3. 自动更新

脚本内置指向本仓库 GitHub Raw 的 `@downloadURL` 与 `@updateURL`，发布新版本后脚本管理器会自动检查更新。若无法直连 `raw.githubusercontent.com`，可在脚本管理器的「设置 -> 更新 URL」中替换为 `jsDelivr Fastly` 镜像链接，或直接点击镜像按钮覆盖升级。

## 功能概览

安装后访问 [www.douyin.com](https://www.douyin.com) 或 [live.douyin.com](https://live.douyin.com)，点击浏览器右上角脚本管理器图标 -> **设置** 即可按需启用各项功能（大多数开关即时生效，部分网络拦截类选项需刷新页面生效）。

| 模块             | 主要能力                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 视频过滤与解析   | 按作者、文案、话题、时长、互动数据及广告/直播/短剧/图文/商品等字段自定义规则过滤；支持无水印视频/图文/音频解析下载与评论区时间戳点击跳转       |
| 播放器增强       | 清晰度记忆与画质解锁、固定倍速、沉浸模式、双击网页全屏/全屏、自动隐藏底栏与右侧工具栏、完整显示点赞/评论/收藏/分享精确数字、禁止自动播放与连播 |
| 直播间优化       | 直播画质记忆、自动网页全屏、自动关闭聊天室、弹幕/礼物/入场消息正则过滤、精确在线人数显示、屏蔽礼物特效与小黄车、禁用滚轮切房与直播快捷键       |
| 页面净化与移动端 | 按需屏蔽顶栏、侧栏、搜索悬浮条、评论区与右键菜单；支持竖屏/窄屏手机模式、评论分屏自适应及移动端分享页（视频/图文/用户/音乐/挑战）优化          |
| 快捷键管理       | 支持通用/视频/直播多分组自定义快捷键（首次录入即刻生效、输入框焦点自动豁免、跨组冲突检测），并可按需禁用抖音原生单键快捷键（不误拦系统组合键） |
| 账号与通用工具   | 自动关闭登录弹窗、伪装登录、私信自动续火花、解除页面禁止缩放限制                                                                               |

> 过滤规则可用字段说明与自定义函数写法示例，请参阅 [scripts-vite/抖音优化/README.md](scripts-vite/%E6%8A%96%E9%9F%B3%E4%BC%98%E5%8C%96/README.md)。

### 自定义过滤规则安全机制

- 规则按安全级别区分为 **声明式规则**（`declarative`）、**沙箱函数规则**（`sandboxed-function`）与 **本地授权特权函数**（`privileged-local-function`）。
- 从文件或网络导入的自定义函数规则默认推荐以禁用状态导入，并强制限制为 `sandboxed-function` 且记录来源与内容哈希；沙箱执行期间不暴露 `window`、`unsafeWindow`、`httpx`、`DOMUtils` 等特权对象，传入数据深冻结防止污染后续规则，支持 Web Worker 超时强制终止同步死循环，同时对危险嵌套量词正则启用 ReDoS 防护。

## 架构设计与工程特性

项目采用模块化运行时与可验证工程基线：

- **声明式生命周期与路由协调**：以 `FeatureRuntime`（租约 token 所有权、`global` / `route-family` / `route-instance` 作用域与实时路由接口）配合 `latest-route-wins` 的 `DouYinRouteCoordinator`，统一管理挂载、卸载与 SPA 路由切换，消除跨页残留与旧路由阻塞。
- **播放器实例运行时与扩展槽位**：通过 `DouYinPlayerRuntime`（实例 `generation` / `AbortSignal`、root 归属校验与 DOM 邻近视频固定）及 `PlayerControlExtensionRegistry`（独立 `[data-dy-extension-slot]` 槽位与异常恢复），安全适配虚拟列表复用。
- **高性能过滤与数据存储**：`AwemeStore` 提供冷热分层、真 LRU 活跃固定与不可变读视图；过滤管线采用单次响应编译 `CompiledRulePlan`、稀疏字段投影、consumer 级取消传播与响应级时间预算 fail-open。
- **共享底层与容错隔离**：`DouYinMutationScheduler` 统一复用 `MutationObserver` 并支持连续失败熔断；`PatchManager` / `PatchScope` 提供动态委托方法栈与 CAS 还原；`ViewportMetaManager` 保留宿主原始 `<meta>` 节点身份与位置。
- **零外部 CDN 与可复现构建**：全部运行时依赖内联打包进单文件产物，通过 `pnpm-lock.yaml` 与 `packageManager` 锁定依赖，由 GitHub Actions 自动校验。

## 仓库结构

```text
.
├── scripts-vite/抖音优化/          # 抖音优化脚本源码、测试套件、规则文档与 dist 构建产物
│   ├── src/                        # 功能模块（runtime / router / observer / main / setting 等）
│   ├── tests/                      # 基于 node:test 的回归测试与架构守卫
│   └── dist/                       # 单文件正式构建产物（抖音优化.user.js / 抖音优化.meta.js）
├── script-components/components/   # 共享设置面板、规则管理、快捷键、类型兼容门面与基础工具
├── .github/workflows/              # GitHub Actions 质量门禁工作流（DouYin Check）
├── package.json                    # Workspace 根配置与锁定依赖声明
└── pnpm-lock.yaml                  # 锁定的 pnpm 依赖树
```

## 本地开发与校验

本地开发需要 Node.js `>=24.0.0` 和 pnpm `12.31.0`。项目通过 `packageManager` 指定 pnpm 版本，可配合 Corepack 使用。

项目使用 TypeScript 7。由于 `vue-tsc` 仍需 `typescript/lib/tsc`，脚本包单独使用 `@typescript/typescript6` 兼容包运行 Vue 类型检查。

```bash
# 安装锁定依赖
pnpm install --frozen-lockfile

# 运行全套本地质量检查（格式、业务源码与构建配置类型、全部回归测试）
pnpm --filter douyin run check

# 单独运行类型检查 / 回归测试 / 开发调试
pnpm --filter douyin run typecheck
pnpm --filter douyin run test
pnpm --filter douyin run dev

# 构建正式生产产物（输出至 scripts-vite/抖音优化/dist 并自动格式化产物）
pnpm --filter douyin run build
```

构建脚本会优先读取当前仓库的 `origin` 远端与默认分支，自动生成对应的 `@namespace`、`@supportURL`、`@downloadURL` 与 `@updateURL`。

### CI 质量门禁

推送或 PR 涉及工作流指定的路径时，[DouYin Check](.github/workflows/douyin-check.yml) 使用 Node.js 24 并行执行以下四项检查，由 `check` 汇总结果。

- `format` 使用 `oxfmt` 检查 `scripts-vite/抖音优化`（排除 `dist`）和整个 `script-components/components` 的格式。
- `typecheck` 使用 `tsc` 和 `vue-tsc` 检查业务源码，再用 `tsc --noEmit -p tsconfig.node.json` 检查脚本及共享 Vite 配置和 `vite.utils.ts`。Node 配置跳过声明文件内部检查，避免未使用的构建工具类型阻塞 CI。
- `test` 运行 `node --test tests/*.test.mjs`，执行全量回归测试与架构守卫检查。
- `build` 使用 Vite 默认配置加载器和原生配置加载器（`--configLoader native`）分别执行生产构建，两次构建都必须通过。

## 作者与许可证

- **作者 / 维护者**：[ccisnoxx](https://github.com/ccisnoxx)
- **许可证**：遵循 `GPL-3.0-only` 许可证发布，详见 [LICENSE](LICENSE)。
