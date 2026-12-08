# 猫科动物原始数据采集

本目录只保存来源原档和有明确边界的原始响应。`data/raw/` 中的文件不做名称统一、单位转换、保护等级推断或关系融合。采集记录和 SHA-256 位于 `reports/collection.json`、`reports/api-collection.json`。

## 运行

```sh
python3 data-pipeline/scripts/collect/collect.py
python3 data-pipeline/scripts/collect/collect_api.py
python3 data-pipeline/scripts/collect/collect_globi.py
python3 data-pipeline/scripts/collect/collect_iucn.py  # 从环境变量 IUCN_API_KEY 读取
python3 data-pipeline/scripts/collect/collect_iucn_aliases.py
python3 data-pipeline/scripts/collect/build_iucn_index.py
python3 data-pipeline/scripts/collect/verify.py
```

脚本仅依赖 Python 标准库。IUCN 脚本从进程环境读取 `IUCN_API_KEY`，不要把密钥写入源码、命令行参数或提交记录。现有快照若与来源重取结果不同会报错，需用新的快照目录保存新版本。MDD 固定 v2.5；Wikidata、GBIF API 是抓取时的动态快照，重新抓取应更换目录，不能把新版覆盖成旧版。

## 已采集范围

| 来源 | 原始内容 | 许可与限制 |
|---|---|---|
| MDD v2.5 | 主表、META、物种同义名称表、模式标本元数据、发布配置；另附 46 行 Felidae 原字段切片 | Zenodo 记录 CC BY 4.0；须署名和标明修改 |
| Wikidata | 46 个 MDD 学名的 P225 查询结果及匹配实体完整 JSON | 结构化数据 CC0；匹配仅是候选，别名、状态、图片需单独审阅 |
| GBIF | 源文档所链名录的元数据、46 个学名匹配响应、每个匹配物种最多 300 条有坐标的 API 样本；另有 DOI 归档 780,569 条观测 | 名录元数据与观测记录许可不同；每条观测保留其 `license`；观测不代表完整范围 |
| EltonTraits 1.0 | 哺乳动物特征表及来源表原档 | Figshare 数据项 CC0；插补值、旧名需在后续处理时标记 |
| PanTHERIA | 完整 Figshare ZIP 原档 | Figshare 数据项 CC0；旧分类、缺失码、单位需后续核查 |
| GloBI | 按 46 个 MDD 学名查询 `eats` 的有上限互动候选响应 | 底层研究权利、目标分类与证据尚未审阅；不能直接生成捕食关系 |
| IUCN Red List v4 | 46 个 MDD 学名的查询响应，以及检索到的正式评估详情；`reports/iucn-collection.json` 登记版本、覆盖、来源与校验和 | 原响应保存在 Git 忽略的 `data/raw/iucn/`，仅供账号持有人非商业使用；需核实旧名和分类概念后再入图 |

## 尚不能作为开放原始快照的来源

- IUCN Red List v4 的原响应不进入公开 Git 或开放数据包；MDD 的 `iucnStatus` 仍是来源转引字段，不能冒充正式评估。公开展示、缓存与再发布须遵守 IUCN 的具体条件。
- ADW 文本为 CC BY-NC-SA 条件、图片逐件授权；Cat Specialist Group 未确认批量复用许可。未批量镜像页面。
- GloBI 汇聚的互动记录许可随底层贡献者变化；当前仅保存内部候选，在核对单条来源和许可前不把它们当作可公开捕食关系。
- Commons、iNaturalist、Pexels、Sketchfab、Freesound 等媒体逐项授权。未将图片搜索结果或外链作为可发布素材。
- GBIF 全量观测已通过带 DOI 的异步下载取得；早期 API 样本仍保留，每物种最多 300 条，`api-collection.json` 保存抓取时的搜索计数。

## GBIF 全量观测下载

