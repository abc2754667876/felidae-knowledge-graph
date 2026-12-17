# Go 后端

使用 Go 1.26.1 或更高版本，并通过 Neo4j Go 驱动 v6 连接数据库。启动前设置 `NEO4J_PASSWORD`（除非使用 `REMOTE_CATALOG_URL` 远程只读目录模式）；其余配置有默认值。

本地开发支持从当前工作目录自动加载 `.env` 与 `.env.local`（也可通过环境变量 `ENV_FILE` 指定自定义路径），优先级为：**进程环境变量 > `.env.local` > `.env`**。可先复制 [backend/.env.example](.env.example) 为 `backend/.env`：

```sh
cp .env.example .env
# 在 .env 填入 LLM_API_KEY；在 .env.local 设置 APP_ENV=development、
# NEO4J_PASSWORD 和 AGENT_USAGE_FILE=，然后启动：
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

先按[仓库部署说明](../README.md#服务器部署)配置 `.env.deploy` 或同名环境变量。部署账号需有安装服务、修改 Nginx 配置和管理 systemd 的权限。本机需要 Bash、Git、Python 3、Go、SSH 和 SCP，服务器需要 systemd、Nginx、Python 3、curl 和 flock。

脚本用于更新已初始化的服务器。首次运行前请准备好 Neo4j 凭据、`felidae-backend.service` 单元、前端与 API 的证书和对应的 Nginx 站点。站点文件位于 `/etc/nginx/sites-available/`，分别以前端主域名和 API 域名命名，并在 `sites-enabled/` 建立同名软链接。脚本在本地用实际域名渲染两份 Nginx 模板，再上传生成的配置。

### Agent 生产配置

首次配置先将 [`backend/.env.example`](.env.example) 复制为 `backend/.env`，设置文件权限 `600`，填写 `LLM_API_KEY`。`.env` 已被 Git 忽略，禁止提交真实密钥。文件使用简单的 `KEY=value` 格式，不加 `export`，不使用引号、空格、变量展开或命令替换。

示例使用智谱开放平台的通用模型 API：`LLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4`、`LLM_MODEL=glm-4.7`、`LLM_THINKING=disabled`。使用具有模型 API 权限的 Key；聊天产品登录凭据和 Coding 套餐专用 Key 不应填入此通用端点。模型可按账户权限修改，参考[官方接入说明](https://docs.bigmodel.cn/cn/api/introduction)和[模型说明](https://docs.bigmodel.cn/cn/guide/models/text/glm-4.7)。换用其他兼容供应商时，将 `LLM_THINKING` 留空。

| 配置 | 示例值 | 含义 |
| --- | --- | --- |
| `APP_ENV` | `production` | 生产环境禁止启用 `REMOTE_CATALOG_URL`，防止普通图谱接口被关闭 |
| `LLM_MAX_TOKENS` | `2048` | 每次模型调用的最大输出 Token 数 |
| `LLM_MAX_RETRIES` | `2` | 仅对明确的临时限流最多重试两次，等待 2、4 秒；每次尝试均占用每日调用额度 |
| `AGENT_TIMEOUT_SECONDS` | `90` | 一次问答总超时，允许 5～300 秒 |
| `AGENT_MAX_CONCURRENT` | `1` | 同时处理的问答上限，超限在开启 SSE 前返回 503 |
| `AGENT_MAX_TOOL_ROUNDS` | `4` | 工具调用轮数上限，另有最终整理与必要的兜底生成 |
| `AGENT_MAX_TOOLS_PER_ROUND` | `4` | 单次模型回复允许的工具调用数量 |
| `AGENT_MAX_TOOL_CALLS` | `12` | 一次问答的工具执行总数，包含自动补充查询 |
| `AGENT_RATE_LIMIT_PER_MIN` | `10` | 单 IP 每分钟问答上限 |
| `AGENT_DAILY_MODEL_CALL_LIMIT` | `500` | UTC 每日模型调用硬上限，失败调用也占用额度 |
| `AGENT_USAGE_FILE` | `/var/lib/felidae-backend/agent-usage.json` | 模型调用额度持久化文件，发布和重启保留 |

从仓库根目录执行 `./backend/deploy/deploy.sh`。脚本先校验 `.env`，构建并上传到服务器的独立发布目录；服务器上的 `.env` 为 `root:root`、`600`，由 systemd 的 `EnvironmentFile` 注入服务环境。部署不依赖 SSH 登录 shell 的环境，不执行 `.env`，不打印密钥；Neo4j 凭据继续由服务器既有的 systemd credential 提供。本地 `go run` 会自动加载当前目录的 `.env` 与 `.env.local`；生产服务固定 `ENV_FILE=/dev/null`，仅读取 systemd 注入的进程环境，避免以服务用户重新读取 root 私有文件。

脚本会同时安装前端域名与 API 域名的 Nginx 配置，检查配置后重载。两个域名入口均为同源 `/api/v1/agent/*` 代理；前端 `.env` 和 Vite 开发代理不参与生产调用。前端静态文件另运行 `./fronted/deploy/deploy.sh` 发布，建议先后端再前端。

发布验收包含数据库就绪、所有已配置域名的图谱与 Agent 状态，以及一次通过前端域名的真实模型问答，要求工具查询、正文、画布动作、实体来源和完成事件全部存在。验收会消耗模型调用额度；失败自动恢复上一版本程序和 `.env`，并恢复 systemd 与两个 Nginx 配置。

正文通过 SSE 的 `delta` 事件增量返回。如果模型在输出部分文字后又转向工具调用，`reset` 事件通知客户端清空本轮临时正文，后续 `delta` 从头追加。

SSE 每 15 秒发送心跳；Go 按单轮超时设置写期限，Nginx 代理超时为 330 秒，浏览器空闲超时为 45 秒、总超时为 330 秒。模型异常 EOF、输出截断以及前端缺少 `done` 均提示失败，取消请求会向上游传播。服务停止时会等待正在进行的请求，最长 315 秒。

日志记录模型调用耗时、成功状态和供应商返回的 Token 用量，不记录问答正文、Key 或供应商错误正文。未返回用量时显示 0，不应视为零费用；每日调用达到 80% 时输出额度告警。额度文件面向单后端进程，扩容时需改用 Redis 或数据库统一计数；人民币费用上限仍应在供应商控制台配置。

本地验证：

```sh
(cd backend && go test -race ./... && go vet ./...)
python3 backend/deploy/test-prepare-env.py
python3 backend/deploy/test-deploy.py
(cd fronted && npm run build && npx playwright test tests/agent-panel.spec.ts)
```

以下示例中的域名请替换为自己的域名。第一条命令只读探活，第二条调用真实模型。

```sh
python3 backend/deploy/test-agent.py https://www.example.com --status-only
python3 backend/deploy/test-agent.py https://www.example.com
```

前端图片缓存的跨域回退使用 `GET /api/v1/images/{数字物种目录}/{正整数}.jpg`，例如 `/api/v1/images/1006022/2.jpg`。接口仅从固定 OSS `images/` 路径读取图片，不访问数据库，拒绝其他路径格式和查询参数，图片返回 `image/jpeg` 和一天的 HTTP 缓存头。发布悬停背景功能时需同时部署此接口。

从仓库根目录发布后端：

```sh
./backend/deploy/deploy.sh
```

脚本使用本机 Go 交叉编译 Linux x86_64 程序，通过 SSH 上传到 `/opt/felidae-backend/releases/`，再由 systemd 以 `felidae-backend` 用户运行。Neo4j 位于同一台服务器，服务通过 `bolt://127.0.0.1:7687` 访问。systemd 从服务器已有的 `/opt/neo4j/neo4j_auth.txt` 加载凭据；部署时不传输或打印密码。部署脚本会检查服务器本机的 `/api/ready`；失败时恢复上一版本。

部署后使用配置中的 SSH 目标检查服务。以下示例假设已在 `~/.ssh/config` 设置别名 `felidae-server`。

```sh
ssh felidae-server 'systemctl status felidae-backend --no-pager'
ssh felidae-server 'curl -fsS http://127.0.0.1:8080/api/ready'
```

Nginx 将 API 域名的 HTTP 请求跳转到 HTTPS，再代理至 `127.0.0.1:8080`。请配置 Certbot 自动续期和续期后的 Nginx 重载。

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

部署后运行公网只读测试（Python 3 标准库，省略 URL 时使用 `http://localhost:8080`）：

```sh
python3 backend/deploy/test-regions.py https://api.example.com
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
python3 backend/deploy/test-evidence.py https://api.example.com
```

## 图谱与统计接口

```text
GET /api/v1/species/{id}/graph?include=taxonomy,regions
GET /api/v1/stats
```

子图最多 200 个节点、256 条边，保留分布限定并显式标记截断；统计从当前公开数据计算，包含家猫并区分家养、野生及未知标记。两个接口共用 5 秒查询超时，完整契约见 [API 文档](docs/api.md)。

```sh
python3 backend/deploy/test-graph-stats.py https://api.example.com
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
python3 backend/deploy/test-sidebar.py https://api.example.com
```

真实数据库只读集成测试增加 `TestSidebarIntegration`，与 `TestCatalogIntegration` 使用相同 NEO4J_* 和 NEO4J_INTEGRATION 配置。

## 地球贴图代理

`GET /api/v1/earth/{filename}` 仅允许 `4k_marble.jpg` 和 `22k_marble.jpg`，从固定 OSS `earth/` 路径读取，拒绝其他文件和查询参数。响应为 `image/jpeg`，保留文件长度并提供一天的 HTTP 缓存头，也支持 HEAD。该接口不访问数据库；22K 文件较大，上游请求超时为两分钟，客户端断开时取消上游请求。

前端优先读取本地 Cache Storage，再尝试 OSS 直连；OSS 未配置 CORS 时使用此接口。发布渐进地球贴图功能时需同时部署该接口。开发环境由 Vite 直接代理到相同 OSS 文件。
