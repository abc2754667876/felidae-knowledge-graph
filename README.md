# 猫科动物知识图谱

- `fronted/`：Vue 3 + TypeScript + Vite 前端。
- `backend/`：Go HTTP API 后端。
- `data-pipeline/`：数据处理目录。
- `documents/`：项目文档目录。

## 开发与部署

要求 Node.js `^22.18.0 || >=24.12.0`、npm 和 Go 1.26.1 或更高版本。

按[后端说明](backend/README.md)配置并启动本地 Go 服务。启动前端：

```sh
cd fronted
npm ci
npm run dev
```

打开 `http://localhost:5173` 进入知识图谱探索页。开发代理默认连接 `http://localhost:8080`。如需远程联调，在 `fronted/.env.local` 设置 `API_PROXY_TARGET` 并重启前端。详见[前端说明](fronted/README.md)。
后端默认连接本机 `bolt://localhost:7687`，使用 `neo4j` 数据库；其他连接配置见 [后端说明](backend/README.md)。后端默认端口为 `8080`，健康检查接口为 `GET /api/health`，数据库就绪检查为 `GET /api/ready`。

### 服务器部署

前后端共用仓库根目录的私有配置。首次部署前复制[配置示例](.env.deploy.example)，在本机填写目标和域名。

```sh
cp -n .env.deploy.example .env.deploy
chmod 600 .env.deploy
```

| 变量 | 用途 |
| --- | --- |
| `DEPLOY_TARGET` | SSH 别名或 `user@host`，建议在 `~/.ssh/config` 配置用户、主机和密钥 |
| `DEPLOY_WEB_DOMAIN` | 前端主域名，如 `www.example.com` |
| `DEPLOY_WEB_ALIAS` | 可选的前端别名，与主域名共用证书 |
| `DEPLOY_API_DOMAIN` | 后端发布时必填，如 `api.example.com` |

域名只填主机名。环境变量优先于同名文件配置，CI 可以只注入环境变量。请勿将真实地址、密钥或本地配置写入示例、报告或提交记录。`.env.deploy` 已被 Git 忽略，仅供本机部署脚本读取。

先按[后端部署说明](backend/README.md#服务器部署)准备服务器和 `backend/.env`，再按需发布[前端](fronted/README.md#生产部署)。

```sh
./backend/deploy/deploy.sh
./fronted/deploy/deploy.sh
```

## 验证与构建

在仓库根目录运行 `python3 backend/deploy/test-deploy.py`，离线验证部署配置和回滚逻辑，并检查部署文件、文档和报告中是否包含公网 IPv4 地址。

在 `fronted/` 下执行 `npm run build`，会运行类型检查并构建到 `dist/`。
在 `backend/` 下执行 `go test ./...`、`go vet ./...` 和
`go build -o bin/server ./cmd/server`。
