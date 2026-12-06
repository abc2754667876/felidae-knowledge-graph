# Neo4j 导入前数据包验收说明

基线：MDD v2.5；目标：Neo4j 5.26 Community；不执行正式数据库导入。

本交付完成**可接纳数据范围**的标准化、实体对齐与融合、属性图构建、离线质量验证。不能通过科学概念或权利审查的输入也有明确去向，保留在本机复核区，不声称全部候选已获准。原始快照保持不变。本包不以“无报错”代替完整覆盖：GBIF 全部 780,569 条输入均有逐条处置记录。

## 0. 当前正式入口：formal

按课程技术展示需求，`data-pipeline/exports/neo4j-preimport/formal/` 为默认正式导入包。它物理合并 public 和 private 的全部已接纳节点、关系，合计 **482,939 个节点、969,095 条关系**，manifest.dependencies 为空；导入不再依赖另两包的 CSV。public/private 保留为来源分层和重建输入。

formal 包含 46 个物种、38 份正式全球保护评估、53 个栖息地类别、79 个威胁类别、159,843 条合格观测，以及完整证据链。private/review 中的候选不参与合并。原始来源、rightsStatus、license 和 isPublic 值保持不变；合并不改变事实内容或把坐标自动设置为公开。

正式包附带全量 GBIF 处置表、逐表数量、SHA-256 清单和独立质量报告；生成产物保存在本机，构建代码与汇总验收报告可由 Git 跟踪。

```sh
# 默认预检统一正式包；不会连接 Neo4j
python3 data-pipeline/scripts/prepare/import_package.py

# 单独验收正式包
python3 data-pipeline/scripts/prepare/validate_package.py
```

下文 public/private 的内容数量仍描述各来源层；实际课程入库直接使用 formal。

## 1. 交付目录和数量

项目根目录下 `data-pipeline/exports/neo4j-preimport/`：

| 路径 | 内容 | 使用边界 |
|---|---|---|
| `public/nodes/*.csv` | 1,901 个节点，包括 63 个分类节点、157 个地区、1,627 条 Statement 及完整来源链 | MDD CC BY 4.0；保留署名及修改说明 |
| `public/relationships/*.csv` | 5,231 条关系，包括 62 条 CHILD_OF、819 条 REPORTED_IN | 国家／地区 756 条，大洲 63 条；保留 uncertain |
| `public/manifest.json` | 文件与输入 SHA-256、逐表数量、类型契约 | 可独立导入开放核心 |
| `public/quality.json` | 开放核心离线验收结果 | 不表示数据库运行验证 |
| `private/nodes/*.csv` | 481,038 个新增节点；38 份 Assessment、159,843 条 Occurrence、53 个 Habitat、79 个 Threat | 仅供本机受限用途；全部坐标 isPublic=false |
| `private/relationships/*.csv` | 963,864 条新增关系；38 条 HAS_ASSESSMENT、38 条 HAS_STATUS、380 条 OCCUPIES、612 条 IDENTIFIES_THREAT | 栖息地保留评估 ID、适宜性与季节；威胁连接 Assessment |
| `private/occurrence-disposition.csv` | 780,569 条逐记录处置（local_only/coarse_only/review/excluded） | 不因记录未入图而丢失处置依据 |
| `private/review/` | 分类映射、Wikidata、性状、捕食、亚种、保护冲突和行动候选 | 不是导入目录；不自动导入 |
| `private/quality.json` | 含开放核心依赖的整体离线验收 | 私有扩展不是可公开再分发包 |
| `data-pipeline/reports/preimport-acceptance.json` | 四阶段交付、验收检查及回归测试结果摘要 | `passed_with_quarantine` 表示存在隔离候选 |

`private/` 被 Git 忽略。分享或开源时只提供 `public/` 及处理代码、说明，不能把整个 exports 目录默认作为开放数据。CSV 为 UTF-8、标准引号转义；节点、关系列表分别存储。空值不写入属性，未知不转成 0、false、LC 或 NE。

## 2. 标准化

