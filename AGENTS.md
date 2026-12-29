# AGENTS.md — 开发与协作规则

本文件是给后续开发（含 AI Agent）的**精简强约束**：只写长期有效的规则、红线与入口，不堆放易过期的时点状态。
专题文档从这里跳转，事实细节以代码与专题文档为准：

- 文档总索引：[`docs/README.md`](docs/README.md)
- 样式分层：[`src/styles/README.md`](src/styles/README.md)、排版规范 [`docs/specs/typography-design-system.md`](docs/specs/typography-design-system.md)
- 客户端脚本：[`src/lib/client/README.md`](src/lib/client/README.md)
- 数据接入手册：[`docs/operations/data-ingestion.md`](docs/operations/data-ingestion.md)
- 部署 / 回滚 / 外部触发 Runbook：[`deployment-and-rollback.md`](docs/operations/deployment-and-rollback.md)、[`external-sync-and-triggers.md`](docs/operations/external-sync-and-triggers.md)、[`env-and-secrets.md`](docs/operations/env-and-secrets.md)、[`troubleshooting.md`](docs/operations/troubleshooting.md)
- 架构与 ADR：[`docs/architecture/overview.md`](docs/architecture/overview.md)、[`docs/adr/README.md`](docs/adr/README.md)

---

## 0. 环境与常用命令

- Node.js **22**（CI 使用 22），包管理器必须 **Yarn 1.22.22**（`packageManager` 已锁定；不要用 npm/pnpm，会产生 lockfile 冲突）。
- 本地环境变量放 `.env`（gitignored，严禁提交）。本地只读已提交的 `src/data/*.json` 开发时可不填密钥。
- Prettier：`printWidth: 160`、`tabWidth: 4`（md/yaml 为 2）、单引号、无尾逗号。项目无 ESLint，靠 `astro check` + Vitest 兜底。

| 命令 | 用途 |
| --- | --- |
| `yarn dev` / `yarn build` / `yarn preview` | 开发 / 生产构建（含动画图标、activity-records、卡片索引、`astro build`）/ 预览 `dist/` |
| `yarn astro check` | TypeScript / Astro 类型检查（必须 0 error） |
| `yarn test` / `yarn test:data` | Vitest 全量 / CI 非 push 构建用的数据测试子集 |
| `yarn sync:data` | 通过 registry + executor 同步外部数据（**13 源全部走执行器**） |
| `yarn sync:garden` / `yarn check:garden` | 数字花园同步 / 脱敏校验 |
| `yarn sync:blog` / `yarn sync:ratings` | Obsidian 博客快照生成 / 相册评分快照手动拉取 |
| `node scripts/ci-local.mjs` | 本地 CI 等价门禁全量 8 步（`--fast` 跳过构建与产物样式体积预算；`--offline` 构建期断网） |
| `yarn lint:styles` | Stylelint 样式规范检查（配置 `.stylelintrc.cjs`，忽略生成物、vendor/`_map.scss`、`_christmas.scss`） |
| `node scripts/check-styles.mjs` | 样式门禁：Sass 0 警告、`@import` 白名单、`!important` 原因注释与上限、行数与 CSS 体积预算（需先构建 `dist`，`--no-dist` 跳过体积） |
| `node scripts/check-public-data.mjs` | 隐私闸门：检查 `src/data` 与 `dist` 无非法公开级 Memos |
| `node scripts/check-docs.mjs` | 文档检查：断链、归档横幅、疑似明文密钥模式 |

**提交前至少跑**：`yarn astro check`、`yarn test`、`yarn build`（改样式/分块用冷构建）；文档改动跑 `node scripts/check-docs.mjs`。

---

## 1. 项目结构

