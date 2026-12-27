# ADR-0004：相册公开清单快照、MIT vendored 画布、OSM 地图与后台直连 R2

- **状态**：Accepted（2026-12-27 追溯成文，记录 `/photos/` 重做上线以来的架构选型）
- **授权边界**：保持主站纯静态部署（无 Astro 服务端写代理），不在公开构建中引入私有桶凭据或 AGPL 代码义务

## 背景（Context）

相册需要支持两类差异很大的体验：

1. **公开浏览**：几千张照片的流畅漫游（按相册/标签/评分/地点/颜色等分组）、沉浸灯箱、Live Photo/视频播放、分享卡、地理位置查看，同时线上环境必须能在无 GPU/WebGL 或低性能设备上可用，且绝不能泄露私密照片。
2. **后台管理**：上传大图/RAW 导出图/HEIC/视频、批量编辑元数据、相册管理、AI 打标设置——这些是重 I/O 写操作，涉及大文件直传对象存储。

主站本身部署在 VPS Nginx 静态目录（GitHub Actions `rsync --delete`），没有常驻 Astro Node 服务端。相册元数据与图片后端由独立的 Callit `photo-api` Worker 与 Cloudflare R2 承担。

## 决策（Decision）

1. **公开清单快照 + 前端双过滤**：公开相册数据走主站常规数据链：`photos` ingest 源拉 `photo-api` 的 `/public-manifest`（带 `X-Sync-Token` 鉴权、来源侧 `normalizeManifest` 脱敏 GPS 与裁剪）落成 `src/data/photos.json`（契约 `allowEmpty: true`）。构建时 `src/api/stores/photos.ts` 再做一次公开性过滤（`publicAlbums` 排 `private`/`owner_only`；`publicPhotos` 要求 `visibility === 'public'` 且 `albumScopeAllowed`）。`photos.ts` 刻意独立于全站聚合 `store.ts`，避免 `photos.json` 更新拖全站增量重渲染。
2. **漫游画布内聚 MIT `packages/photo-canvas`，拒绝引入 AGPL `apps/*`**：采用上游 Afilmory 仓库中 MIT Library Code 许可的 `packages/photo-canvas` 源码副本（`src/lib/vendor/photo-canvas/`），**不引入 `apps/*` 下的 AGPL 应用代码**（避免整站被迫开源 AGPL）。本地分组/色谱/胶片/吸引聚拢等扩展全部记录在该目录 README 的差异表中，引擎 `destroy()` 主动 `WEBGL_lose_context` 防 SPA 泄漏；无 WebGL 或 6 秒未恢复异常时降级到静态 DOM 网格 `fallback-grid.ts`，图片占位用 `thumbhash`。
3. **相册 GPS 地图选 OSM 栅格瓦片 + DOM 相机，不用 Mapbox/WebGL**：`src/lib/client/photo-map.ts` 用 OSM 栅格瓦片加自写 DOM 平移缩放与 `supercluster` 动态聚合。只读公开照片已脱敏的 `photo.gps`（不根据城市名反推坐标、无 GPS 不伪造标点），在无 WebGL 环境也能跑且不消耗 `PUBLIC_MAP_KEY`。
4. **后台浏览器直连 `photo-api` 与 R2 presign，不经 Astro/VPS 中转**：
   - 后台 `/photos/admin/` 只在客户端按需加载 SolidJS 岛 `AdminApp`（`client:only="solid-js"`）；
   - 浏览器本地完成解码、缩略图、ThumbHash、EXIF（HEIC 用 `heic-to` 等），通过 `photo-api` 申请 presign URL 后**直接 PUT 到 Cloudflare R2**，大文件不占 Worker 内存与请求时长；
   - 登录 token 只存 `sessionStorage`（不写 `localStorage`），401 统一清 token 回登录门；
   - 发布后由 `photo-api` 触发 `astro-sync-hub` `/photos`（`?immediate=1` 可跳过防抖）或 fallback 直接调 GitHub `workflow_dispatch` 重新构建主站 `photos.json`。
5. **评分与主色等辅助快照走独立手动脚本**：`photo-ratings.json` 由手动 `yarn sync:ratings` 拉公开 `/ratings` 接口生成（不进 CI 自动链），避免评分微抖动触发主站全站重建；主色缺失可由 `scripts/apply-photo-colors.mjs` 补算。
6. **预览图床域名的稳定分工**：生产公开桶为 `astro-photos-public`（公开域 `https://photos.996288.xyz`）、私有桶 `astro-photos-private`；明确记录代码默认的 `gotosocial` / `s3.996288.xyz` 是 GoToSocial 图床默认值，防运维照抄示例配错桶。

## 备选方案（Alternatives Considered）

- **直接 fork 部署 Afilmory 完整 `apps/web` 作为 `/photos/`**：引入 Next.js 服务端运行时与 AGPL 许可约束，且和现有 Astro 三栏视觉体系、ClientRouter 与 VPS 纯静态 rsync 流程完全冲突。放弃。
- **后台上传先传到 Astro/VPS 再转 R2**：需要 VPS 跑上传接收服务、处理大视频内存/超时与跨域代理，破坏静态站无后端架构。放弃。
- **相册地图也用 Mapbox GL**：对「看照片在哪拍」来说矢量渲染是过剩能力，且内置浏览器/无 GPU 环境 Mapbox WebGL 直接报错；OSM 栅格 + DOM 零 token、可离线样式可控。放弃 Mapbox。
- **公开页直接浏览器实时 fetch `photo-api` 拉照片列表而不进快照**：首屏强依赖外部 Worker 可用性与跨域延迟，SEO/首屏静态 HTML 退化；且每次访问都打到后端接口。放弃作为主数据源（只用于后台管理实时读写与评分轻接口）。

## 后果与边界（Consequences）

- **正面**：公开页快、可静态缓存、私密照片双重过滤；WebGL 不可用有静态网格兜底；后台大文件直传 R2 性能与稳定性好；许可边界清晰（MIT vendored，未混入 AGPL）。
- **代价与已知边界**：
  1. 后台点「发布」到公网新照片可见仍有「`photo-api` 触发 dispatch → CI 拉 `photos.json` → 构建 → rsync」的分钟级延迟；
  2. `photo-ratings.json` 需要人工跑 `yarn sync:ratings` 并提交才会更新到线上静态页；
  3. MOV 视频在浏览器内只做 `ftyp` brand 改写的轻量转封装（`retagMovToMp4`），**不重编码**，HEVC 能否播放取决于用户浏览器解码器；
  4. R2 直传依赖 Cloudflare R2 CORS 配置正确（边缘缓存最长约 4h 传播），VPS Nginx `/photos-api` 反代配置在仓库外（由 1900 在 VPS 维护）；
  5. `/photos/private` 没有对应路由页面，`astro.config.mjs` 的 sitemap 过滤器里那条排除项只是防御性保留；
  6. 相册后台真实写操作与 R2 PUT 上传只在有明确授权时才测线上，常规验证用本地 mock/预览或只读检查，不污染线上图库。

## 参考与证据（References）

- 代码：`src/api/stores/photos.ts`、`scripts/lib/sources/photos.mjs`、`scripts/sync-photo-ratings.mjs`、`scripts/apply-photo-colors.mjs`、`src/pages/photos/`、`src/components/photos/`、`src/lib/client/photo-canvas.ts` + `photo-canvas/`、`src/lib/client/photo-map.ts`、`src/lib/photos/video-transmux.ts`、`src/lib/client/lightbox/`、`src/lib/vendor/photo-canvas/`（README 差异表与 LICENSE）
- 现行文档：`docs/architecture/photos-system.md`
