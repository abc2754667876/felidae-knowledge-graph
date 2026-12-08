# 物种与分类 API

本文对应 `api-design.md` 的 3.1，四个接口均已实现。基础地址：`https://felidae-api.zhuanzhugk.com`；本地默认为 `http://localhost:8080`。模式为 REST / HTTP GET，响应类型为 `application/json; charset=utf-8`，无需认证。

所有查询使用当前发布的 `MDD-2.5` 猫科分类投影及获准公开的声明。ID 是字符串业务 ID，不是 Neo4j 内部 ID；路径参数应 URL 编码（例如 `mdd%3A1005979`）。响应字段采用白名单，不返回原始记录、受限评估、观测点或数据库内部属性。

名称回退规则：`displayName` 依次使用非空 `nameZh`、`nameEn`、`scientificName`；不把回退值写入 `nameZh`。可选事实缺失或未获准公开时返回 `null`，集合为空时返回 `[]`。分类树和高阶分类详情包含家猫；只有物种列表默认排除家养物种。所有列表/下级按学名、业务 ID 升序稳定排序，列表可改按英文名排序（缺失英文名排在最后）。

## 1. API 名称：物种列表及检索

简要说明：检索公开物种，支持分类、地区、MDD 转引状态筛选及数据库端分页。多个条件取交集。

- 模式：REST / HTTP GET（只读）
- Path：`/api/v1/species`

### 请求体结构表格

GET 无请求体，以下为 URL 查询参数，不发送 JSON 请求体。

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `q` | string | 否 | 空 | 中英文名、学名、别名的大小写不敏感子串搜索，去除首尾空白，最长 200 字符 |
| `genusId` | string | 否 | 空 | 属业务 ID，精确匹配祖先 |
| `subfamilyId` | string | 否 | 空 | 亚科业务 ID，精确匹配祖先 |
| `regionId` | string | 否 | 空 | 国家或大洲业务 ID，匹配直接 `REPORTED_IN` 关系 |
| `presence` | string | 否 | reported | reported / uncertain / all；仅影响 regionId 的分布筛选，无 regionId 时不产生筛选效果 |
| `reportedStatus` | string | 否 | 空 | EX / EW / CR / EN / VU / NT / LC / DD / NE；匹配 MDD 状态原值的首段代码，例如 NT 也匹配 NT (as Leopardus colocolo)；不代表最新正式评估 |
| `includeDomestic` | boolean | 否 | false | 仅接受 true / false；false 仅纳入有公开声明且 isDomestic=false 的物种 |
| `page` | integer | 否 | 1 | 十进制正整数，从 1 开始，最大 2147483647 |
| `pageSize` | integer | 否 | 20 | 十进制正整数，最大 100 |
| `sort` | string | 否 | scientificName | 仅 scientificName / nameEn，升序；同名以 ID 排序 |

ID 筛选参数最长 200 字符，不能显式传空字符串。不存在的筛选 ID 返回空列表。参数名区分大小写，未知参数、重复参数及显式空值（q 除外）返回 400。

### 请求体示例

无请求体。完整请求示例：

```http
GET /api/v1/species?q=cheetah&includeDomestic=false&page=1&pageSize=20&sort=scientificName HTTP/1.1
```

