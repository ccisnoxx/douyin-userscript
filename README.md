# douyin-opt

私人二开仓库，只保留 `scripts-vite/抖音优化` 及其最小共享构建依赖。

## 目录

- `scripts-vite/抖音优化`: 油猴脚本源码
- `script-components/components`: 共享构建和设置面板组件
- `lib/`: 本地调试与共享运行库
- `archive/`: 历史构建归档
- `douyin-opt.user.js`: 当前保留的最新构建产物

## 开发

要求：

- Node.js `>= 22.13.0`
- pnpm `>= 10.17.1`

安装依赖：

```bash
pnpm i
```

开发与构建：

```bash
pnpm run dev
pnpm run build
pnpm run build:watch
```

构建输出位于 `scripts-vite/抖音优化/dist/`。

## 说明

- 用户脚本标识已切换为当前私有仓库。
- 构建所需的公共运行库依赖仍沿用上游公开地址，避免私有仓库资源无法被 `@require` 加载。
- 源码来自 GPL-3.0-only 项目，保留同许可证。
