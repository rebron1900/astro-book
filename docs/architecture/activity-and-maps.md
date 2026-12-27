# 运动与足迹合并页（`/activity/`）与全站地图选型

本文说明 `/activity/` 的双模式结构、运动与足迹数据链、派生脚本与轨迹端点、地点标签匹配规则，以及全站 4 处地图视图为什么分成了三套控制器。

- 架构决策：[`../adr/0006-intervals-single-source-and-timeline-rules.md`](../adr/0006-intervals-single-source-and-timeline-rules.md)
- 数据接入手册：[`../operations/data-ingestion.md`](../operations/data-ingestion.md)（`intervals` / `health` / `map` 源契约与 KMZ 转换细节）

---

## 1. 当前页面形态：`/activity/` 双模式（旧独立路由已废弃）

**现行唯一运动/足迹页面是 `src/pages/activity.astro`（`/activity/`）**：

- 页面根节点：`<article class="exercise-page activity-page" data-activity-mode="exercise">`。
- 模式切换条：`.act-switch`（`role="group"`）里的两个真按钮 `.act-switch-btn[data-act-mode="exercise"|"footprint"]`（`aria-pressed` 表达激活态）。点击切换时由 `src/lib/client/activity-mode.ts` 统筹生命周期，分别管理：
  - 运动面板岛：`ExerciseMapPanel.tsx`（SolidJS，运动地图、指标统计、筛选 chip、轨迹重播）；
  - 足迹加载器岛：`ExerciseFootprintLoader.tsx`（`client:visible`，`dataUrl="/footprint-data.json"`，按需拉取足迹数据并挂载足迹地图与右侧游记时间线）。
- 视觉切换：运动/足迹两套内容通过 `.activity-page[data-activity-mode]` 属性选择器 CSS 显隐切换，样式同时来自 `src/styles/pages/exercise.scss` 与 `src/styles/pages/activity.scss`（`activity.astro` 同时 import 这两份）。切模式不整页跳转、不销毁整个页面壳。

### 已删除的旧路由与组件（不要在文档或代码里再引用）

- `src/pages/exercise.astro`、`ExerciseNav.astro`（`.ex-switch` 顶部锚点导航）、`.footprint-page` / `body:has(.footprint-page)` 整页锁宽技巧、独立 `/exercise/footprint/` 路由**均已不存在**。
- `astro.config.mjs` 里的 `redirects` 只有三条，全部指向 `/activity/`：

  | 旧路径 | 新目标 | 跳转机制 |
  | --- | --- | --- |
  | `/strava/` | `/activity/` | 构建期生成的静态 HTML 页内 **`<meta http-equiv="refresh">`**（不是 HTTP 301） |
  | `/exercise/` | `/activity/` | 同上（不是跳到已不存在的 `/exercise/` 二次中转） |
  | `/exercise/footprint/` | `/activity/` | 同上 |

- `/map/` 地图页**仍保留**（`src/pages/map.astro` + `src/lib/map.ts`），与 `/activity/` 相互独立。
- `/exercise-routes.json` 与 `/footprint-data.json` 仍是有效的构建期 JSON 端点（别和已删的 `/exercise/` HTML 路由混淆）。

## 2. 运动数据链（单一来源 intervals.icu）

Strava 双源合并迁移**早已完成**，线上运动数据唯一主源是 **intervals.icu**：

1. **同步源 `intervals`**（`scripts/lib/sources/intervals.mjs`，必需源 `optional: false`）：
   - 必需凭据 `INTERVALS_ICU_API_KEY`，可选 `INTERVALS_ICU_ATHLETE_ID` 与 `SYNC_FULL`。
   - 契约 `intervals.activities` → `src/data/activities.json`：`list` 形状、不许空、`orderBy: 'start_date_local'` **升序**（`orderDir: 'asc'`）。字段契约类型见 `src/lib/activity-types.ts` 的 `Activity`（扁平字段）。
   - 增量复用：非 `--full` 时已有活动的轨迹 `polyline` 直接复用本地 `activities.json` 里的旧值，缺了才请求 `/activity/{id}/map`；`SYNC_FULL=1` 全量重拉。