### 响应体结构表格

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data` | object | 成功数据 |
| `data.items` | array<object> | 本页物种 |
| `data.page` | object | 分页信息 |
| `data.page.number` | integer | 请求的页码 |
| `data.page.size` | integer | 请求的每页大小 |
| `data.page.total` | integer | 筛选后总数，不是本页数量 |
| `data.items[].id` | string | 业务 ID |
| `data.items[].rank` | string | family / subfamily / genus / species |
| `data.items[].scientificName` | string | 学名 |
| `data.items[].nameZh` | string | null | 中文名 |
| `data.items[].nameEn` | string | null | 英文名 |
| `data.items[].displayName` | string | 按规则回退的展示名 |
| `data.items[].isDomestic` | boolean | null | 是否家养；缺失不推定为野生 |
| `data.items[].isExtinct` | boolean | null | 是否灭绝 |

### 响应体示例

```json
{
  "data": {
    "items": [
      {
        "id": "mdd:1005979",
        "rank": "species",
        "scientificName": "Acinonyx jubatus",
        "nameZh": "猎豹",
        "nameEn": "Cheetah",
        "displayName": "猎豹",
        "isDomestic": false,
        "isExtinct": false
      }
    ],
    "page": {
      "number": 1,
      "size": 20,
      "total": 1
    }
  }
}
```

### 状态码

| HTTP | error.code | 说明 |
| --- | --- | --- |
| 200 | — | 查询成功（列表无匹配项仍为 200） |
| 400 | invalid_parameter | 参数非法、未知参数或同一参数重复传入 |
| 503 | database_unavailable | 数据库不可用或查询超时 |
| 500 | internal_error | 内部错误 |

错误响应示例：

```json
{"error":{"code":"invalid_parameter","message":"Invalid pageSize"}}
```

错误体结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `error` | object | 错误对象 |
| `error.code` | string | 稳定的机器可读错误码 |
| `error.message` | string | 错误描述，不含数据库凭据或 Cypher |

## 2. API 名称：物种详情

简要说明：按业务 ID 查询公开物种的名称、命名信息、家养/灭绝标记和分类路径。

- 模式：REST / HTTP GET（只读）
- Path：`/api/v1/species/{id}`

### 请求体结构表格

GET 无请求体，不接受查询参数。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | path | string | 是 | 物种业务 ID，最长 200 字符，例如 mdd:1005979；不能用中文名 |

### 请求体示例

无请求体。

```http
GET /api/v1/species/mdd%3A1005979 HTTP/1.1
```

### 响应体结构表格

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data` | object | 物种详情 |
| `data.id` | string | 业务 ID |
| `data.rank` | string | family / subfamily / genus / species |
| `data.scientificName` | string | 学名 |
| `data.nameZh` | string | null | 中文名 |
| `data.nameEn` | string | null | 英文名 |
| `data.displayName` | string | 按规则回退的展示名 |
| `data.isDomestic` | boolean | null | 是否家养；缺失不推定为野生 |
| `data.isExtinct` | boolean | null | 是否灭绝 |
| `data.taxonomyVersion` | string | 固定 MDD-2.5 |
| `data.authority` | string | null | 命名人，保留来源文字 |
| `data.authorityYear` | string | null | 命名年份原文，不强制转整数 |
| `data.typeLocality` | string | null | 模式产地原文 |
| `data.taxonomyFlagged` | boolean | null | 来源的分类争议标记 |
| `data.taxonomyPath` | array<object> | 科到直接父级的有序路径，不含物种自身 |
| `data.taxonomyPath[].id` | string | 业务 ID |
| `data.taxonomyPath[].rank` | string | family / subfamily / genus / species |
| `data.taxonomyPath[].scientificName` | string | 学名 |
| `data.taxonomyPath[].nameZh` | string | null | 中文名 |
| `data.taxonomyPath[].nameEn` | string | null | 英文名 |
| `data.taxonomyPath[].displayName` | string | 按规则回退的展示名 |

### 响应体示例

```json
{
  "data": {
    "id": "mdd:1005979",
    "rank": "species",
    "scientificName": "Acinonyx jubatus",
    "nameZh": "猎豹",
    "nameEn": "Cheetah",
    "displayName": "猎豹",
    "isDomestic": false,
    "isExtinct": false,
    "taxonomyVersion": "MDD-2.5",
    "authority": "von Schreber",
    "authorityYear": "1775",
    "typeLocality": "Western Cape Province, South Africa.",
    "taxonomyFlagged": false,
    "taxonomyPath": [
      {
        "id": "mdd:2.5:family:Felidae",
        "rank": "family",
        "scientificName": "Felidae",
        "nameZh": "猫科",
        "nameEn": null,
        "displayName": "猫科"
      },
      {
        "id": "mdd:2.5:subfamily:Felinae",
        "rank": "subfamily",
        "scientificName": "Felinae",
        "nameZh": "猫亚科",
        "nameEn": null,
        "displayName": "猫亚科"
      },
      {
        "id": "mdd:2.5:genus:Acinonyx",
        "rank": "genus",
        "scientificName": "Acinonyx",
        "nameZh": "猎豹属",
        "nameEn": null,
        "displayName": "猎豹属"
      }
    ]
  }
}
```

