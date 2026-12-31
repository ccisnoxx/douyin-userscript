# 抖音优化 — 使用与过滤规则手册

> 提示：大多数屏蔽与增强功能默认按需开启。安装完成后，请在抖音页面点击浏览器右上角脚本管理器图标 -> **设置**，按需勾选开启。安装方式、镜像线路与项目架构说明请参阅根目录 [README.md](../../README.md)。

## 特性概览

> 提示：若在移动端或窄屏环境下开启「手机模式」，建议配合电脑 UA 与网页全屏使用，以保留完整的底部播放器工具栏按钮。

- **视频过滤与无水印解析**：声明式/自定义函数过滤规则、视频/图文/音频无水印解析下载、评论区时间戳跳转
- **播放器增强**：画质记忆与清晰度解锁、固定倍速、沉浸模式、双击全屏/网页全屏、自动隐藏标签与工具栏、精确点赞/评论/收藏/分享数、禁止自动播放与自动连播、移动端进度条拖拽修复
- **直播间优化**：画质记忆、自动网页全屏、自动关闭聊天室、弹幕/礼物/入场消息正则过滤、精确在线人数、屏蔽礼物特效与小黄车、禁用滚轮切房
- **页面净化与快捷键**：按需屏蔽顶栏/侧栏/搜索条/悬浮提示/右键菜单、自定义通用/视频/直播快捷键、按需禁用原生单键快捷键
- **账号与通用工具**：关闭登录弹窗、伪装登录、私信自动续火花、移除页面禁止缩放限制

## 收藏音乐与左侧导航栏

以下两项默认关闭，升级后也需手动开启。

- 在「用户 → 功能」开启「收藏音乐下载」，进入「我的 → 收藏 → 音乐」。左键点击卡片上的「下载」保存自有或已获下载授权的音频，右键点击该按钮查看详情。沿用音乐下载文件名模板和下载前重命名设置。受限或来源无法识别时不下载。脚本管理器需允许下载对应的音频格式。
- 在「通用 → 功能」开启「收缩左侧导航栏」，宽屏下导航图标与文字上下排列。屏蔽导航栏的设置优先，取消屏蔽后恢复收缩偏好。手机模式、窄屏、直播和全屏下不强制收缩。

## 播放与路由

- 推荐页和直播页可分别开启「禁止自动播放」。脚本找到当前视频后，会在前 3 秒内拦截自动播放。点击视频或单独按空格键可提前恢复，输入框内的空格键不受影响。
- 「推荐 → 功能 → 自动连播」可选「顺序」或「顺序+合集」。请先关闭站点自带的连播。切换到新视频或视频源后，脚本会停止上一条视频的翻页重试。
- 在「视频 → 功能 → 清晰度」设置偏好。当播放器提供当前编码的码流清单时，脚本会结合实际解码尺寸核对可用档位。例如菜单显示 1080P，但当前编码最高只有 720P 时，本条会选 720P，下一条仍按原偏好选择。没有清单时按菜单判断。优先选择不超过目标的最高可用档，再退至智能。
- 如果菜单已选高档，但当前码流和实际画面仍在低档，脚本会对当前作品补选一次。若播放器已经切流，旧缓冲帧可能仍会显示数秒，此时不会重复点选。手动选档后本条不再自动调整，切换作品或更改设置后重新按偏好选择。「智能」只选自动档，「无」停止干预。可用档位取决于视频来源、账号权限和设备。
- 在「视频 → 功能 → 沉浸模式」选择「鼠标进入显示」。连续换片后，鼠标停在播放画面上约 2 秒，工具栏、视频信息和指针会隐藏。移动鼠标即可唤回。「自动隐藏控件」中的延迟设置单独生效。
- 开启「通用 → 功能 → 监听Router改变」后，主站以 `live_web_rid` 打开的浮层使用直播设置，关闭后恢复底页功能。相同地址的重复通知不会重新加载路由功能。
- 开启「自动进入网页全屏」后，脚本会等当前视频滑到位再点击全屏按钮。直播卡片旁的预加载视频不会触发全屏。等待时通过脚本快捷键或双击手动切换全屏，会取消这次自动操作。
- 双击全屏保留第一次点击前的播放或暂停状态。换片、换源或点击控制栏会中断这次双击。推荐视频内的直播小窗和控制栏预览不接管正片的倍速、连播或评论时间跳转。
- 同时下载多个文件时，每个文件都有独立的进度提示。关闭某个提示只会尝试取消对应的下载。进度到达 100% 后，请以脚本管理器返回的完成消息为准。