- `src/pages/` — 路由页面：`[...page].astro`（首页分页）、`[slug].astro`（文章/独立页）、`activity.astro`（运动+足迹合并页）、`map.astro`、`links.astro`、`archives.astro`、`tags.astro`、`now/[...page].astro`、`timeline/[kind]/[...page].astro`、`photos/index.astro` 与 `photos/[album].astro` 与 `photos/admin/index.astro`、`garden/`、`rss.xml.ts`、`exercise-routes.json.ts`、`garden-*.json.ts` 等。
- `src/components/islands/` — 有交互的岛与入口组件：`List.astro`、`Head.astro`（全局 head / ClientRouter 脚本挂载入口）、`Comments.astro`、`TimelineSidebar.astro` 等。
- `src/components/layout/` — 站点骨架（`Header`、`Menu`、`Footer`、`SpatialBackground`、菜单与花园侧栏）。
- `src/components/shortcode/` 与 `src/components/blog/` — 文章短代码与博客正文渲染（`ContentMarkup.astro`、`OGCard.astro`、`<blog-*>` 映射等）；`src/components/photos/` — 相册前台 `PhotoExplorer.astro` 与后台 SolidJS 组件（`AdminApp.tsx` 与 `admin/` 控制器，全站不用 React）。
- `src/api/stores/*-store.ts` — 构建期读取 `src/data/*.json` 的细粒度 store。**新代码直接 import 具体细粒度 store**；`src/api/store.ts` 只是历史兼容 barrel，直接 import 它会把无关数据源拖进依赖图，导致增量构建大范围重渲染。
- `src/lib/` — 纯函数与数据层（`exercise.ts`、`activity-records.ts`、`footprint.ts`、`timeline.ts`、`garden/*` 等），**不得访问 `document`/`window`**。
- `src/lib/client/` — 浏览器专用脚本（详见该目录 README）；运动地图主控制器 `exercise-map.ts` + `exercise-map/` 子模块，足迹地图 `footprint-map.ts`（兼容 barrel）+ `footprint-map/`；两者互不 import。
- `src/styles/` — 四层样式（见 §3）；`src/seasonal/` + `src/styles/seasonal/` — 季节主题与装饰（见 `src/seasonal/README.md`）。
- `src/data/*.json` — 数据快照目录（来源见 §2）；`tests/` — Vitest（`tests/lib`、`tests/api`、`tests/scripts`、`tests/helpers`）。

---

## 2. 数据层红线与规则

0. **公开性默认关闭（fail-closed）**：Memos 只有 `visibility === 'PUBLIC'` 能落地和被页面读取（`src/lib/privacy.ts` 来源侧 + store 侧双滤）。要放开须显式设 `MEMOS_PUBLISH_VISIBILITIES=public,unlisted`（默认不含 UNLISTED）。非公开正文不得出现在 `src/data`、`public`、`dist`、日志或测试快照中。
1. **不要手改生成产物**：`activities.json`、`memos.json`、`ghost.json`、`neodb.json`、`flux.json`、`flux-lost.json`、`geojson.json`、`emby.json`、`reading.json`、`image-meta.json`、`rank.json`、`health.json`、`music.json`、`photos.json` 由 `yarn sync:data`（registry + executor，13 源，`sync-data.mjs` 的旧 `SOURCES` 表已为空）生成。
   - **例外与游离脚本**：`book-meta.json` 与 `book-title-overrides.json` 是**人工维护**（`book-meta.json` 优先级高于 `book-descriptions.json`）；`book-descriptions.json`（`sync-book-descriptions.mjs`）、`photo-ratings.json`（`yarn sync:ratings`）、`place-elevations.json`（`fetch-elevations.mjs`）**CI 不自动跑，需手动执行后提交**；`activity-records.json` 由 `build-activity-records.mjs` 在 `yarn build` 链内及 `sync-data` 全量/含 `intervals` 时重算。完整矩阵见 `docs/operations/data-ingestion.md` §5。
2. 新增数据源只改三处加测试：`scripts/lib/sources/<id>.mjs`（`meta` + `collect(ctx)`，不直接写盘）+ `registry.mjs` 一行 + `contracts.mjs` 契约（版本变更 `version + 1` 并同步 `meta.datasetVersions`），**不改 executor**。
   - CLI：`node scripts/sync-data.mjs ghost,intervals`（**逗号与空格均支持**）、`--full`、`--dry-run`（只读校验但仍会发网络请求）。`loadEnv()` 只放行白名单前缀（含 `GHOST_/NEODB_/FLUX_/MAP_/CDN_/INTERVALS_/GOTOSOCIAL_/MEMOS_/MODU_/LISTENBRAINZ_/EMBY_/PHOTOS_`）。
