# cuc-cli

中国传媒大学 i.cuc 融合门户的**非官方**命令行客户端，覆盖课表、教务、校园卡、活动平台、消息中心、访客门户、畅课（courses.cuc.edu.cn）与图书馆（ilib.cuc.edu.cn）查询。统一认证入口为 `sso.cuc.edu.cn`（金智 CAS）。

- 零第三方依赖，要求 Node.js 22.4+
- 支持微信扫码、终端密码和独立浏览器网页登录（支持短信 / 滑块验证）
- 全程只读：不包含挂失、改密、充值、报名、标记已读、审核等写操作
- 支持表格输出与 `--json`，个人身份字段默认脱敏
- 可选 HTTP 服务与 MCP 工具；内置 [cuc-campus Agent Skill](skills/cuc-campus/SKILL.md)，可通过 CLI、HTTP 或 MCP 查询校园信息

> 完整接口文档（CLI、HTTP 服务、MCP 工具及全部 `--json` 字段规范）请见 [docs/README.md](docs/README.md)，包含 [通用约定](docs/overview.md)、[HTTP 接口](docs/http-api.md)、[MCP 工具](docs/mcp-api.md) 及各业务域详情。

## 免责声明

本项目由个人开发维护，**与中国传媒大学及学校信息化部门无关**，未获其授权、认可或支持。

- 仅用于查询你本人有权访问的数据。请遵守学校的信息系统管理规定和相关法律法规，不得用于批量采集、绕过权限、干扰服务或其他不当用途。
- 账号、密码、Cookie 与令牌只保存在本机（默认 `~/.cuc-cli`），项目不会上传或收集这些数据；请自行妥善保管设备与凭据。
- 接口与页面解析依赖学校系统的当前实现，可能随上游升级随时失效或返回错误数据，不保证可用性、准确性或持续维护。
- 使用本工具产生的一切后果由使用者自行承担。作者不对账号异常、数据泄露、服务中断等任何直接或间接损失负责。
- 本项目按 MIT 许可证“按现状”（AS IS）提供，不附带任何明示或默示担保。

## 一键给 Agent 启用

复制下面整段，发给能在本机执行命令、支持 Agent Skills 的助手。它会在**当前项目**安装 `cuc-campus`；已有可信的 CUC MCP 时直接复用，否则使用本机 CLI，无需部署服务器。首次登录由你在学校页面完成。

```text
请在当前项目启用中国传媒大学只读助手 cuc-campus，并实际验证，不要只给我安装教程。

1. 记住当前项目根目录。检查 Git、Node.js ≥ 22.4 和 npm。复用或克隆 https://github.com/acgurl/cuc-cli.git 到独立的持久目录；若默认分支没有 skills/cuc-campus/SKILL.md，请使用 feat/cucbell-agent-skill 分支。不要覆盖已有文件或切换我正在工作的分支。
2. 阅读仓库 README 和 skills/cuc-campus/SKILL.md。已有可信的 CUC MCP 就复用。否则先检查 cuc 的来源，可用则复用；未安装时在源码目录执行 npm link --ignore-scripts，验证 cuc --help。不要强制覆盖同名命令。
3. 用 node <源码目录>/bin/cuc.js skill install --dir <当前项目的 skills 父目录> 安装。根据当前客户端解析绝对路径：Claude Code 用 .claude/skills，支持 .agents/skills 的客户端用 .agents/skills。已有同名技能先比对，更新前问我。不要把技能装进刚克隆的源码目录。
4. 检查 SKILL.md 和 references/，确认客户端能发现 cuc-campus。若需重载，告诉我具体操作。用 cuc_status 或 cuc status --json 验证；如需登录，先征得我同意，再让我在本机浏览器完成。不要索取或展示密码、验证码、Cookie、密钥或二维码内容。
5. 用图书馆实时馆情做一次公开只读查询，分别报告技能加载、后端可用性、登录状态和实测结果。不要查询个人明细或执行写操作。
```