## 过滤规则字段说明

使用「网络导入」时，同一个窗口一次处理一个地址。获取失败可以重试，关闭网络导入窗口会取消尚未提交的导入。修改规则时，正在按旧规则处理的视频列表会保留原内容，新响应使用新规则。

声明式规则支持按以下字段匹配（网络接口与页面 DOM 均已对齐转换）；字符串字段支持 `equals`（精确匹配）、`includes`（包含匹配）与 `regexp`（正则匹配）三种模式，数值字段支持 `>`、`>=`、`=`、`<=`、`<` 比较，布尔字段填写 `true` 或 `false`。

> 正则匹配模式下内置 ReDoS 保护：会拒绝超长正则或灾难性嵌套量词（如 `(a+)+$`），并对单次匹配输入长度设限。正则中的特殊字符（如 `+`、`?`、`.`、`(`、`)`）需自行转义；若只需普通关键字匹配，优先选用 `includes` 或 `equals` 模式以获得更好性能。

| 属性名                             | 类型       | 描述                       | 备注                                |
| ---------------------------------- | ---------- | -------------------------- | ----------------------------------- |
| `awemeId`                          | `string`   | 视频 ID                    |                                     |
| `nickname`                         | `string`   | 作者昵称                   |                                     |
| `createTime`                       | `number`   | 发布时间                   | 毫秒时间戳，如 `1767196800000`      |
| `uid`                              | `string`   | 作者 UID                   |                                     |
| `desc`                             | `string`   | 视频完整文案（含 `#话题`） |                                     |
| `originDesc`                       | `string`   | 视频纯文案（去除 `#话题`） |                                     |
| `width`                            | `number`   | 视频宽度                   | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `height`                           | `number`   | 视频高度                   | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `textExtra`                        | `string[]` | 视频话题列表               | 如 `["#话题"]`                      |
| `videoTag`                         | `string[]` | 视频标签列表               |                                     |
| `videoTagId`                       | `string[]` | 视频标签 ID 列表           |                                     |
| `suggestWord`                      | `string[]` | 建议搜索关键词列表         |                                     |
| `musicAlbum`                       | `string`   | 背景音乐专辑名             |                                     |
| `musicAuthor`                      | `string`   | 背景音乐作者               |                                     |
| `musicTitle`                       | `string`   | 背景音乐标题               | 如 `@xxx创作的原声`                 |
| `musicDuration`                    | `number`   | 背景音乐时长               | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `musicUrl`                         | `string`   | 背景音乐播放地址           |                                     |
| `musicBackUrlList`                 | `string[]` | 背景音乐备用播放地址列表   |                                     |
| `authorAccountCertInfo`            | `string`   | 作者认证信息               | 如 `剧情创作者、娱乐视频自媒体`     |
| `authorCustomVerify`               | `string`   | 作者自定义认证描述         |                                     |
| `authorEnterpriseVerifyReason`     | `string`   | 作者企业认证信息           | 如 `腾讯视频动漫官方账号`           |
| `riskInfoContent`                  | `string`   | 风险提示文案               | 如 `作者声明：虚构演绎，仅供娱乐`   |
| `seriesInfoName`                   | `string`   | 系列（短剧）名称           | 如 `短剧 · 当xxxx`                  |
| `seriesInfoContentTypes`           | `string[]` | 系列内容类型列表           | 如 `["搞笑", "喜剧"]`               |
| `mixInfoName`                      | `string`   | 合集名称                   |                                     |
| `mixInfoDesc`                      | `string`   | 合集描述                   |                                     |
| `collectCount`                     | `number`   | 收藏数                     | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `commentCount`                     | `number`   | 评论数                     | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `diggCount`                        | `number`   | 点赞数                     | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `shareCount`                       | `number`   | 分享数                     | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `duration`                         | `number`   | 视频时长（毫秒）           | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `liveStreamRoomId`                 | `string`   | 直播间房间号               |                                     |
| `liveStreamRoomTitle`              | `string`   | 直播间标题                 |                                     |
| `liveStreamNickName`               | `string`   | 直播间主播昵称             |                                     |
| `liveStreamRoomUserCount`          | `number`   | 直播间在线人数             | 数值比较：`>`、`>=`、`=`、`<=`、`<` |
| `liveStreamRoomDynamicSpliceLabel` | `string`   | 直播间动态标签             |                                     |
| `productId`                        | `string`   | 商品/付费内容 ID           | 付费视频存在，专属会员视频为空      |
| `productTitle`                     | `string`   | 商品/付费内容标题          |                                     |
| `isFollow`                         | `boolean`  | 是否已关注作者             | `true` / `false`                    |
| `isLive`                           | `boolean`  | 是否为直播卡片             | `true` / `false`                    |
| `isAds`                            | `boolean`  | 是否为广告                 | `true` / `false`                    |
| `isSeriesInfo`                     | `boolean`  | 是否为系列/短剧            | `true` / `false`                    |
| `isMixInfo`                        | `boolean`  | 是否为合集                 | `true` / `false`                    |
| `isPicture`                        | `boolean`  | 是否为图文                 | `true` / `false`                    |
| `isProduct`                        | `boolean`  | 是否为付费/商品内容        | `true` / `false`                    |
| `videoBitRateList`                 | `object[]` | 视频多码率播放信息列表     | 建议使用自定义函数判断              |
| `pictureList`                      | `object[]` | 图文图片与多码率信息列表   | 建议使用自定义函数判断              |