3. 定时/外部触发同步会自动提交 `chore(data): … [skip ci]` 防回环。不要手动改数据 JSON 提交；如确需人工修数据说明原因。
4. **运动数据契约是 `src/lib/activity-types.ts`**（intervals.icu 扁平 `Activity`）。改字段同步检查 `src/lib/exercise.ts`、`intervals.ts`、`strava-preview.ts`、`src/api/stores/activities-store.ts`、`src/pages/activity.astro` 与 `exercise-routes.json.ts` 及测试。旧 `StravaActivity` 仅历史兼容，不在新代码使用。Strava → intervals.icu 迁移**早已完成**，不要再当待办。
5. 运动轨迹不进列表 HTML：`/exercise-routes.json` 输出 `{ id: polyline }`（Douglas-Peucker 3 米容差简化），地图按需拉取。
6. 构建期页面只读本地快照：新增外部数据先经同步落地 JSON。**已知例外**：`OGCard.astro` 的 `fetchOGData` 在 `cache/og-cache.json`（TTL 7 天）未命中时会构建期直连原 URL，做离线验证前确认 OG 缓存已覆盖。
7. **足迹拼装在构建期**：标点来自 `src/data/geojson.json`（KMZ 经 `scripts/map/kmz-to-geojson.mjs` 纯函数转换），游记按 `#地点-<标点名>` 标签匹配（`src/lib/footprint.ts`）。不要把 geojson `description` 当游记；匹配规则改动同步 `tests/lib/footprint.test.ts`。
8. **相册数据边界**：`photos.json` 只含公开清单（`photos` 源请求 `/public-manifest` 并脱敏）；后台写操作与 R2 PUT 由浏览器直连 `photo-api` / R2 presign，不经过 Astro 服务端代理（详见 `docs/architecture/photos-system.md`）。

---

## 3. 样式规则

四层结构，按「谁需要、何时加载」选层；完整目录契约、巨石 partial 对照与预算表见 [`src/styles/README.md`](src/styles/README.md)，规范化改动证据见 [`docs/reviews/css-normalization-report.md`](docs/reviews/css-normalization-report.md)：

1. **全局**：`src/styles/book.scss`（由 `BaseLayout` 引入，产物 `BaseLayout.*.css` 当前实测 **212,478 B** 未压缩 / 约 207.5 KB，gzip 约 42,801 B）。
   - `book.scss` 只做按固定层叠顺序 `@use` 各模块，不直接写规则；只放设计令牌、基础排版、跨页面全局样式与第三方覆盖；`_custom.scss` 不放单页专用样式。
2. **页面级**：`src/styles/pages/*.scss`，由页面/列表组件 frontmatter `import`：
   - `timeline.scss`、`timeline-month.scss`、`exercise.scss`（内含 `exercise/` 子模块）**与 `activity.scss`**（两者都由 `activity.astro` 引入）、`links.scss`、`tags.scss`、`archives.scss`、`now.scss`、`photos.scss`（内部 `@use photos/*` 分块）、`photos-admin.scss`。
3. **共享块**：`src/styles/blocks/*.scss`：
   - Sass `@use` partial 用下划线（`_filter-chips.scss`、`_strava-card.scss`、`_spatial-bg.scss` 等），`@use` 写**显式相对路径并省略下划线与扩展名**（如 `@use '../blocks/filter-chips';`）；被 Astro frontmatter 直接 `import` 的块写显式完整文件名路径（如 `_blog-embed.scss`、`strava-embed.scss`）。
   - 巨石文件拆分后保留原入口作为有序 `@use` facade，partial 放同名子目录（如 `_main.scss` → `main/`、`_newsletter.scss` → `blocks/newsletter/`）；facade 的 `@use` 顺序即原层叠顺序，**不得按字母排序或调整**。
   - 单页使用的样式放 `pages/` 或对应子模块并由页面 scss `@use` 引入；不给组件新增只服务自己的 `<style is:global>`（如 `MenuOther` 原 76 行已迁至 `blocks/menu-other.scss` 并由组件 frontmatter `import`）。
4. **组件内 `<style>`**：只服务该组件内部时用（默认 scoped，如 `GardenGraphPanel.astro` 主体）。仅第三方 DOM（Mapbox/Artalk）、Solid 岛内部节点或多组件共用类名时才用 `is:global`。**不再新增「只含样式」的 `.astro` 组件。**

约定：

