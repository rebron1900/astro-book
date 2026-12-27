# 相册系统架构（`/photos/` 前台与 `/photos/admin/` 后台）

相册是一套「公开快照离线渲染 + 浏览器直连 `photo-api` 与 Cloudflare R2 写操作」的混合架构：公开页面仍是 Astro 纯静态 HTML + 按需加载的客户端模块，后台增删改不经过 Astro/VPS 服务端。

- 架构决策：[`../adr/0004-photos-manifest-and-vendored-canvas.md`](../adr/0004-photos-manifest-and-vendored-canvas.md)
- 运维变量配对：`../operations/env-and-secrets.md`（`PHOTOS_API_BASE`、`PHOTOS_SYNC_TOKEN`、`PUBLIC_PHOTOS_API_BASE`、R2 桶与 CORS）

---

## 1. 路由与模块地图

| 路由 | 页面文件 | 说明 |
| --- | --- | --- |
| `/photos/` | `src/pages/photos/index.astro` | 公开相册总览：WebGL2 漫游画布、排列切换、筛选、相册地图、静态降级网格 |
| `/photos/[album]/` | `src/pages/photos/[album].astro` | 单个公开相册页（`getStaticPaths` 只遍历 `publicAlbums`） |
| `/photos/admin/` | `src/pages/photos/admin/index.astro` | 后台管理：`<AdminApp client:only="solid-js" />`（**仅客户端挂载的 SolidJS 岛**，不在后台路由以外加载）；sitemap 显式排除且页面 noindex |

主要客户端与视图文件：

- 视图：`src/components/photos/PhotoExplorer.astro`（漫游画布骨架与 `<canvas data-canvas-gl>`）、`PhotoViews.astro`、`CanvasRail.astro`。
- 漫游画布站点控制器：`src/lib/client/photo-canvas.ts`（`CanvasController`：工具条、Dock、HUD、小地图、分组标题、排列切换）+ `src/lib/client/photo-canvas/` 子模块（`minimap.ts`、`labels.ts`、`label-style.ts`、`live-badges.ts`、`live-video.ts`、`zoom-hud.ts`、`zoom-slider.ts`、**`fallback-grid.ts`** 静态降级网格等）。
- 灯箱与分享图：`src/lib/client/photo-lightbox.ts` + `src/lib/client/lightbox/`（沉浸舞台、Live Photo、影片条、直方图、环境光、分享面板与 V1–V4 分享卡，详见 `src/lib/client/README.md`）。
- 样式：`src/styles/pages/photos.scss`（内部 `@use photos/*` 分块）与 `photos-admin.scss`，由页面按需 import，不进 `book.scss`。

## 2. 数据链与公开性双闸门

### 2.1 构建期公开快照 `photos.json`

- 来源模块：`scripts/lib/sources/photos.mjs`（`id: 'photos'`，`optional: true`，14 契约之一 `photos.manifest`，`allowEmpty: true`）。
  - 请求地址：`${PHOTOS_API_BASE || 'https://less.190102.xyz:4433/api/photos'}/public-manifest`（超时 20s）。
  - 请求头：有 `PHOTOS_SYNC_TOKEN` 时带 `X-Sync-Token`（并列入 `meta.sensitiveHeaders` 防跨源跳转泄露）。
  - `normalizeManifest` 在来源侧裁剪字段、脱敏 GPS、只保留公开结构；拉取失败时回传 `ctx.previous('photos.manifest')` 复用旧快照（执行器判定无变化则不写盘），无旧快照才报错（作为可选源最终只告警）。
  - 后端 `photo-api` 的 `/public-manifest` 本身只输出 `public` 照片与公开相册，不含私有桶 key。
- 消费侧二次过滤（`src/api/stores/photos.ts`）——即使有人手改 `photos.json` 也不会把非公开项渲染出来：
  - `publicAlbums`：剔除 `visibility === 'private'` 或 `'owner_only'` 的相册，按 `sortOrder` / `createdAt` 排序；
  - `publicPhotos`：必须 `visibility === 'public'`、`originalUrl` 与 `thumbUrl` 合法，且满足 `albumScopeAllowed(albumIds, publicAlbumIds)`：**未归入任何相册（`albumIds` 为空）放行；归入了相册的必须至少命中一个公开相册**（只属于私密相册的照片直接丢弃）。
