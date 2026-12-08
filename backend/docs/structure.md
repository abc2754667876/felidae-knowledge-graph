# Go 后端项目结构

## 当前状态

后端已实现环境变量配置、Neo4j 连接、`GET /api/health` 与 `GET /api/ready` 路由，以及统一 JSON 响应；已实现物种列表/详情、猫科分类树、高阶分类详情、地区与分布、保护状态快照及公开证据/来源/发布查询，接口契约见 [api.md](api.md)；图谱与统计查询也已实现（组合现有公开分类与分布仓储查询）。下方是逐步实现 RESTful API 后的**目标结构**，并非全部现有文件清单。

## 目标目录

```text
backend/
├── cmd/
│   └── server/
│       └── main.go                 # 读取配置、连接 Neo4j、组装路由、启动服务
├── internal/
│   ├── config/
│   │   └── config.go               # 端口、Neo4j 连接参数、超时
│   ├── api/
│   │   ├── router.go               # /api/health 与 /api/v1/* 路由
│   │   ├── species.go              # 物种列表、详情
│   │   ├── taxonomy.go             # 分类树、分类单元
│   │   ├── regions.go              # 地区及物种分布
│   │   ├── graph.go                # 可视化图谱接口
│   │   ├── evidence.go             # 事实证据与来源
│   │   ├── stats.go                # 首页统计
│   │   └── response.go             # JSON、分页、错误响应
│   ├── model/
│   │   ├── taxon.go                # 物种与高阶分类单元
│   │   ├── region.go               # 国家、大洲及分布限定
│   │   ├── graph.go                # 前端使用的节点与边
│   │   └── evidence.go             # 状态快照、公开声明及来源信息
│   ├── service/
│   │   ├── species.go              # 搜索条件、详情组装、名称回退
│   │   ├── taxonomy.go             # 分类树业务逻辑
│   │   ├── regions.go              # 分布查询业务逻辑
│   │   ├── graph.go                # 图谱展开深度与节点数量限制
│   │   ├── evidence.go             # 证据链组装
│   │   └── visibility.go           # 公开展示规则
│   └── repository/
│       └── neo4j/
│           ├── client.go           # 驱动初始化、关闭、连接检查
│           ├── species.go          # 物种查询 Cypher
│           ├── taxonomy.go         # 分类查询 Cypher
│           ├── regions.go          # 地区查询 Cypher
│           ├── graph.go            # 图谱查询 Cypher
│           ├── evidence.go         # 证据查询 Cypher
│           └── stats.go            # 统计查询 Cypher
├── docs/
│   ├── structure.md                # 本文档
│   ├── api-design.md               # 拟新增 REST API 设计
│   ├── api.md                      # 已实现的物种与分类接口契约
│   └── openapi.yaml                # 未来补充的 OpenAPI 契约
├── deploy/
│   ├── deploy.sh                   # 本机交叉编译、上传并部署到服务器
│   ├── felidae-backend.service     # 服务器 systemd 单元
│   └── run-server.sh               # 从 systemd 凭据加载 Neo4j 认证并启动
├── go.mod
├── go.sum                         # 引入 Neo4j 驱动等依赖后生成
└── README.md
```

`bin/server` 是本地构建产物，不属于需要手工维护的源码结构。测试文件与对应的 Go 源码放在同一目录，例如 `internal/service/graph_test.go`。

## 分层职责

请求按 `api → service → repository/neo4j` 流动：

1. `api` 解析路径、查询参数，校验请求并输出 HTTP 状态码和 JSON；不直接编写 Cypher。
2. `service` 组合查询结果并落实业务规则，包括中文名回退、分布的 `reported`/`uncertain` 区分、图谱展开限制和展示权限。
3. `repository/neo4j` 使用 Neo4j Go 驱动执行参数化 Cypher，返回业务数据；不直接处理 HTTP。
4. `model` 定义各层共享的数据结构。HTTP 响应需要裁剪或重命名字段时，可在 `api` 中定义响应结构，避免将 Neo4j 节点原样序列化。

项目正式数据包 `data-pipeline/exports/neo4j-preimport/formal/` 同时包含公开和受限数据。所有 159,843 条观测记录的 `isPublic=false`，38 份 IUCN 评估的 `rightsStatus=restricted`。物种详情、证据和图谱接口必须遵守同一展示规则，不能因为节点已入库便直接返回。事实溯源通过 `Statement → SourceRecord → DatasetRelease → Source` 获取；图谱接口可返回前端绘图所需的 `nodes` 与 `edges`，并限制可展开的关系类型、深度和数量。

## 实施顺序

1. 配置、Neo4j 连接、路由及统一响应。
2. 物种列表与详情、分类树。
3. 地区与物种分布双向查询。
4. 可视化图谱、证据链和统计接口。
5. 在展示权限明确后，再考虑开放评估、栖息地、威胁或观测记录接口。

按功能逐步添加文件，不必预先创建空包。数据采集、清洗、导入和建库脚本继续保留在项目根目录的 `data-pipeline/`，不复制到 Go 后端。
