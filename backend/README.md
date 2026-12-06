# Go 后端

使用 Go 1.26.1 或更高版本，当前仅依赖 Go 标准库。

```sh
go run ./cmd/server
```

默认监听 `http://localhost:8080`，可通过 `PORT` 环境变量修改端口。

```sh
PORT=8081 go run ./cmd/server
```

健康检查：`GET /api/health`，返回：

```json
{"service":"felidae-knowledge-graph","status":"ok"}
```

检查与构建：

```sh
go test ./...
go vet ./...
go build -o bin/server ./cmd/server
```
