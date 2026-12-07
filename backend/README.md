# Go 后端

使用 Go 1.26.1 或更高版本，并通过 Neo4j Go 驱动 v6 连接数据库。启动前设置 `NEO4J_PASSWORD`；其余配置有默认值。

```sh
NEO4J_PASSWORD='你的数据库密码' go run ./cmd/server
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | HTTP 监听端口 |
| `NEO4J_URI` | `bolt://localhost:7687` | Neo4j Bolt 地址；远程部署按实际 TLS 配置使用 `bolt+s://` 等安全地址 |
| `NEO4J_USERNAME` | `neo4j` | 用户名 |
| `NEO4J_PASSWORD` | 无，必填 | 密码 |
| `NEO4J_DATABASE` | `neo4j` | 数据库名 |

服务启动时验证数据库连接及指定数据库上的查询；连接失败会退出并输出错误，不会打印密码。退出时关闭 HTTP 服务和驱动连接。

存活检查：`GET /api/health`，保留前端现有响应：

```json
{"service":"felidae-knowledge-graph","status":"ok"}
```

就绪检查：`GET /api/ready`，数据库可查询时返回 `{"status":"ready"}`；不可用时返回 HTTP 503 和统一错误结构：

```json
{"error":{"code":"database_unavailable","message":"Database unavailable"}}
```

API 不存在时也返回相同的 JSON 错误结构。后续业务接口使用 `/api/v1/` 前缀，成功响应统一为 `{"data":...}`；健康与就绪检查维持上述运维接口格式。项目结构见 [docs/项目结构.md](docs/项目结构.md)。

检查与构建：

```sh
go test ./...
go vet ./...
go build -o bin/server ./cmd/server
```
