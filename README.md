# 猫科动物知识图谱

- `fronted/`：Vue 3 + TypeScript + Vite 前端。
- `backend/`：Go HTTP API 后端。
- `data-pipeline/`：数据处理目录。
- `documents/`：项目文档目录。

## 开发与部署

要求 Node.js `^22.18.0 || >=24.12.0`、npm 和 Go 1.26.1 或更高版本。

后端通常部署在服务器运行。修改后端后，从本机执行：

```sh
./backend/deploy/deploy.sh
```

如需在本机单独调试后端，可在本机 Neo4j 可用时按[后端说明](backend/README.md)运行。启动前端：

```sh
cd fronted
npm ci
npm run dev
```

打开 `http://localhost:5173` 进入知识图谱探索页。开发代理默认连接线上后端；如需本地联调，在 `fronted/.env.local` 设置 `API_PROXY_TARGET=http://localhost:8080` 并重启前端。详见[前端说明](fronted/README.md)。
后端默认连接本机 `bolt://localhost:7687`，使用 `neo4j` 数据库；其他连接配置见 [后端说明](backend/README.md)。后端默认端口为 `8080`，健康检查接口为 `GET /api/health`，数据库就绪检查为 `GET /api/ready`。

日常后端部署在服务器上运行；从本机执行 `./backend/deploy/deploy.sh` 交叉编译并发布，详见[后端部署说明](backend/README.md#服务器部署)。

## 验证与构建

在 `fronted/` 下执行 `npm run build`，会运行类型检查并构建到 `dist/`。
在 `backend/` 下执行 `go test ./...`、`go vet ./...` 和
`go build -o bin/server ./cmd/server`。
