# Versioning Rules

## 目标

统一 `douyin` 目录下用户脚本的当前版本、历史归档和变更记录管理方式，便于后续更新、回滚和排查问题。

## 目录规则

- `douyin-opt.user.js`
  - 当前正在使用的最新版本。
  - 根目录始终只保留这一份“最新文件”。

- `archive/`
  - 存放历史版本归档文件。
  - 不在根目录堆放旧版本副本。

- `CHANGELOG.md`
  - 记录每次归档、更新、本地修复的摘要。

## 文件命名规则

### 1. 最新版本

固定名称：

`douyin-opt.user.js`

### 2. 官方历史版本归档

格式：

`douyin-opt_vYYYY-MM-DD.user.js`

示例：

`douyin-opt_v2026-06-26.user.js`

说明：

- 日期使用源码头部 `@version` 对应的发布日期或实际归档版本日期。
- 文件名统一使用补零日期，避免排序混乱。

### 3. 同一天多次归档

格式：

`douyin-opt_vYYYY-MM-DD_rNN.user.js`

示例：

- `douyin-opt_v2026-06-26_r01.user.js`
- `douyin-opt_v2026-06-26_r02.user.js`

说明：

- `rNN` 表示同一天内第几次归档。
- 从 `r01` 开始递增。

### 4. 本地修复版本

格式：

`douyin-opt_vYYYY-MM-DD_localfixNN.user.js`

示例：

- `douyin-opt_v2026-06-26_localfix01.user.js`
- `douyin-opt_v2026-06-26_localfix02.user.js`

说明：

- 用于区别“官方原版归档”和“本地修复归档”。
- `localfixNN` 从 `01` 开始递增。

## 更新流程

### 场景 A：拉取官方新版本

1. 将当前根目录中的 `douyin-opt.user.js` 先归档到 `archive/`。
2. 归档文件按规则命名为：
   - `douyin-opt_vYYYY-MM-DD.user.js`
   - 如同日重复归档则使用 `rNN`
3. 将新版本脚本放到根目录，并命名为 `douyin-opt.user.js`
4. 在 `CHANGELOG.md` 追加一行记录

### 场景 B：对当前版本做本地修复

1. 先将修复前版本归档到 `archive/`
2. 文件名使用：
   - `douyin-opt_vYYYY-MM-DD_localfixNN.user.js`
3. 再修改根目录中的 `douyin-opt.user.js`
4. 在 `CHANGELOG.md` 记录本地修复原因

## CHANGELOG 记录格式

统一单行格式：

`- YYYY-MM-DD | source=<源码版本> | file=<归档文件路径> | note=<变更说明>`

示例：

`- 2026-07-02 | source=2026.6.26 | file=archive/douyin-opt_v2026-06-26.user.js | note=初始化归档规则，保留 douyin-opt.user.js 作为当前最新版本`

## 约束

- 不再使用 `douyin-opt.v2026.6.26.user.js` 这类旧式文件名。
- 根目录不保留多个历史版本副本。
- 任何覆盖 `douyin-opt.user.js` 的操作前，都应先执行归档。
- 如果无法确认版本来源，先不要覆盖当前文件，先另存并核对。
