# 中文展示词表（zh-v4）

本目录是课程展示层的独立词表，供 `scripts/prepare/localization.py` 在构建导入包时读取。**它不是新的数据源，也不产生新的生物事实**：物种分类固定为 MDD v2.5，IUCN 栖息地／威胁沿用 2026-2 本地评估清洗层的代码与英文原术语，地区沿用 `config/mdd-region-codes.json` 的 ISO/CLDR 代码。zh-v3 在 v2 基础上补充代码与枚举值的展示映射及上下文字段标题；**不向 159,843 条观测逐条添加 `*Zh` 属性**。

| 文件 | 覆盖 | 键 |
|---|---|---|
| `species.json` | 46 个物种 | MDD id |
| `higher-taxa.json` | 科 1、亚科 2、属 14 | `<rank>:<学名>` |
| `regions.json` | 152 国家／地区 + 5 大洲 | ISO 代码、`XK`、`continent:<token>` |
| `habitats.json` | 53 个 IUCN 栖息地类别 | IUCN 代码 |
| `threats.json` | 79 个 IUCN 威胁类别 | IUCN 代码 |
| `enums.json` | 23 组有限枚举：种群趋势、保护等级、适宜性/季节性、威胁时间/范围，以及本次新增的 `basisOfRecord`（7）、`presenceQualifier`（2）、`issues`（36）、`taxonRank`、`regionKind`、`assessmentScope`、`reviewStatus`、`importRunStatus`、`rightsStatus`、`occurrenceStatus`、`valueKind`、`extractionMethod`、`sourceKind`、`recordSourceKind`、`codeSystem`、`retrievedAtBasis`、`layer` | 原始代码或原英文值（`keyField`） |
| `display-terms.json` | 90 个通用字段标题、25 个上下文标题、20 个关系标题；上下文枚举解析与回退顺序 | 属性名、`节点类型.字段`、`关系类型.字段` |
| `fact-baseline.json` | 中文化前 26 张表的内容指纹 | 表路径 |

每条记录字段：

- 原始名称（`scientificName` / `nameEn` / `candidate` / `valueEn`）与中文名（`nameZh` 等）。
- `method`：**来源名称（人工校订）**、**人工校订（来源别名或中文资料）**、**项目翻译**、**项目译名**、**项目翻译（GBIF BasisOfRecord 官方定义）**、**项目翻译（GBIF OccurrenceIssue 官方定义）**等。除来源已有的中文标签外，均为项目层面的展示译名，不声称是 MDD、IUCN、GBIF 或其他机构的官方中文名称。
- `basis`、`sourceUrl`：依据说明与来源链接；`status`：`accepted` 或 `unresolved`；`note`：审核备注与未采用原因。
- 新枚举词条另有 `definitionEn`（引用官方英文定义）、`category`（issue 的错误／推断／修正／缺失／可疑展示分类，非 GBIF 官方字段）。

审核规则：中文候选逐条核对 MDD v2.5 学名与 P225 精确匹配，检查属种等级、旧名、拆分种、繁简体与同名。拒绝的候选包括 `Caracal caracal` 的“狞猫属”（属级误用）、`Felis catus` 的拉丁学名、`Puma concolor` 的“美洲金猫属”（属级误用）以及把拉丁名当中文名的条目。繁体候选统一转为简体。`Leopardus garleppi` 在 zh-v4 采用“北方潘帕斯猫”（项目译名，非统一规范中文名），依据 Panthera 秘鲁指南的中文“潘帕斯猫”和 MDD 英文别名 Northern Pampas Cat 添加区分性译词“北方”。

翻译层溯源与原始生物事实来源分开：构建时写入独立的 `source:localization` / `localization:zh-v4` 发布节点，逐条生成带 `layer=editorial` 的 SourceRecord 和 Statement；它们与 MDD／IUCN／GBIF 的来源节点、声明和关系分开统计。词表文件校验和写入各包 `manifest.json`，重复构建使用稳定 ID，不重复增加声明。

## 代码与枚举展示的引用方式

构建时另导出一个自包含的只读旁表 `display-vocabulary.json`，位于每个包根目录，登记在 `manifest.json.displayVocabulary` 与 `manifest.files` 中。每个枚举词条保留 `keyField` 指定的原始取值（例如 `populationTrend` 的 `valueEn=Decreasing`），供独立展示程序按原值查找中文；还包含中文名、官方英文定义（若有）、字段标题、上下文解析规则和回退策略。**不包含任何图节点或关系**，不参与事实基线比对。

前端或后端也可直接复用 `scripts/prepare/localization.py` 的统一入口（Python 实现为规则参考，导出 JSON 可供其他语言按同一规则实现）：

