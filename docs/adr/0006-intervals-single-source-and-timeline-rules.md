# ADR-0006：运动单源 intervals.icu、合并 `/activity/` 与时间线口径

- **状态**：Accepted（2026-12-27 追溯成文，运动单源决策自 2026-11-09 迁移起、合并页 `/activity/` 自 2026-11-11 起、时间线全天卡垫底与月度卡口径自 2026-12 演进至现行）
- **授权边界**：保留历史 Strava 导出导入工具用于离线补数；`/map/` 地图页边界按单独约定慎动

## 背景（Context）

运动与足迹模块在 2026-11 前后面临三个问题：

1. **双源数据漂移**：早期运动记录合并「Strava 静态缓存基线 `strava-history.json`」与「intervals.icu 增量活动」，Strava 官方同步早已停止更新，基线里的历史记录靠冻结缓存维持，两套 ID 与字段（`StravaActivity` vs intervals `Activity`）交织，产生重复记录和类型分叉。
2. **路由与交互割裂**：`/exercise/`（运动）与 `/exercise/footprint/`（独立足迹页，`body:has(.footprint-page)` 锁 100svh）分散两处，来回靠 `ExerciseNav.astro` 跳页，地图每次进出重新初始化，状态难共享。
3. **时间线口径不一致**：只有日期的阅读条目（当天 00:00 epoch）与精确到分钟的条目混在一起排序时，纯按 `time` 降序会把 00:00 当成「当天最早」置顶或沉底错乱；分页按原始条数切会把同一天拆到两页；月末统计卡若混进首页和总数会让计数口径失真。此外 Emby `Items` 与 `Resume` 两路返回同一影片也会重复出现。

## 决策（Decision）

1. **运动数据单源化到 intervals.icu**：
   - `intervals` 源直接全量/增量拉 intervals.icu 活动到 `src/data/activities.json`（`optional: false` 必需源，`orderBy: start_date_local` **升序**；轨迹 polyline 非 `--full` 复用旧值）。废弃「Strava 缓存基线 + intervals 增量」合并管线。
   - 数据契约统一为 `src/lib/activity-types.ts` 的扁平 `Activity`，配速/时长/统计统一走 `src/lib/exercise.ts`；时间线上运动卡片保留既有 `kind: 'strava'` 名称以兼容路由 `/timeline/strava/` 与样式概念，但数据类型是 intervals 的 `Activity`。新代码不再使用旧 `StravaActivity`（`scripts/import-strava-export.mjs` 仅作历史导出补传工具保留）。
   - 派生统计 `activity-records.json` 在 `sync-data` 全量/含 `intervals` 时**立即重算**并在 `yarn build` 链首段再跑，防止快照落后于 `activities.json` 导致 CI 一致性测试失败（Run #630 教训）。
2. **运动 + 足迹合并为 `/activity/` 双模式单页**：
   - `src/pages/activity.astro` 用 `.act-switch`（`[data-act-mode]`）与 `.activity-page[data-activity-mode]` 切换「运动 / 足迹」两种模式，`src/lib/client/activity-mode.ts` 统筹挂载 `ExerciseMapPanel.tsx` 与 `ExerciseFootprintLoader.tsx`（后者按需拉 `/footprint-data.json`）。轨迹走 `/exercise-routes.json`（DP 简化 `ROUTE_SIMPLIFY_TOLERANCE = 3`）按需拉取不进首屏 HTML。
   - 旧路径 `/strava/`、`/exercise/`、`/exercise/footprint/` 通过 `astro.config.mjs` `redirects` 指向 `/activity/`，静态输出下是 `<meta http-equiv="refresh">` 跳转页（非 HTTP 301），并直接跳到最终 `/activity/`。删除 `ExerciseNav.astro` 与 `.footprint-page` 独立路由样式。
   - 足迹标点用 KMZ 纯函数转 GeoJSON（`geojson.json`），游记按 `#地点-<标点名>` 标签匹配（归一化完全相等或 ≥2 字双向前缀）从 `postsAll`（`ghost-store` 双源）取；全站地图控制器按用途分治（`src/lib/map.ts`、运动 `exercise-map.ts`、足迹 `footprint-map/` 互不 import，相册地图用 OSM）。
