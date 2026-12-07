# 中文展示映射覆盖报告（zh-v3 / preimport-4-zh-formal）

统计来源：`data-pipeline/exports/neo4j-preimport/formal/` 的实际 CSV，不是词表条目数。机器可读明细见 `data-pipeline/reports/zh-coverage.json`。

## 五项覆盖

| 项目 | 实际值/属性数 | 已覆盖 | 涉及记录 | 说明 |
|---|---:|---:|---:|---|
| `Occurrence.basisOfRecord` | 7 | 7 | 159,843 | HUMAN_OBSERVATION 73,861；MACHINE_OBSERVATION 77,770；PRESERVED_SPECIMEN 7,660；MATERIAL_CITATION 436；OCCURRENCE 104；MATERIAL_SAMPLE 9；OBSERVATION 3 |
| `REPORTED_IN.presenceQualifier` | 2 | 2 | 819 | `reported` 751（来源报告分布，不升级为原生分布）；`uncertain` 68（来源不确定） |
| `Occurrence.issues` | 36 | 36 | 157,539 观测 / 279,650 次代码出现 | 66,902 条多标记，最多 7 项；2,304 条无标记（不等于已证明正确） |
| 分类及状态枚举 | 23 组 | 23 组实际值全覆盖 | — | `Taxon.rank` 4 值/63 节点；`Region.kind` 2 值/157 地区；`Assessment.scope=global` 38；`IDENTIFIES_THREAT.scope` 4 值/405 关系；`reviewStatus=accepted` 163,160；`ImportRun.status=prepared` 2；`rightsStatus` 3 个实际值 |
| 字段标题 | 91 个实际属性名 | 91 | — | 25 个上下文标题 + 76 个通用标题回退；无未命名属性 |

未使用的既有词条（不计入实际覆盖）：`conservationStatus` 的 `CR/DD/EW/EX`、`rightsStatus` 的 `unknown`。中文名仍未解决：`Leopardus garleppi`（沿用 v2 状态，展示回退 `nameEn` → `scientificName`）。本次新增术语均已按 GBIF 官方英文定义核对并标为项目译名，无新增未解决术语。

## 易混概念处理

- `MATERIAL_CITATION`：文献中对标本或其部分的引证，不是野外目击；`MATERIAL_SAMPLE`：从标本或环境取样形成的记录，不是活体观察；`OCCURRENCE`：记录方式未明的泛义出现记录；`PRESERVED_SPECIMEN`：保存标本，不是活体观察。
- `COORDINATE_ROUNDED`：坐标取整（修正类），不是坐标错误；`CONTINENT/COUNTRY_DERIVED_FROM_COORDINATES`、`OCCURRENCE_STATUS_INFERRED_FROM_INDIVIDUAL_COUNT`、`TAXON_MATCH_HIGHERRANK`：推断类；`PRESUMED_*`、`*_MATCH_FUZZY`、`AMBIGUOUS_*`：可疑类；`*_INVALID`、`*_MISMATCH`：错误类；`*_NOT_FOUND`、`*_MATCH_NONE`：缺失类。
- `Assessment.scope` 与 `IDENTIFIES_THREAT.scope` 分别映射到 `assessmentScope` 与 `threatScope`；`scope/status/name/kind/code` 均无无上下文的枚举合并。
- 字段标题中文化不等于翻译内容：拉丁学名、文献作者、引用原文、分类备注正文、模式产地正文、亚种原文均未翻译。

## 构建、验证与预检

- 完整重建命令：`python3 data-pipeline/scripts/prepare/run_preimport.py --from-interim --record-reproducibility`。两次真实完整构建的文件/计数指纹均为 `33a68844329805e03dccc307705dc6f81a25760dd3ed017a737c04f555b80f69`，`identical=true`；不一致时命令失败，不写成功验收报告。
- 三个包（public/private/formal）独立验收均 `passed=true`；正式包逐项检查全部 23 组实际枚举值及随包词表解析结果，检查项为 `all_actual_enum_values_resolve_23_groups`，展示词表登记与内容也通过；事实基线 26 张表 SHA-256 全部一致，原始事实仍为 482,939 节点 / 969,095 关系；编辑层 367 SourceRecord / 394 Statement 未变。
- 回归测试：31 项全部通过（含 7 种记录类型、36 种 issue 代码、多值不丢项、上下文 `scope`、未知回退、缺失与来源 Unknown 区分、reported 非原生分布、独立导出词表回放、构建不一致门禁、事实指纹）。
- 默认导入器离线预检：`import_package.py` 返回 `passed=true, databaseImportExecuted=false`。未连接 Neo4j，未执行入库。

## 版本与使用

- 词表版本 `zh-v3`，指纹 `731cc520edc0f1aac18faa6d458893bf20782ee285bcafef46fb6de7a8b9a64e`。
- 正式包 `preimport-4-zh-formal`，位置 `data-pipeline/exports/neo4j-preimport/formal/`，`dependencies=[]`。
- 展示词表：`formal/display-vocabulary.json`（SHA-256 `a3c9c42f890d596e4079bdd2ae63fa58fa6016813f73cdbf14b9db3256101ac2`，54,940 字节），已登记到 manifest。每条枚举保留 `keyField` 指定的原值，例如 `populationTrend` 的 `valueEn=Decreasing`；Python 侧可调用 `localization.resolve_display_enum` 仅凭此文件解析，也可复用 `resolve_enum/resolve_issues/resolve_field_title/resolve_relation_title`；其他语言按导出的 `resolutionOrder`、`valueResolution`、`enumContexts` 实现同一规则。