2. **健康数据 `health`**（可选源 `optional: true`，复用 `INTERVALS_ICU_API_KEY`）：契约 `intervals.health` → `src/data/health.json`（按 `id` 升序），只收有静息心率/睡眠/步数/体重等有效身体数据的日子进时间线（`health` 频道），与运动轨迹分开存储。
3. **消费与派生统计**：
   - `src/lib/exercise.ts`：`buildRecords()`（把 `Activity` 转成 `ExerciseRecord`）、`buildRouteIndex()`、配速/均速/时长格式化纯函数、`ROUTE_SIMPLIFY_TOLERANCE = 3`（Douglas-Peucker 简化容差，注释口径为 3 米级，可将轨迹点大幅压缩）。`exercise-stats.ts`、`exercise-monthly.ts`（月度运动汇总）建立在其上。
   - **`src/data/activity-records.json`**：由 `scripts/build-activity-records.mjs` 生成的运动+足迹派生记录，供 `/activity/` 的岛屿直接消费。它在两处自动重算：
     - `yarn build` 链的第二步（`node --experimental-strip-types scripts/build-activity-records.mjs`）；
     - `sync-data.mjs` 在非 `--dry-run` 且（`fullSync` 或本次源包含 `intervals`）时同步后立即重算——**这条是血泪教训**：过去只在 build 前重算，定时任务只提交 `activities.json` 后，下一次 CI 先跑 `yarn test` 时一致性测试发现快照落后一版而失败（Run #630）。
   - 时间线运动条目沿用 `kind: 'strava'`（UI 与 `/timeline/strava/` URL 是既有概念），数据类型已是 intervals 的 `Activity`；另有 `strava-month` 月度汇总卡（见 `../specs/timeline-spec.md`）。
4. **轨迹接口 `/exercise-routes.json`**（`src/pages/exercise-routes.json.ts`）：
   - 只返回 `{ [id]: 编码轨迹字符串 }`（`buildRouteIndex` 结果），**不把轨迹内嵌进页面 HTML**。
   - 响应头带 `Cache-Control: public, max-age=3600`；地图初始化后按需拉取。
5. **Strava 导出文件工具**：`scripts/import-strava-export.mjs`（`yarn import:strava-export`）保留在仓库中，用于把历史 Strava 导出补传/迁移，不在日常自动同步链里，也不要在新代码里引入旧 `StravaActivity` 结构。

## 3. 足迹数据链与地点匹配

### 3.1 标点（GeoJSON）

- 来源 `map`（必需源）：从 `MAP_KMZ_URL` 下载打包的 `.kmz`（非 `--full` 带 `If-Modified-Since` 支持 304），由 `scripts/map/kmz-to-geojson.mjs` 纯函数转成 GeoJSON。
- 产物 `src/data/geojson.json`：契约 `map.geojson`（`features` 非空，当前 **127 个 `Point`**）。转换器只对 `Point` 做 GCJ-02 → WGS-84 偏移纠正，`LineString`/`Polygon` 不转换（继承旧实现的已知限制，当前真实数据全是 `Point` 无影响）。
- 前端底图另需公开构建变量 `PUBLIC_MAP_KEY`（Mapbox token，CI 从 `MAP_KEY` 改名注入），与 `MAP_KMZ_URL` 是两回事。
- `geojson` 的 `properties.description` 是原始 HTML 备注，**不作为游记正文来源**。

### 3.2 地点海拔（人工触发）

`scripts/fetch-elevations.mjs` 按 `geojson.json` 标点批量请求 Open-Meteo 免 key 接口，生成 `src/data/place-elevations.json`（支持 `--dry-run`）。**CI 不自动跑**，新增足迹标点后需手动执行并提交，配合 `footprint-achievements.ts` 等海拔/成就逻辑使用。

### 3.3 游记与标点匹配（`src/lib/footprint.ts`）

- **游记来源跟着 `BLOG_SOURCE` 走**：`src/lib/footprint-data.ts` 的 `loadFootprintData()` 调用 `buildFootprint(geojsonJson.features, postsAll)`，其中 `postsAll` import 自双源 store `src/api/stores/ghost-store`。
  - `BLOG_SOURCE=ghost` 时游记来自 Ghost 文章；
  - `BLOG_SOURCE=obsidian` 时游记来自 `55-Blog/` 编译出的 Obsidian 文章（只要带 `#地点-` 标签即可关联）。