| 函数 | 行为 |
|---|---|
| `resolve_enum(vocab, group, raw, gaps=None)` | 已知值返回词表中文；未知代码回退原代码并追加覆盖缺口；`None`/`''` 保持缺失；仅来源为 `Unknown` 且有词条时返回“未知”。 |
| `resolve_display_enum(display, group, raw)` | 仅使用随包导出的 JSON 解析原值；与源词表解析结果逐组核对。 |
| `resolve_issues(vocab, values, gaps=None)` | 列表逐项解析，返回 `[{code, nameZh, mapped, category}]`，保留全部原代码；缺失列表返回 `None`。 |
| `resolve_field_title(vocab, field, entity=None, relation=None)` | 先按 `关系类型.字段`／`节点类型.字段` 选上下文标题，再按通用标题，最后回退原字段名。 |
| `resolve_relation_title(vocab, relation)` | 关系类型中文标题，未知回退原关系名。 |
| `enum_group_for(vocab, field, entity=None, relation=None)` | 按上下文将字段名映射到唯一枚举组；`scope` 等无通用映射，必须给出上下文。 |

`scope`、`status`、`name`、`kind`、`code` 等同名字段在 `display-terms.json.ambiguousFields` 中列出；例如 `Assessment.scope`（评估范围，取值 `global`→全球）与 `IDENTIFIES_THREAT.scope`（威胁影响范围，沿用 IUCN 威胁范围词表）分别解析，不做无上下文合并。`reported` 只表示“来源报告分布”，不升级为“已确认原生分布”；`uncertain` 明确表示来源带不确定性。质量标记只解释代码，不重新清洗、不重新判定观测是否合格；`COORDINATE_ROUNDED` 是坐标取整（修正），不是坐标错误；无标记不等于已证明完全正确。

## 覆盖与未使用条目

`reports/zh-coverage.json` 从实际正式包统计，不按词表条目数冒充覆盖：

- `basisOfRecord`：7 个实际值、7 个已覆盖，涉及 159,843 条观测。
- `presenceQualifier`：`reported` 751 条、`uncertain` 68 条，共 819 条 REPORTED_IN。
- `issues`：36 个实际代码、36 个已覆盖，涉及 157,539 条观测（279,650 次代码出现，66,902 条多标记，最多 7 项/条）。
- 其余每组枚举的实际取值、覆盖量、出现次数与未使用词条见 `enumCoverage`。未使用词条单独列出：`conservationStatus` 的 `CR/DD/EW/EX`、`rightsStatus` 的 `unknown`；它们不计入实际覆盖，也不从词表删除。
- `fieldTitleCoverage`：正式包 91 个实际属性名全部有标题（25 个上下文标题 + 76 个通用回退字段）。

字段标题中文化不等于翻译字段内容：拉丁学名、文献作者、引用原文、分类备注正文、模式产地正文与亚种原文保持原样。

## 官方定义依据

- Darwin Core `basisOfRecord`：https://dwc.tdwg.org/terms/#dwc:basisOfRecord
- GBIF `BasisOfRecord` 枚举定义（含 MATERIAL_CITATION / OCCURRENCE 等易混值）：https://gbif.github.io/gbif-api/apidocs/org/gbif/api/vocabulary/BasisOfRecord.html
- GBIF `OccurrenceIssue` 枚举定义（36 个 issue 代码逐条核对）：https://gbif.github.io/gbif-api/apidocs/org/gbif/api/vocabulary/OccurrenceIssue.html
- GBIF `occurrenceStatus` 枚举：https://api.gbif.org/v1/enumeration/basic/OccurrenceStatus

引用官方英文定义后自行翻译的中文均为项目译名。IUCN 威胁代码 5.3、5.4 的末级译义仍按父级语义解释；两条拆分种中文名依据可定位的中文资料。

`fact-baseline.json` 固定上次提交（`2006188`）的原始图事实逐表 SHA-256；校验器去除新增的中文展示字段与编辑层，再比对全部 26 张原有表的内容。`ImportRun` 与 `INGESTED_IN` 随发布版本变化，因此不纳入内容指纹。换用新的原始数据快照时，需要重新建立基线。

重建确定性证据保存在 `reports/zh-reproducibility.json`，记录两次完整构建的文件指纹；两次不一致时验收命令失败，不写入成功验收报告。

## zh-v4 物种名称增补

`Leopardus garleppi` 的“北方潘帕斯猫”为项目译名，非统一规范中文名。Panthera《Guía de identificación de partes de félidos, Perú》(2022)，印刷第30页（PDF第33页）将该物种中文列为“潘帕斯猫”；MDD 别名 Northern Pampas Cat 为“北方”的翻译依据，以区别 `Leopardus pajeros`。来源：https://panthera.org/sites/default/files/cwc/FieldGuides_GuiadeIdentificacion_Peru.pdf#page=33 和 https://www.mammaldiversity.org/taxon/1005995/ 。词表 SourceRecord ID 纳入发布版本，避免新版本覆盖旧发布的来源记录和校验和。