3. **时间线统一口径（纯函数层 `src/lib/timeline.ts` 唯一出口）**：
   - **日键统一北京时间 `cnDateKey`**（CI 跑 UTC 也不偏移）；
   - **全序比较器**：北京日键降序 → 同日 `isDateOnlyEntry`（日期型）排后 → `time` 降序 → `KIND_ORDER` 固定序号 → 稳定 id 字典序；
   - **`isDateOnlyEntry` 精确口径**：`health`、`music` 恒为日期型；`reading` 仅在没有有效 `lastReadAt`（旧版 modureader 纯日期数据）时为日期型，新版有 `lastReadAt` 按真实时刻排序；日期型排序时间取北京时间当天 00:00 但显示「全天」不显示 00:00 时刻；
   - **同日不跨页 + 按展示行数分页**：`paginateTimeline` 累计展示行（同日的 `media`/`strava`/`neodb` 相邻同类合并算 1 行，`PAGE_SIZE = 20`）达到页大小且下一条跨天才开新页，保证同一天不拆页；
   - **去重键 `source + id`**（`KIND_SOURCE` + 稳定 id，缺 id 用 FNV-1a 指纹兜底并在碰撞时告警），`media` 重复合并取较新 `lastPlayedAt` 与较大 `playedPercent`；位置按原发生时间，编辑不顶帖；
   - **未来时间静默丢弃**：`time > now + FUTURE_TOLERANCE_MS`（5 分钟）在 `buildTimeline` 末尾过滤（当前不计数、不告警，2026-11-26 实测 0 命中，属如实记录的实现口径）；
   - **栏目拆分与 `neodb` 开关**：`/timeline/reading/` 仅阅读、`/timeline/media/` 独立影视；`TIMELINE_INCLUDE_NEODB` 控制 NeoDB 是否进时间线（当前 `false`，数据与 `/douban/` 保留）；已删除的 `preview-mixed` 原型路由不再保留，也不为旧分页末页 URL 补 301/空页；
   - **7 类月度汇总卡（`*-month`）**：统一在当月最后一天 **23:00（北京时间）**到达后生成（`monthEndPublishTime`），只出现在对应频道页（`timelineForKind`），**不进首页「全部」、不进热力图、不计入 `countTimeline` 任何计数**。

## 备选方案（Alternatives Considered）

- **继续保留 Strava 历史基线做冷备合并**：两份来源的轨迹坐标系与字段口径不一致，去重靠模糊时间匹配不可靠，且基线数据永远不会再更新。改为一次性把 Strava 历史通过 intervals/导出工具导入补齐后只信 intervals.icu。放弃双源合并。
- **足迹保留独立 URL `/exercise/footprint/`**：双页跳转让地图反复重建、维护两套全屏高度 `:has()` hack 成本高；合并后 URL 更短，旧外链由 meta refresh 兜底到 `/activity/`。放弃独立页（接受 `/exercise/footprint/` 不精确恢复旧足迹滚动位置这一小代价）。
- **时间线纯按 `time` 降序 + 按条数切页**：会把旧版日期型 reading 顶到当天最前或日期错位，并把同一天的连续记录拆到两页。放弃。
- **月度汇总卡也计入 `count` 和首页信息流**：会导致月末同一天堆 5–7 张汇总卡刷屏，且「共 N 条」与实际文章/随记/运动事件数对不上。放弃（限定只在各频道展示、不计数）。

## 后果与边界（Consequences）

- **正面**：运动数据一份真源、无 Strava 双份去重烦恼；合并页切换模式不重建页面壳；时间线排序、去重、分页、计数集中在一组可单测纯函数里，`timeline-store.ts` 只负责装配事件。
- **已知边界**：
  1. 静态 meta refresh 跳转不是服务端 301（SEO 权重传递与瞬时跳转体验不如真 301；若未来 Nginx 层补 301 需与 `astro.config.mjs` 协调，Nginx 配置不在仓库内）；
  2. 老链接 `/exercise/#footprint` 只会 meta refresh 到 `/activity/`，不承诺精确恢复 hash 对应的旧子页状态（旧 `exercise.astro` 内联重定向脚本已随文件删除）；
  3. 未来时间丢弃目前静默无计数告警，若某来源出现时区 bug 导致未来记录被悄悄丢掉，需要先加「丢弃计数」日志再查时区；
  4. `geojson` 转换器只对 `Point` 做 GCJ-02→WGS-84 纠偏，若未来往 KMZ 里加线/面状图层需注意坐标偏移风险（当前 127 个要素全为 `Point`）。

## 参考与证据（References）

- 代码：`scripts/lib/sources/{intervals,health,map}.mjs`、`scripts/map/kmz-to-geojson.mjs`、`scripts/build-activity-records.mjs`、`src/lib/{exercise,footprint,footprint-data,timeline,activity-types}.ts`、`src/lib/exercise-monthly.ts`、`src/lib/timeline-monthly/`、`src/api/stores/timeline-store.ts`、`src/pages/activity.astro`、`src/pages/timeline/[kind]/[...page].astro`、`src/pages/{exercise-routes,footprint-data}.json.ts`、`src/lib/client/activity-mode.ts`、`astro.config.mjs`
- 现行文档：`docs/architecture/activity-and-maps.md`、`docs/specs/timeline-spec.md`
- 历史归档：`docs/archive/2026-11-migrations-research/2026-11-09-intervals-activity-pipeline.md`