### 状态码

| HTTP | error.code | 说明 |
| --- | --- | --- |
| 200 | — | 查询成功（列表无匹配项仍为 200） |
| 400 | invalid_parameter | 参数非法、未知参数或同一参数重复传入 |
| 404 | not_found | 物种不存在、不属于当前公开猫科投影或 ID 是高阶分类单元 |
| 503 | database_unavailable | 数据库不可用或查询超时 |
| 500 | internal_error | 内部错误 |

错误响应示例：

```json
{"error":{"code":"invalid_parameter","message":"Invalid pageSize"}}
```

错误体结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `error` | object | 错误对象 |
| `error.code` | string | 稳定的机器可读错误码 |
| `error.message` | string | 错误描述，不含数据库凭据或 Cypher |

## 3. API 名称：猫科分类树

简要说明：返回 MDD-2.5 猫科分类层级，沿公开 CHILD_OF 关系构建，包含科、亚科、属与物种。无分页，不接受筛选参数；未提供的分类层级不造占位节点。

- 模式：REST / HTTP GET（只读）
- Path：`/api/v1/taxonomy`

### 请求体结构表格

| 项目 | 类型 | 说明 |
| --- | --- | --- |
| 请求体 | 无 | GET 不发送请求体 |
| 查询参数 | 无 | 未知参数返回 400 |

### 请求体示例

```http
GET /api/v1/taxonomy HTTP/1.1
```