- 物种 ID 使用模型要求的 `mdd:<id>`；高阶分类使用 `mdd:2.5:<rank>:<name>`。旧 `processed/mdd-v2.5-core` 的 ID 是前序暂存格式，不能与本图 CSV 混用。
- 学名将下划线转空格，保留 rawValue；布尔值只接受来源 0/1。46 个物种、45 野生、1 家养均来自 MDD，不补造亚种节点。
- 国家／地区使用映射表；Kosovo 为 `cldr:XK`，不伪称 ISO3166。模式产地只成为 typeLocality/typeLocalityPoint，不生成观测。
- MDD 的保护等级保留为 `reportedConservationStatus` 声明，包括 NE 与旧学名限定；不生成假 Assessment，也不写成物种唯一“当前保护等级”。
- PanTHERIA 的 144 个已选数值候选按字段单位换算：g→kg、mm→cm、d→day、最大寿命 month→year（÷12）；保留原字段、原数值、统计量和换算规则。最大寿命标 maximum，不当作均值。其他来源统计口径未知时不填 mean/wild/sex 或虚构插补标志。
- 性状全字段 2,031 个非缺失单元格保留；744 个选定候选另有规范化表。EltonTraits 未从本地数据字典确证的单位保持未知，不擅自把数值升级为事实。缺失码 -999 已由清洗层排除。
- 日期仅对完整且有效的 YYYY-MM-DD 创建 eventDate；部分日期和区间保留 eventDateRaw。点按 `[longitude, latitude]` 序列化，导入时转换为 WGS84Point。

## 3. 对齐和知识融合

分类权威固定为 MDD-2.5；复用 `config/taxon-decisions-v2.5.json` 中有依据的换名决策。GBIF 物种键碰撞、物种拆分、未匹配学名不凭名称强行归并，合格观测必须具备单义 MDD 映射。

IUCN 使用已对齐的 38 份最新全球评估，保留 assessedName、assessmentDate、publicationYear、趋势和来源 URL。Caracal aurata 的词尾换名依据沿用已验证的 MDD 决策；旧宽概念不复制到拆分种。家猫没有野生全球评估不等于数据错误。评估原始 JSON 的路径和校验和保存在 SourceRecord，受限来源不会进入开放包。

每条事实通过 `Statement → SourceRecord → DatasetRelease → Source` 回溯；每条投影关系都有稳定 factKey、排序去重的 statementIds、版本和更新时间。factKey 不含来源 ID；同一高阶分类边汇总所有支持记录，不覆盖为最后一条。字段级标量与分布、分类声明均显式生成 Statement。

观测以 HAS_OCCURRENCE 声明及其 rawValue 保存完整来源记录快照；Occurrence 的字段由该快照适配得到。它是一个结构化观测记录的证据单位，不将其展开成每字段一个百万级声明；这一实现粒度与物种字段级声明不同，验收及接口溯源须按该规则读取。

Wikidata 的 46 条学名／名称候选、216 条其他声明保留 QID、GUID、修订号等线索，不以精确名字证明分类概念同一；未审核中文名不填入 nameZh。6,400 条 GloBI 交互含非捕食及证据不足记录，不生成 PREYS_ON。24 条亚种原文不按分号拆出“有效亚种”。没有获得许可的媒体、范围面不建可展示实体。

保留 46 行保护状态对照表，正式评估与 MDD 二手快照分别记录，不按抓取日期静默覆盖。IUCN 保护行动保留为 384 行评估范围候选；模型未定义该实体，本版不随意扩展标签。

## 4. 质量验收

独立校验器重新读取导出 CSV，使用临时 SQLite 验证大规模端点和证据关系，不依赖构建器内存中的“成功”状态。失败时退出非零。

