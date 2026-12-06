# Neo4j 导入前数据包

- public：MDD v2.5 开放核心。使用本目录下 manifest.json 和 quality.json 验收。
- private：本机受限扩展，包含 IUCN 派生内容和未获准公开的坐标；禁止默认作为开放包分享。依赖 public。
- review 是隔离候选；导入器只读取 nodes 和 relationships。

本包采用 UTF-8 CSV + 类型化 propertiesJson，配套脚本为项目 `data-pipeline/scripts/prepare/`。不能直接用 neo4j-admin CSV 导入。正式数据库导入尚未执行。

从项目根目录运行：

```sh
python3 data-pipeline/scripts/prepare/import_package.py data-pipeline/exports/neo4j-preimport/public
```

默认只做离线预检，不连接数据库。完整契约及命令见项目 `documents/Neo4j导入前数据包验收说明.md`。

MDD 署名：Mammal Diversity Database, American Society of Mammalogists，v2.5，DOI 10.5281/zenodo.21654811，CC BY 4.0。修改包括猫科筛选、学名规范化、类型转换、地区编码、证据声明及属性图投影。MDD 转引的保护等级不代表本项目取得正式 IUCN 评估的公开再发布许可。
