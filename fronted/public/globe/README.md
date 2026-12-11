# 分布地球静态资源

所有资源随前端部署；浏览时无需访问第三方地图或纹理服务。

- `earth-blue-marble.jpg`、`earth-topology.png`：来自 three-globe 2.45.6 的示例纹理，分别用于地球表面和凹凸效果。原路径：
  - https://cdn.jsdelivr.net/npm/three-globe@2.45.6/example/img/earth-blue-marble.jpg
  - https://cdn.jsdelivr.net/npm/three-globe@2.45.6/example/img/earth-topology.png
- `clouds.png`：来自 Globe.gl 2.46.0 的 clouds 示例（示例标注上游为 turban/webgl-earth），缩小至 2048 × 1024。
  - https://cdn.jsdelivr.net/gh/vasturiano/globe.gl@2.46.0/example/clouds/clouds.png
  - https://github.com/turban/webgl-earth
- `countries.geojson`：Natural Earth v5.1.2，1:50m Admin 0 Countries；Natural Earth 地图数据属于公有领域。
  - https://www.naturalearthdata.com/about/terms-of-use/
  - https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/ne_50m_admin_0_countries.geojson

边界仅保留地区代码、名称、视角参考坐标和几何，几何以 0.035° 容差简化后保留三位小数，保留全部岛屿及闭合环。采用 ISO_A2_EH，保留 XK；Somaliland 几何关联 SO；从法国几何中分离法属圭亚那并关联 GF。该映射用于连接现有来源地区记录，不改变原有物种分布事实。

重新生成边界：在项目根目录执行 `python3 fronted/scripts/prepare-globe-assets.py`。也可将下载好的原始 GeoJSON 路径作为参数，离线重建。脚本校验现有 MDD 的全部 152 个地区代码均有边界。

Globe.gl / three-globe 采用 MIT 许可，版权声明见 `LICENSE-globe.gl.txt`；依赖的完整许可证随 npm 包提供。纹理原样沿用上述示例，云图仅调整分辨率。
