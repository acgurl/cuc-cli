# cuc-cli

中国传媒大学 i.cuc 融合门户的命令行客户端，覆盖课表与校园卡查询。统一认证入口为 `sso.cuc.edu.cn`（金智 CAS）。

- 零第三方依赖，要求 Node.js 22.4+
- 两种登录：终端密码登录、独立浏览器网页登录（支持扫码 / 短信 / 滑块验证）
- 只读：不包含挂失、解挂、改密、限额、充值等写操作
- 支持表格输出与 `--json`

## 安装

```bash
cd cuc_api
npm link
cuc --help
```

如果不想全局安装，也可以直接运行：

```bash
node bin/cuc.js --help
```

## 快速开始

```bash
# 密码登录（交互输入密码，不落盘）
cuc login

# 网页登录：打开独立 Edge 窗口，登录完成后自动抓取会话
cuc login --web

cuc status
cuc tt today
cuc tt week --week 7
cuc card balance
cuc card tx --from 2026-10-17 --to 2026-10-24 --size 10
```

## 命令

### 登录

| 命令 | 说明 |
| --- | --- |
| `cuc login` | 密码登录，默认使用当前配置的用户名 |
| `cuc login --web` | 打开独立浏览器窗口登录 |
| `cuc login --web --keep` | 登录成功后保留浏览器窗口 |
| `cuc login --user 学号` | 指定用户名 |
| `echo '密码' \| cuc login --password-stdin` | 非交互登录 |
| `cuc logout` | 清除本地保存的会话 |
| `cuc status [--json]` | 检查课表 / 校园卡站点会话是否有效 |

密码登录会：

1. 拉取 CAS 登录页，解析 `execution` 与 `pwdEncryptSalt`；
2. 按页面脚本的规则用 AES-128-CBC 加密密码；
3. 提交登录表单，跟随 CAS → `bkjw` 的票据跳转；
4. 再访问 `pcard` 的 CAS 入口，建立校园卡会话；
5. 把三个站点的 Cookie 保存到本地。

如果 CAS 要求滑块验证码或二次认证，终端无法完成，会提示改用 `cuc login --web`。

网页登录会：

1. 用独立 profile 启动 Edge（找不到时可设 `CUC_BROWSER` 指定 Chrome/Edge）；
2. 等待你在窗口里完成登录；
3. 检测到 CAS 登录 Cookie 后，自动打开课表与校园卡页面建立会话；
4. 抓取 Cookie 并关闭窗口（除非 `--keep`）。

专用 profile 位于 `~/.cuc-cli/browser-profile`，下次网页登录会复用它。

### 课表

| 命令 | 说明 |
| --- | --- |
| `cuc tt current` | 当前学期、当前教学周、学生信息 |
| `cuc tt today [--date 2026-10-24]` | 指定日期（默认今天）的课程 |
| `cuc tt week [--week N]` | 本周或指定周课程 |
| `cuc tt week --all` | 整学期课程 |
| `cuc tt terms` | 学期列表 |
| `cuc tt periods [--term CODE]` | 节次时间与作息配置 |
| `cuc tt adjust [--term CODE] [--week N]` | 调课 / 停课 / 补课 |
| `cuc tt unscheduled [--term CODE]` | 未排课课程 |

学期代码格式为 `YYYY-YYYY-1` 或 `YYYY-YYYY-2`。

### 校园卡

| 命令 | 说明 |
| --- | --- |
| `cuc card balance` | 余额、账户状态、有效期 |
| `cuc card bills [--months N] [--source auto\|bills\|tx]` | 近 N 个月账单，默认 6；`auto` 在上游全为 0 时按消费流水汇总 |

账单来源：

- `auto`（默认）：优先上游月度账单；如果全部为 0，则按同期消费流水汇总
- `bills`：只显示上游月度账单
- `tx`：直接按消费流水汇总，不含充值、补助、转账

部分预付费校园卡的上游月度账单会返回全 0；这种情况下 `auto` 会显示消费流水汇总，并在输出中标注来源。
| `cuc card tx [选项]` | 个人流水；默认自动翻页获取全部 |
| `cuc card dict [--names ...]` | 商户 / 站点 / 交易码字典 |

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

## JSON 输出

所有查询命令都支持 `--json`，输出归一化后的结构，适合脚本处理：

```bash
cuc tt today --json
cuc card balance --json
cuc status --json
```

进度信息写入 stderr，不会污染 stdout 的 JSON。

## 数据与安全

- 会话保存在 `~/.cuc-cli/session.json`，包含 `sso` / `bkjw` / `pcard` 的会话 Cookie，权限为 `0600`
- 密码只在内存中使用，不写入配置或日志；`CUC_PASSWORD` 仅用于非交互场景
- 配置保存在 `~/.cuc-cli/config.json`，只记录用户名等非敏感信息
- `openid`、`idserial`、卡号、账号等字段只在内存中使用，不落盘、不输出
- 所有接口均为只读查询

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
| `CUC_BROWSER` | Edge / Chrome 可执行文件路径 |

## 限制

- 依赖上游页面与接口结构；学校升级后可能需要调整解析规则
- 密码登录不支持滑块验证码、二次认证、设备绑定等交互步骤，这些情况请使用 `--web`
- 会话过期后需要重新登录；`cuc status` 可以先用只读请求确认状态
- 校园卡的 `openid`、`idserial` 和 RSA 公钥来自服务大厅页面解析，页面改版可能触发 `CONTEXT_MISSING`
- 流水交易类型优先从流水页下拉框解析，解析不到时使用内置回退值
- 校园卡账户接口偶发上游 500（`Illegal operation`），CLI 会自动重试并在必要时重建校园卡会话；持续失败时重新登录
- 网页登录使用独立浏览器 profile，不会读取你日常浏览器的 Cookie；`cuc logout` 也不会清除该 profile

## 开发

```bash
npm test
npm run hooks:install   # 首次克隆后执行一次，启用 pre-commit 跑测试
```

pre-commit 钩子位于 `.githooks/pre-commit`，暂存了 `.js` 或 `package.json` 变更时运行 `npm test`，测试不通过则中止提交。

测试覆盖 CAS 密码加密、校园卡 AES/RSA 加解密与响应解包、Cookie 作用域与持久化、HTTP 重定向与 Cookie 回放、页面字段解析、课表/校园卡归一化和 CLI 参数解析。

目录：

```
bin/cuc.js              命令入口
src/cli.js              命令解析与输出编排
src/auth/cas.js         CAS 密码登录
src/auth/browser.js     独立 Edge + CDP 网页登录
src/auth/session.js     会话检查
src/timetable.js        课表客户端
src/card.js             校园卡客户端
src/crypto.js           CAS / 校园卡加密
src/normalize.js        归一化
src/http.js             带 Cookie 的 HTTP 客户端
src/cookies.js          CookieJar
src/store.js            本地会话与配置
tests/                  node:test 单元测试
```
