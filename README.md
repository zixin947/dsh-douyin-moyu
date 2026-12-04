# dsh-douyin-moyu

DSH（DeepSeek Harness）抖音摸鱼插件，支持抖音开放 CLI 授权、侧边栏伴随播放和大肥鱼同屏点评。

## 安装

1. 按抖音开放平台指南安装 `douyin-open-cli`。本插件接入版本 `0.0.39`。准备本机的 Chrome、Edge 或 Chromium，以及 `dsh-douyin-moyu-0.1.0.tgz`。桌面端验证版本为 DSH `0.2.2-rc.1`。从源码开发需要 Node `^22.19.0 || >=24` 和 npm。[抖音开放 CLI 安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md)
2. 在 DSH 的 **插件 → 添加插件** 中填入压缩包的绝对路径。确认安装、启用 **抖音摸鱼**。如果 DSH 提示下次启动生效，按提示重启。
3. 从右侧栏的新增标签页入口选择 **抖音**。首次使用或授权失效时，点击 **扫码登录**，用抖音扫一扫并确认，侧栏会自动继续。

从源码制作安装包：

```sh
npm ci
mkdir -p dist
npm pack --offline --pack-destination dist
```

发行包包含运行所需的 Schema 依赖。安装或升级沿用当前 DSH Profile 下的插件数据目录；停用插件会关闭它持有的浏览器、连接和媒体服务。需要回退时，先停用，再从插件管理器安装之前保留的版本，使用原有数据目录。

## 功能

- **抖音开放 CLI 授权**由官方 CLI 保管和续期。DSH 重启后复用仍有效的授权，需重新授权时侧栏会提示扫码。
- **侧边栏原生竖屏播放**：去地址栏、无冗余 PC 网页壳，支持滚轮切视频、老板键一键静音隐藏。
- **Agent 伴随模式**：大肥鱼干活时自动播放，需要你审核/确认或任务完成时自动暂停。
- **人机同屏联动**：一键「让大肥鱼看这条」，将视频文案、热评和采样画面发到当前会话。大肥鱼也可搜索视频、推荐到侧栏、查询观看历史和日报。

## 目录结构

- `src/host/` 包含抖音开放 CLI、推荐浏览器、媒体代理和 Agent 工具
- `src/client/`：DSH Client 端（右侧边栏 Tab UI、竖屏播放器、伴随状态机）

## 在右侧栏看视频

在 DSH 右侧栏新建标签页，从入口列表选择 **抖音**。侧栏会先检查 CLI 授权，然后使用专属浏览器读取官网推荐。CLI 授权和官网推荐使用不同的会话。已有有效授权及网页登录时，重启 DSH 可直接打开侧栏。官网要求登录时，从侧栏打开抖音官网。插件确认已登录后会自动关闭登录窗口并继续加载推荐。

- 滚动视频画面，或在播放器获得焦点时按 ↑ / ↓ 切换视频。上、下一条按钮也可直接切换。到达列表末尾时会取下一批推荐并去重。
- **伴随**和静音初始默认开启。可以在设置中更改新标签页的伴随默认值。当前会话工作时自动播放，等待审批、等待回答、回到空闲或切走标签页时自动暂停。手动暂停会一直保留到再次点击播放。手动播放只覆盖当前工作状态，下次状态变化继续跟随会话。关闭伴随后可独立播放。
- 在视频下方查看作者、文案和点赞数。点击「弹」可开关随视频播放和暂停的滚动弹幕。弹幕内容为 CLI 取得的该视频热评。点击「热评」可从底部展开评论，按 Esc 关闭。播放失败时可重试，或通过「在抖音打开」回到原视频。
- **老板键**会立即静音、暂停并隐藏已打开的视频和热评，再按一次恢复。默认桌面快捷键为 macOS 的 **⌘⇧M**、Windows 和 Linux 的 **Ctrl+Shift+M**。在 DSH 快捷键设置中可调整「隐藏或恢复视频画面」，也可直接使用侧栏的隐藏和恢复按钮。恢复后沿用先前的静音和手动暂停选择。