### 响应体结构表格

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data` | object | 分类树数据 |
| `data.taxonomyVersion` | string | 固定 MDD-2.5 |
| `data.items` | array<object> | 根节点数组；无公开投影时为空 |
| `data.items[].children` | array<object> | 递归下级，叶节点为 []；各层同样包含下面的节点字段 |
| `节点.id` | string | 业务 ID |
| `节点.rank` | string | family / subfamily / genus / species |
| `节点.scientificName` | string | 学名 |
| `节点.nameZh` | string | null | 中文名 |
| `节点.nameEn` | string | null | 英文名 |
| `节点.displayName` | string | 按规则回退的展示名 |

### 响应体示例

以下仅为结构节选，实际返回完整公开分类树，不固定计数。

```json
{
  "data": {
    "taxonomyVersion": "MDD-2.5",
    "items": [
      {
        "id": "mdd:2.5:family:Felidae",
        "rank": "family",
        "scientificName": "Felidae",
        "nameZh": "猫科",
        "nameEn": null,
        "displayName": "猫科",
        "children": [
          {
            "id": "mdd:2.5:subfamily:Felinae",
            "rank": "subfamily",
            "scientificName": "Felinae",
            "nameZh": "猫亚科",
            "nameEn": null,
            "displayName": "猫亚科",
            "children": [
              {
                "id": "mdd:2.5:genus:Acinonyx",
                "rank": "genus",
                "scientificName": "Acinonyx",
                "nameZh": "猎豹属",
                "nameEn": null,
                "displayName": "猎豹属",
                "children": [
                  {
                    "id": "mdd:1005979",
                    "rank": "species",
                    "scientificName": "Acinonyx jubatus",
                    "nameZh": "猎豹",
                    "nameEn": "Cheetah",
                    "displayName": "猎豹",
                    "children": []
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  }
}
```

### 状态码

| HTTP | error.code | 说明 |
| --- | --- | --- |
| 200 | — | 查询成功（列表无匹配项仍为 200） |
| 400 | invalid_parameter | 参数非法、未知参数或同一参数重复传入 |
| 503 | database_unavailable | 数据库不可用或查询超时 |
| 500 | internal_error | 内部错误 |

错误响应示例：

```json
{"error":{"code":"invalid_parameter","message":"Invalid pageSize"}}
```

错误体结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `error` | object | 错误对象 |
| `error.code` | string | 稳定的机器可读错误码 |
| `error.message` | string | 错误描述，不含数据库凭据或 Cypher |

## 4. API 名称：高阶分类单元详情

简要说明：查询科、亚科或属，以及公开的直接父级与直接下级；物种应使用物种详情接口。根节点的 parent 为 null。

- 模式：REST / HTTP GET（只读）
- Path：`/api/v1/taxa/{id}`

### 请求体结构表格

GET 无请求体，不接受查询参数。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | path | string | 是 | 科、亚科或属的业务 ID，最长 200 字符 |

### 请求体示例

无请求体。

```http
GET /api/v1/taxa/mdd%3A2.5%3Agenus%3AAcinonyx HTTP/1.1
```

### 响应体结构表格

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data` | object | 高阶分类详情 |
| `data.id` | string | 业务 ID |
| `data.rank` | string | family / subfamily / genus / species |
| `data.scientificName` | string | 学名 |
| `data.nameZh` | string | null | 中文名 |
| `data.nameEn` | string | null | 英文名 |
| `data.displayName` | string | 按规则回退的展示名 |
| `data.taxonomyVersion` | string | 固定 MDD-2.5 |
| `data.parent` | object | null | 直接父级，字段同下表 |
| `data.children` | array<object> | 直接下级，不递归，字段同下表 |
| `parent / children[].id` | string | 业务 ID |
| `parent / children[].rank` | string | family / subfamily / genus / species |
| `parent / children[].scientificName` | string | 学名 |
| `parent / children[].nameZh` | string | null | 中文名 |
| `parent / children[].nameEn` | string | null | 英文名 |
| `parent / children[].displayName` | string | 按规则回退的展示名 |

### 响应体示例

```json
{
  "data": {
    "id": "mdd:2.5:genus:Acinonyx",
    "rank": "genus",
    "scientificName": "Acinonyx",
    "nameZh": "猎豹属",
    "nameEn": null,
    "displayName": "猎豹属",
    "taxonomyVersion": "MDD-2.5",
    "parent": {
      "id": "mdd:2.5:subfamily:Felinae",
      "rank": "subfamily",
      "scientificName": "Felinae",
      "nameZh": "猫亚科",
      "nameEn": null,
      "displayName": "猫亚科"
    },
    "children": [
      {
        "id": "mdd:1005979",
        "rank": "species",
        "scientificName": "Acinonyx jubatus",
        "nameZh": "猎豹",
        "nameEn": "Cheetah",
        "displayName": "猎豹"
      }
    ]
  }
}
```

### 状态码

| HTTP | error.code | 说明 |
| --- | --- | --- |
| 200 | — | 查询成功（列表无匹配项仍为 200） |
| 400 | invalid_parameter | 参数非法、未知参数或同一参数重复传入 |
| 404 | not_found | 分类单元不存在、不属于当前公开猫科投影，或 ID 是物种 |
| 503 | database_unavailable | 数据库不可用或查询超时 |
| 500 | internal_error | 内部错误 |

错误响应示例：

```json
{"error":{"code":"invalid_parameter","message":"Invalid pageSize"}}
```

错误体结构：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `error` | object | 错误对象 |
| `error.code` | string | 稳定的机器可读错误码 |
| `error.message` | string | 错误描述，不含数据库凭据或 Cypher |

## 查询边界

业务查询最长 5 秒。列表在数据库端计数、排序及分页；分类树深度限定为当前科到物种最多三条 CHILD_OF 边。各路径节点及关系均限定为 MDD-2.5，并通过获准发布与记录、已选定且已接受的声明检查公开权限。地区筛选同样检查分布声明及目标地区的公开名称。请求不接受自定义 Cypher 或任意排序字段。

状态码仅描述上述 GET 路由；不存在的 API 路径为 404，以上四个路径对不支持的 HTTP 方法返回 405、`error.code=method_not_allowed` 和 `Allow: GET, HEAD`。不要给 GET 请求附带请求体。