启用后可以直接问：“今天图书馆还有多少空座？”或“列出我最近的畅课作业，按截止时间排序。”手动安装见下方 [Agent Skill](#agent-skill)。

## 安装

```bash
git clone https://github.com/acgurl/cuc-cli.git
cd cuc-cli
npm link
cuc --help
```

如果不想全局安装，也可以直接运行：

```bash
node bin/cuc.js --help
```

## Agent Skill

[cuc-campus](skills/cuc-campus/SKILL.md) 是一个可单独分发的 Agent Skill。入口只放任务路由和通用规则，按需读取课表、畅课、校园卡等领域的参考文档。例如“明天下午没课时帮我找空教室”会先核对日期、课表和节次，再按空档筛选教室，区分未开放、已占用和无法查询。

完成上面的 `npm link` 后，在需要使用 Skill 的项目根目录执行：

```powershell
cuc skill install
```

默认安装到当前项目的 `.claude/skills/cuc-campus/`。其他客户端可指定 **skills 父目录**，例如：

```powershell
cuc skill install --dir .agents/skills
```

也可以运行 `cuc skill path` 查看源目录，或直接复制整个 `skills/cuc-campus/`（保留 `references/`）。已有同名目录时命令拒绝覆盖；更新时先备份并移走旧目录。安装后按客户端要求重新加载技能，确认列表中出现 `cuc-campus`。

**只需要一种已授权的执行方式**：已有 [MCP](mcp/README.md) 时直接使用；本机可用 `cuc` 和已登录的配置；远程可由宿主提供可信 [HTTP 服务](docs/http-api.md) 地址和密钥。Skill 本身不携带服务、凭据或个人数据，也不代替登录。多租户模式下只能使用宿主提供的身份和工具。先试“查看中传登录状态”，确认账号无误再查个人数据。

## 快速开始

```bash
# 微信扫码登录（默认，纯终端显示二维码，无需浏览器与密码）
cuc login

# 微信扫码并同时用看图软件打开二维码图片
cuc login --open

# 网页登录：打开独立浏览器窗口，支持滑块/短信验证
cuc login --web

cuc status
cuc tt today
cuc tt week --week 7
cuc jw exams
cuc jw scores
cuc jw progress
cuc jw plan
cuc jw profile
cuc lms courses
cuc lms todo
cuc lms notices --size 10
cuc lms course 高等数学
cuc lib status
cuc lib db --type trial
cuc lib news --size 5
cuc lib book auth
cuc lib book search 传播学
cuc card balance
cuc card tx --from 2026-10-17 --to 2026-10-24 --size 10
cuc activity list --time ongoing
cuc activity show 53
cuc msg list --filter unread
cuc msg show 1280635492644012
cuc visitor my --size 10
cuc visitor pending
cuc visitor info
cuc net login
cuc net status
cuc net detail-log --size 10
cuc mail auth
cuc mail unread
cuc mail list --size 10
```

## 命令

### 登录

| 命令 | 说明 |
| --- | --- |
| `cuc login` | 微信扫码登录（默认），终端直接渲染二维码并保存官方原图，无需浏览器 |
| `cuc login --open` | 微信扫码登录，同时调用系统看图软件打开二维码图片 |
| `cuc login --web` | 浏览器登录；默认优先复用已有浏览器，无图形环境/Termux 自动切无头并调起默认浏览器 |
| `cuc login --headless` | 强制使用无头浏览器 + 本地交互桥接页登录，并自动调起系统/安卓默认浏览器 |
| `cuc login --web --cdp-url URL` | 显式复用指定远程调试端点（如 `http://127.0.0.1:9222` 或 `ws://...`） |
| `cuc login --web --no-open` | 开启本地桥接页时只输出 URL，不自动打开浏览器（适合 SSH 端口转发） |
| `cuc login --web --show` | 强制打开可见桌面浏览器窗口 |
| `cuc login --web --keep` | 登录成功后保留自启动的浏览器窗口 |
| `cuc login --password [--user 学号]` | 密码登录（新设备可能触发滑块/二次验证，建议优先微信扫码或 `--web`） |
| `echo '密码' \| cuc login --password-stdin` | 非交互密码登录 |
| `cuc logout` | 清除本地保存的会话 |
| `cuc status [--json]` | 检查统一认证与课表 / 校园卡 / 畅课 / 活动平台 / 消息中心 / 访客门户会话是否有效 |
| `cuc qrcode show [--scene ID\|名称] [--open]` | 获取校园身份二维码并在终端渲染（`--open` 保存并打开原图） |
| `cuc qrcode info` | 查看校园身份二维码元数据与可用场景 |

微信扫码登录流程（默认）：

1. 初始化统一认证会话并访问 `combinedLogin.do?type=weixin`，获取微信开放平台 `qrconnect` 授权地址与 `uuid`；
2. 终端直接渲染字符二维码，同时将官方原图保存到 `~/.cuc-cli/qrcode.jpg`（加 `--open` 可自动打开图片）；
3. 长轮询 `lp.open.weixin.qq.com` 等待扫码与手机端确认，二维码过期（`402`）时自动刷新；
4. 确认后跟随 `/authserver/callback` 完成统一认证，并行建立课表、校园卡、消息中心、活动平台与畅课会话；
5. 需确保扫码微信号已绑定学校统一身份认证；未绑定用户可使用 `cuc login --web`。

密码登录流程（`cuc login --password`）：

1. 拉取 CAS 登录页，解析 `execution` 与 `pwdEncryptSalt`；
2. 按页面脚本的规则用 AES-128-CBC 加密密码并勾选 7 天免登录；
3. 提交登录表单，跟随 CAS → `bkjw` 的票据跳转；
4. 再访问 `pcard` 的 CAS 入口，建立校园卡会话；
5. 通过消息中心入口建立 `i.cuc.edu.cn` 会话，并换取 `apps.cuc.edu.cn` 的 JWT（活动平台与访客门户共用）；
6. 经 `identity.courses.cuc.edu.cn` 的 Keycloak CAS broker 建立畅课会话；
7. 把各站点的 Cookie 与令牌保存到本地。

如果 CAS 要求滑块验证码或新设备二次认证，终端无法完成，会提示改用 `cuc login`（微信扫码）或 `cuc login --web`。

网页登录流程：

1. 默认按优先级复用已有浏览器：`--cdp-url` / `CUC_CDP_URL` → 本项目专用 profile 已存活实例 → 本机默认调试端口（`CUC_CDP_PORT`，默认 `9222`）；复用外部浏览器时登录后仅关闭新建标签页，不关闭原浏览器；
2. 无可复用浏览器时按需启动 Chromium/Edge/Chrome（自动搜索常见路径、`$PATH`、Termux `$PREFIX/bin` 与 Playwright 缓存，找不到时可设 `CUC_BROWSER`）；桌面端默认开可见窗口，Termux / 无桌面 Linux / `--headless` 自动启动无头浏览器；
3. 无头或无桌面环境下，CLI 在 `127.0.0.1` 启动带随机一次性令牌的本地交互桥接页，并通过 `termux-open-url` / `am start` / `xdg-open` / `open` / `start` 调起安卓或系统默认浏览器（支持密码、滑块拖拽、短信与扫码），SSH 环境也可加 `--no-open` 配合端口转发访问；
4. 检测到 CAS 登录 Cookie 后，自动建立课表、校园卡、消息中心、活动平台与畅课会话，并在后台通过图书馆人机检测；
5. 抓取 Cookie 并关闭临时标签页/自启动窗口（除非 `--keep`）。

Termux 环境首次使用前需安装 Chromium（`pkg install x11-repo && pkg install chromium`），或通过 `--cdp-url` / `CUC_CDP_URL` 复用其他设备上的浏览器调试端口。专用 profile 位于 `~/.cuc-cli/browser-profile` 与 `~/.cuc-cli/browser-profile-headless`，下次网页登录会复用它。

会话保持：

- 统一认证（`sso.cuc.edu.cn`）是各站点会话的唯一来源，本地只保存一份 Cookie 与活动平台 JWT；
- 课表、校园卡、畅课、活动平台、消息中心、访客门户的登录态各自有独立有效期，任一站点过期时，只要统一认证仍有效，CLI 会在本次调用中清除该站点的旧会话、经 CAS 静默换票并自动重试一次，不需要重新输入密码；
- 重建后的 Cookie 会回写到 `session.json`；只有统一认证本身过期时才需要重新运行 `cuc login`，此时 `cuc status` 会显示"统一认证 不可用"。

### 课表

对接 `bkjw.cuc.edu.cn`（金智教务），只读查询学期、课程、调课与节次配置。

| 命令 | 说明 |
| --- | --- |
| `cuc tt current` | 当前学期、当前教学周、学生信息（默认脱敏） |
| `cuc tt today [--date 2026-10-24]` | 指定日期（默认今天）的课程 |
| `cuc tt week [--week N]` | 本周或指定周课程 |
| `cuc tt week --all` | 整学期课程 |
| `cuc tt terms` | 学期列表 |
| `cuc tt periods [--term CODE]` | 节次时间与作息配置 |
| `cuc tt adjust [--term CODE] [--week N]` | 调课 / 停课 / 补课 |
| `cuc tt unscheduled [--term CODE]` | 未排课课程 |

学期代码格式为 `YYYY-YYYY-1` 或 `YYYY-YYYY-2`。

### 教务

对接 `bkjw.cuc.edu.cn` 本科教务管理系统，只读查询考试安排、成绩、学业完成度、培养方案与学籍信息。

| 命令 | 说明 |
| --- | --- |
| `cuc jw exams [--term CODE]` | 已排考试与安排中的待排考试 |
| `cuc jw scores [--term CODE]` | 成绩，默认全部学期；含学分、绩点与是否及格 |
| `cuc jw progress` | 学业完成度：总学分要求、已修、本学期已选与各课组进度 |
| `cuc jw plan [--courses]` | 培养方案课组与要求学分，`--courses` 附课程清单 |
| `cuc jw profile` | 学籍信息；只输出脱敏后的学号、姓名与院系、专业、班级、年级 |

```bash
cuc jw exams --term 2026-2027-1
cuc jw scores --json
cuc jw progress
cuc jw plan --courses
```

`--term` 不传时使用当前教务学期。成绩、考试与培养方案接口与应用角色绑定，遇到 403 时会自动选中「本科学生组」后重试；教务站点会话过期时同样会经统一认证静默重建。

### 畅课

对接 `courses.cuc.edu.cn`（智园 TronClass 畅课），只读查询课程、待办、公告、活动、考试与成绩。登录复用统一认证：站点通过 `identity.courses.cuc.edu.cn` 的 Keycloak，再经 CAS 代理到 `sso.cuc.edu.cn`。

| 命令 | 说明 |
| --- | --- |
| `cuc lms courses [--term CODE]` | 我的课程；`--term` 可传 `2026-1`、学期名或 ID |
| `cuc lms todo [--course ID\|关键词]` | 作业与考试待办，含待办 ID 和课程 ID |
| `cuc lms activity ID [--course ID\|关键词] [--type exam]` | 待办正文、提交要求与附件；考试需同时指定 `--type exam --course 课程ID` |
| `cuc lms upload ID` | 用附件 ID 获取临时下载链接，不下载文件；请勿公开链接 |
| `cuc lms knowledge COURSE` | 查询本人课程知识树（不含成绩、掌握率或排名） |
| `cuc lms notices [--course ID\|关键词] [--size N]` | 课程公告，默认最新 20 条 |
| `cuc lms notice COURSE BULLETIN_ID` | 单条公告正文 |
| `cuc lms scores [--course ID\|关键词]` | 课程总分、成绩分组与成绩项 |
| `cuc lms exams [--course ID\|关键词] [--all]` | 考试；默认只看未结束的考试 |
| `cuc lms course ID\|关键词 [--size N]` | 课程详情：章节、活动、公告、考试、成绩、视频进度 |
| `cuc lms public [--search TEXT] [--page N] [--size N]` | 公开课；未登录时只显示热门与最新 |

`--course` 和 `course` 子命令都支持课程 ID 或名称关键词，匹配到多门课程时会提示改用 ID。未登录时 `cuc lms public` 走匿名公开接口；登录后可搜索全部公开课。

```bash
cuc lms course 高等数学
cuc lms exams --course 线性代数
cuc lms public --search 竞赛
```

### 图书馆

对接 `ilib.cuc.edu.cn`（超星智慧图书馆门户）、`lib.cuc.edu.cn`（汇文 OPAC）、`wxlib.cuc.edu.cn`（座位预约）与 `rc.cuc.edu.cn`（空间预约），提供只读查询。其中实时馆情、数据库导航与新闻资讯为公开接口；座位预约与空间预约复用统一认证会话（需先 `cuc login`）。

| 命令 | 说明 |
| --- | --- |
| `cuc lib status` | 实时在馆状态、座位预约、馆内温度、未读消息 |
| `cuc lib seats [--date YYYY-MM-DD] [--floor FLOOR]` | 各楼层/区域实时空座、电源/靠窗数 |
| `cuc lib seats my [--type all\|current\|history\|breach] [--page N] [--size N]` | 本人座位预约与违约记录 |
| `cuc lib seats layout ROOM_ID` | 查询区域座位几何布局（不代表实时占用） |
| `cuc lib spaces [--date YYYY-MM-DD] [--venue NAME\|all] [--type TEXT] [--room TEXT] [--free]` | 研讨间/视听间/静音舱可预约时段（`--free` 仅看有空余时段） |
| `cuc lib spaces my [--type all\|reservations\|breach\|black] [--page N] [--size N]` | 本人空间预约、违约与黑名单记录 |
| `cuc lib db [--type all\|chinese\|foreign\|trial] [--search TEXT] [--page N] [--size N]` | 数据库导航，默认每页 20 个 |
| `cuc lib db show ID` | 数据库详情、简介与访问入口 |
| `cuc lib news [--page N] [--size N]` | 图书馆新闻资讯，默认每页 10 条 |
| `cuc lib book auth [--keep]` | 打开浏览器通过馆藏检索的人机检测，保存 Cookie |
| `cuc lib book search KEYWORD [--field FIELD] [--page N] [--size N]` | 馆藏（纸本图书/期刊）检索 |
| `cuc lib book show ID` | 书目详情、馆藏明细与借阅趋势 |
| `cuc lib book my [--page N] [--size N]` | 当前借阅、应还日期与逾期标记；需统一认证和 OPAC 验证 |
| `cuc lib book history [--page N] [--size N]` | 个人借阅历史，认证同上；两者默认每页 10 条，最多 20 条 |

```bash
cuc lib status
cuc lib seats --floor 5
cuc lib seats my
cuc lib spaces --type 研讨间 --free
cuc lib spaces my
cuc lib db --search 知网
cuc lib db show 6
cuc lib news --size 5 --page 2
cuc lib book auth
cuc lib book search 传播学 --size 10
cuc lib book show 01h0445426
```

实时馆情来自图书馆门户的公开数据源，单个模块偶发上游错误时会在 stderr 提示，其余字段仍会正常输出。`cuc login --web` 会在登录后自动后台刷新馆藏检索 Cookie；`cuc lib book search` / `book show` 发现 Cookie 失效也会自动无头刷新。需要排查时可运行 `cuc lib book auth --show` 打开可见浏览器。Cookie 保存在 `~/.cuc-cli/opac.json`，与统一认证会话分离。

### 空闲教室

对接 `workflow.cuc.edu.cn` 的「教室借用预约」专题（融合门户里的「空闲教室查询」），只读查看立德楼（1教）与博学楼（48教）各教室的分时段占用状态。该服务需要单独登录，CLI 会复用统一认证会话自动完成，不会发起预约。

| 命令 | 说明 |
| --- | --- |
| `cuc room show ROOM [--date DATE] [--period SPEC]` | 指定教室各节次状态；`ROOM` 支持关键词，如 `一教104`、`48教512` |
| `cuc room free [--date DATE] [--building TEXT] [--period SPEC] [--room TEXT]` | 列出空闲教室；不传 `--period` 时要求全天各节次都空闲 |

```bash
cuc room show 一教104 --date 2026-11-04
cuc room show 48教512 --date 2026-11-04 --period 5-6
cuc room free --date 2026-11-04 --period 5-8
cuc room free --date 2026-11-04 --building 48教 --period 5
```

状态含义与网页一致：`可预约`、`未开放`、`已过期`、`约满`、`已禁用`。`--period` 支持 `5`、`5-8`、`5,6,7`；`--building` 按楼栋或分组匹配。该接口只提供借用占用状态，不包含具体课程名称；今天已过去的节次会显示为已过期，当天通常无法再预约。

### 实验室开放预约

对接 `lemdsys.cuc.edu.cn`，只读查询实验室列表、开放月历及可约时段。复用官方页面的请求封装和统一认证（列表无需登录），需本机安装 Chromium 系浏览器；使用独立临时浏览器，不复用用户日常浏览器。

```bash
cuc lab list --search 苹果
cuc lab calendar 1120205002 --month 2026-12
cuc lab slots 1120205002 --date 2026-12-28
```

日历状态 `open` 表示可进入时段查询，而非保证有空座；`closed`、`expired`、`restricted`、`login_required`、`safety_required`、`full` 各自保留。时段返回 `availableSeats`（无法可靠计算时为 null），不输出预约人、预约提交参数或凭据。不提交预约。

### 校园网

对接 `inet.cuc.edu.cn`（深澜 Srun 校园网自助平台），只读查询账户流量、在线设备、产品套餐、无感知认证设备、账号报停状态及认证/上网/缴费日志。该平台使用独立登录（含图形验证码），与统一认证 `sso.cuc.edu.cn` 分离，独立会话保存在 `~/.cuc-cli/inet.json`。

| 命令 | 说明 |
| --- | --- |
| `cuc net login [--web\|--password]` | 登录校园网自助平台；默认网页登录，也可 `--password` 终端输入并手动输入验证码（加 `--open` 自动打开验证码图） |
| `cuc net logout` | 清除校园网本地会话（不影响统一认证主会话） |
| `cuc net status` | 账户概览、总可用流量、在线设备与产品套餐包 |
| `cuc net devices` | 在线设备列表 |
| `cuc net profile` | 个人资料（学工号、姓名、邮箱、手机号默认脱敏）、账户状态与有效流量包 |
| `cuc net mac` | 无感知认证开关状态与已授权设备 |
| `cuc net packages` | 当前剩余流量、在线终端上限与可订购套餐列表 |
| `cuc net suspension` | 账号报停状态与报停历史 |
| `cuc net auth-log [选项]` | 认证日志 |
| `cuc net detail-log [选项]` | 上网明细 |
| `cuc net pay-log [选项]` | 缴费清单 |

日志命令通用选项：

| 选项 | 说明 |
| --- | --- |
| `--from YYYY-MM-DD` / `--to YYYY-MM-DD` | 日期范围筛选 |
| `--type all\|account\|product\|package` | 仅 `pay-log` 可用：全部 / 账户充值 / 产品充值 / 套餐购买 |
| `--page N` / `--size N` | 页码与每页条数，默认 1 / 10 |
| `--all` | 自动翻页获取全部 |

```bash
cuc net login
cuc net status
cuc net detail-log --from 2026-11-01 --to 2026-11-25 --size 10
cuc net pay-log --type package
```

强制下线、开关/增删无感知设备、购买套餐、账号报停复通与准入代理认证等写操作均未接入，如需操作请使用网页。

### 校内邮箱

对接 `mail.cuc.edu.cn`（网易企业邮 `qiye.163.com`，经 `apps.cuc.edu.cn/api/sso/go/mail/` 单点跳转），只读查询未读邮件数、文件夹、收件箱列表与邮件正文/附件清单。开启短信二次验证的账号需先在本机运行 `cuc mail auth` 完成一次验证并保存信任设备会话（保存在 `~/.cuc-cli/mail.json`），后续 `sid` 过期可自动通过统一认证静默续期。

| 命令 | 说明 |
| --- | --- |
| `cuc mail auth [--web]` | 校内邮箱认证（复用统一认证；开启短信验证时默认终端验证，加 `--web` 用浏览器） |
| `cuc mail logout` | 清除校内邮箱本地会话（不影响统一认证主会话） |
| `cuc mail status` | 查看校内邮箱认证状态 |
| `cuc mail unread` | 未读邮件数与各文件夹未读统计 |
| `cuc mail folders` | 邮箱文件夹列表 |
| `cuc mail list [选项]` | 邮件列表（默认收件箱） |
| `cuc mail show ID` | 只读查看邮件正文与附件清单（不会标记已读） |

列表选项：

| 选项 | 说明 |
| --- | --- |
| `--folder NAME\|ID` | 文件夹名称或 ID，默认 `收件箱`（支持 `inbox`、`sent`、`drafts`、`trash`、`spam` 或数字 ID） |
| `--unread` | 仅看未读邮件 |
| `--search TEXT` | 按主题、发件人、收件人关键词过滤 |
| `--page N` / `--size N` | 页码与每页条数，默认 1 / 20 |
| `--all` | 自动翻页获取全部（最多 1000 封） |

```bash
cuc mail auth
cuc mail unread
cuc mail list --unread --size 10
cuc mail show AL6AQgAdKoTxe8hghmp-I4qp
```

所有接口均保持只读（`markRead: false`），不会修改已读状态、发送、删除或移动邮件；学工号邮箱与收件人信息默认脱敏。

### 校园卡

对接 `pcard.cuc.edu.cn` 一卡通服务大厅，只读查询余额、账单与消费流水。

| 命令 | 说明 |
| --- | --- |
| `cuc card balance` | 余额、账户状态、有效期；持卡人姓名默认脱敏 |
| `cuc card bills [--months N] [--source auto\|bills\|tx]` | 近 N 个月账单，默认 6；`auto` 在上游全为 0 时按消费流水汇总 |
| `cuc card tx [选项]` | 个人流水；默认自动翻页获取全部 |
| `cuc card dict [--names ...]` | 商户 / 站点 / 交易码字典 |

账单来源：

- `auto`（默认）：优先上游月度账单；如果全部为 0，则按同期消费流水汇总
- `bills`：只显示上游月度账单
- `tx`：拉取全部类型流水后，按交易名、商户和金额估算每月净消费，扣除消费退款，排除识别出的充值、补助和转账

部分预付费校园卡的上游月度账单会返回全 0；这种情况下 `auto` 会显示消费流水汇总，并在输出中标注来源。

流水选项：

| 选项 | 说明 |
| --- | --- |
| `--from YYYY-MM-DD` | 开始日期，默认结束日期往前 6 天 |
| `--to YYYY-MM-DD` | 结束日期，默认今天 |
| `--type` | `all` / `consumption` / `recharge` / `subsidy` / `transfer` |
| `--page` | 指定页码时只取该页，从 1 开始 |
| `--size` | 每页条数，1-50 |
| `--all` | 显式获取全部页；不传 `--page` 时默认即为全部 |

金额统一转换为元；流水中的卡号、账号、`idserial` 等敏感字段不会输出。

### 活动平台

对接 `apps.cuc.edu.cn/activity`（第二课堂 / 校园活动门户），只读查询活动、报名与票券。

| 命令 | 说明 |
| --- | --- |
| `cuc activity list [选项]` | 活动列表，默认每页 12 条 |
| `cuc activity home` | 推荐、进行中、即将开始的活动与统计 |
| `cuc activity show ID` | 活动详情、场次与正文 |
| `cuc activity categories` | 活动分类 |
| `cuc activity my [--status ...]` | 我的报名，默认已报名 |
| `cuc activity favorites` | 想看列表 |
| `cuc activity tickets` | 我的票券 |
| `cuc activity calendar [选项]` | 活动日历 |

`cuc act` 是 `cuc activity` 的别名。

列表选项：

| 选项 | 说明 |
| --- | --- |
| `--search TEXT` | 关键词搜索 |
| `--category NAME\|ID` | 分类，可传名称、代码或 ID |
| `--time upcoming\|ongoing\|past` | 即将开始 / 进行中 / 已结束 |
| `--semester current` | 仅当前学期 |
| `--page N` | 页码，默认 1 |
| `--size N` | 每页条数，1-50，默认 12 |
| `--all` | 自动翻页获取全部 |

`my` 的 `--status` 支持 `registered`（已报名，默认）、`waitlist`（候补）、`completed`（已参加）、`all`；可用 `--page` / `--size` 分页。

日历默认查询当月，也可以指定月份或区间：

```bash
cuc activity calendar --month 2026-11
cuc activity calendar --start 2026-10-01 --end 2026-10-31
```

活动平台使用 CAS 票据换取 JWT。登录时会自动换取并保存；如果只保存了旧的 CAS 会话，首次运行 `cuc activity` 也会自动补齐。访问令牌过期时优先用刷新令牌续期，刷新令牌也过期时再用 CAS 重新换取。

### 消息中心

对接 `i.cuc.edu.cn/message_pocket_web`（收件箱 / 消息口袋），只读查询消息、应用与详情。

| 命令 | 说明 |
| --- | --- |
| `cuc msg list [选项]` | 消息列表，默认全部应用、每页 20 条 |
| `cuc msg show ID` | 消息详情与正文；可传收件箱 ID 或消息 ID |
| `cuc msg apps [--search TEXT]` | 消息应用及未读数 |

`cuc message`、`cuc inbox` 是 `cuc msg` 的别名。

列表选项：

| 选项 | 说明 |
| --- | --- |
| `--app NAME\|ID` | 应用名称或 ID，默认全部；也可传 `-1`（全部）或 `-3`（必读） |
| `--filter all\|unread\|collected` | 全部 / 未读 / 收藏 |
| `--search TEXT` | 关键词搜索 |
| `--page N` / `--size N` | 页码与每页条数（1-50），默认 1 / 20 |
| `--all` | 自动翻页获取全部 |

`cuc msg show` 只需要列表里的 ID；CLI 会自动定位对应的消息 ID。也可以显式指定：

```bash
cuc msg show 1280635492644012
cuc msg show 1280635492644012 --msg-id 1280635492639744
```

消息中心使用 Cookie 会话，不额外保存令牌。会话失效时会用本地 CAS 会话自动重新建立；CAS 也过期时需要重新登录。

### 访客门户

对接 `apps.cuc.edu.cn/visitor-portal`（校内用户的被访人门户），只读查询预约到访本人的访客、待审核记录与邀请权限。

| 命令 | 说明 |
| --- | --- |
| `cuc visitor my [选项]` | 预约到访本人的访客记录，默认每页 10 条；访客信息脱敏 |
| `cuc visitor pending` | 待本人审核的访客预约；访客信息脱敏 |
| `cuc visitor show ID` | 单条访客预约详情，按 ID 在本人记录中查找；访客与被访人信息脱敏 |
| `cuc visitor info` | 邀请权限、车辆登记、每日/每月名额与团体/管理权限 |

`cuc visit` 是 `cuc visitor` 的别名。

`my` 的选项：

| 选项 | 说明 |
| --- | --- |
| `--status NAME\|ID` | `pending` / `approved` / `rejected` / `cancelled` / `entered` / `left` / `expired` / `all`，也可传 0-6 |
| `--keyword TEXT` | 按访客姓名、证件号或手机号检索 |
| `--from YYYY-MM-DD` / `--to YYYY-MM-DD` | 到访日期范围 |
| `--page N` / `--size N` | 页码与每页条数（1-100），默认 1 / 10 |
| `--all` | 自动翻页获取全部 |

```bash
cuc visitor my --status pending
cuc visitor my --keyword 张 --from 2026-10-01 --to 2026-10-31
cuc visitor show 2061549
```

访客门户与活动平台共用 `apps.cuc.edu.cn` 的 JWT，登录时一并换取；旧会话缺失令牌时首次运行会自动补齐。访客姓名、手机号、证件号、车牌以及被访人姓名/工号默认脱敏；邀请、审核、入校核验等写操作请使用网页。面向校外访客的 `/visitor` 入口使用微信公众号 OAuth，终端无法完成授权，因此 CLI 不包含访客侧的预约与入校凭证功能。

## JSON 输出

所有查询命令都支持 `--json`，输出归一化后的结构，适合脚本处理。姓名、学号、手机号、证件号、车牌、教师姓名等个人身份字段默认脱敏；只有在本机终端使用 `--show-pii`（或 `CUC_SHOW_PII=1`）才输出原文，HTTP 与 MCP 接口始终脱敏：

```bash
cuc tt today --json
cuc lms courses --json
cuc lms todo --json
cuc card balance --json
cuc activity list --json
cuc msg list --json
cuc visitor my --json
cuc lib status --json
cuc lib db --json
cuc lib book search 传播学 --json
cuc status --json
```

进度信息写入 stderr，不会污染 stdout 的 JSON。

## HTTP 服务

可以把本机已保存的会话包装成只读 HTTP 接口，供局域网内的其他设备或脚本调用。服务本身不做业务处理，只校验自定义 Key，然后把请求转成 CLI 命令并原样返回 `--json` 输出：

```bash
CUC_SERVER_KEY="$(openssl rand -hex 24)" node bin/cuc-server.js
# 或
CUC_SERVER_KEY=... npm run server
```

```bash
curl -H "X-API-Key: <KEY>" http://127.0.0.1:8787/tt/today
curl -H "Authorization: Bearer <KEY>" "http://127.0.0.1:8787/card/tx?from=2026-10-17&to=2026-10-24&size=10"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lms/todo"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lms/courses?term=2026-1"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/status"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/seats?floor=5"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/seats/my"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/spaces?type=研讨间&free=1"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/spaces/my"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/db?type=trial&size=5"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/db/show/6"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/news?size=5"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/book/search?keyword=传播学&size=5"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/lib/book/show/01h0445426"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/room/free?date=2026-11-04&period=5-8"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/room/show?room=一教104&date=2026-11-04"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/net/status"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/net/detail-log?size=10"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/mail/unread"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/mail/list?unread=1&size=10"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/qrcode/show"
curl -H "X-API-Key: <KEY>" "http://127.0.0.1:8787/qrcode/info"
```

映射规则：

- 路径段依次是命令、子命令和位置参数：`/activity/show/53` 等价于 `cuc activity show 53`
- 查询参数转成选项：`/tt/today?date=2026-10-24` 等价于 `cuc tt today --date 2026-10-24`
- 自动追加 `--json`；`all=1` 这类布尔选项只写键名，`all=0` 表示不传
- 只开放只读命令；`login`、`logout` 和 `--web`、`--password-stdin`、`--user` 等选项不可用
- 响应为 CLI 的原始 JSON；失败时返回 `{"error":"...","exitCode":N}`：鉴权失败 401、参数错误 400、上游错误 502、超时 504

服务默认只监听 `127.0.0.1`。需要从其他设备访问时设置 `CUC_SERVER_HOST=0.0.0.0`，并用防火墙限制来源。会话仍保存在运行服务的机器上，登录、登出和重新认证都要在那台机器上完成；每个请求启动一次 CLI，没有后台保活。

长期运行可以用 systemd 托管：

```ini
[Unit]
Description=cuc-cli HTTP server
After=network.target

[Service]
Environment=CUC_SERVER_KEY=请替换为随机字符串
Environment=CUC_SERVER_HOST=0.0.0.0
ExecStart=/usr/bin/node /opt/cuc-cli/bin/cuc-server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

### MCP 客户端

`mcp/` 目录提供一个零依赖的 MCP 服务，把上面的 HTTP 接口封装成 15 个查询工具和 1 个原始请求工具，供 Claude Desktop、Claude Code、Qoder、Cline 等客户端调用。

默认使用 stdio，由客户端拉起：

```json
{
  "mcpServers": {
    "cuc": {
      "command": "node",
      "args": ["/absolute/path/to/cuc_api/mcp/bin/cuc-mcp.js"],
      "env": {
        "CUC_SERVER_URL": "http://127.0.0.1:8787",
        "CUC_SERVER_KEY": "<与 cuc-server 相同>"
      }
    }
  }
}
```

需要远程、浏览器或多客户端并发时，用 HTTP 模式同时提供 Streamable HTTP 与旧版 SSE：

```bash
CUC_SERVER_KEY="<与 cuc-server 相同>" CUC_MCP_KEY="<随机字符串>" \
  node mcp/bin/cuc-mcp.js --http
# 默认 http://127.0.0.1:8788
# Streamable HTTP: POST /mcp；旧版 SSE: GET /sse + POST /messages
```

```json
{
  "mcpServers": {
    "cuc": {
      "type": "http",
      "url": "http://127.0.0.1:8788/mcp",
      "headers": { "X-API-Key": "<CUC_MCP_KEY>" }
    }
  }
}
```

工具调用可通过 SSE 流式返回进度，支持心跳与 `notifications/cancelled` 取消。端点、鉴权、CORS、环境变量与调试方式见 [`mcp/README.md`](mcp/README.md)。

## 数据与安全

- 所有模块均为只读：活动报名、消息标记已读、访客邀请与审核等写操作都不在 CLI 范围内
- 会话保存在 `~/.cuc-cli/session.json`，包含 `sso` / `bkjw` / `pcard` / `i.cuc` / `identity.courses` / `courses` 的会话 Cookie 与活动平台 JWT，权限为 `0600`
- 校园网自助平台会话单独保存在 `~/.cuc-cli/inet.json`，与统一认证会话分离，权限为 `0600`
- 校内邮箱会话单独保存在 `~/.cuc-cli/mail.json`（含信任设备 Cookie 与 `sid`），与统一认证会话分离，权限为 `0600`
- 馆藏检索的 WAF Cookie 单独保存在 `~/.cuc-cli/opac.json`，不包含统一认证凭据，权限为 `0600`
- 密码只在内存中使用，不写入配置或日志；`CUC_PASSWORD` 仅用于非交互场景
- 姓名、学号、手机号、证件号、车牌、教师姓名等个人身份字段默认脱敏；`--show-pii` / `CUC_SHOW_PII=1` 只在本机终端生效，HTTP 与 MCP 接口会强制脱敏
- `session.json` 只保存脱敏后的账号标识，活动平台令牌中的 `username` 不落盘；`config.json` 为下次登录预填保留完整用户名，文件权限为 `0600`
- `openid`、`idserial`、卡号、账号等字段只在内存中使用，不落盘、不输出；访客姓名、手机号、证件号与车牌只输出脱敏值
- 消息正文、活动/公告正文等自由文本按上游原文输出，无法做字段级脱敏；截图或转发前请自行复核

可通过 `CUC_CLI_HOME` 改变数据目录，例如把会话放到临时目录：

```bash
CUC_CLI_HOME=/tmp/cuc-cli cuc status
```

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `CUC_CLI_HOME` | 配置与会话目录，默认 `~/.cuc-cli` |
| `CUC_USERNAME` | 登录用户名 |
| `CUC_PASSWORD` | 密码，仅建议在受控的非交互环境使用 |
| `CUC_BROWSER` | Edge / Chrome / Chromium 可执行文件路径 |
| `CUC_CDP_URL` | 复用的浏览器远程调试地址（如 `http://127.0.0.1:9222` 或 `ws://...`） |
| `CUC_CDP_PORT` | 自动探测的本机调试端口，默认 `9222`；设为 `0` 关闭自动探测 |
| `CUC_OPAC_AUTO_AUTH` | 设为 `0` 或 `false` 时关闭馆藏检索 WAF Cookie 的按需自动刷新 |
| `CUC_SHOW_PII` | 设为 `1` 时在本机终端显示个人身份字段原文，等同 `--show-pii`；HTTP/MCP 不生效 |
| `CUC_SERVER_KEY` | HTTP 服务的 API Key；未设置时 `cuc-server` 拒绝启动 |
| `CUC_SERVER_HOST` | HTTP 监听地址，默认 `127.0.0.1` |
| `CUC_SERVER_PORT` | HTTP 监听端口，默认 `8787` |
| `CUC_SERVER_TIMEOUT_MS` | 单个 CLI 请求超时，默认 `60000` |
| `CUC_MCP_TRANSPORT` | MCP 传输方式：`stdio`（默认）或 `http` |
| `CUC_MCP_KEY` | MCP HTTP 模式的 API Key；未设置时回退到 `CUC_SERVER_KEY` |
| `CUC_MCP_HOST` | MCP HTTP 监听地址，默认 `127.0.0.1` |
| `CUC_MCP_PORT` | MCP HTTP 监听端口，默认 `8788` |
| `CUC_MCP_ORIGINS` | MCP HTTP 允许的浏览器来源，逗号分隔，`*` 表示任意来源 |
| `CUC_MCP_HEARTBEAT_MS` | MCP SSE 心跳间隔，默认 `15000` |
| `CUC_MCP_TIMEOUT_MS` | MCP 单次上游调用超时，默认 `90000` |

## 限制

**通用**

- 依赖上游页面与接口结构；学校升级后可能需要调整解析规则
- 密码登录不支持滑块验证码、二次认证、设备绑定等交互步骤，这些情况请使用 `cuc login --web`
- 站点会话过期会自动经统一认证重建；统一认证本身过期后才需要重新登录，可以先用 `cuc status` 确认
- 网页登录使用独立浏览器 profile，不会读取你日常浏览器的 Cookie；`cuc logout` 也不会清除该 profile
- `cuc profile list / create / use / rename / delete` 支持多用户凭据配置隔离与切换；CLI（`-p`/`--profile`、`CUC_PROFILE`）、HTTP（`?profile=`、`X-CUC-Profile`、`/profiles`）与 MCP（`cuc_profile` 工具、工具 `profile` 参数与 `X-CUC-Profile`）均支持按配置请求；登录与重新认证需在服务所在机器或通过扫码接口完成
- MCP HTTP 模式默认只监听回环地址；暴露到局域网或公网前请设置随机性足够的 `CUC_MCP_KEY`、限制来源并配置 `CUC_MCP_ORIGINS`

**校园卡**

- `openid`、`idserial` 和 RSA 公钥来自服务大厅页面解析，页面改版可能触发 `CONTEXT_MISSING`
- 流水交易类型优先从流水页下拉框解析，解析不到时使用内置回退值
- 账户接口偶发上游 500（`Illegal operation`），CLI 会自动重试并在必要时重建校园卡会话；持续失败时重新登录

**活动平台**

- 接口为 `django-vue3-admin` 的 `/api/activity/portal/...`；上游改版或调整权限后可能需要更新解析规则
- 活动详情中的组织方联系电话不会输出

**消息中心**

- 鉴权入口为 `/message_pocket_web/inboxController`，上游调整入口或参数后需要更新
- 搜索、分页与应用筛选依赖上游 `/user/msg` 参数；应用搜索目前在客户端按名称与最近消息过滤

**访客门户**

- 依赖 `apps.cuc.edu.cn` 的被访人权限；没有权限的账号会收到上游的权限错误
- 单条详情接口要求管理权限，`cuc visitor show` 通过在本人记录中扫描定位，记录较多时会多请求几页
- 邀请访客、审核、入校核验、团体预约与访客管理未接入；访客侧的微信 OAuth 预约与入校凭证也未接入

**畅课**

- 课程成员、考勤记录、成绩排名等接口对学生账号返回 403，CLI 不包含这些数据
- 作业没有独立列表接口，`cuc lms course` 从课程活动中展示 `homework` 类型
- 公告聚合、成绩聚合和考试聚合需要逐门课程请求，课程较多时会分几次串行完成；单课程查询只发一次请求
- 课程详情页对未登录用户关闭，必须先完成统一认证；公开课在未登录时只能看热门与最新
- 接口属于 TronClass 内部 API，升级后字段可能变化

**图书馆**

- 依赖 `ilib.cuc.edu.cn` 的超星门户模块；门户改版或调整数据源时，`cuc lib status` 的单个字段可能暂时不可用
- 数据库详情以门户公开数据为准，访问入口可能需要校园网或统一认证后才能打开
- 新闻资讯来自超星门户的公开文章列表，原文链接可能指向微信公众号
- 馆藏检索走 `lib.cuc.edu.cn` 汇文 OPAC，默认自动无头刷新 WAF Cookie；如上游加强无头检测或需要调试，可用 `cuc lib book auth --show` 切换可见浏览器
- 并发请求通过 `~/.cuc-cli/opac-auth.lock` 合并刷新，避免同时启动多个浏览器；可用 `CUC_OPAC_AUTO_AUTH=0` 关闭按需自动刷新
- 馆藏检索的 WAF Cookie 单独保存在 `~/.cuc-cli/opac.json`，与统一认证会话分离；`cuc logout` 不会删除它
- 书目详情与馆藏表格由服务端 HTML 渲染，页面改版可能导致解析失败
- 个人借阅、续借、预约等 OPAC 登录功能未接入

**空闲教室**

- 依赖 `workflow.cuc.edu.cn` 预约系统的 `api/topic/resource-list` 与 `site/batch/calendar` 接口，上游改版后可能需要更新
- 只覆盖当前开放的立德楼（1教）与博学楼（48教）；其他教学楼未在预约系统中开放
- 只返回借用占用状态，不含课程名称；课程信息需要以教务系统为准
- 首次查询会走一次统一认证跳转，随后保存预约系统 Cookie；统一认证过期后需重新 `cuc login`
- 单个教室分组的日历接口响应较慢，查询全部楼栋通常需要十几秒

## 开发

新增或变更工具时，先维护 `mcp/src/catalog.js`，如涉及特殊请求再调整 `mcp/src/tools.js`。在 `scripts/sync-skill.js` 的 `GROUPS` 中给新工具指定一个领域，维护对应参考文档生成标记**之前**的操作流程，然后运行 `npm run skill:sync`。标记之后的接口表由脚本管理，需一并提交。`npm test` 会校验文档同步、入口引用、工具路由和本地安装。Skill 不参与服务端权限判断；HTTP 白名单和多租户限制仍由各服务独立执行。

```bash
npm test
npm run hooks:install   # 首次克隆后执行一次，启用 pre-commit 跑测试
```

pre-commit 钩子位于 `.githooks/pre-commit`，暂存了 `.js` 或 `package.json` 变更时运行 `npm test`，测试不通过则中止提交。

GitHub Actions（`.github/workflows/ci.yml`）在推送到 `main` 和 PR 时运行同样的 `npm test`：Ubuntu 覆盖 Node 22.4.0（engines 最低版本）、22、24，另加 Windows + Node 24；并单独跑 `npm run check:pii` 全量扫描疑似个人信息。

测试覆盖 CAS 密码加密、校园卡 AES/RSA 加解密与响应解包、Cookie 作用域与持久化、HTTP 重定向与 Cookie 回放、页面字段解析、课表/教务/校园卡/畅课/活动/消息/访客/图书馆归一化、馆藏检索 OPAC 与 WAF Cookie、无头自动刷新与并发锁、活动令牌与日历范围、消息列表参数、CLI 参数解析、HTTP 服务鉴权与转发，以及 MCP 工具映射、协议处理与 HTTP/SSE 传输。

目录：

```
bin/cuc.js              命令入口
bin/cuc-server.js       HTTP 服务入口
src/cli.js              命令解析与输出编排
src/server.js           HTTP 转发与 API Key 鉴权
src/auth/cas.js         CAS 密码登录
src/auth/browser.js     浏览器发现、CDP 复用与无头/可见网页登录
src/auth/bridge.js      无头浏览器本地交互桥接服务（支持 Termux / 纯命令行）
src/auth/session.js     会话检查
src/timetable.js        课表客户端
src/bkjw.js             金智 jwapp 通用客户端（会话重建、应用角色）
src/academic.js         教务客户端（考试/成绩/学业完成/培养方案/学籍）
src/card.js             校园卡客户端
src/activity.js         活动平台客户端（CAS 票据换 JWT）
src/message.js          消息中心客户端（CAS 建立 i.cuc 会话）
src/visitor.js          访客门户客户端（复用 apps JWT）
src/lms.js              畅课客户端（courses.cuc.edu.cn）
src/library.js          图书馆客户端（ilib.cuc.edu.cn 公开只读接口）
src/library-opac.js     馆藏检索客户端（lib.cuc.edu.cn 汇文 OPAC）
src/opac-auth.js        馆藏检索 WAF Cookie 的无头刷新、验证与并发锁
src/inet.js             校园网自助平台只读客户端（inet.cuc.edu.cn）
src/inet-auth.js        校园网自助平台登录（网页登录与密码+图形验证码登录）
src/crypto.js           CAS / 校园卡 / 校园网加密
src/normalize/          按域归一化（课表/教务/校园卡/活动/消息/访客/图书馆）
src/http.js             带 Cookie 的 HTTP 客户端
src/cookies.js          CookieJar
src/store.js            本地会话与配置
mcp/bin/cuc-mcp.js      MCP 入口（stdio / HTTP 模式）
mcp/src/catalog.js      MCP 与 Skill 共用的工具、操作、参数定义
mcp/src/tools.js        MCP Schema、运行时校验与 HTTP 请求映射
skills/cuc-campus/      可分发 Skill 入口和按需加载的参考文档
src/commands/skill.js   本地查看和安装 Skill（不暴露到 HTTP）
scripts/sync-skill.js   从工具声明与请求映射生成各领域接口速查表
mcp/src/protocol.js     MCP JSON-RPC 协议处理
mcp/src/http.js         Streamable HTTP 与旧版 SSE 传输
mcp/src/client.js       MCP 调用 HTTP 服务的客户端
tests/                  node:test 单元测试
mcp/tests/              MCP 单元测试
```

MCP 服务只调用 `cuc-server`，不直接访问学校系统；它同样保持零第三方依赖，stdio、Streamable HTTP 与 SSE 都基于 Node 内置模块实现，因此没有 `node_modules` 或 MCP SDK 依赖。
