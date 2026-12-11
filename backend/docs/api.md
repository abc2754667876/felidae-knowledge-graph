# 猫科动物知识图谱 API

本文对应 `api-design.md` 的 3.1 至 3.4，十八个业务接口均已实现（含侧边栏扩展）。基础地址：`https://felidae-api.zhuanzhugk.com`；本地默认为 `http://localhost:8080`。模式为 REST / HTTP GET，响应类型为 `application/json; charset=utf-8`，无需认证。

所有查询使用当前发布的 `MDD-2.5` 猫科分类投影及获准公开的声明。ID 是字符串业务 ID，不是 Neo4j 内部 ID；路径参数应 URL 编码（例如 `mdd%3A1005979`）。响应字段采用白名单，不返回原始记录、受限评估、观测点或数据库内部属性。

名称回退规则：`displayName` 依次使用非空 `nameZh`、`nameEn`、`scientificName`；不把回退值写入 `nameZh`。可选事实缺失或未获准公开时返回 `null`，集合为空时返回 `[]`。分类树和高阶分类详情包含家猫；只有物种列表默认排除家养物种。物种列表/分类下级按学名、业务 ID 升序稳定排序，物种列表可改按英文名排序（缺失英文名排在最后）。地区按英文名、业务 ID 升序排序，缺失英文名排在最后；同一地区的分布再按 presenceQualifier 排序。地区 displayName 依次使用 nameZh、nameEn、id。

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
| `data.aliases` | array<string> | 获准公开的别名／其他俗名，排序去重；无值为 []，不等同于学名同义词 |
| `data.taxonomyNotes` | string 或 null | 来源分类备注原文 |
| `data.subspeciesRaw` | string 或 null | 来源亚种原文，未经结构化名录验证，不据此计算有效亚种数 |
| `data.typeLocalityPoint` | object 或 null | 模式产地坐标：longitude、latitude；与一般分布、观测点分开 |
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
| `data.children[].speciesCount` | integer | 此下级包含的公开物种数，包含家猫；下级为物种时为 1 |
| `data.taxonomyPath` | array<object> | 科到直接父级的路径，不含自身；科为 []，元素为分类对象 |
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

## 5. API 名称：地区列表

简要说明：检索公开国家与大洲。模式：REST / HTTP GET；Path：`/api/v1/regions`。无请求体。

### 请求参数

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `kind` | string | 否 | 不限 | 仅 country / continent |
| `q` | string | 否 | 空 | 中文名、英文名、ISO 二位代码的大小写不敏感子串搜索，去除首尾空白，最长 200 字符 |
| `page` | integer | 否 | 1 | 十进制正整数，最大 2147483647 |
| `pageSize` | integer | 否 | 20 | 十进制正整数，最大 100 |

未知或重复参数、显式空值（q 除外）返回 400；其他三个新增接口同样遵守此规则。

### 请求示例

```http
GET /api/v1/regions?kind=country&q=China&page=1&pageSize=20 HTTP/1.1
```