Client 由 DSH 的 `window.__ModuleLoader__` 加载，`./client` 入口和四个同目录的 `client.*.js` 文件一起发布。右侧栏的类型为 `douyin-moyu`，内容和标题插槽使用包名 `dsh-douyin-moyu` 作为键。播放器订阅插槽提供的 `useSessionStatus`，按 `sessionId` 读取 `running` 和 `pendingInteraction`，并通过 `useTabInfo().tab.visible` 处理切换会话、收起面板及标签页切换。

## 让大肥鱼看这条

点击播放器里的 **让大肥鱼看这条**，插件将当前视频的 ID、作者、文案、最多 8 条热评和最多 3 张 JPEG 画面作为一条消息排入当前 DSH 会话。准备期间切换视频、关闭面板或隐藏画面会取消尚未发送的请求。已接收的消息由 DSH 继续处理，侧栏会显示发送结果。

画面从已有播放地址的视频流按时长均匀采样，最长边 512 像素。扫码窗口仍打开时可先点「转入后台」。官网拒绝播放、解码失败或模型仅支持文字时，插件会说明缺少哪些材料，仍可用已有文案和热评点评。视频画面随 DSH 消息作为附件传递。大肥鱼推来新视频时，当前会话的侧栏会显示推荐理由，点击「观看」才切换视频。

### Agent 工具

| 工具 | 用法 |
| --- | --- |
| `douyin_feed` | `limit` 为 1–30，默认 20。读取推荐视频的结构化元数据和官网链接 |
| `douyin_search` | `keyword` 为 1–80 字，可附 `limit`。读取官网搜索页返回的视频 |
| `douyin_inspect` | 指定 `awemeId` 和可选 `frames`（0–3）。返回视频、热评、实际采样时间以及可用的 DSH 图片附件，`issues` 标明降级原因 |
| `douyin_push_to_sidebar` | 指定 `awemeId` 和可选 `reason`。推荐发往调用工具的会话，返回 `available` 后可由侧栏取得。应用内保留每个会话最新的一条推荐，最多 15 分钟 |
| `douyin_interact` | `action` 为 `like`、`favorite` 或 `comment`。发布评论另需 `text`（1–300 字） |
| `douyin_history` | `action=list` 查当前会话历史，`daily` 按本机日期汇总，`review` 用 `viewId`、`awemeId` 和 `summary`（最多 600 字）保存该次点评 |

账号互动默认关闭。需要启用时，在 `dsh-douyin-moyu` 插件配置中设置布尔值 `allowInteractions: true`。每次互动还会走 DSH 的一次性批准，展示目标视频及待发评论原文。已点赞或收藏的视频保持现状。点赞、收藏会回读网页状态，评论以官网返回的匹配视频 ID、正文和评论 ID 确认。操作结果为 `unconfirmed` 时，请先在官网核对。

### 观看记录和日报

数据目录中的 `watch-history.sqlite` 保存最近 2,000 条本地记录，按 DSH 会话查询。可见播放器第一次实际开始播放时才记观看时间，同一次播放的暂停、恢复和循环合并为一条。只点「让大肥鱼看这条」会单独记点评请求时间。大肥鱼将自己的点评摘要写回匹配的观看记录，写回前该字段为 `null`。

可问大肥鱼“今天我看了哪些视频？”来查询日报。`daily` 默认今天，也可传本机日期 `YYYY-MM-DD`。结果包含观看次数、不同视频数、已有点评数，以及最多 50 条记录。

## 原生设置与人工验证

打开 **插件 → 抖音摸鱼 → 组件配置**，或 **设置 → 内置插件 → 抖音摸鱼**。浏览器路径、伴随模式默认值和互动权限由 DSH 配置表单保存。两处页面同时编辑时，旧修订的保存会被拒绝，界面重新读取当前值。

