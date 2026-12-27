# 全景架构与模块边界

本文是 `astro-book` 的架构入口图：说明技术栈、页面与运行时结构、数据流水线、内容源开关、外部服务与部署边界。各专题细节跳转到对应文档，不在此重复展开。

- 最后核对：2026-12-27（代码基线 `cce9c2e`）
- 运维与 CI 操作手册：`../operations/deployment-and-rollback.md`、`../operations/external-sync-and-triggers.md`

---

## 1. 站点定位与技术栈

个人聚合型静态网站（Lifestream + 长文博客 + 数字花园 + 摄影相册）：

- **框架**：Astro **7.4.11**（`experimental.incrementalBuild: true`），纯静态预渲染（SSG）到 `dist/`。
- **路由过渡**：`Head.astro` 挂载 `<ClientRouter />`（View Transitions），因此所有页面交互都必须遵循「一次挂载 + 导航前清理」（`onPageLoad`）。
- **交互岛**：SolidJS（`solid-js` 1.9 + `@astrojs/solid-js`）用于有状态的岛（如相册后台 `AdminApp.tsx`、时间线地图面板 `ExerciseMapPanel.tsx`）；全站**不引入 React**。普通页面交互用原生 TS 模块。
- **无 htmx**：P2 重构已卸载 `htmx.org`、`node-html-parser`、`@ts-ghost/content-api` 三个依赖。`/now/` 无限加载用原生 `fetch` + `IntersectionObserver`（`src/lib/client/now-infinite.ts`）；Markdown 处理器为 Sätteri（`@astrojs/markdown-satteri` + 自定义 callout/link 插件）。博客文章页渲染用项目内的 HTML 字符串与组件管线，勿再引入 `@ts-ghost/content-api`。
- **包管理**：Yarn `1.22.22`（`packageManager` 锁定），Node 22。
- **版本控制与隐私红线**：`src/data/*.json` 数据快照提交进仓库；`dist/` 由 CI 用 `rsync` 推到 VPS Nginx，不跑 Node 服务端（Astro 适配器为静态输出，无 SSR 服务进程）。

## 2. 端到端数据与发布拓扑

```
┌─ 内容上游 ───────────────────────────────────────────────────────────────┐
│ Ghost CMS │ Obsidian Vault(私有库 55-Blog/ 等) │ GTS(Memos) │ intervals.icu │
│ NeoDB │ Miniflux(FLUX_*) │ WebDAV(modureader) │ ListenBrainz │ photo-api    │
└───────┬──────────────────────────────────────────────────────────────────┘
        │ Webhook / 轻探针 / Cron(每周日 UTC 04:47 = 北京 12:47) / 手动 dispatch / push main
        ▼
Callit astro-sync-hub（NAS Docker Worker，Redis KV 防抖队列与探针）
        │ workflow_dispatch（inputs: sources, full）到 GitHub repo main 分支的 ci.yml
        ▼
GitHub Actions (.github/workflows/ci.yml)
  1. yarn install --frozen-lockfile（不缓存 node_modules）
  2. 数据同步（sync-data 13 源经 executor → src/data/*.json，有变化则 [skip ci] 提交回仓库）
     + 按需 sync-book-covers / sync:garden / sync:blog（各自精确 key 缓存，原始 Vault trap 清理）
  3. 隐私闸门与测试：push 跑 astro check + 全量 vitest；非 push 只跑 test:data；
     check:garden、check-public-data、check-no-modu-db 每次非跳过构建都跑
  4. 构建：build-anim-icons → build-activity-records → build-cards-index → astro build
  5. rsync -avzc --delete（排除 .prerender/ 与 /garden/99-Rsources/Assets/）→ VPS:/var/11ty-data
        ▼
VPS Nginx（静态目录 /var/11ty-data；error_page 404 /404.html；反代 /photos-api 到 photo-api）
```

另有图片/相册独立数据面（**不经过上述 Git 快照同步链**）：