### 响应字段与示例

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.items` | array<object> | 本页地区，空列表为 [] |
| `data.page.number / size / total` | integer | 页码、每页大小、筛选后的总数 |
| `data.items[].id` | string | 稳定业务 ID，如 iso3166:CN、continent:Asia、cldr:XK |
| `data.items[].kind` | string | country / continent |
| `data.items[].nameZh` | string 或 null | 获准公开的中文名称 |
| `data.items[].nameEn` | string 或 null | 获准公开的英文名称 |
| `data.items[].displayName` | string | 按 nameZh → nameEn → id 回退 |
| `data.items[].iso2` | string 或 null | 可用的 ISO 3166-1 二位代码；非 ISO 地区和大洲不补造代码 |
| `data.items[].codeSystem` | string 或 null | 来源使用的代码体系；未提供时为 null |

```json
{"data":{"items":[{"id":"iso3166:CN","kind":"country","nameZh":"中国","nameEn":"China","displayName":"中国","iso2":"CN","codeSystem":"ISO_3166_1_ALPHA2"}],"page":{"number":1,"size":20,"total":1}}}
```

codeSystem 保留来源值；以上仅为响应结构示例。

状态码：200（无匹配仍成功）、400 invalid_parameter、503 database_unavailable、500 internal_error。错误体沿用前述统一结构。

## 6. API 名称：地区详情

简要说明：按稳定业务 ID 查询地区。模式：REST / HTTP GET；Path：`/api/v1/regions/{id}`。无请求体，不接受查询参数。

| 参数 | 位置 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | path | string | 是 | 国家或大洲业务 ID，最长 200 字符，不能空白或包含斜杠；路径参数应 URL 编码 |

```http
GET /api/v1/regions/iso3166%3ACN HTTP/1.1
```

`data` 直接为地区对象，字段同地区列表中的单项：

```json
{"data":{"id":"iso3166:CN","kind":"country","nameZh":"中国","nameEn":"China","displayName":"中国","iso2":"CN","codeSystem":"ISO_3166_1_ALPHA2"}}
```

状态码：200、400 invalid_parameter、404 not_found（不存在或无公开地区事实）、503 database_unavailable、500 internal_error。

## 7. API 名称：地区的报告分布物种

简要说明：从地区反查当前公开猫科物种，只匹配直接 REPORTED_IN，不根据国家推导大洲。模式：REST / HTTP GET；Path：`/api/v1/regions/{id}/species`。无请求体。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 地区 ID，限制同地区详情 |
| `presence` | query | string | 否 | reported | reported / uncertain / all |
| `includeDomestic` | query | boolean | 否 | false | 仅 true / false；默认要求公开 isDomestic=false 声明 |
| `page` | query | integer | 否 | 1 | 十进制正整数，最大 2147483647 |
| `pageSize` | query | integer | 否 | 20 | 十进制正整数，最大 100 |

```http
GET /api/v1/regions/iso3166%3ATG/species?presence=uncertain&page=1&pageSize=20 HTTP/1.1
```

响应为 `{"data":{"items":[...],"page":{"number":1,"size":20,"total":...}}}`，items 字段与第 1 节物种列表完全相同，按学名、ID 升序排序。不支持额外的物种检索参数；查看逐项分布限定及证据使用下一接口。

状态码：200（公开地区无匹配物种时 items=[]，total=0）、400 invalid_parameter、404 not_found（地区不存在或未公开）、503 database_unavailable、500 internal_error。

## 8. API 名称：物种的报告分布

简要说明：返回当前公开猫科物种的国家和大洲报告分布，包含 reported 与 uncertain，不按默认 reported 隐藏不确定分布。模式：REST / HTTP GET；Path：`/api/v1/species/{id}/regions`。无请求体。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 物种 ID，限制同物种详情；高阶分类 ID 返回 404 |
| `page` | query | integer | 否 | 1 | 十进制正整数，最大 2147483647 |
| `pageSize` | query | integer | 否 | 20 | 十进制正整数，最大 100 |

```http
GET /api/v1/species/mdd%3A1005979/regions?page=1&pageSize=100 HTTP/1.1
```

### 响应字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.items` | array<object> | 分布列表；每项包含第 5 节的全部地区字段 |
| `data.page.number / size / total` | integer | 页码、每页大小、地区与分布限定组合的总数 |
| `data.items[].presenceQualifier` | string | reported / uncertain，保留来源限定 |
| `data.items[].evidence` | array<object> | 该地区及该限定的公开证据引用，按声明、记录、发布和来源 ID 稳定排序并去重 |
| `evidence[].statementId` | string | 分布声明业务 ID |
| `evidence[].sourceRecordId` | string | 来源记录 ID，不返回原始记录 |
| `evidence[].releaseId` | string | 数据发布 ID |
| `evidence[].sourceId` | string | 来源 ID；来源链缺失时为空字符串 |
| `evidence[].sourceName` | string 或 null | 来源名称 |
| `evidence[].sourceUrl` | string 或 null | 来源主页 |
| `evidence[].citation` | string 或 null | 按记录、发布、来源顺序回退的引用文字 |
| `evidence[].license` | string 或 null | 按记录、发布顺序回退的许可 |