- 页面前缀避免冲突：运动 `ex-` / 合并页切换 `act-`、友链 `pv-`、标签 `tags-`、相册 `photos-` 系；时间线沿用 `ledger-*`、`memo-*`、`strava-*`。
- **禁止 Sass `@import`**（唯一白名单：`plugins/_vendor-tippy.scss` 中 3 行 tippy 第三方纯 CSS，为保持与 `ExerciseStats.tsx` ESM import 共享的 Vite 去重顺序而保留）。跨文件 Sass 变量/mixin 必须在文件顶部显式 `@use ... as *`（如 `defaults`、`utils`、`badge`）。
- 页面级 scss 不自动获得 `book.scss` 的 Sass 变量（如 `$font-size-12`），用 `var(--fs-*)` CSS 令牌或显式 `@use` 相对路径引入 `defaults`；不要近似替换主题色 hex。
- 非豁免 SCSS 的 `!important` 必须带同行 `/* 原因：... */` 注释且总数只减不增（上限 124 由 `check-styles.mjs` 卡住）；非豁免 SCSS 单文件 ≤600 行。
- Ghost 卡片完整样式 `ghost-cards.css` 由 `ContentMarkup.astro` 与 `golink.astro` 按需引入，不要塞回 `book.scss`。
- 样式红线 0 改动：`src/styles/plugins/_map.scss`、`src/lib/map.ts`、`src/pages/map.astro`、`src/styles/animate-icons.css`、`src/styles/seasonal/_christmas.scss`（注意 `pages/exercise/_map.scss` 是运动页样式，非该红线文件）。

---

## 4. 客户端脚本规则

**挂载一律用 `onPageLoad()`**（`src/lib/client/mount.ts`），不要手写 `astro:page-load` + `readyState` 双重初始化：

```ts
import { onPageLoad } from '../../lib/client/mount';

onPageLoad(() => {
  const onClick = () => {};
  window.addEventListener('click', onClick, { passive: true });
  return () => window.removeEventListener('click', onClick); // 导航前自动执行
});
```

- 站点骨架通过 `Head.astro` 引入 `<ClientRouter />`；`onPageLoad` 负责「首载 + 每次导航后一次挂载、导航前清理」。`init` 返回清理函数（移除监听、断开 observer、销毁 tippy/artalk/Mapbox/RAF）。
- 组件 `<script>` 只做薄封装（取 DOM → 调 init）；重逻辑放 `src/lib/client/*.ts`（`export default function initXxx()`）。模块顶层**不能**访问 `window/document`（构建期会 SSR）。
- `<script is:inline>` 只用于：① 首屏必须同步执行（如主题防 FOUC）；② 需要 `define:vars` 注入数据。用后必须自己处理重复初始化（dataset 标记 + `astro:before-swap` 清理）。
- **已彻底卸载 `htmx`**（连同 `node-html-parser`、`@ts-ghost/content-api` 一并移除）：分页/无限加载用原生 `fetch` + `IntersectionObserver`（参照 `src/lib/client/now-infinite.ts`），**不要再引入 htmx**。
- 共享工具：
  - `mount.ts`：`onPageLoad`；`dom.ts`：`escapeHtml`、`prefersReducedMotion`、`onNextFrame`；`idle.ts`：`afterTransition()`（地图/WebGL 等重活等过渡结束后再初始化）。
  - `tippy.ts`：`createTippy` / `createScopedTippyPool` / `createTippyDelegate`（统一池管理，导航前销毁；不要裸 `import tippy`）。
  - `cards-loader.ts`：页面出现 `.kg-video-card/.kg-audio-card/.kg-toggle-card` 才动态加载卡片脚本 chunk。
  - `timeline/`：时间线交互（`memo-fold.ts`、`photo-stack.ts`、`infinite-scroll.ts` 等）。
  - `mapbox-loader.ts`：Mapbox JS+CSS 动态加载唯一入口（运动地图与足迹地图共用；只有 `/map/` 的 `src/lib/map.ts` 静态 import `mapbox-gl`）。
  - 地图控制器：运动 `exercise-map.ts`（重播状态机 `exercise-map/replay.ts`）与足迹 `footprint-map/` 互不 import；相册地图 `photo-map.ts` 用 **OSM 栅格瓦片 + DOM 缩放（无 WebGL/无 Mapbox token）**。
