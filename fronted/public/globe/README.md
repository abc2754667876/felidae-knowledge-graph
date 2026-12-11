# 分布地球静态资源

地球颜色贴图从项目 OSS 加载，首次先使用 4K，再在后台升级为 22K：

- https://felidae.oss-cn-beijing.aliyuncs.com/earth/4k_marble.jpg
- https://felidae.oss-cn-beijing.aliyuncs.com/earth/22k_marble.jpg

浏览器以原始 OSS 地址为键，将校验后的 JPEG 写入 Cache Storage 的 `felidae-earth-textures-v1`。刷新后优先读缓存，损坏时删除并重新下载；缓存不可用时仍可联网展示。下载从首屏动画期间开始，不参与开场完成条件。关闭地球后下载继续，避免重开重复下载。22K 下载或解码失败时保留 4K。仅在地球打开时生成 GPU 纹理，并按设备最大纹理尺寸等比例适配；关闭时释放纹理和解码位图。更新同名远程文件后如需强制更新客户端，应更换 URL 或缓存版本。

OSS 缺少 CORS 时回退到固定白名单接口 `/api/v1/earth/{4k|22k}_marble.jpg`。Vite 开发代理已包含该路径；生产需部署对应 Go 接口。旧本地彩色贴图、凹凸贴图及云图已移除，地球不再使用独立云层或凹凸贴图。

本目录只保留静态边界和来源说明：

- `countries.geojson`：Natural Earth v5.1.2，1:50m Admin 0 Countries；Natural Earth 地图数据属于公有领域。
  - https://www.naturalearthdata.com/about/terms-of-use/
  - https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/ne_50m_admin_0_countries.geojson

边界仅保留地区代码、名称、视角参考坐标和几何，几何以 0.035° 容差简化后保留三位小数，保留全部岛屿及闭合环。采用 ISO_A2_EH，保留 XK；Somaliland 几何关联 SO；从法国几何中分离法属圭亚那并关联 GF。该映射用于连接现有来源地区记录，不改变原有物种分布事实。

重新生成边界：在项目根目录执行 `python3 fronted/scripts/prepare-globe-assets.py`。也可将下载好的原始 GeoJSON 路径作为参数，离线重建。脚本校验现有 MDD 的全部 152 个地区代码均有边界。

Globe.gl / three-globe 采用 MIT 许可，版权声明见 `LICENSE-globe.gl.txt`；依赖的完整许可证随 npm 包提供。新的颜色贴图采用项目提供的 OSS 文件。