| 设置或操作 | 生效方式 |
| --- | --- |
| 浏览器可执行文件 | 输入绝对路径，或留空使用环境变量及自动查找。下次浏览器操作会按新路径启动并复用独立 Profile |
| 新打开的播放器跟随会话 | 默认为开启。已打开的标签页保留当前选择 |
| 允许大肥鱼申请账号互动 | 默认为关闭。开启后，点赞、收藏、评论仍分别需要 DSH 单次批准；审批期间关闭开关也会阻止执行 |
| 运行状态 | 显示可用浏览器、正在运行的程序、前后台模式、独立 Profile 路径、最近断线时间，以及老板键的当前绑定和隐藏状态。刷新状态不会启动浏览器 |
| 检查登录状态 | 查询抖音开放 CLI 的授权状态 |
| 导出偏好 / 恢复偏好 | 在本地固定文件中保存或恢复屏幕宽高，并显示成功处理的条数。首次恢复前需先导出 |

遇到滑块、安全验证或登录身份核验时，侧栏显示 **打开浏览器窗口验证**。点击后，插件使用原 Profile 打开触发验证的抖音页面。请在官网亲自完成验证。插件确认验证页已恢复后会自动关闭窗口并恢复后台读取。若提示仍在，可点击 **已完成，继续读取** 让插件复查原标签页。官网仍要求验证时，侧栏会显示命中的可见控件、页面标题、路径或接口。点评发送和账号互动仍需手动发起。

### 排障

| 现象 | 处理 |
| --- | --- |
| 找不到浏览器或启动失败 | 在设置中填写可执行文件的绝对路径，核对运行状态。macOS 选择应用内的 `Contents/MacOS` 可执行文件。多个 Host 使用不同的数据目录 |
| 无法以最小化模式打开后台页面 | 更新 Chrome、Edge 或 Chromium，或在设置中选用较新版本的浏览器 |
| `moyu/cli-not-found` | 按抖音开放平台指南安装 CLI。若使用自定义安装位置，设置 `DSH_DOUYIN_OPEN_CLI_PATH` 为可执行文件的绝对路径 |
| 浏览器意外关闭、`moyu/browser-disconnected` | 插件回收失联进程，下次操作按需重启。正在执行的只读请求最多重连一次。反复断线时核对路径、可执行权限和 Profile 占用 |
| 需要安全验证、`moyu/verification-required` | 在官网完成验证后保留窗口，侧栏会自动继续，也可点击「已完成，继续读取」。若仍有提示，可查看命中原因；若窗口已关闭，请点「打开浏览器窗口验证」 |
| `moyu/site-denied` 或 `moyu/site-rate-limited` | 官网拒绝访问时可打开原视频核对访问权限；遇到限流请稍后再试 |
| 推荐超时 | 展开侧栏的「读取诊断」，查看当前页面、标题和最近的官网接口路径。若扫码窗口仍在前台，点击「转入后台并重试推荐」。官网要求登录或安全验证时，按侧栏提示操作 |
| 登录状态待确认、`moyu/navigation-failed`、`moyu/data-unavailable` 或 `moyu/page-format` | 检查官网在本机是否能打开。网络中断、响应超时或网站改版都可能影响读取。恢复后点击检查登录或重试 |
| 播放失败，或点评缺少画面 | 使用「在抖音打开」查看原视频。原生播放器保留上游拒绝状态；扫码窗口打开时先转后台，文本模型可基于文案和热评继续点评 |
| 互动结果未确认 | 先到官网核实原操作结果，避免重复发表评论 |

### 数据与权限

账号授权及续期由抖音开放 CLI 管理，macOS 默认使用系统钥匙串。官网推荐使用浏览器自己管理的专属 Profile。旧版 `session-cookies.json` 已不参与登录。设置页仅导出两项数值型显示偏好。媒体服务仅监听本机回环地址，使用限时播放地址。浏览器调试使用继承管道。观看与点评记录保存在本地 SQLite 中。「让大肥鱼看这条」会把文案、热评和可用图片作为附件发往当前会话，并使用该会话配置的模型服务。请按需使用账号互动和内容分享。

## Host 接口

DSH 从 `dsh.bundle.patch` 读取补丁，在 `connection` 就绪后调用 Host 函数插件的 `apply(ctx, config)`。浏览器在第一次需要页面时启动，停用插件会关闭它启动的进程、本地媒体服务及所有路由。

