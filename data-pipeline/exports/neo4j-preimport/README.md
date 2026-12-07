# Neo4j 导入前数据包

发布版本：`preimport-4-zh`（`formal` 包标识 `preimport-4-zh-formal`）。`preimport-1` 为中文化前版本；`preimport-3-zh` 增加展示中文字段与独立编辑层溯源；本版新增共享代码／枚举展示词表，属于新的不可变发布，不改变任何 MDD 物种 ID、地区代码、IUCN 分类代码、关系类型、数值或坐标。

- **formal：课程项目的统一正式导入包**，已合并 public 与 private 的全部已接纳节点、关系和证据链，无需再分别导入两包；`dependencies` 为空。
- public：MDD v2.5 开放核心。使用本目录下 manifest.json 和 quality.json 验收。
- private：本机受限扩展，包含 IUCN 派生内容和未获准公开的坐标；禁止默认作为开放包分享。依赖 public。
- review 是隔离候选；导入器只读取 nodes 和 relationships。

本包采用 UTF-8 CSV + 类型化 propertiesJson，配套脚本为项目 `data-pipeline/scripts/prepare/`。不能直接用 neo4j-admin CSV 导入。正式数据库导入尚未执行。

## 中文展示层

中文词表位于 `data-pipeline/config/zh/`，由构建脚本统一读取，不手工修补导出 CSV。新增属性包括 Species/Family/Subfamily/Genus/Region/Habitat/Threat/ConservationStatus 的 `nameZh`、Assessment 的 `populationTrendZh`，以及 OCCUPIES / IDENTIFIES_THREAT 关系上的 `suitabilityZh`、`seasonZh`、`timingZh`、`scopeZh`。底层属性名、关系类型、分类代码和 factKey 均不变。

中文名与译名来源单独建模：`source:localization` → `localization:zh-v3` → 带 `layer=editorial` 的 SourceRecord/Statement，再指向对应实体；它们与 MDD / IUCN / GBIF 的生物事实来源不混用。正式包中原始事实基线仍为 482,939 节点、969,095 关系；编辑层另增加 367 个 SourceRecord 和 394 条 Statement（含其结构边），在 manifest 与验收报告中单独统计。

本版另随每个包导出 `display-vocabulary.json`（只读旁表，登记在 `manifest.json.displayVocabulary` 与文件校验和中）：7 种 `basisOfRecord`、2 种 `presenceQualifier`、36 种 GBIF `issues` 代码及分类／状态枚举的项目译名，另有 91 个字段的中文标题与上下文解析规则。词条保留 `keyField` 指向的原值，例如种群趋势的 `valueEn=Decreasing`，展示方按“实体／关系类型 + 字段名 + 原值”查表；未知代码回退原代码，缺失保持缺失，只有来源明确为 `Unknown` 才展示“未知”。不向观测逐条增加 `*Zh` 属性，也不新增图节点或关系。

覆盖情况：46 个物种中 45 个有中文名，`Leopardus garleppi` 无可靠中文名，保留缺失并按 `nameEn` → `scientificName` 回退；152 个国家／地区 + 5 大洲、53 个栖息地、79 个威胁、17 个高阶分类、5 个保护等级、38 份评估的种群趋势均已覆盖。中文覆盖与未解决项见 `data-pipeline/reports/zh-coverage.json`。

从项目根目录运行：

```sh
# 从清洗层重建并验收（含中文化）
python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim

# 离线预检 formal；不会连接 Neo4j
python3 data-pipeline/scripts/prepare/import_package.py
```

默认目标为 formal，仅做离线预检，不连接数据库。formal 不含 review 候选；来源、许可和 isPublic 标记保持原值。完整契约及命令见项目 `documents/Neo4j导入前数据包验收说明.md`。

MDD 署名：Mammal Diversity Database, American Society of Mammalogists，v2.5，DOI 10.5281/zenodo.21654811，CC BY 4.0。修改包括猫科筛选、学名规范化、类型转换、地区编码、证据声明、属性图投影及展示层中文增补。IUCN 分类中文名为项目翻译，不是 IUCN 官方中文名称；MDD 转引的保护等级不代表本项目取得正式 IUCN 评估的公开再发布许可。