响应结构示例（证据 ID 为占位符）：

```json
{"data":{"items":[{"id":"continent:Africa","kind":"continent","nameZh":"非洲","nameEn":"Africa","displayName":"非洲","iso2":null,"codeSystem":null,"presenceQualifier":"reported","evidence":[{"statementId":"statement:…","sourceRecordId":"record:…","releaseId":"mdd:2.5","sourceId":"source:mdd","sourceName":"Mammal Diversity Database","sourceUrl":null,"citation":null,"license":null}]}],"page":{"number":1,"size":20,"total":1}}}
```

状态码：200（已公开物种没有可展示分布时为空列表，包括家猫）、400 invalid_parameter、404 not_found（物种不存在或不属于当前公开分类投影）、503 database_unavailable、500 internal_error。

REPORTED_IN 表示来源报告的分布，不等同于观测点、精确范围或原生分布。uncertain 不能按确定分布展示。本接口不返回范围面或观测坐标；只返回经过选定、接受审核且记录与发布许可均 approved 的分布声明及证据引用。同一地区如有两个不同限定，将分别返回。

## 9. API 名称：MDD 转引的保护状态快照

- 模式：REST / HTTP GET；Path：`/api/v1/species/{id}/reported-status`
- 无请求体，不接受查询参数。`id` 是物种业务 ID，最长 200 字符，不能空白或包含斜杠，需 URL 编码。

```http
GET /api/v1/species/mdd%3A1005979/reported-status HTTP/1.1
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.speciesId` | string | 物种业务 ID |
| `data.reportedStatus` | object 或 null | 当前 MDD-2.5 公开投影中的转引快照；缺失或不允许公开时为 null |
| `reportedStatus.code` | string | EX / EW / CR / EN / VU / NT / LC / DD / NE；来自公开状态字典目标 |
| `reportedStatus.rawValue` | string 或 null | 原始值，完整保留旧学名限定，如 NT (as Leopardus colocolo) |
| `reportedStatus.asName` | string 或 null | 来源明确的 as 学名限定；未限定时为 null |
| `reportedStatus.taxonNameAtSource` | string 或 null | 来源中的适用学名 |
| `reportedStatus.sourceSnapshot` | string 或 null | 来源快照描述，当前为 IUCN 2025-2 via MDD |
| `reportedStatus.sourceVersion` | string 或 null | 支持该声明的发布版本，当前为 2.5 |
| `reportedStatus.evidence` | array<object> | 与第 8 节 evidence 相同的公开来源链字段 |

响应示例（证据 ID 为占位符）：

```json
{"data":{"speciesId":"mdd:1005979","reportedStatus":{"code":"VU","rawValue":"VU","asName":null,"taxonNameAtSource":"Acinonyx jubatus","sourceSnapshot":"IUCN 2025-2 via MDD","sourceVersion":"2.5","evidence":[{"statementId":"statement:…","sourceRecordId":"record:…","releaseId":"mdd:2.5","sourceId":"source:mdd","sourceName":"Mammal Diversity Database v2.5 — American Society of Mammalogists","sourceUrl":"https://zenodo.org/records/21654811","citation":"Mammal Diversity Database v2.5 — American Society of Mammalogists","license":"CC-BY-4.0"}]}}}
```

这是 MDD 转引的二手快照，不能命名为“最新 IUCN 评估”或据此生成正式 Assessment。NE 是来源明确声明，不代表接口缺失数据。当前每个物种有一个选定声明；若出现多个，按声明 ID、记录 ID、发布 ID、来源 ID 升序选取第一条声明的首个快照，返回该声明的全部支持证据，不推断哪个评估更新。

状态码：200、400 invalid_parameter、404 not_found（物种不存在、未公开或传入高阶分类 ID）、503 database_unavailable、500 internal_error。已公开物种缺少公开快照仍为 200，`reportedStatus=null`。

## 10. API 名称：物种的公开事实证据

