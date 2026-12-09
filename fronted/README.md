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

## 知识图谱

- 页面仅展示黑色背景上的猫科分类图谱，不展示导航、卡片、图例或控制按钮。
- 图谱从 `/api/v1/taxonomy` 转换生成，默认显示节点标签，关系文字仅在悬停、选中或放大到初始比例的 1.65 倍后显示；灰白圆点、描边与节点圆环区分分类层次。
- 使用固定种子的非对称分簇力导向布局，分类主干和物种群采用不同连线长度，分支规模影响占用空间，四周保留至少约 10% 安全留白。首次计算后停止模拟；数据增删时保留远端节点和相机位置，只调整邻近区域。
- 点击节点保持关联高亮，点击空白处或按 `Esc` 取消选择；不会打开详情面板。
- 滚轮或双指捏合缩放，拖动空白处平移，拖动节点调整位置。悬停或键盘聚焦节点时，高亮节点及其直接关联，淡化其余图谱。
- 聚焦画布后，`+` / `-` 缩放，方向键平移，`0` / `Home` 适应画布。Tab 可聚焦节点。
- 数据服务失败时保持空白画布并自动重试（最长间隔 30 秒），网络恢复时立即重试，不生成虚构节点。

浏览器测试首次运行前执行 `npx playwright install chromium`。`npm run test:e2e` 使用固定 API 响应验证交互和失败重试，不依赖公网数据的变化；默认自动启动 Vite。
