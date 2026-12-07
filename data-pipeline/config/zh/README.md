# 中文展示词表（zh-v2）

本目录是课程展示层的独立词表，供 `scripts/prepare/localization.py` 在构建导入包时读取。**它不是新的数据源，也不产生新的生物事实**：物种分类固定为 MDD v2.5，IUCN 栖息地／威胁沿用 2026-2 本地评估清洗层的代码与英文原术语，地区沿用 `config/mdd-region-codes.json` 的 ISO/CLDR 代码。

| 文件 | 覆盖 | 键 |
|---|---|---|
| `species.json` | 46 个物种 | MDD id |
| `higher-taxa.json` | 科 1、亚科 2、属 14 | `<rank>:<学名>` |
| `regions.json` | 152 国家／地区 + 5 大洲 | ISO 代码、`XK`、`continent:<token>` |
| `habitats.json` | 53 个 IUCN 栖息地类别 | IUCN 代码 |
| `threats.json` | 79 个 IUCN 威胁类别 | IUCN 代码 |
| `enums.json` | 种群趋势、保护等级、栖息地适宜性/季节性、威胁时间/范围 | 代码或原英文值 |
| `display-terms.json` | 关系与字段展示词、缺失回退策略 | 关系类型／属性名 |

每条记录字段：

- 原始名称（`scientificName` / `nameEn` / `candidate` / `valueEn`）与中文名（`nameZh` 等）。
- `method`：**来源名称（人工校订）**、**人工校订（来源别名或中文资料）**、**项目翻译**、**项目译名**。除来源已有的中文标签外，均为项目层面的展示译名，不声称是 MDD、IUCN 或其他机构的官方中文名称。
- `basis`、`sourceUrl`：依据说明与来源链接；`status`：`accepted` 或 `unresolved`；`note`：审核备注与未采用原因。

审核规则：中文候选逐条核对 MDD v2.5 学名与 P225 精确匹配，检查属种等级、旧名、拆分种、繁简体与同名。拒绝的候选包括 `Caracal caracal` 的“狞猫属”（属级误用）、`Felis catus` 的拉丁学名、`Puma concolor` 的“美洲金猫属”（属级误用）以及把拉丁名当中文名的条目。繁体候选统一转为简体。`Leopardus garleppi` 因缺少可靠中文名保持 `unresolved`，不写 `nameZh`，展示先回退英文名，再回退学名。

翻译层溯源与原始生物事实来源分开：构建时写入独立的 `source:localization` / `localization:zh-v2` 发布节点，逐条生成带 `layer=editorial` 的 SourceRecord 和 Statement；它们与 MDD／IUCN／GBIF 的来源节点、声明和关系分开统计。词表文件校验和写入各包 `manifest.json`，重复构建使用稳定 ID，不重复增加声明。

威胁代码 5.3 的父级为伐木与木材采集，5.4 为捕捞与水生资源采集。末级英文常只写利用方式，中文译名须结合父级语义；参见 IUCN 威胁分类方案。

已修正的威胁译义与中文名称依据：5.3 子类按“伐木与木材采集”解释，5.4 子类按“捕捞与水生资源采集”解释；词表链接到 IUCN 分类方案。`Leopardus fasciatus` 的中文名依据为 iNaturalist 简体中文分类页，`Leopardus pardinoides` 的中文名依据为 Edgepedia 中文豹猫属资料；MDD 仍是分类权威。

`fact-baseline.json` 固定上次提交（`2006188`）的原始图事实逐表 SHA-256；校验器去除新增的中文展示字段与编辑层，再比对全部 26 张原有表的内容。`ImportRun` 与 `INGESTED_IN` 随发布版本变化，因此不纳入内容指纹。换用新的原始数据快照时，需要重新建立基线。

重建确定性证据保存在 `reports/zh-reproducibility.json`，记录两次完整构建的文件指纹。