- **相册后台 → photo-api（Callit Worker）→ Cloudflare R2**：浏览器上传直传 R2（presign URL），改完元数据后 photo-api 通过 webhook 或立即触发调用 `astro-sync-hub` `/photos`（或 fallback 直发 GitHub `workflow_dispatch`）让主站重建拉取新的公开清单 `photos.json`。
- **评论区 / 反应 / PV 统计**：前端分别请求 Artalk、`PUBLIC_REACTIONS_API_BASE`、`PUBLIC_STATS_API_BASE` 等外部接口，均为浏览器运行时请求，不影响静态构建。

## 3. 代码分层与依赖方向

依赖方向必须单向：**`src/pages` → `src/components` / `src/api/stores` → `src/lib`（纯函数）**；`src/lib/client` 只由客户端脚本/组件 `<script>` 引用。

| 目录 | 职责与硬边界 |
| --- | --- |
| `src/pages/` | 路由与 `getStaticPaths` / JSON `GET` 端点。只做参数、路径与数据装配，不写复杂业务算法 |
| `src/layouts/`、`src/components/layout/` | 页面骨架 `BaseLayout.astro`、Header/Menu/Footer、`SpatialBackground` |
| `src/components/islands/` | `Head.astro`（ClientRouter、首屏防 FOUC 内联脚本、季节/主题初始化）、`List.astro`（时间线列表与客户端入口挂载）、`Comments.astro`（Artalk 按需加载）等 |
| `src/components/blog/`、`src/components/garden/`、`src/components/photos/` | 三大内容块的视图组件；博客 `<blog-*>` 映射在 `blog/ContentMarkup.astro` |
| `src/components/shortcode/` | Ghost / Markdown 短代码组件（`OGCard.astro`、`Columns`、`Link` 等） |
| `src/api/stores/*-store.ts` | 按数据源拆分的细粒度 store。**新代码禁止直接 import `src/api/store.ts` 聚合 barrel**，否则增量构建会把无关数据变更扩散成全站重渲染 |
| `src/api/stores/photos.ts`、`timeline-store.ts` | 跨源或独立模块也遵守「只被真正需要它的页面 import」原则（`photos.ts` 文件头明确不供全站共用） |
| `src/lib/` | 纯函数与类型（`exercise.ts`、`timeline.ts`、`footprint.ts`、`garden/`、`blog/` 解析、`photos/` 工具）。**不得 import 或访问 `window`/`document`** |
| `src/lib/client/` | 浏览器副作用模块：统一 `onPageLoad` 挂载清理、重依赖动态 `import()`、实例可销毁 |
| `src/lib/vendor/photo-canvas/` | MIT 上游 WebGL2 画布引擎的内聚 fork，本地改动清单见其 `README.md`（升级上游前必查） |
| `src/styles/` | 四层样式（全局 `book.scss` / 页面 `pages/*.scss` / 共享 `blocks/*.scss` / 组件 `<style>`），详见 `src/styles/README.md` 与 `../specs/typography-design-system.md` |
| `scripts/` | Node 同步/构建/门禁脚本；`scripts/lib/ingest/`（registry + contracts + executor）是唯一主数据写盘管线 |

## 4. 主要业务域速查

