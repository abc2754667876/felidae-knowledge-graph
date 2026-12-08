# Neo4j 导入前数据包验收说明

基线：MDD v2.5；目标：Neo4j 5.26 Community；不执行正式数据库导入。当前发布版本 `preimport-5-zh`（zh-v4 增补北方潘帕斯猫项目译名）。

本交付完成**可接纳数据范围**的标准化、实体对齐与融合、属性图构建、离线质量验证。不能通过科学概念或权利审查的输入也有明确去向，保留在本机复核区，不声称全部候选已获准。原始快照保持不变。本包不以“无报错”代替完整覆盖：GBIF 全部 780,569 条输入均有逐条处置记录。

## 0. 当前正式入口：formal

按课程技术展示需求，`data-pipeline/exports/neo4j-preimport/formal/` 为默认正式导入包。它物理合并 public 和 private 的全部已接纳节点、关系；原始事实仍为 **482,939 个节点、969,095 条关系**，另有 **368 个编辑层 SourceRecord、395 条中文展示声明**及其结构边，包文件合计 **483,704 个节点、970,622 条关系**。manifest.dependencies 为空；导入不再依赖另两包的 CSV。public/private 保留为来源分层和重建输入。中文化属于新的不可变发布 `preimport-5-zh-formal`，不改变 MDD 物种 ID 或其他业务 ID。

formal 包含 46 个物种、38 份正式全球保护评估、53 个栖息地类别、79 个威胁类别、159,843 条合格观测，以及完整证据链。private/review 中的候选不参与合并。原始来源、rightsStatus、license 和 isPublic 值保持不变；合并不改变事实内容或把坐标自动设置为公开。

正式包附带全量 GBIF 处置表、逐表数量、SHA-256 清单和独立质量报告；生成产物保存在本机，构建代码与汇总验收报告可由 Git 跟踪。

### 0.1 展示层中文化（zh-v4）

中文词表统一维护在 `data-pipeline/config/zh/`，构建时由 `scripts/prepare/localization.py` 读取，不手工修补导出 CSV。46 个物种均有中文展示名；`Leopardus garleppi`（MDD 拆分种）在 zh-v4 采用“北方潘帕斯猫”（项目译名，非统一规范中文名），保留学名与英文主名。152 个国家／地区（Kosovo 仍为 CLDR `XK`）、5 大洲、53 个栖息地类别、79 个威胁类别、17 个科／亚科／属、5 个保护等级、38 份评估的种群趋势全部覆盖。`zh-coverage.json` 记录逐类覆盖量、未解决项与回退策略。

中文名来源与生物事实来源分开：独立 `source:localization` / `localization:zh-v4` 发布节点，逐条编辑层 SourceRecord 与 `layer=editorial` 的中文展示声明；IUCN 栖息地／威胁中文为项目翻译，不声称为 IUCN 官方中文名。中文名不作为实体唯一键；不同实体可共用中文名。`nameZh` 缺失时不把拉丁学名或英文写成已完成中文。底层关系类型、属性名、代码、原数值、坐标、factKey 和 rightsStatus 均不变。

### 0.2 代码与枚举展示（zh-v3）

正式包根目录新增只读旁表 `display-vocabulary.json`（约 54 KB），登记在 `manifest.json.displayVocabulary` 与文件校验和中。它复用 `config/zh/enums.json`、`display-terms.json`，每条枚举保留 `keyField` 对应的原值（如 `Decreasing`），可独立解析；不新增图节点或关系，不参与事实基线比对。展示方按“实体类型／关系类型／字段名／原始值”读取：已知值返回词表中文；`issues` 列表逐项解析并保留全部原代码；未知代码回退原代码并记录覆盖缺口；缺失值保持缺失；只有来源明确为 `Unknown` 才展示“未知”；字段标题按上下文选择再按通用标题回退。

实际覆盖（以 formal 包统计，非词表条目数）：`basisOfRecord` 7 个值全部覆盖，涉及 159,843 条观测；`presenceQualifier` 为 `reported` 751 条、`uncertain` 68 条，共 819 条 REPORTED_IN；`issues` 36 个实际代码全部覆盖，涉及 157,539 条观测（279,650 次代码出现，66,902 条多标记，最多 7 项/条）。`Taxon.rank` 4 值、`Region.kind` 2 值、`Assessment.scope=global` 38 份、`reviewStatus=accepted` 163,160 条、`ImportRun.status=prepared` 2 批次、`rightsStatus` 3 个实际值均已映射；`IDENTIFIES_THREAT.scope` 与 `Assessment.scope` 分开解析。91 个实际属性名全部有中文标题（25 个上下文标题，76 个通用回退）。`conservationStatus` 的 `CR/DD/EW/EX` 与 `rightsStatus=unknown` 是词表中未被本包使用的条目，单独列在覆盖报告中，不计入实际覆盖。