- **标签 slug 与内部可见性**：`#地点-xxx` 这类特殊标签通过 `src/config/tag-slugs.json` 与 `src/config/tag-registry.json` 映射到稳定的小写 ASCII slug（`hash-di-dian-...` 形式）并标 `visibility: "internal"`（同样映射的还有 `#album` → `hash-album`、`#page-fullwidth` → `hash-page-fullwidth` 等功能标签），避免中文标签 slug 漂移、也避免功能标签混进公开普通标签列表。
- **匹配算法**（`src/lib/footprint.ts`）：`#地点-<名称>` 去掉前缀后，与 geojson 标点的 `name` 做**归一化后完全相等，或长度 ≥2 字的双向前缀命中**（规则改动必须同步 `tests/lib/footprint.test.ts`）。
- **构建端点 `/footprint-data.json`**（`src/pages/footprint-data.json.ts`）：由 `loadFootprintData()` 序列化生成，前台 `ExerciseFootprintLoader.tsx` 在切到足迹模式时按需请求，不把所有游记正文塞进首屏 HTML。
- 历史一次性标签审计报告与 24 条写回回执已**成对归档**在 `docs/archive/2026-11-migrations-research/2026-11-10-ghost-place-tag-audit.md` 与同名 `.json`，仅作历史凭证。

## 4. 全站 4 处地图视图与 3 套控制器选型

| 地图 | 位置 / 控制器 | 地图库与加载方式 | 主题跟随 | 为什么这样选 |
| --- | --- | --- | --- | --- |
| `/map/` 独立地图 | `src/lib/map.ts` | **静态 import `mapbox-gl`**（全站唯一静态 import 的地图模块） | 读 `document.documentElement.dataset.themeType`（回退 `localStorage.themetype`） | 独立重地图页独占 chunk；属地图慎动区 |
| `/activity/` 运动地图 | `src/lib/client/exercise-map.ts` + `exercise-map/`（常量/轨迹/几何/图层/`replay.ts` 重播状态机/`filters.ts` 纯函数过滤；Solid 封装 `ExerciseMapPanel.tsx`） | 动态 `loadMapbox()`（`src/lib/client/mapbox-loader.ts`），创建地图后才下载 ~1.4MB Mapbox JS+CSS | `readTheme()`（`src/lib/utils/map-shared.ts`，优先 `dataset.themeType`）+ `MutationObserver` 监听 `<html>` `class`/`data-theme` 调 `applyTheme()` | 运动地图与重播逻辑重，按需懒加载；放在 `afterTransition()` 之后初始化避免卡换页动画 |
| `/activity/` 足迹地图 | `src/lib/client/footprint-map.ts`（兼容 barrel）+ `footprint-map/`（`types`/`markers`/`tooltip`/`camera`/`index`），由 `ExerciseFootprintLoader.tsx` 挂载 | 同样从 `mapbox-loader.ts` 拿 `mapboxgl`，但是**独立 Mapbox 实例** | 同上机制 | 与运动地图**互不 import 对方控制器**，共享逻辑只放 `src/lib/utils/map-shared.ts`、`map-op.ts`（`safeMapOp`）、`map-terrain.ts` |
| `/photos/` 相册 GPS 地图 | `src/lib/client/photo-map.ts`（投影 `src/lib/photos/map-projection.ts`） | **OpenStreetMap 栅格瓦片 + DOM 相机**（无 Mapbox、无 WebGL），`supercluster` 动态 import | `photo-map.ts` 自身读取 `dataset.themeType` 调整瓦片/样式观感 | 避开无 GPU/WebGL 环境 Mapbox 初始化失败；不耗 Mapbox token；只用公开照片自带脱敏 GPS |

### 地图编码公共纪律

1. **地图控制器必须提供 `destroy()`**：移除 Mapbox `Map` 实例、弹出层、事件与 `MutationObserver`/`ResizeObserver`，由 `onPageLoad` 返回的清理函数在 ClientRouter 换页前调用；mapbox `safeMapOp` / `safeMapOpAsync` 包住可能抛错的地图操作防整岛崩溃。
2. **轨迹不重复编码/格式化**：配速、均速、时长格式化统一用 `src/lib/exercise.ts`；不要在组件或 `strava-preview.ts` 里抄第二份。
3. **隐私边界**：运动/足迹地图坐标来自已公开同步的 `activities.json` 与 `geojson.json`；隐私城市 bounds 过滤与公开范围在数据生成/展示层控制，前端不得另外读取未公开数据源。
4. **`/map/` 慎动约定**：在未定稿重做方案前，不要大改 `src/lib/map.ts` 及其地图样式；普通功能演进走 `/activity/` 的模块。
