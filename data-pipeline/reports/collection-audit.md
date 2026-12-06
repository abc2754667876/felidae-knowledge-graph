# 原始数据采集核查

采集日期：2026-12-06（本地日期）。机器可读逐文件来源、许可、字节数和 SHA-256 见 `collection.json`、`api-collection.json`、`globi-collection.json`、`iucn-collection.json` 与 `iucn-alias-candidates.json`。所有 453 个已登记原始文件通过校验，无下载失败。IUCN 原始文件仅在本地保留并被 Git 忽略。

## 固定发布原档

| 来源 | 实收 | 核查结果 |
|---|---|---|
| MDD v2.5 | 主表 6,904 行、52 列；同义名称表 66,616 行、44 列；META 95 行；模式标本元数据、发布配置和 Zenodo 记录 | Felidae 原字段切片 46 行，14 属、2 亚科，45 野生、1 家养，46 条 `extinct=0` |
| EltonTraits | `MamFuncDat.txt` 5,403 行及来源表、Figshare 元数据 | 原始特征未对齐 MDD，插补或旧名尚未审阅 |
| PanTHERIA | 2.95 MB 原 ZIP 及 Figshare 元数据；内含两版 PanTHERIA 表与同义名文件 | 保留完整档案，尚未选定版本或解释缺失码 |

## 动态 API 快照

| 来源 | 实收 | 解释边界 |
|---|---|---|
| Wikidata | 46 个 MDD 接受学名均有 P225 候选实体；保存查询 JSON 与实体完整 claims JSON | 只是学名匹配候选，中文名、P141、P18 等须逐项对齐和审阅 |
| GBIF 分类匹配 | 46 条响应：35 条 `EXACT/ACCEPTED`，6 条 `EXACT/SYNONYM`，1 条 `FUZZY/SYNONYM`，1 条 `FUZZY/ACCEPTED`，3 条未匹配 | 35 条可进入后续常规对齐；其余 11 条需分类概念审阅，不能自动当作 MDD 同一物种 |
| GBIF 观测 API | 对 43 个匹配结果取得 9,799 条有坐标记录，单物种最多 300 条；API 报告相关总记录数合计 782,335 | 样本只占 API 报告总数约 1.25%，不是全量观测、真实分布面或丰度；其中 CC BY-NC 7,358、CC BY 1,597、CC0 844 条，后续公开需按记录许可处理 |
| GBIF DOI 全量下载 | [10.15468/dl.tgugve](https://doi.org/10.15468/dl.tgugve)，下载编号 `0004592-261203113834103`；归档 69,699,351 字节，按 TSV/CSV 规则解析 780,569 条唯一观测，覆盖 1,716 个来源数据集 | 43 个匹配分类键及有坐标条件；所有记录有合法坐标和预期物种键。CC BY-NC 269,351、CC BY 341,505、CC0 169,713。观测仍需后续清洗和许可核对 |
| GloBI | 46 个 MDD 学名的 `eats` API 响应，共 6,400 条候选行，单学名最多 1,000 条 | 包含粗粒度猎物分类与可能的异名，底层研究权利未逐项核查；尚无已确认捕食边 |
| IUCN Red List v4 | 2026-2 版本；46 个 MDD 学名查询、286 份唯一正式评估详情；另外对 3 个旧名候选查询并取得 12 份评估详情 | 37 个 MDD 学名有直接匹配的最新全球评估；旧名结果暂不自动归并。原响应和派生表均在 Git 忽略目录，不能作为开放原始数据包发布 |

IUCN 本地索引 `data/interim/iucn/2026-2/` 含 46 行物种对照、613 行威胁、380 行栖息地及 384 行保护行动，均可回溯到 `assessmentId`、评估 URL 和原始响应。37 个直接匹配的最新全球等级为 LC 15、NT 5、VU 13、EN 4；种群趋势为下降 25、未知 7、稳定 4、上升 1。IUCN 查询响应会按范围重复同一个评估 ID，索引按 ID 去重。

GBIF 下载元数据报告 780,594 条，归档实际解析为 780,569 条唯一 `gbifID`。核查证实 2 条记录的带引号 `locality` 字段共含 25 个内嵌换行；文件物理行数减表头正好是 780,594。报告同时保留两种计数，后续处理应使用解析后的 780,569 条。归档中的 `speciesKey` 有 41 种；`Felis lybica` 和 `Prionailurus javanensis` 异名键映射到已包含的接受物种键。3 个 GBIF 未匹配 MDD 名称经精确学名出现计数查询均为 0，不自动补入其他分类概念。

未取得直接最新全球评估的 9 个 MDD 名称：`Caracal auratus`、`Felis catus`、`Leopardus braccatus`、`Leopardus colocola`、`Leopardus fasciatus`、`Leopardus garleppi`、`Leopardus pajeros`、`Leopardus pardinoides`、`Prionailurus javanensis`。其中旧名查询 `Caracal aurata`、`Leopardus colocolo` 分别找到 6 份历史/当前评估；`Leopardus munoai` 未找到。分类概念待审阅，不能仅凭相近学名自动赋予等级。

## 阻塞与后续采集入口

1. GBIF 全量观测：已取得 DOI 归档和本地完整快照；后续需执行日期、来源、圈养、坐标质量及敏感点过滤。搜索 API 的 100,000 条查询硬上限已通过异步下载解决。
2. IUCN 正式保护评估：已取得 2026-2 的上述原始响应及本地索引。后续需审阅 9 个未直接匹配的分类概念、确认数据缓存与公开展示条件；MDD `iucnStatus` 仍是转引值。
3. ADW、Cat Specialist Group 与多媒体：先确认页面或单件素材的许可和引用；目前没有作为可发布知识事实的批量快照。GloBI 候选须核对底层来源后才可用于公开事实。

本阶段只完成**原始数据采集**。清洗、实体对齐、知识融合、图片授权、Neo4j 导出和正式评估还未执行，不能把原始候选计作已审阅知识图谱事实。