- 重依赖（mapbox-gl、artalk、tippy、cards）不要静态 import 进 `Head.astro`；能动态 `import()` 就动态加载，改完检查 `dist/_astro` 分块。
- **禁止新增 `@ts-nocheck`**：业务代码已清零，仅 vendored 第三方文件 `src/lib/cards.ts`、`src/lib/coco-message.ts` 保留。业务代码避免 `as any` 回潮。

---

## 5. 组件与图标

- 有交互/状态的用 Solid（`.tsx`，按需 `client:load` / `client:visible` / `client:media`）；纯展示用 Astro（`.astro`）。相册后台 `AdminApp.tsx` 也是 SolidJS 岛，全站不引入 React。
- 指标图标统一用 `MetricIcon.astro` / `MetricIcon.tsx` + `src/lib/metric-icons.ts`（`.metric-icon`）；不手写重复 SVG 表。
- 运动卡片数据统一走 `stravaMetaFor()` / `StravaCardPreview.astro`；配速/均速/时长格式化统一用 `src/lib/exercise.ts` 函数。
- 新增短代码放 `src/components/shortcode/` 并在对应 `Markup` / `ContentMarkup` 的 `components` 映射注册；Obsidian 短代码编译链见 `docs/architecture/blog-dual-source.md`。

---

## 6. 构建、增量缓存与部署

- 构建：`yarn build` → `dist/`（RSS、sitemap、`search-data.json`、`cards-picker-index.json`、`exercise-routes.json` 均为构建产物；其中 `public/cards-picker-index.json` 每次 `build-cards-index.mjs` 也会写出并公开上线供 OB 插件读取）。
- **`experimental.incrementalBuild: true`（`astro@7.4.11`）**，缓存位于 `node_modules/.astro`：
  - **Astro 7 增量构建 3 条官方限制**：① **`build.concurrency > 1` 时禁用增量构建**（保持 concurrency=1）；② 使用 server islands 时需固定 **`ASTRO_KEY`**，否则跨构建无法解密 props；③ **middleware 改动不会触发缓存失效**，改 middleware 后须清缓存或 `--force` 重建。
  - **已知坑**：只改 CSS（尤其全局 `@use` 链里的全局样式）时，缓存页面可能保留旧 hash 的 CSS 引用而旧文件已被清理 → 线上无样式。改 CSS/JS 后本地验证先冷构建：

    ```bash
    rm -rf .astro node_modules/.astro/dist node_modules/.astro/incremental-build.json
    yarn build
    ```

- **CI 缓存真实规则**（勿凭想象改 `ci.yml`）：
  - `node_modules` **不缓存**（历史 120000 symlink 事故导致跳过 devDependencies）；包缓存只用 `setup-node@v4` 的 `cache: 'yarn'`（按 `yarn.lock` 哈希）+ 每次先 `yarn install --frozen-lockfile --check-files`（`flux` 等源同步依赖运行时包 `linkedom`，必须先装包再同步）。
  - `astro-incremental` 缓存 `path: node_modules/.astro`，key 为 `astro-incremental-<os>-<run_id>`（每次 run 唯一以便写回新缓存），`restore-keys` 只按 `astro-incremental-<os>-` 前缀恢复最近一份——**key 里并没有样式/组件文件哈希**，靠 Astro 依赖图与每周 `SYNC_FULL` 清 `dist`/`incremental-build.json` 兜底。
  - `garden-sync` 缓存（含 `public/garden` 等 4 个路径）与 `blog-sync` 缓存用 Vault SHA + 脚本哈希**精确 key、无 `restore-keys`**。
- 部署：GitHub Actions `push main` 或 `workflow_dispatch` → 构建 → `rsync -avzc --delete` 到 VPS Nginx（`--exclude='.prerender/'`、`--exclude='/garden/99-Rsources/Assets/'`）。**不要手改 workflow 里的 secrets 表达式或 cache key 规则**（本地看到的可能已脱敏）。
  - **高危事实**：手动 `workflow_dispatch` 传 `sources=blog` 会强制以 `obsidian` 源构建且**直接部署到线上主站**（不是隔离验证）；切换内容源后 `rsync --delete` 会删掉另一源独有的旧页面（如 `/albums/`、`/all-the-styles/`）。详见 `docs/operations/deployment-and-rollback.md`。
