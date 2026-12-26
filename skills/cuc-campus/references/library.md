# 图书馆

1. **到馆与数据库**：图书馆 `status` 是在馆情况，不是登录状态。`news` 查资讯；`db` 按类型或关键词找数据库，查看详情再传 `id`。这些查询不要求先登录统一认证。
2. **找书**：馆藏 OPAC 独立于主会话。用 `cuc_library_book`，例如 `{"action":"search","keyword":"高等数学","field":"title"}`。多版本按作者、版次、ISBN 消歧，再用书目 ID 调 `show`。分别列馆藏地点、索书号和可借状态，馆藏不等于在架。自动认证失败时按认证文档处理。
3. **自习座位**：需统一认证，`cuc_library_seat` 的 `list` 按日期和楼层查区域余量，`my` 查个人记录或违约情况。区域有余量不等于某个具体座位空闲。
4. **研讨间等空间**：需统一认证，`cuc_library_space` 的 `list` 传 `date`、`venue`、`type` 或 `room`，`free:true` 筛有可预约时段的空间。核对实际时段是否覆盖用户需要；`my` 查记录。只查不预约。
5. **我的借阅**：`cuc_library_book` 的 `my` 查在借和应还日期，`history` 查历史，均需统一认证和 OPAC 验证。按 `page` 翻页，`size` 最大 20。以 `overdue` 判断逾期，不要把书目年度借阅趋势当作个人记录。

<!-- generated: npm run skill:sync -->

## 接口速查

### `cuc_library`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| status | `GET /lib/status` | — |
| db | `GET /lib/db` | `id:str`，`type:all/chinese/foreign/trial`，`search:str`，`page:int 1..`，`size:int 1..100` |
| news | `GET /lib/news` | `page:int 1..`，`size:int 1..100` |

### `cuc_library_book`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| search | `GET /lib/book/search` | `keyword*:str`，`field:all/title/author/publisher/isbn/subject/classno/summary/pubdate/title-exact`，`page:int 1..`，`size:int 1..100` |
| show | `GET /lib/book/show` | `id*:str` |
| my | `GET /lib/book/my` | `page:int 1..`，`size:int 1..20` |
| history | `GET /lib/book/history` | `page:int 1..`，`size:int 1..20` |

### `cuc_library_seat`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| list | `GET /lib/seats/list` | `date:str`，`floor:str` |
| layout | `GET /lib/seats/layout` | `id*:str` |
| my | `GET /lib/seats/my` | `type:all/current/history/breach`，`page:int 1..`，`size:int 1..100` |

### `cuc_library_space`

| action | HTTP | 参数（* 必填） |
| --- | --- | --- |
| list | `GET /lib/spaces/list` | `date:str`，`venue:str`，`type:str`，`room:str`，`free:bool` |
| my | `GET /lib/spaces/my` | `type:all/reservations/breach/black`，`page:int 1..`，`size:int 1..100` |
