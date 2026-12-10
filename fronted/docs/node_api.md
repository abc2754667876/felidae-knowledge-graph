前端接入侧边栏时，**科、亚科、属共用一套接口，种使用物种接口**。建议将首屏资料与展开后加载的内容分开。

**1．点击科节点**

例如猫科，`id = mdd:2.5:family:Felidae`：

| 加载时机 | API | 用途 |
|---|---|---|
| 点击时 | `GET /api/v1/taxa/{id}` | 名称、分类版本、下属亚科及其物种数量 |
| 点击时 | `GET /api/v1/taxa/{id}/stats` | 亚科／属／种数量、野生与家养数量、转引保护状态统计 |
| 展开物种名录时 | `GET /api/v1/taxa/{id}/species?include=reportedStatus,regionsSummary` | 分页物种卡片，附状态和分布摘要 |
| 展开分布时 | `GET /api/v1/taxa/{id}/regions` | 国家、大洲及各地区涉及的物种数 |
| 查看来源时 | `GET /api/v1/taxa/{id}/evidence` | 当前科节点自身的事实证据 |

**首屏建议调用 2 个接口。**

**2．点击亚科节点**

例如猫亚科，`id = mdd:2.5:subfamily:Felinae`：

| 加载时机 | API | 用途 |
|---|---|---|
| 点击时 | `GET /api/v1/taxa/{id}` | 名称、所属科、分类路径、下属属及其物种数量 |
| 点击时 | `GET /api/v1/taxa/{id}/stats` | 属数、物种数、野生与家养数量、转引保护状态统计 |
| 展开物种名录时 | `GET /api/v1/taxa/{id}/species?include=reportedStatus,regionsSummary` | 该亚科的分页物种列表，可按返回的属信息分组 |
| 展开分布时 | `GET /api/v1/taxa/{id}/regions` | 该亚科成员的分布汇总 |
| 查看来源时 | `GET /api/v1/taxa/{id}/evidence` | 当前亚科节点自身的事实证据 |

**首屏建议调用 2 个接口。**

**3．点击属节点**

例如猎豹属，`id = mdd:2.5:genus:Acinonyx`：

| 加载时机 | API | 用途 |
|---|---|---|
| 点击时 | `GET /api/v1/taxa/{id}` | 名称、所属科与亚科、分类路径、成员名称 |
| 点击时 | `GET /api/v1/taxa/{id}/stats` | 物种数量、野生与家养数量、转引保护状态统计 |
| 点击时 | `GET /api/v1/taxa/{id}/species?include=reportedStatus,regionsSummary` | 完整成员卡片所需的名称、分类标记、状态和分布摘要 |
| 展开分布时 | `GET /api/v1/taxa/{id}/regions` | 本属成员的分布汇总 |
| 查看来源时 | `GET /api/v1/taxa/{id}/evidence` | 当前属节点自身的事实证据 |

**首屏建议调用 3 个接口**，因为成员列表是属节点的核心内容。

**4．点击种节点**

例如猎豹，`id = mdd:1005979`：

| 加载时机 | API | 用途 |
|---|---|---|
| 点击时 | `GET /api/v1/species/{id}` | 名称、别名、分类路径、命名信息、模式产地、分类备注、亚种原文等 |
| 点击时 | `GET /api/v1/species/{id}/regions` | 报告分布及确定／不确定限定 |
| 点击时 | `GET /api/v1/species/{id}/reported-status` | MDD 转引保护状态、旧学名限定、来源快照 |
| 查看来源时 | `GET /api/v1/species/{id}/evidence` | 字段级事实证据；可用 `predicate` 筛选 |

**首屏建议调用 3 个接口。** 图片列表直接复用前端现有配置；需要代理加载图片时使用已有 `/api/v1/images/{folder}/{filename}`。

接入时还有几点：

- 同一节点的首屏请求可以**并行发送**。
- 路径中的 ID 使用 `encodeURIComponent(id)`。
- 列表接口按 `page`、`pageSize` 分页，读取 `page.total`，不要只取第一页就当作完整列表。
- 高阶接口默认包含家猫；高阶分布默认包含确定与不确定分布。各模块应统一 `includeDomestic` 参数。
- `/taxonomy`、`/sources`、`/releases` 可以全局缓存，无需每次点击节点重新请求。