首次授权时调用 `auth/login` 获取 CLI 二维码。Client 展示二维码并通过 `auth/complete` 轮询，成功后读取推荐。`auth/status` 可复查已有授权。浏览器和 Host 通过子进程私有管道通信。[Chrome 对调试和独立数据目录的说明](https://developer.chrome.com/blog/remote-debugging-port)

| 配置 | 取值顺序 |
| --- | --- |
| 浏览器可执行文件 | 插件配置 `executablePath` → 环境变量 `DSH_DOUYIN_BROWSER_PATH` → 本机 Chrome、Edge 或 Chromium |
| 抖音开放 CLI | 环境变量 `DSH_DOUYIN_OPEN_CLI_PATH` → 官方默认安装路径 → `PATH` |
| 数据目录 | 插件配置 `dataDir` → 环境变量 `DSH_DOUYIN_DATA_DIR` → `$DSH_PROFILE_DIR/data/dsh-douyin-moyu` → `~/.dsh-douyin-moyu` |

配置覆盖使用绝对路径。浏览器管理数据目录下的 `chrome-profile/`。同一台机器上并行运行多个 Host 实例时，应分别指定数据目录。`preference-cookies.json` 仅备份屏幕宽高两项显示偏好。要撤销本机的 CLI 登录，可用官方 `douyin-open-cli auth logout`。

### 侧边栏调用

Client 通过 `ctx.connection.rpc.call('/api', 'douyin-moyu/<方法>', 参数, signal)` 调用。每个方法占用一条带 DSH 鉴权的 POST 路由。成功读取 `result.value`，失败读取 `result.error.code` 和 `result.error.message`。

| 方法 | 参数 | 返回值 |
| --- | --- | --- |
| `browser/status` | `{}` | 当前模式 `stopped`、`headed`、`headless` 或 macOS 的 `background`，查询不会启动浏览器 |
| `browser/watch` | `{awemeId}` | 由用户点击「在抖音打开」后，在插件专属浏览器的独立标签页观看已识别的视频 |
| `settings/status` | `{}` | 检查可执行文件与 Profile，返回诊断、有效开关、最近意外断线及待办人工验证 |
| `browser/verify`、`browser/verify/finish` | `{id}` | 打开官网窗口或确认验证完成。完成后关闭验证窗口，返回当前模式和新状态版本 |
| `auth/login`、`auth/complete` | `{}` | 首次开始或检查一次 CLI 授权。等待时返回 `pending`、二维码图片和有效期 |
| `auth/status` | `{}` | 返回 CLI 授权状态 `authenticated` 或 `login_required`、`loggedIn`、`user` 和播放器的 `companionDefault` |
| `browser/login` | `{}` | 推荐页确实要求网页登录时打开专属浏览器窗口 |
| `browser/login/status` | `{}` | 网页恢复窗口的状态 `pending`、`ready` 或 `closed` |
| `browser/background` | `{}` | 关闭专属浏览器前台窗口，返回 `{mode}` |
| `preferences/export`、`preferences/import` | `{}` | 本地固定备份文件写入或恢复的偏好数量 `{count}` |
| `feed/list` | `{limit?}`，1–30，默认 20 | `{items}`，官网推荐页本次返回的视频 |
| `comments/list` | `{awemeId, limit?}`，1–50，默认 20 | `{items, sort: 'likes_on_page'}`，CLI 返回的当前页评论按点赞数降序排列 |
| `danmaku/list` | `{awemeId, limit?}`，1–50，默认 32 | `{source, items}`，滚动条目使用同一视频的 CLI 评论。来源为 `comments` 或 `empty` |
| `media/url` | `{awemeId}` | `{url, expiresAt}`，供桌面侧边栏的原生 `<video src>` 播放 |
| `media/status` | `{awemeId, ticket}` | 当前播放票据最近一次响应的上游与本地 HTTP 状态，用于播放器报错诊断 |
| `watch/prepare` | `{sessionId, viewId, awemeId}` | 准备同屏点评的元数据、热评、JPEG 和可选降级信息 |
| `sidebar/updates` | `{sessionId, after?, verificationVersion?}` | 验证状态变化时唤醒等待，最长 20 秒。返回推送、当前验证状态及版本 |
| `history/watch` | `{sessionId, viewId, awemeId}` | 幂等记录同一播放实例 |
| `history/list`、`history/daily` | `{sessionId, day?, limit?}` | 当前会话的记录及汇总 |

视频 ID 使用十进制字符串。每条视频含 `id/awemeId`、`desc/title`、`author.{id,nickname}`、`stats.{digg,comment,share}`、`videoUrl`、`coverUrl`、以毫秒计的 `duration` 和官网 `watchUrl`。缺失的计数、时长和媒体地址为 `null`。评论含 `id`、`text`、`author` 和点赞数 `digg`。

本地播放地址绑定 `127.0.0.1`，只为推荐、搜索或指定视频页面中识别出的抖音媒体签发，有效期最多 15 分钟。媒体服务支持 GET、HEAD 和单段 Range，逐跳检查 HTTPS 域名，保留上游 403 和 416。遇到不可播放的媒体，侧边栏可显示 `watchUrl` 供用户打开官网。登录凭据由浏览器持有。

插件专属 Chrome / Edge 在扫码窗口和后台模式下都使用 `--no-proxy-server` 直连。播放服务用自己的 HTTPS 连接访问获准的媒体域名，即使 DSH 启用了 `HTTP_PROXY` 或 `HTTPS_PROXY` 也会直连。系统级 VPN 或 TUN 仍可能接管底层网络路由。

推荐页优先读取官网实际发出的推荐请求，再尝试官网已交付的首屏 JSON 及可见视频卡片。若可见卡片只有视频链接，播放器会在选中该条时从官网详情页补取播放地址。遇到延迟加载时，插件可在自己的推荐标签页里切换一次推荐入口或滚动一次。macOS 后台读取使用临时最小化窗口，空白页收起后才访问官网，读取结束即关闭。其他系统默认使用无头 Chrome。推荐读取的总时限为 18 秒。超时和格式异常会随 RPC 返回页面标题、清理过的地址和最多 12 条近期接口路径。

网页推荐、搜索和视频详情每份 JSON 正文最多读取 32 MiB，按解码后的 UTF-8 字节计量。官网首屏脚本按相同预算在页面内解析，只回传播放器需要的视频字段。

官网同时提供 DASH 分轨与 H.264 渐进式 MP4 时，侧栏优先选用适合原生播放器的单文件 MP4。媒体服务器拒绝播放时，侧栏显示实际 HTTP 状态。「在抖音打开」使用插件专属浏览器和当前 Profile，通过官网播放器观看原视频。抽帧使用单独的无头浏览器和临时 Profile，从本机媒体代理解码。热评和弹幕都使用官方 `douyin-open-cli comment list`。

页面明确返回空列表时，Host 返回 `items: []`。站点拒绝访问、限流、未观察到有效数据和格式变化分别返回 `moyu/site-denied`、`moyu/site-rate-limited`、`moyu/data-unavailable` 和 `moyu/page-format`。推荐页要求重新登录时返回 `moyu/not-logged-in`；需人工确认时使用官网窗口。

## 开发验证

```sh
npm ci
node --test
npm pack --offline --dry-run
git diff --check
```


`npm test` 运行离线模块测试，并在临时目录用全新 npm 缓存安装打包产物。设置 `MOYU_TEST_TARBALL` 为准备交付的包的绝对路径，可逐字节比较它与重新打包的结果，并从该文件验证安装。设置 `MOYU_TEST_CHROME=1` 可增加真实 Chromium 的临时 Profile 重启、页面事件和偏好读写测试。额外指定 `MOYU_DSH_PACKAGE_JSON` 为 DSH 发行包的 `package.json` 路径，可运行 DSH 鉴权、卸载和 Client 浏览器测试。Client 测试使用发行包里的 Web 加载器和 React、本地测试视频，以及可控的会话和 RPC 夹具。使用桌面包内的 ASAR 时，测试需要在该 Electron 的 Node 模式中运行。