运行 `prepare_gbif_download.py` 生成 `config/gbif-download-request.json` 和 `reports/gbif-download-plan.json`。查询固定为先前采样所用的 43 个 GBIF Backbone 物种键，且要求有坐标；3 个未匹配的 MDD 学名列在计划中。GBIF 搜索 API 单页最多 300 条、最多检索到第 100,000 条，因此全量使用官方异步下载并取得 DOI。参见 [GBIF API 下载指南](https://techdocs.gbif.org/en/data-use/api-downloads)。

拥有 GBIF 账号后，可从环境变量设置 `GBIF_USERNAME`（用户名，不是邮箱）和 `GBIF_PASSWORD`，运行 `submit_gbif_download.py`；也可登录网页，打开计划文件中的 `websiteSearchUrl` 并从页面创建下载。下载任务完成后运行：

```sh
python3 data-pipeline/scripts/collect/fetch_gbif_download.py 下载任务key
```

脚本会校验 ZIP、记录数、唯一 GBIF ID、坐标范围、物种键、每条记录许可统计、SHA-256 和 DOI。完整 ZIP 保存在 Git 忽略的 `data/raw/gbif/downloads/`；Git 只保存下载请求、报告和可重复获取的 DOI。观测记录仍须经过数据质量、圈养与位置敏感性筛选才可上地图。

本次下载编号 `0004592-261203113834103`，DOI：[10.15468/dl.tgugve](https://doi.org/10.15468/dl.tgugve)。GBIF 元数据写 780,594 条；归档按带引号的 TSV/CSV 规则解析为 **780,569 条唯一记录**。2 条记录的 `locality` 字段含 25 个换行，恰好解释两种计数之差。以解析后的记录数为数据处理基数，详情见 `reports/gbif-full-download.json`。这 43 个查询分类键在归档的 `speciesKey` 字段中表现为 41 个键：`Felis lybica` 与 `Prionailurus javanensis` 的异名键归并到已包含的接受物种键；3 个未匹配的 MDD 学名仍未纳入下载。

后续数据清洗、实体对齐和图导出应在 `interim/`、`processed/`、`exports/` 中另建输出，保留原始快照不变。

## 首轮清洗

按顺序运行（仅使用 Python 标准库）：

```sh
python3 data-pipeline/scripts/clean/clean_mdd.py
python3 data-pipeline/scripts/clean/build_taxon_mapping.py
python3 data-pipeline/scripts/clean/clean_gbif_occurrences.py
python3 -m unittest discover -s data-pipeline/tests
```

- MDD 输出 `data/interim/mdd/v2.5/`：物种与国家分布声明。`?` 保留为 `uncertain`，`Domesticated` 不作国家。
- 映射输出 `data/interim/taxon-mapping/v2.5/candidates.csv`：GBIF、Wikidata、IUCN 候选与匹配状态。含受限 IUCN 派生字段，已被 Git 忽略；即使学名精确匹配，中文名及分类概念仍需审阅。
- GBIF 输出 `data/interim/gbif/<downloadKey>/occurrences.csv`：逐条保留来源 ID、日期、坐标、许可、质量类别与原因码。`accepted` 只表示满足本轮普通野生观测点规则，不代表许可已获公开批准。`coarse_only` 可用于适当的粗粒度分析，`review` 与 `excluded` 不进入默认点地图。`Felis catus` 归入 `excluded`，但仍保留记录供其他用途。
- 汇总报告位于 `reports/mdd-cleaning.json`、`reports/taxon-mapping.json`、`reports/gbif-cleaning.json`。GBIF 点图的 10 km 不确定度阈值是首轮可调整规则，改变后须重跑并比较报告。

## 第二轮候选清洗与发布审计

首轮结束后运行：

```sh
python3 data-pipeline/scripts/clean/audit_taxon_mapping.py
python3 data-pipeline/scripts/clean/audit_gbif_release.py
python3 data-pipeline/scripts/clean/clean_globi.py
python3 data-pipeline/scripts/clean/clean_traits.py
```

- 分类审阅队列写入 Git 忽略的 `data/interim/taxon-mapping/v2.5/review_queue.csv`；列出 GBIF 分类键碰撞、旧名、缺中文名、IUCN 无直接全球评估及跨版本等级差异。`reports/taxon-review.json` 只公开汇总数量。自动脚本不判定分类概念相同。
- `reports/gbif-release-audit.json` 按质量类别交叉统计许可和记录类型。当前 GBIF 简单 CSV 没有 `informationWithheld` 或 `dataGeneralizations`，所以不批准观测点公开发布；点位敏感性、来源数据集限制与署名展示需单独审阅。
- GloBI 候选写入 Git 忽略的 `data/interim/globi/`；只保留 `eats`、`preysOn` 作为待审捕食候选，`parasiteOf` 排除。原响应没有逐行研究标题及权利证据，因此没有已批准捕食关系。
- EltonTraits 和 PanTHERIA 候选写入 Git 忽略的 `data/interim/traits/`。只从 PanTHERIA 字段后缀读取单位，将 `-999` 当缺失码；旧学名、数据来源、插补、统计口径与跨来源冲突仍须核对，当前没有已批准的数值事实。

## 剩余来源的自动清洗与整体闸门

```sh
python3 data-pipeline/scripts/clean/normalize_mdd_regions.py
python3 data-pipeline/scripts/clean/audit_gbif_collisions.py
python3 data-pipeline/scripts/clean/validate_iucn_index.py
python3 data-pipeline/scripts/clean/clean_wikidata.py
python3 data-pipeline/scripts/clean/clean_traits.py
python3 data-pipeline/scripts/clean/audit_cleaning_completion.py
```

- `config/mdd-region-codes.json` 完整覆盖 MDD 的 152 个分布地名，输出 `data/interim/mdd/v2.5/region_distribution.csv`。代码表示地区而不是主权判断；Kosovo 使用 CLDR `XK`，其余为 ISO 3166-1 两字母代码。原名称及 `uncertain` 限定保留。
- GBIF 两个分类键同时对应不同 MDD 物种。`reports/gbif-collision-names.csv` 汇总归档中的原始学名作为审阅证据，不能仅凭原始名字自动断言分类概念相同。
- IUCN 索引验证涵盖评估 ID、日期、等级和子表外键，并在 Git 忽略的 `data/interim/iucn/2026-2/clean/` 去除完全重复的子表记录。受限原响应和旧索引不改动。
- Wikidata `P225` 选取未弃用的精确学名声明，保存 QID、声明 GUID、修订号和中文标签候选。中文名仍须人工确认。
- 特征候选对数值字段做基本范围校验，解析 EltonTraits 来源表，标出属/科平均值；仅保留源表明确给出的单位，其他单位与统计口径待审核。
- `reports/cleaning-completion.json` 核对已实施范围的跨来源数量与尚待审事项。当前范围的自动校验通过，但全量字段、科学证据及公开权利审阅尚未完成，不能把候选关系或地图点作为已批准的正式图谱事实。

## 分类概念决策

`config/taxon-decisions-v2.5.json` 固定 MDD v2.5 与 GBIF/IUCN 的名称决策，并由 `build_taxon_mapping.py` 对 MDD 分类说明及 GBIF 原响应逐项验证。五个仅因属名或词尾变动产生的 GBIF 匹配已批准；三个涉及 MDD 物种拆分的 GBIF 映射及三个未匹配名称维持隔离。`Felis lybica/F. silvestris`、`Prionailurus javanensis/P. bengalensis` 共用的 GBIF 分类键仍按键隔离，原始学名只作审阅证据，不自动改写物种概念。

```sh
python3 data-pipeline/scripts/clean/build_taxon_mapping.py
python3 data-pipeline/scripts/clean/audit_taxon_mapping.py
python3 data-pipeline/scripts/clean/align_iucn_alias.py
python3 data-pipeline/scripts/clean/clean_gbif_occurrences.py
python3 data-pipeline/scripts/clean/audit_gbif_release.py
python3 data-pipeline/scripts/clean/audit_cleaning_completion.py
```

IUCN 的 `Caracal aurata` 最新全球评估按 MDD 明载的名称变更与 `Caracal auratus` 对齐，写入 Git 忽略的 `data/interim/iucn/2026-2/clean/aligned_latest_global_assessments.csv`；其余未直接匹配的评估不跨拆分物种归并。`Felis catus` 为家养物种，不将其无野生全球评估视作缺失。对齐并不授予 IUCN 数据公开导出的权利。

## 可用的首版核心数据

`python3 data-pipeline/scripts/clean/build_core_release.py` 生成 `data/processed/mdd-v2.5-core/`：63 个分类节点（1 科、2 亚科、14 属、46 物种）、756 条来源报告的地区声明和含 SHA-256、来源 DOI、CC BY 4.0 署名及修改说明的清单。此核心数据只使用 MDD，能够独立用于分类图；其他来源仍保留各自审阅和授权门槛，不能借核心数据的许可发布。

`python3 data-pipeline/scripts/clean/project_conservation_status.py` 在 Git 忽略的 IUCN 本地清洗层生成 46 行状态投影：38 行有已对齐的正式全球评估、1 行家养不适用、1 行仅有 MDD 旧概念转引、6 行无已对齐正式评估。正式 IUCN 等级与 MDD 二手快照分别保留；该投影不进入开放核心数据。

本机保有 Git 忽略的 IUCN 原快照时，可运行 `python3 data-pipeline/scripts/clean/run_cleaning.py` 顺序重建全部当前清洗产物、校验原始文件和执行测试。脚本最后读取 `reports/cleaning-completion.json`，明确区分核心数据已可用与整体清洗尚未完成。

`clean_mdd_auxiliary.py` 另外分离 46 条模式产地、66 条英文别名和 24 条亚种原文。模式产地中 5 条有源文件坐标，但都标明不是一般观测点；亚种原文含异名及化石内容，未审核为规范亚种节点。

`audit_wikidata_claims.py` 单列 P18 媒体、P141 状态、P171 上级分类及 P105 等级候选，保留声明 GUID 与引用数量。Commons 文件授权、评估范围及跨分类概念仍需审查，故这些声明不进入开放核心数据。

`inventory_trait_fields.py` 盘点 EltonTraits 与 PanTHERIA 的全部非身份字段，共 2,031 个非缺失单元格；`clean_traits.py` 对其中选定的 744 个数值候选执行字段级校验。盘点表不是可直接导入的生物事实，其余字段仍需数据字典、单位和统计口径审阅。

## Neo4j 导入前数据包

运行 `python3 data-pipeline/scripts/prepare/run_preimport.py` 完整重建并验收；已有清洗层可加 `--from-interim`。产物位于 `exports/neo4j-preimport/public/` 与被 Git 忽略的 `private/`，分别包含节点、关系、类型清单、校验和和质量报告。默认不会连接 Neo4j。

公开核心有 63 个分类节点、819 条国家／大洲分布投影及来源声明；本机扩展有 38 份正式评估与 159,843 条不公开观测，候选和拒绝记录单独对账。此为 `passed_with_quarantine` 交付，不能把待核实科学证据或授权解释为已批准。

完整范围、复验及后续导入方法见 [Neo4j 导入前数据包验收说明](../documents/Neo4j导入前数据包验收说明.md)。

### 课程汇报统一导入入口

`exports/neo4j-preimport/formal/` 已合并 public 与 private 的全部已接纳图数据，不需要再分别导入。原始事实仍为 482,939 个节点、969,095 条关系，包括分类、地区分布、正式保护评估、栖息地、威胁及合格观测；`preimport-5-zh` 另加独立的中文展示层节点／关系（编辑层统计见 manifest），并随包导出共享展示词表 `display-vocabulary.json`；`private/review/` 候选不参与合并。

`python3 data-pipeline/scripts/prepare/import_package.py` 默认预检 formal；以后实际入库时加 `--execute`。formal 是独立的节点／关系包，保留原有溯源、许可与坐标标记，本地生成且不纳入 Git；完整重建命令会自动重新生成并验收。

### 中文展示词表与重建

`config/zh/` 保存逐条可审阅的中文词表（物种、高阶分类、地区、IUCN 栖息地/威胁、枚举与展示术语），含原始名称、中文名、依据链接、采用方式、审核状态与备注。`scripts/prepare/localization.py` 在构建时读取词表，向节点和关系增补 `nameZh`、`populationTrendZh`、`suitabilityZh` 等展示字段；中文名来源写入独立的 `source:localization` / `localization:zh-v4` 发布链，不混入 MDD/IUCN/GBIF 生物事实来源。46 个物种均有中文名；`Leopardus garleppi` 采用“北方潘帕斯猫”（项目译名，非统一规范中文名），出处与翻译依据记录在词表及独立编辑层中。

```sh
python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim
# 覆盖率与未解决项：data-pipeline/reports/zh-coverage.json
```

词表修正后只需重建，不要手工改 `exports/` 中的 CSV。中文名不作为唯一键；底层 ID、代码、关系类型、数值、坐标与 factKey 不变。词表说明见 `config/zh/README.md`。

`zh-v3` 新增 7 种 `basisOfRecord`、2 种 `presenceQualifier`、36 种 GBIF `issues` 代码及分类／状态枚举的项目译名，并补齐 91 个实际属性名的中文标题（按节点／关系上下文解析 `scope` 等同名字段）。这些代码映射以每个包根目录的 `display-vocabulary.json` 随包导出，登记在 manifest 校验和中；每个词条保留 `keyField` 指定的原始取值，可独立解析。展示方按“实体类型／关系类型／字段名／原始值”读取，不需要为 159,843 条观测逐条生成 `*Zh` 属性。词表提供 `resolve_enum`、`resolve_display_enum`、`resolve_issues`、`resolve_field_title` 等统一解析入口；未知代码回退原代码并记录缺口，缺失保持缺失，只有来源明确为 `Unknown` 才展示“未知”。`config/zh/fact-baseline.json` 用逐表内容指纹核对中文化前的原始事实；`reports/zh-reproducibility.json` 保存两次完整构建的指纹，不一致时验收命令失败。