- 模式：REST / HTTP GET；Path：`/api/v1/species/{id}/evidence`
- 无请求体；检查完整公开物种分类路径，即使 predicate 无匹配也先校验物种存在与展示权限。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 限制同第 9 节 |
| `predicate` | query | string | 否 | 不限 | 精确匹配下面的公开谓词白名单 |
| `page` | query | integer | 否 | 1 | 十进制正整数，最大 2147483647 |
| `pageSize` | query | integer | 否 | 20 | 十进制正整数，最大 100 |

允许的 predicate：`scientificName`、`nameEn`、`displayNameZh`、`alias`、`isDomestic`、`isExtinct`、`authority`、`authorityYear`、`typeLocality`、`taxonomyFlagged`、`reportedConservationStatus`、`CHILD_OF`、`REPORTED_IN`、`taxonomyNotes`、`subspeciesRaw`、`typeLocalityPoint`。未列出的谓词、显式空值、未知参数或重复参数返回 400。

```http
GET /api/v1/species/mdd%3A1005979/evidence?predicate=reportedConservationStatus&page=1&pageSize=20 HTTP/1.1
```

响应为 `{"data":{"items":[...],"page":{"number":1,"size":20,"total":...}}}`。每项代表一条 Statement → SourceRecord → DatasetRelease → Source 链，按四者 ID 顺序稳定排序并去重，在数据库端计数和分页。一个声明可有多条来源链，total 统计来源链条数。

| 单项字段 | 类型 | 说明 |
| --- | --- | --- |
| `statementId / sourceRecordId / releaseId / sourceId` | string | 声明、记录、发布、来源的业务 ID |
| `sourceName / sourceUrl / citation / license` | string 或 null | 同第 8 节；citation 按记录→发布→来源回退，license 按记录→发布回退 |
| `predicate` | string | 公开谓词 |
| `valueKind` | string | 来源值类型，如 string、boolean、entity |
| `valueString` | string 或 null | 标量文本事实 |
| `valueBoolean` | boolean 或 null | 布尔事实；缺失不推定为 false |
| `objectId` | string 或 null | 实体事实的公开目标 ID；标量事实为 null |
| `rawValue` | string 或 null | 仅状态声明返回原始值，其余为 null，避免泄露原始记录 |
| `taxonNameAtSource` | string 或 null | 来源学名 |
| `asName / sourceSnapshot / presenceQualifier` | string 或 null | 仅展开明确的三项来源限定；空限定为 null |
| `sourceVersion` | string 或 null | 发布版本 |
| `reportedCode` | string 或 null | 仅状态声明返回公开类别字典代码 |

新增的 typeLocalityPoint 证据在 valueString 中保留来源声明的 JSON 坐标对 `[经度,纬度]`；详情接口提供命名经纬度对象。

不会返回完整 qualifiersJson、propertiesJson、原始记录快照、存储路径、评估内容或观测坐标。CHILD_OF 必须与当前公开分类边及其 statementIds 相符；REPORTED_IN 必须连接公开地区且属于当前 reported/uncertain 分布边；状态目标必须是有效类别字典节点。所有声明均要求 selected、accepted，记录和发布均 approved，并限定 MDD-2.5 或获准编辑翻译层。

状态码：200（无匹配时 items=[]，total=0）、400 invalid_parameter、404 not_found、503 database_unavailable、500 internal_error。错误结构与第 1 节相同。

## 11. API 名称：可公开的数据来源

- 模式：REST / HTTP GET；Path：`/api/v1/sources`
- 无请求体。仅接受 `page`、`pageSize`，默认 1、20，上限分别为 2147483647、100；验证规则同第 10 节。
- 只列出至少支持一条当前公开事实的来源；按名称、ID 升序，缺失名称排最后。

```http
GET /api/v1/sources?page=1&pageSize=20 HTTP/1.1
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.items` | array<object> | 来源列表 |
| `data.page.number / size / total` | integer | 页码、每页大小、公开来源总数 |
| `items[].id` | string | 来源 ID |
| `items[].name` | string 或 null | 来源名称 |
| `items[].homepage` | string 或 null | 来源主页，保留来源值；编辑来源可能为项目内相对位置 |
| `items[].citation` | string 或 null | 来源本身的引用文字，不从某一发布或记录补造 |

