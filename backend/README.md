# Go 后端

使用 Go 1.26.1 或更高版本，并通过 Neo4j Go 驱动 v6 连接数据库。启动前设置 `NEO4J_PASSWORD`（除非使用 `REMOTE_CATALOG_URL` 远程只读目录模式）；其余配置有默认值。

本地开发支持从当前工作目录自动加载 `.env` 与 `.env.local`（也可通过环境变量 `ENV_FILE` 指定自定义路径），优先级为：**进程环境变量 > `.env.local` > `.env`**。可先复制 [backend/.env.example](.env.example) 为 `backend/.env`：

```sh
cp .env.example .env
# 编辑 .env 填入 NEO4J_PASSWORD、LLM_API_KEY 等本地配置后直接启动：
go run ./cmd/server
```

也可以通过命令行直接注入环境变量：

```sh
NEO4J_PASSWORD='你的数据库密码' go run ./cmd/server
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | HTTP 监听端口 |
| `LISTEN_HOST` | 空（所有网卡） | HTTP 绑定地址；服务器的 systemd 服务固定为 `127.0.0.1`，仅供 Nginx 反代 |
| `NEO4J_URI` | `bolt://localhost:7687` | Neo4j Bolt 地址；远程部署按实际 TLS 配置使用 `bolt+s://` 等安全地址 |
| `NEO4J_USERNAME` | `neo4j` | 用户名 |
| `NEO4J_PASSWORD` | 无，必填（除非设置 `REMOTE_CATALOG_URL`） | 密码 |
| `NEO4J_DATABASE` | `neo4j` | 数据库名 |
| `REMOTE_CATALOG_URL` | 空 | 远程公开 API 地址，设置后无需本地 Neo4j 即可联调智能体 |
| `ENV_FILE` | 空 | 指定自定义 `.env` 文件路径（设置后仅读取该文件，不存在则报错） |
| `LLM_API_KEY` | 空 | 大模型 API Key（OpenAI 兼容接口）；为空时尝试 `GEMINI_API_KEY`，仍为空则禁用智能体 |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | 大模型接口 Base URL |
| `LLM_MODEL` | `gpt-4o-mini` | 模型名称 |
| `GEMINI_API_KEY` | 空 | `LLM_API_KEY` 为空时的 Gemini 回退凭据 |
| `GEMINI_API_URL` | `https://generativelanguage.googleapis.com/v1beta` | Gemini 接口地址（`/v1beta` 会自动补全 `/openai`） |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini 回退默认模型名 |
| `AGENT_TIMEOUT_SECONDS` | `90` | 智能体单轮对话总超时（秒，范围 5–300） |
| `AGENT_MAX_TOOL_ROUNDS` | `4` | 智能体单轮最大工具调用轮次（范围 1–10） |
| `AGENT_RATE_LIMIT_PER_MIN` | `10` | 智能体单 IP 每分钟最大请求数（范围 1–1000） |

服务启动时验证数据库连接及指定数据库上的查询；连接失败会退出并输出错误，不会打印密码。退出时关闭 HTTP 服务和驱动连接。

存活检查：`GET /api/health`，保留前端现有响应：

```json
{"service":"felidae-knowledge-graph","status":"ok"}
```

就绪检查：`GET /api/ready`，数据库可查询时返回 `{"status":"ready"}`；不可用时返回 HTTP 503 和统一错误结构：

```json
{"error":{"code":"database_unavailable","message":"Database unavailable"}}
```

API 不存在时也返回相同的 JSON 错误结构。已实现物种列表、物种详情、猫科分类树、高阶分类详情、地区和分布双向查询、保护状态快照、公开证据与来源发布目录、物种子图及首页统计，接口契约见 [docs/api.md](docs/api.md)。业务接口使用 `/api/v1/` 前缀，成功响应统一为 `{"data":...}`；健康与就绪检查维持上述运维接口格式。项目结构见 [docs/structure.md](docs/structure.md)，后续接口设计见 [docs/api-design.md](docs/api-design.md)。

## 服务器部署

前端图片缓存的跨域回退使用 `GET /api/v1/images/{数字物种目录}/{正整数}.jpg`，例如 `/api/v1/images/1006022/2.jpg`。接口仅从固定 OSS `images/` 路径读取图片，不访问数据库，拒绝其他路径格式和查询参数，图片返回 `image/jpeg` 和一天的 HTTP 缓存头。发布悬停背景功能时需同时部署此接口。

后端日常运行在 `39.102.208.5`，本机只负责构建和发布。首次部署及后续更新均从仓库运行：

```sh
./backend/deploy/deploy.sh
```

脚本使用本机 Go 交叉编译 Linux x86_64 程序，通过 SSH 上传到 `/opt/felidae-backend/releases/`，再由 systemd 以 `felidae-backend` 用户运行。Neo4j 位于同一台服务器，服务通过 `bolt://127.0.0.1:7687` 访问。systemd 从服务器已有的 `/opt/neo4j/neo4j_auth.txt` 加载凭据；部署时不传输或打印密码。部署脚本会检查服务器本机的 `/api/ready`；失败时恢复上一版本。

