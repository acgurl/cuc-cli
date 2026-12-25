# 活动与访客

## 校园活动

`home` 是推荐概览，不代表全部。找可参加的活动用 `list`，如 `{"action":"list","time":"upcoming","search":"讲座"}`，可先用 `categories` 解析分类。根据列表 ID 用 `show` 核对场次、地点和报名截止时间；活动未开始不表示仍可报名。`calendar` 用月份 YYYY-MM 或起止日期 YYYY-MM-DD。与课表比对时按实际时间区间判断冲突。

个人报名用 `my`，区分已报、候补和完成；收藏 `favorites` 不代表已报名，票券 `tickets` 不代表已签到。不要展示票码或执行报名。

## 访客

`my` 查到访本人记录，可按状态、姓名关键词或日期筛选；`pending` 只查待处理，`show` 按列表 ID 查详情，`info` 用于访客系统个人信息。只报告必要的时间和状态，不复述访客证件号、电话，不进行审批或邀请。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_activity`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| list | `GET /activity/list` | `search:str`，`category:str`，`time:upcoming/ongoing/past`，`semester:current`，`page:int 1..`，`size:int 1..50`，`all:bool` |
| home | `GET /activity/home` | — |
| show | `GET /activity/show` | `id*:str` |
| categories | `GET /activity/categories` | — |
| my | `GET /activity/my` | `status:registered/waitlist/completed/all`，`page:int 1..`，`size:int 1..50` |
| favorites | `GET /activity/favorites` | — |
| tickets | `GET /activity/tickets` | — |
| calendar | `GET /activity/calendar` | `month:str`，`start:str`，`end:str` |

### `cuc_visitor`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| my | `GET /visitor/my` | `status:pending/approved/rejected/cancelled/entered/left/expired/all`，`keyword:str`，`from:str`，`to:str`，`page:int 1..`，`size:int 1..100`，`all:bool` |
| pending | `GET /visitor/pending` | — |
| show | `GET /visitor/show` | `id*:str` |
| info | `GET /visitor/info` | — |
