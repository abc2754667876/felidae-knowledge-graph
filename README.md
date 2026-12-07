# 猫科动物知识图谱

- `fronted/`：Vue 3 + TypeScript + Vite 前端。
- `backend/`：Go HTTP API 后端。
- `data-pipeline/`：数据处理目录。
- `documents/`：项目文档目录。

## 本地开发

要求 Node.js `^22.18.0 || >=24.12.0`、npm 和 Go 1.26.1 或更高版本。

终端一，启动后端：

```sh
cd backend
NEO4J_PASSWORD='你的数据库密码' go run ./cmd/server
```

终端二，启动前端：

```sh
cd fronted
npm ci
npm run dev
```

打开 `http://localhost:5173`，点击“检查后端连接”验证连通性。
后端默认连接本机 `bolt://localhost:7687`，使用 `neo4j` 数据库；其他连接配置见 [后端说明](backend/README.md)。后端默认端口为 `8080`，健康检查接口为 `GET /api/health`，数据库就绪检查为 `GET /api/ready`。

## 验证与构建

在 `fronted/` 下执行 `npm run build`，会运行类型检查并构建到 `dist/`。
在 `backend/` 下执行 `go test ./...`、`go vet ./...` 和
`go build -o bin/server ./cmd/server`。