```json
{"data":{"items":[{"id":"source:mdd","name":"Mammal Diversity Database v2.5 — American Society of Mammalogists","homepage":"https://zenodo.org/records/21654811","citation":null}],"page":{"number":1,"size":1,"total":2}}}
```

状态码：200（空列表仍成功）、400 invalid_parameter、503 database_unavailable、500 internal_error。

## 12. API 名称：可公开的数据发布版本

- 模式：REST / HTTP GET；Path：`/api/v1/releases`
- 无请求体。仅接受 `page`、`pageSize`，规则同第 11 节。
- 只列出 approved 且至少有一条当前公开事实及 approved 支持记录的发布；按发布 ID 升序。不返回受限发布与原始记录。

```http
GET /api/v1/releases?page=1&pageSize=20 HTTP/1.1
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.items` | array<object> | 发布列表 |
| `data.page.number / size / total` | integer | 页码、每页大小、公开发布总数 |
| `items[].id / sourceId` | string | 发布和来源 ID |
| `items[].version` | string 或 null | 来源版本 |
| `items[].license / licenseUrl` | string 或 null | 发布许可及许可链接 |
| `items[].citation` | string 或 null | 发布引用文字，缺失时回退来源引用 |
| `items[].retrievedAt` | string 或 null | 该发布的获取时间文本，保留数据库值，不等同于评估日期或发布年份 |

响应示例（请求 page=2&pageSize=1）：

```json
{"data":{"items":[{"id":"mdd:2.5","sourceId":"source:mdd","version":"2.5","license":"CC-BY-4.0","licenseUrl":null,"citation":"Mammal Diversity Database v2.5 — American Society of Mammalogists","retrievedAt":"2026-12-06T07:15:02.31026Z"}],"page":{"number":2,"size":1,"total":2}}}
```

状态码：200（空列表仍成功）、400 invalid_parameter、503 database_unavailable、500 internal_error。

## 13. API 名称：物种中心子图

- 模式：REST / HTTP GET；Path：`/api/v1/species/{id}/graph`。无请求体。
- 仅展开当前公开 MDD-2.5 分类路径和报告分布，包含家猫；中心物种始终返回。

| 参数 | 位置 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `id` | path | string | 是 | — | 物种业务 ID，限制同第 9 节；高阶分类 ID 返回 404 |
| `include` | query | string | 否 | taxonomy,regions | 逗号分隔，仅 taxonomy、regions；可选一项或两项，顺序不影响结果 |

未知参数、重复参数、空 include、空条目、重复条目、空格或未知展开类型均返回 400。不接受客户端指定深度、数量上限、任意关系或 Cypher。

```http
GET /api/v1/species/mdd%3A1005979/graph?include=taxonomy,regions HTTP/1.1
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.centerId` | string | 中心物种业务 ID |
| `data.nodes` | array<object> | 去重节点，中心物种在首位 |
| `nodes[].id` | string | 业务 ID，与边端点对应 |
| `nodes[].type` | string | Species / Genus / Subfamily / Family / Country / Continent |
| `nodes[].label` | string | 公开展示名，回退规则同物种或地区接口 |
| `data.edges` | array<object> | 公开关系，端点均存在于 nodes 中 |
| `edges[].source / target` | string | 保留来源方向：子分类→父分类、物种→地区 |
| `edges[].type` | string | 仅 CHILD_OF / REPORTED_IN |
| `edges[].presenceQualifier` | string | REPORTED_IN 必有 reported / uncertain；分类边省略 |
| `data.truncated` | boolean | 因固定节点或边数量上限而省略关系时为 true |

taxonomy 最多沿三条 CHILD_OF 边到科，不展开同属物种或其他分支。regions 包含公开的 reported 和 uncertain，按英文名、ID、限定稳定排序，与第 8 节公开分布一致。同一地区的不同限定共享节点，分别保留边。分类节点按物种→属→亚科→科排列，分布节点随后；地区展示名重复不合并不同 ID。

