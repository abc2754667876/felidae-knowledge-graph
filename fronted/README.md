# Vue 3 前端

使用 Vue 官方 create-vue 脚手架，包含 Vue 3、TypeScript 和 Vite。
Node.js 版本要求：`^22.18.0 || >=24.12.0`。

```sh
npm ci
npm run dev
```

打开终端输出的地址，默认是 `http://localhost:5173`。
开发服务器将 `/api` 请求代理到 `http://localhost:8080`，请同时启动后端。
若修改后端端口，请同步修改 `vite.config.ts` 中的代理地址。

```sh
npm run type-check
npm run build
npm run preview
```

构建输出位于 `dist/`。生产部署时需将 `/api` 反向代理到 Go 后端；
开发代理仅在 `npm run dev` 时生效，`npm run preview` 仅用于预览静态构建。