- 照片主色：公开清单照片带颜色字段（`Arrangement` 的 `'color'` 分组、色谱/吸引聚拢都依赖它），辅助脚本 `node scripts/apply-photo-colors.mjs` 用 `scripts/lib/photos-color.mjs` 补算缺失主色并写回 `src/data/photos.json`（`--check` 只检查缺色并以 exit 1 报错；**不在 CI 自动调用**，手动维护或上游生成主色后同步）。
- 照片评分：`src/data/photo-ratings.json` 由 **`yarn sync:ratings`（`scripts/sync-photo-ratings.mjs`）手动拉取**——从 `${PHOTO_RATINGS_API_BASE || 'https://1900.live/photos-api'}/ratings` 拉公开评分快照（无需密钥；失败保留旧文件并 exit 1）。**CI 与 `sync:data` 均不自动跑这一步**，评分更新后须手动执行并提交 `photo-ratings.json`，前台 store 再 import 它参与评分筛选/排序。

### 2.2 文章内嵌 `photos` 短代码

Obsidian 博客里的 ```` ```photos ```` 短代码编译为 `<blog-photos data-params="...">` 并由 `PhotosBlock.astro` 渲染（参数见 [`blog-dual-source.md`](blog-dual-source.md) §5）：
- 同步快照前经 `validateBlogIntegrity` 校验：`ids` 锁定的照片必须全部 `visibility === 'public'` 且存在，否则拒写快照；
- 页面运行时只从 `publicPhotos` 池里筛选，双重保证私密照片不出现在文章里。

## 3. 前台漫游画布与静态降级

- **引擎**：`src/lib/vendor/photo-canvas/` 是上游 `@afilmory/photo-canvas`（MIT Library Code）的内聚副本，只取 `packages/photo-canvas/src` MIT 部分，**未引入 Afilmory `apps/*` 的 AGPL 代码**。运行依赖仅 `thumbhash`（已有依赖）。
- **8 种 `Arrangement`**（`types.ts`）：`'wall'`（照片墙）、`'month'`（按月）、`'camera'`（器材）、`'album'`（相册）、`'tag'`（标签）、`'rating'`（评分）、`'location'`（地点）、`'color'`（颜色）。
  - 其中 `GroupDimension = Exclude<Arrangement, 'wall' | 'color'>` 走分组群岛布局（`layouts/grouped.ts` + `grouping.ts`，`MAX_ISLANDS = 60`）；`wall` 走 `layouts/wall.ts`（核心改动里把 wall 锁定 1:1 且滚轮只平移）；`color` 走 `layouts/spectrum.ts` 色谱布局，另有 `layouts/film.ts` + `film-stage.ts` 胶片浏览布局。
  - 交互辅助：`attraction.ts`（同类照片聚拢、非同类压暗到 `DIMMED_ALPHA = 0.14`）、`arrange-transition.ts`（排列过渡插值）、`group-scope.ts`（由 `g:`/`s:` 实例 key 反查灯箱整组照片下标）。
- **生命周期与 WebGL 释放**：引擎 `destroy()` 主动 `WEBGL_lose_context` 并清空画布尺寸；着色器链接后立即 `deleteShader`，避免 ClientRouter 反复进出 `/photos/` 累积 GPU 资源。Canvas 通过 `photo-canvas.ts` 在页面加载/过渡后挂载并在导航前销毁。
- **静态降级（`fallback-grid.ts`）**：无 WebGL2、上下文丢失/渲染异常 **6 秒未恢复**（`engine.ts` 回调 `onUnavailable()`）或加载失败时，切到普通 DOM 静态网格 `fallback-grid.ts`（带 `.canvas-fallback-grid` 样式）；图片加载失败时引擎保留 ThumbHash 占位图集。

## 4. 相册地图（`photo-map.ts`）为何用 OSM 而不用 Mapbox

`src/lib/client/photo-map.ts` 用 **OpenStreetMap 官方栅格瓦片 + 自写 DOM 相机平移缩放**（`src/lib/photos/map-projection.ts` 投影换算 + `supercluster` 按需动态 import 聚合），刻意不用 Mapbox/WebGL：

1. 相册地图只需看照片位置，不需要矢量渲染；Mapbox 在无 GPU / 内置浏览器环境会报 `Failed to initialize WebGL` 直接不可用。
2. 不消耗 Mapbox token（`PUBLIC_MAP_KEY`），与本地预览、线上 `1900.live` 表现一致。
3. 隐私约束：**只读取公开清单里已有的 `photo.gps`**（上游已脱敏），不从城市名反推坐标；无 GPS 的照片仍渲染底图并显示空态说明，不伪造标点。

## 5. 沉浸灯箱、Live Photo 与分享卡

- **沉浸灯箱**：`src/lib/client/photo-lightbox.ts` + `lightbox/` 子模块。键盘、手势（`stage-gestures.ts`）、舞台变换（`stage-transform.ts`）、幻灯片切换（`slide-swapper.ts`）、信息栏/详情面板（`info-panel.ts`、`panel-sheet.ts`）、直方图（`histogram.ts`）、环境色光（`ambient.ts`）、原图缓存（`original-cache.ts`）。
- **Live Photo / 视频**：
  - 播放与长按状态机在 `lightbox/live-state.ts` 与 `live-player.ts`；徽标与入口在 `photo-canvas/live-badges.ts`、`src/lib/photos/live-icon.ts`、`motion-photo.ts`。
  - **MOV→MP4 浏览器内轻量转封装**（`src/lib/photos/video-transmux.ts` 的 `retagMovToMp4`）：只把 QuickTime `ftyp` 主品牌 `qt  ` 改成 `isom`，其余字节原样保留、**不重新编码**（修正上游仅改 Blob MIME 的不足）。注意 HEVC 编码能否播放仍取决于用户浏览器的解码器支持，这是已接受的边界。
- **分享卡 V1–V4**：`src/lib/client/lightbox/share-card.ts` + `lightbox/share-card/`（`meta.ts` 数据口径、`assets.ts` 字体与图片加载、`canvas.ts` 画布封装、`v1.ts`–`v4.ts` 四套模板、`index.ts` 入口）。实测生成画布尺寸 **`2400×1260`**。
  - 未验证/边界：分享预览生成已验证；浏览器下载保存到设备与系统分享面板（`share-sheet.ts`）受设备能力限制，属人工线上抽测项，不在自动化里对线上写数据。

## 6. 后台 `/photos/admin/`：认证、控制器与 R2 直传

### 6.1 组件与控制器结构（SolidJS）

- 壳与岛：`src/components/photos/AdminApp.tsx`（装配各面板与弹窗，只有进入 `/photos/admin/` 才下载，exifr/ThumbHash/Canvas 预处理都不进公开相册首屏包）。
- 视图子组件（`src/components/photos/admin/*.tsx`）：`AdminLoginGate.tsx`（口令登录门）、`AdminToolbar.tsx`、`AdminFilterPanel.tsx`、`AdminPhotoList.tsx`、`AdminInspector.tsx`、`AdminSidebar.tsx`、`AdminUploadPanel.tsx`、`AdminAlbumDialog.tsx`、`AdminBatchDialog.tsx`、`AdminBulkBar.tsx`、`AdminConfirmDialog.tsx`、`AdminMaintenance.tsx`、`AiSettings.tsx`（AI 打标/网关配置面板，纯函数模型在 `ai-settings-model.ts`）。
- 业务控制器与纯函数（`src/components/photos/admin/`）：`library-controller.ts`、`upload-controller.ts`、`selection-batch-controller.ts`、`album-dialog-controller.ts`、`inspector-controller.ts`、`confirm-dialog-controller.ts`、`ui-controller.ts`、`view-model.ts`、`state.ts`、`filter.ts`、`batch-edit.ts`、`forms.ts`、`format.ts`、`keyboard.ts`、`controller-types.ts`、`types.ts`。

### 6.2 认证与接口边界

- 管理 API 基址：默认走同源反代 `PUBLIC_PHOTOS_API_BASE`（未设时默认同源 `/photos-api`，由 VPS Nginx 反代到 Callit `photo-api`）。
- 登录态与令牌存放：登录 token 与自定义 API base 只写 **`sessionStorage`**（键值封装在认证模块中），**绝不写 `localStorage`**；标签页关掉即失效。UI 面板折叠/筛选状态（`ADMIN_UI_STORAGE_KEY`）也存 `sessionStorage`。
- 请求封装：`api.ts` 统一 JSON 请求与 `ApiError`，把 `TypeError: Failed to fetch`、`HTTP 500` 或后端错误码翻译成用户可读中文提示，遇到 **401** 提示「登录已过期」并触发清理 token 回到登录门。后端同时支持 Bearer token 与同源 HttpOnly Cookie（`COOKIE_PATH=/photos-api`、`COOKIE_SECURE` 配置在 `photo-api` 侧）。
- AI 设置安全约定（`ai-settings-model.ts`）：`apiKey` **只在用户输入非空值时**才放进保存/测试请求体，显式勾选 `clearApiKey` 才清除——避免编辑表单回显时把空串覆盖掉已有网关密钥。

### 6.3 浏览器直传 R2 管线

1. **客户端预处理**（`image-pipeline.ts`）：接受图片 `jpeg/png/webp/avif/heic/heif`（单文件 **≤50 MB**，前端 `MAX_UPLOAD_BYTES`）与视频 `mp4/quicktime`（`ALLOWED_VIDEO_TYPES`）。在浏览器里解码、生成缩略图、ThumbHash、哈希与 EXIF 信息。
2. **上传队列**（`upload-queue.ts`）：向 `photo-api` 申请 R2 **presign URL**，浏览器直接 `PUT` 到 Cloudflare R2 桶；支持并发队列、进度与失败重试，大视频不经 Worker 中转（受后端 `MAX_UPLOAD_BYTES` / `MAX_VIDEO_BYTES` 约束）。
3. **元数据落库与主站发布**：上传完成后元数据写入 `photo-api` 存储；后台「发布」调用 `photo-api` 触发链路（`photo-api` 请求 `astro-sync-hub` `/photos` webhook 携带 `X-Trigger-Secret` 并支持 `?immediate=1` 跳过防抖；fallback 为 `photo-api` 直接用其配置的 `GITHUB_TOKEN` 调 `workflow_dispatch`），最终让 GitHub Actions 拉新 `photos.json` 重新构建并 `rsync` 上线。
4. **R2 CORS 与生产桶配置陷阱**：
   - R2 桶 CORS 在 **Cloudflare 控制台**维护（不在 GitHub Secrets 里），需放行站点来源（如 `https://www.1900.live`）；Cloudflare R2 CORS 边缘缓存**最长约 4 小时**传播窗口，改完立刻测跨域失败可能是缓存未刷新。
   - 代码/README 示例默认公开桶是 `gotosocial`、公开域名 `https://s3.996288.xyz`（那是 GoToSocial 图床桶）；**生产公开桶实际是 `astro-photos-public`、公开域 `https://photos.996288.xyz`，私有桶 `astro-photos-private`**。改 `photo-api` 配置必须核对生产值，别照抄代码默认值。
5. **写权限边界**：`PHOTOS_SYNC_TOKEN` 只是拉公开清单的只读凭据；后台写操作依赖管理员认证（`ADMIN_PASS_HASH` scrypt 哈希，生产严禁开 `ALLOW_PLAIN_ADMIN_PASSWORD=1`）。文档与测试**不要**在未获单次授权时向线上图库做真实增删或 R2 PUT 测试上传。