最多 200 个节点、256 条边，优先保留中心与分类路径，再按分布顺序填充；达到上限且仍有结果时截断。不返回观测、评估、原始记录或坐标。整个请求共用 5 秒超时。

仅分类展开的响应结构示例：

```json
{"data":{"centerId":"mdd:1005979","nodes":[{"id":"mdd:1005979","type":"Species","label":"猎豹"},{"id":"mdd:2.5:genus:Acinonyx","type":"Genus","label":"猎豹属"},{"id":"mdd:2.5:subfamily:Felinae","type":"Subfamily","label":"猫亚科"},{"id":"mdd:2.5:family:Felidae","type":"Family","label":"猫科"}],"edges":[{"source":"mdd:1005979","target":"mdd:2.5:genus:Acinonyx","type":"CHILD_OF"},{"source":"mdd:2.5:genus:Acinonyx","target":"mdd:2.5:subfamily:Felinae","type":"CHILD_OF"},{"source":"mdd:2.5:subfamily:Felinae","target":"mdd:2.5:family:Felidae","type":"CHILD_OF"}],"truncated":false}}
```

状态码：200、400 invalid_parameter、404 not_found（不存在、未公开或非物种）、503 database_unavailable、500 internal_error。错误结构同第 1 节。无公开分布时仍返回中心及所选分类路径，集合为空时为 []。

## 14. API 名称：首页统计

- 模式：REST / HTTP GET；Path：`/api/v1/stats`。无请求体，不接受查询参数。
- 从数据库当前公开 MDD-2.5 投影统计，不使用导入报告中的固定数字。物种与分类分组包含家猫，物种必须有完整公开分类路径；地区采用第 5 节的公开权限规则。

```http
GET /api/v1/stats HTTP/1.1
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.taxonomyVersion` | string | 当前分类投影版本 MDD-2.5 |
| `data.counts.species` | integer | 全部公开物种数量，包含家养物种 |
| `data.counts.wildSpecies` | integer | 明确公开 isDomestic=false 的物种数 |
| `data.counts.domesticSpecies` | integer | 明确公开 isDomestic=true 的物种数 |
| `data.counts.unknownDomesticSpecies` | integer | 无公开家养标记的物种数，不推定为野生；三类之和等于 species |
| `data.counts.genera / subfamilies / families` | integer | 公开属、亚科、科数量 |
| `data.counts.countries / continents` | integer | 公开国家、大洲数量，与地区列表 total 一致 |
| `data.speciesBySubfamily` | array<object> | 每个公开亚科的物种计数，含零计数分类 |
| `data.speciesByGenus` | array<object> | 每个公开属的物种计数，含零计数分类 |
| `speciesBySubfamily[] / speciesByGenus[]` | object | 第 4 节分类对象字段 id、rank、scientificName、nameZh、nameEn、displayName，另加 speciesCount 整数 |

两个分组均按学名、业务 ID 升序，未公开名称为 null 并遵守展示名回退；空集合为 []。每个物种仅计入其分类路径上的属与亚科，不按分布重复计数。无需前端累加分页列表。不统计受限正式评估、栖息地、威胁或观测数量，不将转引状态当作正式评估。

响应片段示例（省略两个分组字段，实际响应包含完整分组对象列表）：

```json
{"data":{"taxonomyVersion":"MDD-2.5","counts":{"species":46,"wildSpecies":45,"domesticSpecies":1,"unknownDomesticSpecies":0,"genera":14,"subfamilies":2,"families":1,"countries":152,"continents":5}}}
```

以上数字仅是当前数据示例，不是接口固定值；分组结构见上表。状态码：200、400 invalid_parameter、503 database_unavailable、500 internal_error。数据库查询失败返回错误，不以零计数掩盖失败。

## 15. API 名称：高阶分类侧边栏统计