- 体积基线与预算（未压缩）：`BaseLayout.css` 当前 212,478 B（门禁预算上限 223,102 B）、`timeline.css` 100,914 B、`activity.css` 71,650 B（`ghost-cards.css` 38,759 B 按需）；mapbox / artalk / OGCard 独立 chunk。预算由 `scripts/check-styles.mjs` 按基线 +5% 卡住，有意增加全局样式需同步说明并评估调整预算。`vite.build.rollupOptions.manualChunks` 按包拆 chunk，不随意改。

---

## 7. 测试与完成标准（Definition of Done）

1. 纯函数/数据转换改动：在 `tests/` 对应目录补或改测试，`yarn test` 全绿。
2. `yarn astro check` 0 error（warning/hint 不阻塞，但不得新增）。
3. `yarn build` 成功；改样式/分块用冷构建。
4. 浏览器抽查（本地 `dist` 预览或 dev）：
   - 首页 `/` 或 `/2/`（时间线卡片、无限滚动）、频道页 `/timeline/post/`、`/timeline/reading/`、`/timeline/media/`、`/timeline/music/` 等
   - `/activity/`（运动/足迹 `.act-switch` 双模式切换、地图 canvas、筛选 chip、重播、Esc）
   - 文章页（TOC、复制/折叠、评论、点赞、图片灯箱）、`/now/`（无限加载）
   - 相册 `/photos/`（漫游画布/降级、灯箱、地图视图）与 `/photos/admin/` 登录框（未授权不在线上做真实上传）
   - 改动涉及的其它页（`/links/`、`/archives/`、`/garden/`、`/map/`）
   - 响应式至少看 **320 / 768 / 1440** 三档；UI 改动加看 **375** 左右
5. 冷构建后检查 `/_astro/` 资源引用完整（HTML 中引用的每个 css/js 在 `dist/_astro/` 存在）与 `htmx` 0 引用。
6. 文档：改了规则、路径、数据源或模块结构时同步更新本文件、对应目录 README 或 `docs/` 现行文档；归档文件只移动加横幅不改写。跑 `node scripts/check-docs.mjs` 确认无断链。结束前不留临时脚本、临时数据或后台 server。

---

## 8. 代码风格与提交

- Prettier 统一格式。组件 PascalCase、函数 camelCase、纯函数文件 kebab-case、SCSS partial `_kebab-case.scss`。
- 注释/文案用中文（与现有代码一致），注释写清「为什么」。注意转义层级（正则里反斜杠别写成双转义字面量）。
- 提交信息 conventional 前缀：`feat:`、`fix:`、`refactor:`、`chore:`、`docs:`、`test:`；数据提交由 CI 生成 `chore(data): … [skip ci]`。
- 一次提交只做一件事，不混「重构 + 功能 + 格式化」；不顺手改动 `src/data/*.json`。

---

## 9. 常见坑

- **Sass 变量上下文**：页面级 scss 不自动继承 `book.scss` 的 Sass 变量；需要 Sass 变量/mixin 时在文件顶部显式 `@use '../defaults' as *`（相对路径按目录深度调整），普通样式模块用 `@use` 保持显式相对路径顺序；Vite 直接 `import` 写含扩展名的真实文件路径，Sass `@use` 省略 partial 的下划线与扩展名。
- **地图 / WebGL 时序**：顶层不能碰 `window`；初始化放进 `src/lib/client/idle.ts` 的 `afterTransition()`。站点有 `/map/`（`src/lib/map.ts`）、`/activity/` 运动与足迹（两套独立 Mapbox 控制器）与 `/photos/` 相册 OSM 地图，彼此不要交叉 import 控制器。
- **`/activity/` 双模式而非独立足迹路由**：`activity.astro` 是一张页面靠 `.act-switch`（`.act-switch-btn[data-act-mode]`）与 `.activity-page[data-activity-mode]` 切换运动/足迹，`src/lib/client/activity-mode.ts` 统筹生命周期；旧 `ExerciseNav.astro`、`body:has(.footprint-page)`、独立 `/exercise/footprint/` 均已删除。`astro.config.mjs` 的 `/strava/`、`/exercise/`、`/exercise/footprint/` 重定向是构建期生成的 **`<meta http-equiv="refresh">` 静态跳转页**（直接到 `/activity/`），非 HTTP 301，仓库无 `_redirects`。
- **页面背景是 `.spatial-bg`**：旧 `.page-bg` 与 `_defaults.scss` 的 `gradientback` 已移除。现行 `SpatialBackground.astro` + `blocks/_spatial-bg.scss` 用 `transition:persist="spatial-bg"` 跨页复用同一节点，**不要加 `view-transition-name`**（快照会盖在内容之上），也不要加不透明底色盖住纸纹。
- **tippy 首次 0×0 尺寸**：popper 若从 `display:none` 切换会量出 0×0；需要稳定定位时在 `onCreate` 把 `instance.popper.style.display = 'block'` 并在 `onShow` 先摆屏外量尺寸（参考 `reading-tips.ts`）。阅读 tooltip 绑定状态挂 `globalThis.__readingTips`，不依赖模块局部变量或 dataset。
- **页面标题**：统一用 `src/components/ui/PageIntro.astro`（`.page-head / .page-title / .page-intro`），不要另写 `pv-title`/`ex-title`。
- 外部请求与客户端动态加载失败要有降级（旧快照 / 静态网格 `fallback-grid` / 提示文案），不要让整页构建或交互崩掉。
- 不要直接编辑 `dist/`、`node_modules/`、`node_modules/.astro/`、`src/data/*.json`。

