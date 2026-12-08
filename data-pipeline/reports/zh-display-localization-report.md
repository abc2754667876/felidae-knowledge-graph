# 中文展示映射覆盖报告（zh-v4 / preimport-5-zh-formal）

统计来源：`data-pipeline/exports/neo4j-preimport/formal/` 的实际 CSV，不是词表条目数。机器可读明细见 `data-pipeline/reports/zh-coverage.json`。

## 五项覆盖

| 项目 | 实际值/属性数 | 已覆盖 | 涉及记录 | 说明 |
|---|---:|---:|---:|---|
| `Occurrence.basisOfRecord` | 7 | 7 | 159,843 | HUMAN_OBSERVATION 73,861；MACHINE_OBSERVATION 77,770；PRESERVED_SPECIMEN 7,660；MATERIAL_CITATION 436；OCCURRENCE 104；MATERIAL_SAMPLE 9；OBSERVATION 3 |
| `REPORTED_IN.presenceQualifier` | 2 | 2 | 819 | `reported` 751（来源报告分布，不升级为原生分布）；`uncertain` 68（来源不确定） |
| `Occurrence.issues` | 36 | 36 | 157,539 观测 / 279,650 次代码出现 | 66,902 条多标记，最多 7 项；2,304 条无标记（不等于已证明正确） |
| 分类及状态枚举 | 23 组 | 23 组实际值全覆盖 | — | `Taxon.rank` 4 值/63 节点；`Region.kind` 2 值/157 地区；`Assessment.scope=global` 38；`IDENTIFIES_THREAT.scope` 4 值/405 关系；`reviewStatus=accepted` 163,161；`ImportRun.status=prepared` 2；`rightsStatus` 3 个实际值 |
| 字段标题 | 91 个实际属性名 | 91 | — | 25 个上下文标题 + 76 个通用标题回退；无未命名属性 |

未使用的既有词条（不计入实际覆盖）：`conservationStatus` 的 `CR/DD/EW/EX`、`rightsStatus` 的 `unknown`。46 个物种中文名均已覆盖；`Leopardus garleppi` 在 zh-v4 采用“北方潘帕斯猫”（项目译名，非统一规范中文名）。本次新增术语均已按 GBIF 官方英文定义核对并标为项目译名，无新增未解决术语。

## 易混概念处理

- `MATERIAL_CITATION`：文献中对标本或其部分的引证，不是野外目击；`MATERIAL_SAMPLE`：从标本或环境取样形成的记录，不是活体观察；`OCCURRENCE`：记录方式未明的泛义出现记录；`PRESERVED_SPECIMEN`：保存标本，不是活体观察。
- `COORDINATE_ROUNDED`：坐标取整（修正类），不是坐标错误；`CONTINENT/COUNTRY_DERIVED_FROM_COORDINATES`、`OCCURRENCE_STATUS_INFERRED_FROM_INDIVIDUAL_COUNT`、`TAXON_MATCH_HIGHERRANK`：推断类；`PRESUMED_*`、`*_MATCH_FUZZY`、`AMBIGUOUS_*`：可疑类；`*_INVALID`、`*_MISMATCH`：错误类；`*_NOT_FOUND`、`*_MATCH_NONE`：缺失类。
- `Assessment.scope` 与 `IDENTIFIES_THREAT.scope` 分别映射到 `assessmentScope` 与 `threatScope`；`scope/status/name/kind/code` 均无无上下文的枚举合并。
- 字段标题中文化不等于翻译内容：拉丁学名、文献作者、引用原文、分类备注正文、模式产地正文、亚种原文均未翻译。

## 构建、验证与预检

- 完整重建命令：`python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim --record-reproducibility`。两次真实完整构建的文件/计数指纹均为 `1b919c2566d5a359443ad187f35c6a86820242686f879bada7b8afeb4700f4b3`，`identical=true`；不一致时命令失败，不写成功验收报告。
- 三个包（public/private/formal）独立验收均 `passed=true`；正式包逐项检查全部 23 组实际枚举值及随包词表解析结果，检查项为 `all_actual_enum_values_resolve_23_groups`，展示词表登记与内容也通过；事实基线 26 张表 SHA-256 全部一致，原始事实仍为 482,939 节点 / 969,095 关系；编辑层为 368 SourceRecord / 395 Statement（各增加 1 条）。
- 回归测试：31 项全部通过（含 7 种记录类型、36 种 issue 代码、多值不丢项、上下文 `scope`、未知回退、缺失与来源 Unknown 区分、reported 非原生分布、独立导出词表回放、构建不一致门禁、事实指纹）。
- 默认导入器离线预检：`import_package.py` 返回 `passed=true, databaseImportExecuted=false`。未连接 Neo4j，未执行入库。

## 版本与使用

- 词表版本 `zh-v4`，指纹 `dd3105387d3043773c8813c10d5f064915b33e33035cf36d087da7eead5d56bd`。
- 正式包 `preimport-5-zh-formal`，位置 `data-pipeline/exports/neo4j-preimport/formal/`，`dependencies=[]`。
- 展示词表：`formal/display-vocabulary.json`（SHA-256 `8738331f9fc8f6c1bbbc36c96058f9d188be1c03acc4fe7cd61ef8eee510cc28`，54,940 字节），已登记到 manifest。每条枚举保留 `keyField` 指定的原值，例如 `populationTrend` 的 `valueEn=Decreasing`；Python 侧可调用 `localization.resolve_display_enum` 仅凭此文件解析，也可复用 `resolve_enum/resolve_issues/resolve_field_title/resolve_relation_title`；其他语言按导出的 `resolutionOrder`、`valueResolution`、`enumContexts` 实现同一规则。

## zh-v4 名称增补与服务器同步（2026-12-08）

- 目标：`mdd:1005995` / `Leopardus garleppi` / `Northern Colocolo`；中文展示名“北方潘帕斯猫”为项目译名，非统一规范中文名。Panthera 秘鲁指南原文为“潘帕斯猫”，MDD 英文别名 Northern Pampas Cat 提供“北方”的区分性翻译依据。来源原文与项目译名分开记录在词表中。
- 本地发布：`preimport-5-zh-formal` / `localization:zh-v4`，46/46 物种有中文名，483,704 节点 / 970,622 关系。26 张表的原始生物事实指纹保持一致。
- 来源记录的 ID 现纳入编辑层发布版本，避免覆盖旧版本的来源文件校验和。旧完整包与旧 Excel 已备份于本机项目目录之外的 `felidae-release-backups/preimport-4-zh/`。
- 服务器通过 `apply_garleppi_name_patch.py` 在一个事务中更新物种属性，补充名称 Statement、词条 SourceRecord、物种词表文件 SourceRecord、新版 DatasetRelease 及证据链。增补载荷为 `reports/garleppi-name-patch.json`，来自已验收新版正式包。保留旧 `package:formal:preimport-4-zh-formal` 导入标记，另以 `patch:preimport-5-zh-formal:garleppi-name` 记录本次增补，未将其冒充整包重新导入。
- 服务器事务提交前检查原包校验和、旧名称缺失和证据链，提交前后核对 46/46 名称覆盖；提交后的详情、中文搜索、证据接口核验见 `reports/garleppi-name-sync.json`。服务器保存修改前快照；重复执行同一载荷仅验证，不重复创建记录。
- 桌面 Excel 仅修改中文名单元格、来源版本和译名说明，其他 45 种名称及格式保持不变；全部 46 行与新版正式包逐项一致。