- `GET /api/v1/taxa/{id}/stats`，仅接受科、亚科、属 ID；物种或不存在／未公开 ID 返回 404。
- 唯一查询参数 `includeDomestic=true|false`，默认 true，与分类树及高阶详情一致。false 仅包含明确 isDomestic=false 的物种，未知标记也排除。
- 返回 `data.taxonId`、`taxonomyVersion`、`includeDomestic`，以及下表字段。

| 字段 | 含义 |
| --- | --- |
| `counts.subfamilies / genera` | 当前节点后代中的亚科／属数，不含自身；这是分类结构计数，不因排除家猫而删除空分类 |
| `counts.species` | 按 ID 去重的符合筛选条件的物种数 |
| `counts.wildSpecies / domesticSpecies / unknownDomesticSpecies` | 野生／家养／标记缺失的物种数，三者之和等于 species |
| `speciesByChild[]` | 直接下级的分类对象及 speciesCount，按学名、ID 排序；无匹配成员的下级保留零计数 |
| `reportedStatusCounts[]` | code、speciesCount；固定 EX/EW/CR/EN/VU/NT/LC/DD/NE 顺序，保留零计数 |
| `missingReportedStatusCount` | 没有获准公开且目标类别有效的 MDD 转引状态的物种数；与 NE、DD 分开 |

保护状态仅统计 MDD 转引快照，不读取正式 Assessment，不赋予高阶分类整体一个保护等级。多条状态声明按与物种 reported-status 相同的证据顺序选取第一条。

## 16. API 名称：高阶分类物种成员

- `GET /api/v1/taxa/{id}/species`，科、亚科、属使用相同入口，支持整个后代物种集合。
- 数据库端去重计数和分页；按学名、ID 升序。不存在／未公开或物种 ID 返回 404，存在的分类没有匹配成员时返回空列表。

| 参数 | 默认值 | 规则 |
| --- | --- | --- |
| `includeDomestic` | true | true / false，规则同第 15 节 |
| `page / pageSize` | 1 / 20 | 通用分页，上限 2147483647 / 100 |
| `regionId` | 不限 | 国家或大洲 ID；不匹配时为空列表 |
| `presence` | reported | reported / uncertain / all；仅用于 regionId 筛选 |
| `include` | 无 | 逗号分隔 reportedStatus、regionsSummary，可单项或两项；空值、重复、空格、未知项均返回 400 |

响应 `data.items`、`data.page` 与通用分页一致。成员始终返回物种基本字段，以及 `taxonomyFlagged`、`genus`、`subfamily`（后两者为分类对象，缺失为 null）。

- `reportedStatus`：未请求或缺失时 null；请求后返回 `code / rawValue / asName / taxonNameAtSource / sourceSnapshot / sourceVersion`，与物种状态接口选择一致；逐项证据仍使用物种证据接口。
- `regionsSummary`：仅请求时返回。包含 `continents`（去重的地区对象数组）、`reportedCountryCount / uncertainCountryCount / countryCount`。后者为两种限定的国家并集数，不能简单相加。没有分布时数组为 []、计数为 0。
- 分布摘要始终描述该物种的完整公开报告分布，不随 regionId/presence 成员筛选而缩小；它不是观测地图或精确范围。
- 可选摘要对当前页批量获取，不为每个物种分别查询数据库。图片使用现有前端物种图片配置和图片代理，无需增加图片目录接口。

```http
GET /api/v1/taxa/mdd%3A2.5%3Asubfamily%3AFelinae/species?include=reportedStatus,regionsSummary&pageSize=20
```

## 17. API 名称：高阶分类报告分布汇总

- `GET /api/v1/taxa/{id}/regions`；只接受科、亚科、属 ID。
- 参数：`includeDomestic` 默认 true；`presence=reported|uncertain|all` 默认 all；`kind=country|continent` 可选；`page / pageSize` 为通用分页。未知／重复／空参数返回 400。
- 只汇总下属公开物种、公开地区及获准的 REPORTED_IN 声明；数据库端按地区去重计数和分页。

响应 `data.items[]`：

