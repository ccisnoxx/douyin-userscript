# douyin-opt

这是从 [WhiteSevs/TamperMonkeyScript](https://github.com/WhiteSevs/TamperMonkeyScript) 中拆出来的单独仓库，只保留 `scripts-vite/抖音优化` 这个油猴插件，以及它构建所需的共享组件、库文件和配置。

## 目录

- `scripts-vite/抖音优化`：抖音优化脚本源码与 `dist`
- `script-components/components`：共享构建/设置面板组件
- `lib`：脚本依赖的本地库文件

## 开发

```bash
pnpm install
pnpm build
```

如需只进入脚本目录开发：

```bash
cd scripts-vite/抖音优化
pnpm dev
```

构建产物位于 `scripts-vite/抖音优化/dist`。

## 说明

- 已移除其余油猴脚本源码目录。
- 构建配置已改为优先跟随当前仓库的 `origin` 远端与默认分支，便于在你的私有仓库中继续二开与发布。