| 检查 | 通过标准 |
|---|---|
| 完整性／数量 | 文件与 manifest 数量相同；46 个物种、63 个分类节点、62 条分类边；GBIF 全量逐条对账 |
| 唯一性 | Entity ID 全局唯一；关系 `(sourceId,type,targetId,factKey)` 唯一 |
| 结构一致性 | 无悬空端点；分类每个非根节点一个直接父级、等级递进且无环 |
| 溯源 | 每声明一个 SUBJECT、至少一个 SUPPORTED_BY；每记录一个 IN_RELEASE；每发布一个 FROM_SOURCE |
| 值与基数 | entity 声明恰好一个 OBJECT，标量恰好一种值；每正式评估一个状态；每观测一个物种 |
| 投影 | statementIds 指向 accepted 且 selected 的同一主语／谓词／宾语声明 |
| 类型 | 严格布尔、有限数值、合法日期／带时区时间、合法二维坐标、同类型属性列表 |
| 发布隔离 | 开放包不含 restricted/pending/unknown 权利记录；私有观测均不公开 |
| 可复现性 | 导出文件与实际输入 SHA-256 校验；原档校验由完整重建命令先行执行 |

回归测试另外主动破坏 checksum、端点、ID、选择状态、分类环和权利标志，确认均被拒绝。验收通过只说明本版输入和实现契约通过；不证明来源没有采样偏差、分类争议或未发现错误。

历史 `reports/cleaning-completion.json` 的 `overallDataCleaningComplete=false` 是前序科学候选审查状态，本交付不篡改成 true；新验收摘要明确使用 `passed_with_quarantine`。本包仍可独立导入已接纳范围，不能宣称全部采集到的候选都已融合为正式知识。

## 5. 重建、复验和后续导入

以下命令从项目根目录运行。完整重建需要本机被忽略的 GBIF、IUCN 原档；无 API 密钥也可离线重建，不会联网重新采集。

```sh
# 校验原档 → 重建清洗 → 构建来源分层和正式包 → 分别验收 → 运行测试
python3 data-pipeline/scripts/prepare/run_preimport.py

# 仅复用当前清洗层，重新构建和验收
python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim

# 单独验收
python3 data-pipeline/scripts/prepare/validate_package.py data-pipeline/exports/neo4j-preimport/public
python3 data-pipeline/scripts/prepare/validate_package.py data-pipeline/exports/neo4j-preimport/private

# 默认仅离线预检；不连接数据库
python3 data-pipeline/scripts/prepare/import_package.py
```

CSV 不属于 neo4j-admin 的带类型表头格式：节点为 `id,labels,propertiesJson`，关系为 `sourceId,targetId,factKey,propertiesJson`；JSON 保存布尔、数值、列表等类型。请使用配套 Driver 适配器，不把 propertiesJson 当作一个字符串属性直接载入。实现不依赖 APOC。

未来正式导入时，安装 `scripts/prepare/requirements-import.txt`，通过环境变量提供 NEO4J_URI、NEO4J_USERNAME、NEO4J_PASSWORD，可选 NEO4J_DATABASE，并在上述 importer 命令末尾显式加 `--execute`。默认 formal 已包含全部已接纳数据，无须依赖导入；若显式指定旧 private 包，则仍先导入 public 依赖。当前任务没有执行此操作。

导入器每批 500 行，节点使用 Entity.id MERGE，createdAt 仅首次写入；关系以 factKey MERGE。端点缺失导致事务回滚，不允许 MATCH 静默丢行。包校验和标记在首批前落下，失败可对同一包继续；相同包 ID 校验和变化会拒绝写入。运行单个串行导入任务，使用专用数据库。改变数据版本需创建新包版本或新数据库；本版不提供删除旧事实的增量迁移机制。

`schema.cypher` 提供 Community 唯一约束、普通索引、点索引和名称全文索引；`acceptance.cypher` 提供落库后的数量、溯源和公开坐标断言。导入前离线验收不替代后续 Neo4j 实际执行验证。

类型适配参考 [Neo4j Python Driver 类型映射](https://neo4j.com/docs/python-manual/current/data-types/)。本次未启动临时或正式 Neo4j，不能声称已经完成真实入库冒烟测试。

时间约定：createdAt/updatedAt/ImportRun.startedAt 使用 manifest.logicalCreatedAt，表示固定逻辑批次，不冒充实际执行耗时。MDD/IUCN retrievedAt 来自采集报告 completedAt；GBIF 下载报告未存独立取回时刻，使用本地原始 ZIP 的 mtime 作为近似，并在发布节点明确 retrievedAtBasis=local_archive_mtime。传输原档改变 mtime 时，发布元数据会变化，应保留原 mtime 或使用新快照版本。
