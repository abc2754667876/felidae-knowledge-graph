# 猫科动物知识图谱 API 设计（草案）

## 1. 范围与状态

本文记录基于 `data-pipeline/exports/neo4j-preimport/formal/` 的拟新增 RESTful 查询接口，暂不涉及智能体功能、数据编辑或导入管理。**3.1 物种与分类、3.2 地区与分布、3.3 保护状态、证据和来源、3.4 图谱与统计的十四个接口已实现，侧边栏另新增四个高阶分类接口并扩展两类详情**，完整契约见 [api.md](api.md)；第 4 节受限接口仍为设计草案。运维接口 `GET /api/health` 和 `GET /api/ready` 继续保留。

正式图数据包含 46 个物种（45 个野生、1 个家养）、14 个属、2 个亚科、152 个国家、5 个大洲，以及分类、分布和证据链。数据库中另有 38 份 IUCN 评估、53 类栖息地、79 类威胁与 159,843 条 GBIF 观测，但这些数据当前具有公开展示限制。数量以导入包的 `database-import-verification.json` 为准，不写死在业务代码中。

## 2. 通用约定

- 公共业务接口前缀：`/api/v1`；线上基础地址：`https://felidae-api.zhuanzhugk.com`。
- 第一阶段全部使用 `GET`。路径中的 `{id}` 是图数据的字符串业务 ID，例如 `mdd:1005979`、`iso3166:CN`，不是 Neo4j 内部 ID。前端应对路径参数做 URL 编码。
- 单项成功响应采用 `{"data":{...}}`；列表采用 `{"data":{"items":[...],"page":{"number":1,"size":20,"total":46}}}`。列表参数为 `page`（从 1 开始）和 `pageSize`（默认 20、最大 100）。
- 错误响应采用 `{"error":{"code":"not_found","message":"..."}}`。参数错误返回 400，资源不存在返回 404，数据库不可用返回 503；内部错误不向客户端暴露 Cypher 或数据库凭据。
- `nameZh` 缺失时，展示名按 `nameZh → nameEn → scientificName` 回退；回退结果不写回 `nameZh`。中文名不能作为唯一键。
- 对外响应只使用经过筛选的字段和关系，不直接序列化 Neo4j 节点、`propertiesJson` 或原始记录快照。
- `GET /api/health` 与 `GET /api/ready` 是已实现的运维接口，继续保留现有响应格式，不套用业务接口的 `data` 包装。

## 3. 第一阶段：公开查询接口

### 3.1 物种与分类

| 方法与路径 | 作用 | 主要参数或返回值 |
| --- | --- | --- |
| `GET /api/v1/species` | 物种列表及检索 | `q` 搜索中英文名、学名、别名；`genusId`、`subfamilyId`、`regionId`、`reportedStatus`、`includeDomestic`、`page`、`pageSize`、`sort`。`includeDomestic` 默认 `false`。 |
| `GET /api/v1/species/{id}` | 物种详情 | 返回业务 ID、学名、中英文名、展示名、命名信息、家养/灭绝标记、分类路径等有来源且允许展示的字段。缺失字段返回 `null` 或省略，不补造事实。 |
| `GET /api/v1/taxonomy` | 猫科分类树 | 返回科、亚科、属、物种的层级；对应 `CHILD_OF`，固定当前发布的 `MDD-2.5` 分类投影。 |
| `GET /api/v1/taxa/{id}` | 高阶分类单元详情 | 查询科、亚科或属，以及父级和直接下级；物种详情使用 `/species/{id}`。 |

`sort` 仅接受后端允许的字段，例如 `scientificName`、`nameEn`；不得将客户端字符串拼接成 Cypher。`regionId` 筛选应明确分布限定：建议增加 `presence=reported|uncertain|all`，默认 `reported`，避免把不确定分布当作确定分布。

### 3.2 地区与分布

| 方法与路径 | 作用 | 主要参数或返回值 |
| --- | --- | --- |
| `GET /api/v1/regions` | 国家、大洲列表 | `kind=country|continent`、`q`、分页；地区具有稳定 ID 和中英文展示名。 |
| `GET /api/v1/regions/{id}` | 地区详情 | 返回 `kind`、名称、可用的 ISO 代码等。 |
| `GET /api/v1/regions/{id}/species` | 从地区反查物种 | 支持 `presence`、`includeDomestic` 和分页。 |
| `GET /api/v1/species/{id}/regions` | 查看物种报告分布 | 返回国家与大洲，逐项携带 `presenceQualifier`（`reported` 或 `uncertain`）及允许公开的证据引用。 |

`REPORTED_IN` 是来源报告的分布，不等同于某时某地的观测点或精确分布范围。当前包中有 819 条该关系，其中 68 条国家分布标记为 `uncertain`。国家分布地图需要另备边界数据；本图包没有可公开的范围面。

### 3.3 保护状态、证据和来源

