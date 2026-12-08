# Vue 3 前端

使用 Vue 官方 create-vue 脚手架，包含 Vue 3、TypeScript 和 Vite。
Node.js 版本要求：`^22.18.0 || >=24.12.0`。

```sh
npm ci
npm run dev
```

打开终端输出的地址，默认是 `http://localhost:5173`。
开发服务器默认将 `/api` 请求代理到线上后端 `https://felidae-api.zhuanzhugk.com`，无需本机启动 Go 服务。
如需连接本地后端，复制 `.env.example` 为 `.env.local`，将 `API_PROXY_TARGET` 改成 `http://localhost:8080`，然后重启开发服务器。

```sh
npm run type-check
npm run build
npm run preview
npm run test:e2e
```

构建输出位于 `dist/`。生产部署时需将 `/api` 反向代理到 Go 后端；
开发代理仅在 `npm run dev` 时生效，`npm run preview` 仅用于预览静态构建。

## 知识图谱探索

- 默认黑色主题，可切换白色主题；主题保存在本机浏览器中。界面使用边框和纯色区分层次，不使用阴影。
- 分类全景从 `/api/v1/taxonomy` 转换生成；左侧可展开分类导航、搜索中英文名及学名（包含家猫），并查看分类分支。
- 选择物种后请求 `/api/v1/species/{id}/graph`，展示分类与报告分布。至少保留一种关系类型，不确定分布使用虚线。
- 支持拖拽节点、移动画布、滚轮缩放、触摸捏合、适应画布、节点与关系标签开关，以及沉浸模式。
- 右侧按节点类型展示物种、分类、地区详情，支持保护状态快照、分页公开证据和地区反查物种。
- `⌘/Ctrl + K` 聚焦搜索；`Esc` 退出沉浸模式或关闭移动端面板。图谱节点支持 Tab 聚焦和 Enter/空格选择。
- 保护状态仅为 MDD 转引快照；地区仅表示报告分布，不表示精确范围或实时观测。空值保持为未知，不补造事实。

浏览器测试首次运行前执行 `npx playwright install chromium`。`npm run test:e2e` 使用固定 API 响应验证交互和失败重试，不依赖公网数据的变化；默认自动启动 Vite。