---

## 10. 内容源与旧 URL 速查（长期口径）

- **博客双源**：`BLOG_SOURCE`（`ghost` | `obsidian`）控制长文与独立页来源。代码未设/空值回退 `ghost`；CI 取 `vars.BLOG_SOURCE || 'ghost'`，手动 dispatch 传 `sources=blog` 时本次强制 `obsidian`。
  - **当前线上口径（2026-12-27 快照）**：run #1369（13:23 CST）与后续 run #1370（约 13:55 CST 完成部署，`generatedAt` 为 `2026-12-27T05:54:31.046Z`）实测线上构建产物均为 `obsidian`（`post=868`），但 GitHub `vars.BLOG_SOURCE` 字面值尚未直接核实（不能排除 #1369/#1370 都手动传了含 `blog` 的 `sources`）。因此不要把「线上已是 obsidian」当成永久承诺写死；改文档或合并代码前先查 `cards-picker-index.json` 的 `source` 字段或确认仓库变量。若变量仍为 `ghost`，下一次普通 push 会切回 `ghost` 并 `rsync --delete` 覆盖线上。
- **内容源差异导致的页面有无**：
  - `all-the-styles` 在 Ghost 是 `post`（Obsidian 源快照中因草稿/未发布过滤不存在）→ `ghost` 源生成 `/all-the-styles/`，`obsidian` 源无此页。
  - `albums`（「影集」）是 Ghost 的 `page` → `ghost` 源经 `[slug].astro` 生成 `/albums/`；`src/pages/albums*` 与 `src/lib/albums.ts` 并不存在（相册已重做在 `/photos/`）。
  - `sitemap` 过滤器排除 `/photos/admin` 与 `/photos/private`；当前没有 `/photos/private` 路由页面，过滤项只是防御性保留。
- **季节主题**：`ACTIVE_SEASONAL_ID`（当前 `'christmas'`）与 `defaultThemeUntil` 都在 `src/seasonal/config.ts`。限时默认主题到期后只停止「默认使用」，装饰与配色菜单项在 `ACTIVE_SEASONAL_ID` 改为 `null` 前继续保留（详见 `docs/architecture/theme-and-seasonal.md`）。

---

## 11. Agent 工作规则

1. **动手前先看**：`git status`、相关目录、本文件与对应 README；工作区可能有并行改动，不要 revert/覆盖不属于你的修改，改共享仓库优先用独立 worktree。
2. **先说明再改**：跨页重构、删文件、改构建/部署配置先确认范围；不擅自扩大需求。
3. **小步验证**：每完成一块就跑 `astro check` + 相关测试；纯文档改动用链接检查脚本验证。
4. **范围隔离**：一次只动一个主题；重构不夹带行为变更。
5. **不碰密钥与生成物**：`.env`、`.github/workflows` 的 secrets、`src/data/`、`dist/`、锁文件不手工编辑；文档里只写变量名，绝不写真实 token/口令。
6. **清理现场**：结束前关掉本地 server / headless 浏览器，删除 `/tmp` 临时脚本与数据；提交前 `git status` 确认无意外文件。
7. **交付说明**：报告改了什么、为什么、实际跑过什么命令与结果、未验证边界；没验证过的不要写成已验证。代码由明鉴独立复核，不自审自批。