`basisOfRecord` 与 `issues` 的中文依据 GBIF 官方英文定义自行翻译，属于项目译名：`MATERIAL_CITATION` 是学术文献中对标本的引证，`MATERIAL_SAMPLE` 是基于环境或其他标本样本的记录，`OCCURRENCE` 是记录方式未明的泛义出现记录，均不能解释成野外目击；`PRESERVED_SPECIMEN` 是保存标本，不是活体观察。`COORDINATE_ROUNDED` 是坐标取整（修正类），不是坐标错误；`CONTINENT/COUNTRY_DERIVED_FROM_COORDINATES` 与 `OCCURRENCE_STATUS_INFERRED_FROM_INDIVIDUAL_COUNT` 是推断类；`PRESUMED_*` 是未证实的可疑类。质量标记不重新判定观测是否合格，也不改变现有筛选结果。无标记不等于已证明数据完全正确。`reported` 只表示来源报告的分布，不升级为已确认原生分布。

```sh
# 从清洗层重建 public/private/formal（含中文化）、逐一验收并运行测试
python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim

# 默认预检统一正式包；不会连接 Neo4j
python3 data-pipeline/scripts/prepare/import_package.py

# 单独验收正式包
python3 data-pipeline/scripts/prepare/validate_package.py

# 两次完整构建并记录确定性指纹（可选，单独验收仍照常执行）
python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim --record-reproducibility
```

输入词表校验和写入每个包的 `manifest.json.zhLocalization.vocabularyFiles`；整表指纹为 `vocabularyFingerprint`。复查覆盖与未解决项：`data-pipeline/reports/zh-coverage.json`。

下文 public/private 的内容数量仍描述各来源层；实际课程入库直接使用 formal。

## 1. 交付目录和数量

项目根目录下 `data-pipeline/exports/neo4j-preimport/`：

| 路径 | 内容 | 使用边界 |
|---|---|---|
| `public/nodes/*.csv` | 2,360 个节点：原 1,901 个 + 225 条中文展示声明、232 个编辑层来源记录、1 个中文来源与 1 个中文发布；含 63 个分类节点、157 个地区 | MDD CC BY 4.0；中文名来源单独建模，保留署名及修改说明 |
| `public/relationships/*.csv` | 6,146 条关系：原 5,231 条 + 编辑层结构边 915 条；原关系含 62 条 CHILD_OF、819 条 REPORTED_IN | 国家／地区 756 条，大洲 63 条；保留 uncertain |
| `public/manifest.json` | 文件与输入 SHA-256、逐表数量、类型契约 | 可独立导入开放核心 |
| `public/quality.json` | 开放核心离线验收结果 | 不表示数据库运行验证 |
| `private/nodes/*.csv` | 481,344 个新增节点：原 481,038 个 + 170 条中文展示声明、136 个编辑层来源记录；含 38 份 Assessment、159,843 条 Occurrence、53 个 Habitat、79 个 Threat | 仅供本机受限用途；全部坐标 isPublic=false |
| `private/relationships/*.csv` | 964,476 条新增关系：原 963,864 条 + 编辑层结构边 612 条；原关系含 38 条 HAS_ASSESSMENT、38 条 HAS_STATUS、380 条 OCCUPIES、612 条 IDENTIFIES_THREAT | 栖息地保留评估 ID、适宜性与季节；威胁连接 Assessment |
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
| 可复现性 | 导出文件与实际输入 SHA-256 校验；原档校验由完整重建命令先行执行；词表指纹与逐文件校验和写入 manifest，重复构建声明 ID 稳定 |
| 中文展示层 | 所有 `*Zh` 属性含中文字符且来自词表；物种中文名不含“属／亚科”等等级词；无失效 ID、错映射或把拉丁名当中文；缺失项不写 `nameZh` |
| 事实基线 | 编辑层节点／关系单独统计；formal 中非编辑层仍为 482,939 节点、969,095 关系；中文展示属性不参与 factKey |

回归测试另外主动破坏 checksum、端点、ID、选择状态、分类环和权利标志，确认均被拒绝。验收通过只说明本版输入和实现契约通过；不证明来源没有采样偏差、分类争议或未发现错误。

历史 `reports/cleaning-completion.json` 的 `overallDataCleaningComplete=false` 是前序科学候选审查状态，本交付不篡改成 true；新验收摘要明确使用 `passed_with_quarantine`。本包仍可独立导入已接纳范围，不能宣称全部采集到的候选都已融合为正式知识。