| 方法与路径 | 作用 | 主要参数或返回值 |
| --- | --- | --- |
| `GET /api/v1/species/{id}/reported-status` | MDD 转引的状态快照 | 返回状态代码、原始值、来源版本和适用学名限定。字段明确命名为 `reportedStatus`，不可称作实时或最新 IUCN 正式评估。 |
| `GET /api/v1/species/{id}/evidence` | 物种的公开事实证据 | `predicate`、分页；按 `Statement → SourceRecord → DatasetRelease → Source` 追溯，只返回允许公开的字段。 |
| `GET /api/v1/sources` | 可公开的数据来源 | 名称、主页、引用方式等。 |
| `GET /api/v1/releases` | 可公开的数据发布版本 | 版本、许可、引用与获取时间；不返回受限发布的原始记录。 |

MDD 的 `reportedConservationStatus` 有 46 条声明，是二手快照；其中部分原值带旧学名限定。不能把它与图中的正式 `Assessment` 混成一个“当前保护等级”。证据接口必须检查来源发布、记录与目标实体的展示权限，不能通过声明关系绕过限制。

### 3.4 图谱与统计

| 方法与路径 | 作用 | 主要参数或返回值 |
| --- | --- | --- |
| `GET /api/v1/species/{id}/graph` | 供前端绘制以物种为中心的子图 | `include=taxonomy,regions`；返回 `nodes`、`edges`，分类路径最多延伸到科，地区只包含公开的 `REPORTED_IN` 关系。限制节点/边数量，不展开观测或受限评估。 |
| `GET /api/v1/stats` | 首页统计 | 物种、属、亚科等计数和可公开的分组统计；计数来自当前导入版本。 |

图谱响应建议采用以下形状。`source`、`target` 均指向 `nodes[].id`；关系保留来源中的方向与分布限定：

```json
{
  "data": {
    "centerId": "mdd:1005979",
    "nodes": [
      {"id": "mdd:1005979", "type": "Species", "label": "猎豹"},
      {"id": "mdd:2.5:genus:Acinonyx", "type": "Genus", "label": "猎豹属"}
    ],
    "edges": [
      {"source": "mdd:1005979", "target": "mdd:2.5:genus:Acinonyx", "type": "CHILD_OF"}
    ]
  }
}
```

示例只展示响应结构，不代表该物种的完整子图。图谱接口应有固定的关系类型白名单、最大节点数和查询超时，避免把整张图或大批观测记录一次返回给浏览器。

### 3.5 侧边栏接口（已实现）

新增 `GET /taxa/{id}/stats`、`/taxa/{id}/species`、`/taxa/{id}/regions`、`/taxa/{id}/evidence`（均加 `/api/v1` 前缀）。高阶详情增加 taxonomyPath 和下级 speciesCount；物种详情增加 aliases、taxonomyNotes、subspeciesRaw、typeLocalityPoint。仅使用获准公开声明，完整参数与字段见 api.md 第 15—18 节。成员默认包含家猫，分布汇总默认同时包含 reported 与 uncertain；可按参数筛选。

## 4. 暂不对公网开放的接口契约

以下路径可以预留设计，但**当前不应注册为公开业务接口**。只有确认许可、记录级展示条件及访问控制后才实现：

| 拟议路径 | 数据现状与开放条件 |
| --- | --- |
| `GET /api/v1/species/{id}/assessments`、`GET /api/v1/assessments/{id}` | 38 份正式全球 IUCN 评估均为 `rightsStatus=restricted`；评估日期与发布年份是不同字段。 |
| `GET /api/v1/species/{id}/habitats` | 53 类栖息地及 380 条 `OCCUPIES` 关系来自受限评估，关系还带适宜性、季节和评估 ID。 |
| `GET /api/v1/species/{id}/threats` | 79 类威胁及 612 条 `IDENTIFIES_THREAT` 关系来自受限评估；威胁范围与时序属于评估语境。 |
| `GET /api/v1/species/{id}/occurrences`、`GET /api/v1/occurrences/{id}` | 159,843 条观测全部为 `isPublic=false`、`rightsStatus=pending`；目前不可公开记录详情或坐标，也不能据此提供公开点地图。 |

正式包中尚无可展示的捕食关系、范围面、媒体节点或审核后的结构化亚种实体，因此本版不设计这些资源的公开接口。数据不存在或未入图不代表生物学上的否定结论。

## 5. 实现顺序与依据

建议依次实现：物种列表/详情与分类树 → 地区双向查询 → 状态快照与证据 → 图谱与统计。各接口共用展示权限规则；需要分页的查询在数据库端限制结果数量。

参考：项目根目录 `documents/猫科动物图数据模型.md`、`documents/Neo4j导入前数据包验收说明.md`，以及 `data-pipeline/exports/neo4j-preimport/formal/database-import-verification.json`、`nodes/` 和 `relationships/`。正式包含受限数据，不能因为文件或节点存在就直接对外输出。