## 自定义函数规则与安全模型

开启「自定义函数」后，规则体作为函数代码执行，必须返回布尔值：

- `true`：命中过滤，屏蔽该视频
- `false`：放行该视频

### 信任级别与隔离策略

| 信任级别                    | 来源与启用方式                        | 可用能力与安全边界                                                                                                                          |
| --------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `declarative`               | 所有普通声明式规则                    | 零脚本执行、纯同步快路径与稀疏字段投影，推荐优先使用                                                                                        |
| `sandboxed-function`        | 默认函数规则及所有文件/网络导入的函数 | 导入时默认推荐禁用；传入深冻结只读快照（无法篡改共享数据）；屏蔽 `window`/`unsafeWindow`/`httpx`/`DOMUtils`；支持 Worker 超时强制终止死循环 |
| `privileged-local-function` | 仅限本地手工创建并显式授权的规则      | 校验 `provenance.contentHash` 防篡改（改动后自动降级回沙箱）；允许使用 `this.httpx`、`this.log`、`this.utils` 等脚本能力                    |

> 连续超时达到阈值后，规则引擎会自动在当前会话暂停该异常规则；同时网络过滤管线受响应级时间预算保护，超时自动 fail-open 放行原始响应，避免拖死页面。

### 沙箱纯判断示例（推荐）

以下示例仅读取只读快照 `data.transformAwemeInfo`，可在 `sandboxed-function` 沙箱中安全运行：

- **屏蔽广告视频**

```js
return Boolean(data.transformAwemeInfo.isAds);
```

- **屏蔽文案中包含「电影」或「解说」的视频**

```js
if (typeof data.transformAwemeInfo.desc !== "string") return false;
return /电影|解说/.test(data.transformAwemeInfo.desc);
```

- **屏蔽文案同时包含「电影」和「解说」的视频**

```js
if (typeof data.transformAwemeInfo.desc !== "string") return false;
return data.transformAwemeInfo.desc.includes("电影") && data.transformAwemeInfo.desc.includes("解说");
```

- **屏蔽时长小于 3 分钟的视频**

```js
if (typeof data.transformAwemeInfo.duration !== "number") return false;
return data.transformAwemeInfo.duration < 3 * 60 * 1000;
```

- **屏蔽不包含 1080p 清晰度的视频**

```js
if (!Array.isArray(data.transformAwemeInfo.videoBitRateList)) return false;
return !data.transformAwemeInfo.videoBitRateList.some((item) => item?.gearName?.includes?.("1080"));
```

### 本地特权函数示例（仅限 `privileged-local-function`）

> 仅在完全信任代码内容且经本地显式授权的特权模式下可用；请勿对来历不明的导入规则授予特权。

- **调用外部接口判断是否屏蔽**

```js
const response = await this.httpx.post("https://example.com/api/filter", {
  data: {
    transformAwemeInfo: JSON.stringify(data.transformAwemeInfo),
  },
});
if (!response.status) {
  this.log.error("请求失败");
  return false;
}
const result = this.utils.toJSON(response.data.responseText);
return Boolean(result?.isFilter);
```