部署后可用以下命令检查：

```sh
ssh root@39.102.208.5 'systemctl status felidae-backend --no-pager'
ssh root@39.102.208.5 'curl -fsS http://127.0.0.1:8080/api/ready'
```

可用 `DEPLOY_TARGET` 指定其他 SSH 目标。脚本需要本机 Go、SSH、SCP，以及目标服务器上的 systemd、curl 和现有 Neo4j 凭据文件。部署脚本在服务器本机验证就绪状态。

公网 API 入口为 `https://felidae-api.zhuanzhugk.com`。Nginx 在服务器上将 HTTP 跳转到 HTTPS，再代理至 `127.0.0.1:8080`；证书由 Certbot 自动续期并在续期后重载 Nginx。

检查与构建：

```sh
go test ./...
go vet ./...
go build -o bin/server ./cmd/server
```

## 物种、分类、地区与分布接口

```text
GET /api/v1/species
GET /api/v1/species/{id}
GET /api/v1/taxonomy
GET /api/v1/taxa/{id}
GET /api/v1/regions
GET /api/v1/regions/{id}
GET /api/v1/regions/{id}/species
GET /api/v1/species/{id}/regions
```

业务查询超时为 5 秒。物种列表支持搜索、分类/分布/转引状态筛选和数据库端分页，默认排除家养物种；分类树与高阶分类详情包含家养物种。完整参数、返回字段及示例见 [API 文档](docs/api.md)。

可选的真实数据库只读集成测试（需要已导入正式 MDD-2.5 数据包）：

```sh
NEO4J_INTEGRATION=1 NEO4J_PASSWORD='你的数据库密码' go test ./internal/repository/neo4j -run TestCatalogIntegration -v
```

地区接口支持国家/大洲检索、地区详情及分布双向查询。地区反查物种默认只包含 reported 分布，物种分布列表同时返回 reported 和 uncertain，并携带公开证据引用。

部署后运行公网只读测试（Python 3 标准库，可传入其他基础 URL）：

```sh
python3 backend/deploy/test-regions.py https://felidae-api.zhuanzhugk.com
```

脚本从项目根目录执行，验证四个地区/分布接口、全部公开物种的分布与证据字段、双向查询一致性、搜索与分页，以及 400/404/405 响应。

## 保护状态、证据和来源接口

```text
GET /api/v1/species/{id}/reported-status
GET /api/v1/species/{id}/evidence
GET /api/v1/sources
GET /api/v1/releases
```

状态明确为 MDD 转引快照，保留原值与旧学名限定。证据支持公开 predicate 筛选与分页，关联目标也检查展示权限；来源和发布目录只包含当前有公开事实的获准来源链，不公开受限评估与观测。详细字段和参数见 [API 文档](docs/api.md)。

部署后的全部物种与来源链只读测试：

```sh
python3 backend/deploy/test-evidence.py https://felidae-api.zhuanzhugk.com
```

## 图谱与统计接口

```text
GET /api/v1/species/{id}/graph?include=taxonomy,regions
GET /api/v1/stats
```

子图最多 200 个节点、256 条边，保留分布限定并显式标记截断；统计从当前公开数据计算，包含家猫并区分家养、野生及未知标记。两个接口共用 5 秒查询超时，完整契约见 [API 文档](docs/api.md)。

```sh
python3 backend/deploy/test-graph-stats.py https://felidae-api.zhuanzhugk.com
```

## 节点侧边栏接口

```text
GET /api/v1/taxa/{id}/stats
GET /api/v1/taxa/{id}/species
GET /api/v1/taxa/{id}/regions
GET /api/v1/taxa/{id}/evidence
```

科、亚科、属共用四个入口。成员与统计默认包含家猫；成员支持 `include=reportedStatus,regionsSummary` 批量摘要，分布汇总保留确定／不确定限定。高阶详情新增完整分类路径及下级物种数量；物种详情新增别名、分类备注、亚种原文和模式产地坐标。所有字段沿用公开事实证据检查，受限数据不因此公开。完整契约见 [API 文档](docs/api.md)。图片继续使用前端已有配置与图片代理。

```sh
python3 backend/deploy/test-sidebar.py https://felidae-api.zhuanzhugk.com
```

真实数据库只读集成测试增加 `TestSidebarIntegration`，与 `TestCatalogIntegration` 使用相同 NEO4J_* 和 NEO4J_INTEGRATION 配置。

## 地球贴图代理

`GET /api/v1/earth/{filename}` 仅允许 `4k_marble.jpg` 和 `22k_marble.jpg`，从固定 OSS `earth/` 路径读取，拒绝其他文件和查询参数。响应为 `image/jpeg`，保留文件长度并提供一天的 HTTP 缓存头，也支持 HEAD。该接口不访问数据库；22K 文件较大，上游请求超时为两分钟，客户端断开时取消上游请求。

前端优先读取本地 Cache Storage，再尝试 OSS 直连；OSS 未配置 CORS 时使用此接口。发布渐进地球贴图功能时需同时部署该接口。开发环境由 Vite 直接代理到相同 OSS 文件。