| 字段 | 含义 |
| --- | --- |
| `region` | 地区对象：id、kind、nameZh、nameEn、displayName、iso2、codeSystem |
| `reportedSpeciesCount` | 经过筛选后明确报告分布于该地区的成员物种数 |
| `uncertainSpeciesCount` | 经过筛选后具有不确定分布的成员物种数 |
| `speciesCount` | 两类成员按物种 ID 去重后的并集数 |

presence 先筛选再聚合，因此 presence=reported 时 uncertainSpeciesCount 为 0，反之亦然；all 时两类可能重叠。按地区英文名、ID 排序；page.total 是地区数，不是分布关系数。无匹配地区为 []，总数为 0。保留国家与大洲两个粒度，不用国家记录推造来源未声明的大洲事实。

## 18. API 名称：高阶分类公开证据

- `GET /api/v1/taxa/{id}/evidence`；只接受科、亚科、属 ID。
- 参数、分页、字段、稳定排序、权限规则与第 10 节一致。支持相同 predicate 白名单；合法但不适用于该节点的谓词返回空列表。
- 返回当前节点自身的名称和分类关系等证据，不把后代物种的分布／状态声明伪装为该节点的自身事实。汇总统计可通过成员接口和物种证据接口追溯。

第 15—18 节统一支持 GET、HEAD；其他方法返回 405、Allow: GET, HEAD。参数错误 400、资源不存在或层级不符 404、数据库不可用 503、内部错误 500。整个请求共用 5 秒超时，节点与关系均沿用当前公开分类与字段级来源检查。不会开放正式保护评估、栖息地、威胁或 GBIF 观测。

只读验收（从项目根目录执行，依据 public CSV 对照全部高阶分类及物种）：

```sh
python3 backend/deploy/test-sidebar.py https://felidae-api.zhuanzhugk.com
```

## 查询边界

业务查询最长 5 秒。列表在数据库端计数、排序及分页；分类树深度限定为当前科到物种最多三条 CHILD_OF 边。各路径节点及关系均限定为 MDD-2.5，并通过获准发布与记录、已选定且已接受的声明检查公开权限。地区筛选同样检查分布声明及目标地区的公开名称。请求不接受自定义 Cypher 或任意排序字段。

状态码仅描述上述 GET 路由；不存在的 API 路径为 404，以上十八个路径对不支持的 HTTP 方法返回 405、`error.code=method_not_allowed` 和 `Allow: GET, HEAD`。不要给 GET 请求附带请求体。

地区和分布列表在数据库端计数、排序和分页。地区名称按公开声明筛选；英文名与代码要求存在获准公开的 MDD 分布声明。双向查询均检查分布声明与目标地区权限，物种分布还检查完整公开分类路径。

保护状态、证据与来源/发布同样使用字段白名单。来源/发布目录以当前完整公开分类投影与公开地区上的获准事实为依据，不因 Source 或 DatasetRelease 节点存在就公开。正式 IUCN 评估与 GBIF 观测不会通过证据或来源目录绕过权限。

部署后的只读验证：

```sh
python3 backend/deploy/test-evidence.py https://felidae-api.zhuanzhugk.com
```

脚本覆盖全部公开物种的状态与证据、旧学名限定、NE、分布目标一致性、来源链、受限来源排除、分页、参数错误、404、405 与 HEAD。

图谱与统计的公网只读验证（逐个物种核对分类路径、分布、关系方向和统计分组）：

```sh
python3 backend/deploy/test-graph-stats.py https://felidae-api.zhuanzhugk.com
```

## 地球颜色贴图资源

`GET /api/v1/earth/{filename}`（也支持 HEAD）用于 OSS 缺少 CORS 时的同源回退。仅允许 `4k_marble.jpg`、`22k_marble.jpg` 两个固定文件，拒绝查询参数和其他文件名。接口直接流式返回 JPEG 字节，不使用业务 JSON 包装，不访问数据库。成功返回 Content-Type、Content-Length（上游提供时）、一天的 Cache-Control 和 nosniff；路径无效返回 400，上游不存在返回 404，上游异常返回 502，不支持的方法返回 405。
