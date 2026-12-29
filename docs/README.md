# cuc-cli 接口文档总览

`cuc-cli` 为中国传媒大学（CUC）校园信息系统提供统一的只读业务查询。面向智能体的 [cuc-campus Skill](../skills/cuc-campus/SKILL.md) 负责选择工具、组合查询和解释结果，复用以下接口与数据模型，不直接访问学校系统：

1. **CLI 命令行**：`cuc <命令> [子命令] [选项]`，支持终端表格与 `--json` 结构化输出。
2. **只读 HTTP 网关**（`cuc-server`）：将本地已登录会话包装为 `GET /<命令>/<子命令>?<选项>=<值>` 接口，固定返回脱敏后的 JSON。
3. **MCP 服务**（`cuc-mcp`）：基于 `cuc-server` 封装 **22 个 MCP 工具**（含认证工具 `cuc_auth`、配置管理工具 `cuc_profile`、19 个业务只读工具与 1 个通用 `cuc_request`），支持 stdio、Streamable HTTP 与旧版 SSE。
4. **归一化 JSON 模型**：将金智教务、TronClass 畅课、超星图书馆、汇文 OPAC、深澜校园网、网易企业邮、融合门户等异构上游统一为稳定字段结构。

> [!IMPORTANT]
> 所有业务查询接口均保持**只读**，不提供报名、审核、挂失、改密、充值、删除、标记已读等任何写操作。

## 文档导航

### 基础与协议规范

| 文档 | 内容说明 |
| --- | --- |
| [通用约定与安全模型](overview.md) | 会话文件、通用 CLI 选项、环境变量、错误码与退出码、隐私脱敏规则、分页与日期格式 |
| [只读 HTTP 接口规范](http-api.md) | `cuc-server` 启动、鉴权、路径/参数映射规则、禁用列表、状态码与完整路由表 |
| [MCP 工具与传输协议](mcp-api.md) | `cuc mcp` 一键托管、stdio / Streamable HTTP / SSE 端点，单用户 22 个、多租户 19 个工具 |
| [Agent Skill 安装](../README.md#agent-skill) / [后端选择](../skills/cuc-campus/references/backends.md) | `cuc skill path`、`cuc skill install`，以及 CLI / HTTP / MCP 三种调用约定 |
| [上游原始接口参考](upstream-api.md) | 本项目对接的中国传媒大学各上游系统原始 HTTP / RPC / HTML 接口、认证加密协议与字段规范 |

### 业务域接口参考

| 文档 | 覆盖命令与模块 | 上游系统 |
| --- | --- | --- |
| [认证与状态](api/auth-status.md) | `login`、`logout`、`status`、`qrcode`（校园身份二维码） | `sso.cuc.edu.cn` 及各业务站点 |
| [课表与教务](api/academic-timetable.md) | `tt`（课表）、`jw`（考试/成绩/学业/培养方案/学籍） | `bkjw.cuc.edu.cn` |
| [畅课平台](api/lms.md) | `lms`（课程/待办/公告/成绩/考试/详情/公开课） | `courses.cuc.edu.cn` |
| [图书馆](api/library.md) | `lib`（馆情/数据库/新闻、`book` 馆藏、`seats` 座位、`spaces` 空间） | `ilib.cuc.edu.cn` / `lib.cuc.edu.cn` / `wxlib.cuc.edu.cn` / `rc.cuc.edu.cn` |
| [校园生活与基础服务](api/campus-life.md) | `card`（校园卡）、`room`（空闲教室）、`net`（校园网）、`mail`（校内邮箱） | `pcard.cuc.edu.cn` / `workflow.cuc.edu.cn` / `inet.cuc.edu.cn` / `mail.cuc.edu.cn` |
| [融合门户与校内应用](api/portal-services.md) | `portal`（门户）、`notice`（公告）、`msg`（消息）、`activity`（活动）、`visitor`（访客） | `i.cuc.edu.cn` / `apps.cuc.edu.cn` |

## 全站接口全景速查

| 业务域 | CLI 主命令（别名） | HTTP 根路径 | MCP 工具名 | 认证要求 |
| --- | --- | --- | --- | --- |
| 会话状态 | `cuc status` | `GET /status` | `cuc_status` | 无（未登录返回 `loggedIn: false`） |
| 校园身份二维码 | `cuc qrcode`（`qr`、`idcode`） | `GET /qrcode/*` | `cuc_qrcode` | 统一认证（`session.json`） |
| 认证管理 | `cuc login` / `cuc logout` | *不开放* | *不开放* | 本机交互执行 |
| 课表查询 | `cuc tt`（`timetable`） | `GET /tt/*` | `cuc_timetable` | 统一认证（`session.json`） |
| 本科教务 | `cuc jw` | `GET /jw/*` | `cuc_jw` | 统一认证（`session.json`） |
| 畅课平台 | `cuc lms` | `GET /lms/*` | `cuc_lms` | 统一认证（`lms public` 未登录可用热门/最新） |
| 图书馆门户 | `cuc lib status\|db\|news` | `GET /lib/*` | `cuc_library` | 公开接口，无需登录 |
| 馆藏与借阅 | `cuc lib book` | `GET /lib/book/*` | `cuc_library_book` | 独立 WAF Cookie（`opac.json`）；`my`、`history` 另需统一认证 |
| 座位预约 | `cuc lib seats`（`seat`） | `GET /lib/seats*` | `cuc_library_seat` | 统一认证（`session.json` + 换票令牌） |
| 空间预约 | `cuc lib spaces`（`space`） | `GET /lib/spaces*` | `cuc_library_space` | 统一认证（`session.json` + 换票令牌） |
| 校园卡 | `cuc card` | `GET /card/*` | `cuc_card` | 统一认证（`session.json`） |
| 空闲教室 | `cuc room`（`classroom`） | `GET /room/*` | `cuc_room` | 统一认证（`session.json`） |
| 实验室开放预约 | `cuc lab` | `GET /lab/*` | `cuc_lab` | 列表公开；日历/时段统一认证，需 Chromium |
| 校园网 | `cuc net`（`inet`、`network`） | `GET /net/*` | `cuc_net` | 独立登录（`inet.json`） |
| 校内邮箱 | `cuc mail`（`email`） | `GET /mail/*` | `cuc_mail` | 独立会话（`mail.json`，可经统一认证续期） |
| 信息门户 | `cuc portal` | `GET /portal/*` | `cuc_portal` | 统一认证（`session.json`） |
| 校园公告 | `cuc notice`（`notices`） | `GET /notice/*` | `cuc_notice` | 统一认证（`session.json`） |
| 消息中心 | `cuc msg`（`message`、`inbox`） | `GET /msg/*` | `cuc_message` | 统一认证（`session.json`） |
| 活动平台 | `cuc activity`（`act`） | `GET /activity/*` | `cuc_activity` | 统一认证（`session.json` + JWT） |
| 访客门户 | `cuc visitor`（`visit`） | `GET /visitor/*` | `cuc_visitor` | 统一认证（`session.json` + JWT） |
| MCP 托管 | `cuc mcp` | *不开放* | `cuc_request`（通用转发） | 本机执行 |