| 业务域 | 路由 | 核心实现 | 架构/规范文档 |
| --- | --- | --- | --- |
| 长文与独立页 | `/`、`/[slug]/` | 双源 store `src/api/stores/ghost-store.ts`（`BLOG_SOURCE=ghost\|obsidian`） | [`blog-dual-source.md`](blog-dual-source.md)、ADR-0002 |
| 时间线 | `/timeline/<kind>/`（post/memo/strava/health/reading/media/music） | `timeline-store.ts` + `src/lib/timeline.ts`；月度汇总卡 `*-month` 只进频道 | [`../specs/timeline-spec.md`](../specs/timeline-spec.md)、ADR-0006 |
| 随记短帖 | `/now/` | `/now/[...page].astro` + `src/lib/client/now-infinite.ts` 原生无限加载（Memos/GTS） | [`../adr/0005-client-router-lazy-assets-css-layers.md`](../adr/0005-client-router-lazy-assets-css-layers.md) |
| 运动与足迹 | `/activity/` | `activity-mode.ts` 双模式 + 运动/足迹两套独立 Mapbox 控制器；轨迹 `/exercise-routes.json` | [`activity-and-maps.md`](activity-and-maps.md)、ADR-0006 |
| 地图页 | `/map/` | `src/lib/map.ts`（唯一静态 import `mapbox-gl` 的地图）；属约定中的地图慎动区 | [`activity-and-maps.md`](activity-and-maps.md) §6 |
| 相册前台/后台 | `/photos/`、`/photos/[album]/`、`/photos/admin/` | WebGL2 漫游画布 + 静态降级网格 + OSM 地图 + 沉浸灯箱/Live Photo + SolidJS 后台直连 R2 | [`photos-system.md`](photos-system.md)、ADR-0004 |
| 数字花园 | `/garden/` | Vault 白名单镜像（`publishMode: include`）+ 发布清单双闸门 + 图谱/反链 | [`digital-garden.md`](digital-garden.md) |
| 博客双源与 OB 插件 | 内容层 + `/cards-picker-index.json` | `sync-blog.mjs` 快照编译 `<blog-*>`、fail-closed 完整性校验、下游降级 | [`blog-dual-source.md`](blog-dual-source.md) |
| 主题与季节 | 全站 | 7 常驻 + 季节（`christmas`）= 8 配色主题 + `auto`；`src/seasonal/` 隔离装饰与运行时 | [`theme-and-seasonal.md`](theme-and-seasonal.md) |

## 5. 构建、增量缓存与已知非纯点

1. `yarn build` 四段链：`build-anim-icons.mjs` → `build-activity-records.mjs` → `build-cards-index.mjs`（同时写 `cache/cards-*` 和 `public/cards-picker-index.json`）→ `astro build`。
2. 增量缓存目录 `node_modules/.astro`（`incremental-build.json` + `dist/`）。**只改 CSS 易残留旧 hash 引用**，本地验证样式/分块改动先清 `.astro`、`node_modules/.astro/dist`、`node_modules/.astro/incremental-build.json`。
3. **Astro 7 增量 3 条官方限制**：`build.concurrency > 1` 时禁用；server islands 需固定 `ASTRO_KEY`；middleware 改动不触发缓存失效（须清缓存或 `--force`）。
4. 「构建期零网络」指页面数据层只读本地 JSON；**OGCard 例外**：`OGCard.astro` 的 `fetchOGData` 在 `cache/og-cache.json`（TTL 7 天）未命中/过期时会请求外链。
5. `astro.config.mjs` 的 `redirects`（`/strava/`、`/exercise/`、`/exercise/footprint/` → `/activity/`）在静态输出下生成 `<meta http-equiv="refresh">` 页面，**不是 HTTP 301**。Nginx 层规则不在仓库里，改 Nginx 只能由 1900 在 VPS 本机操作。

## 6. 外部系统与权限边界（运维铁律）

- **GitHub Secrets/Variables**：仓库只写变量名引用；`GARDEN_VAULT_TOKEN`（只读私有 Vault PAT）、`CONFIG_FILE`（承载 `FLUX_*` 等未单列 Secret）等详细清单见 `../operations/env-and-secrets.md`。
- **Callit `astro-sync-hub`**：线上 `main.js` 才是真源（本地常见副本目录非 git 且版本滞后），任何改动前必须先拉线上文件备份 `.bak`、写回后 sha256 回读比对。详见 `../operations/external-sync-and-triggers.md`。
- **VPS Nginx 配置**：不在 git 仓库中，CI 只同步静态文件，不改 Nginx；VPS 排障和配置变更升级给 1900。