## 5. 重建、复验和后续导入

以下命令从项目根目录运行。完整重建需要本机被忽略的 GBIF、IUCN 原档；无 API 密钥也可离线重建，不会联网重新采集。

```sh
# 校验原档 → 重建清洗 → 读取 config/zh/*.json 构建来源分层和正式包 → 分别验收 → 运行测试
python3 data-pipeline/scripts/prepare/run_preimport.py

# 仅复用当前清洗层，重新构建和验收（中文化结果只改词表后重建即可）
python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim

# 单独验收（三包均检查中文词表、错映射、事实基线与编辑层统计）
python3 data-pipeline/scripts/prepare/validate_package.py data-pipeline/exports/neo4j-preimport/public
python3 data-pipeline/scripts/prepare/validate_package.py data-pipeline/exports/neo4j-preimport/private
python3 data-pipeline/scripts/prepare/validate_package.py data-pipeline/exports/neo4j-preimport/formal

# 默认仅离线预检；不连接数据库
python3 data-pipeline/scripts/prepare/import_package.py
```

中文化覆盖率和未解决项报告：`data-pipeline/reports/zh-coverage.json`；词表说明与采用方式：`data-pipeline/config/zh/README.md`。

CSV 不属于 neo4j-admin 的带类型表头格式：节点为 `id,labels,propertiesJson`，关系为 `sourceId,targetId,factKey,propertiesJson`；JSON 保存布尔、数值、列表等类型。请使用配套 Driver 适配器，不把 propertiesJson 当作一个字符串属性直接载入。实现不依赖 APOC。

未来正式导入时，安装 `scripts/prepare/requirements-import.txt`，通过环境变量提供 NEO4J_URI、NEO4J_USERNAME、NEO4J_PASSWORD，可选 NEO4J_DATABASE，并在上述 importer 命令末尾显式加 `--execute`。默认 formal 已包含全部已接纳数据，无须依赖导入；若显式指定旧 private 包，则仍先导入 public 依赖。当前任务没有执行此操作。

导入器每批 500 行，节点使用 Entity.id MERGE，createdAt 仅首次写入；关系以 factKey MERGE。端点缺失导致事务回滚，不允许 MATCH 静默丢行。包校验和标记在首批前落下，失败可对同一包继续；相同包 ID 校验和变化会拒绝写入。运行单个串行导入任务，使用专用数据库。改变数据版本需创建新包版本或新数据库；本版不提供删除旧事实的增量迁移机制。

`schema.cypher` 提供 Community 唯一约束、普通索引、点索引和名称全文索引；`acceptance.cypher` 提供落库后的数量、溯源和公开坐标断言。导入前离线验收不替代后续 Neo4j 实际执行验证。

类型适配参考 [Neo4j Python Driver 类型映射](https://neo4j.com/docs/python-manual/current/data-types/)。本次未启动临时或正式 Neo4j，不能声称已经完成真实入库冒烟测试。

时间约定：createdAt/updatedAt/ImportRun.startedAt 使用 manifest.logicalCreatedAt，表示固定逻辑批次，不冒充实际执行耗时。MDD/IUCN retrievedAt 来自采集报告 completedAt；GBIF 下载报告未存独立取回时刻，使用本地原始 ZIP 的 mtime 作为近似，并在发布节点明确 retrievedAtBasis=local_archive_mtime。传输原档改变 mtime 时，发布元数据会变化，应保留原 mtime 或使用新快照版本。

## 中文化复核修正

词表版本 `zh-v2` 修正了 IUCN 威胁代码 5.3（伐木与木材采集）和 5.4（捕捞与水生资源采集）的末级译义，并为两条拆分种的中文名称记录了直接支持该名称的中文页面链接。`zh-v3` 在此基础上增加代码／枚举展示映射与随包导出的 `display-vocabulary.json`。zh-v4 为 `Leopardus garleppi` 增补“北方潘帕斯猫”（项目译名，非统一规范中文名）；通用展示顺序仍为 `nameZh`、`nameEn`、`scientificName`。

本次验收除数量外，还以 `config/zh/fact-baseline.json` 对中文化前的 26 张节点与关系表逐项计算 SHA-256。比较时仅剔除新加的中文展示字段及编辑层，排除随发布版本变化的 ImportRun/INGESTED_IN；其余原始属性、事实键、证据 ID、坐标、数值、权利标记都纳入指纹。该基线来自提交 `2006188` 的构建脚本及同一份原始快照。

两次完整构建的 CSV/JSON 文件清单与数量汇总指纹记录在 `data-pipeline/reports/zh-reproducibility.json`；本次两次 SHA-256 相同，若不一致则验收命令失败且不写成功报告。
