# 时间线规范（现行版，2026-12-27 修订）

状态：现行有效规范，适用 `astro-book` 的 `/timeline/*` 频道与首页聚合信息流。
定位：时间线**只是数据集的消费者**，不拥有取数逻辑。纯函数实现集中在 `src/lib/timeline.ts`（构造/排序/去重/分页/计数），数据聚合入口在 `src/api/stores/timeline-store.ts`（`TimelineEntry` 类型定义所在处），路由生成在 `src/pages/timeline/[kind]/[...page].astro`。

> 历史版本（2026-11-26 v1）已合并进本文并更新栏目、类型与月度卡口径；旧版提到的 `preview-mixed` 原型与「reading = 阅读+影视」均已不存在。

---

## 1. 分层：source / kind / 栏目

| 概念 | 含义 | 举例 |
| --- | --- | --- |
| **source** | 数据来自哪个来源标识（`KIND_SOURCE` 映射） | `ghost.posts`、`memos`、`intervals.activities`、`intervals.health`、`listenbrainz.music`、`emby.viewing`、`reading` |
| **kind** | 卡片类型（渲染分支） | `post` / `memo` / `neodb` / `strava` / `reading` / `media` / `health` / `music` + 7 个 `*-month` |
| **栏目** | 用户可见的频道 URL 段（`/timeline/<kind>/`） | `post`、`memo`、`strava`、`health`、`reading`、`media`、`music`（`neodb` 受开关控制） |

规则：

- **栏目与 kind 映射显式维护**在 `src/lib/timeline.ts` 的 `CHANNEL_TO_MONTHLY_KIND` 与页面 `kinds` 列表，不靠字符串前缀猜测。
- 一个栏目可包含多个 kind：常规频道包含「本频道 kind + 对应 `*-month` 月度汇总 kind」（`timelineForKind`）；首页/「全部」只含常规条目、**剔除所有 `*-month`**（`timelineForHome`）。
- 当前生成路由的栏目列表（`src/pages/timeline/[kind]/[...page].astro`）：
  - 常驻 7 个：`post`、`memo`、`strava`、`health`、`reading`、`media`、`music`。
  - 条件项：`neodb` 仅在 `TIMELINE_INCLUDE_NEODB = true`（`src/api/stores/timeline-store.ts`，当前为 **`false`**，2026-11-25 起暂不展示）时生成路由与筛选入口；NeoDB 数据本身与 `/douban/` 页保留。
  - **阅读与影视已拆分为两个独立栏目**：`/timeline/reading/` 仅阅读，`/timeline/media/` 仅影视（Emby）。`/timeline/preview-mixed/` 已删除，不再是合法路由。

## 2. 类型化事件（`TimelineEntry`）

定义在 `src/api/stores/timeline-store.ts`：

```ts
type TimelineEntry =
  | { kind: 'post'; time: number; data: Post & { type: string } }
  | { kind: 'memo'; time: number; data: Memo }
  | { kind: 'neodb'; time: number; data: NeoDBMark }
  | { kind: 'strava'; time: number; data: Activity }          // 运动沿用 'strava' kind（既有路由与 UI 概念）
  | { kind: 'reading'; time: number; data: ReadingDay }
  | { kind: 'media'; time: number; data: EmbyEntry }
  | { kind: 'health'; time: number; data: HealthDay }
  | { kind: 'music'; time: number; data: MusicDay }
  | { kind: 'strava-month'; time: number; data: ExerciseMonthSummary }
  | { kind: 'post-month'; time: number; data: TimelineMonthSummary }
  | { kind: 'memo-month'; time: number; data: TimelineMonthSummary }
  | { kind: 'media-month'; time: number; data: TimelineMonthSummary }
  | { kind: 'reading-month'; time: number; data: TimelineMonthSummary }
  | { kind: 'health-month'; time: number; data: TimelineMonthSummary }
  | { kind: 'music-month'; time: number; data: TimelineMonthSummary }
```

- 新增 kind 必须同步：① `TimelineEntry` union 与 `KIND_SOURCE`、`KIND_ORDER`；② `timeline-store.ts` 的事件构造；③ `timelineForKind` 映射与 `countTimeline`（或月度豁免）；④ `List.astro` / 卡片组件分支；⑤ `paginateTimeline` 分组规则（如适用）与测试。
- 只把当前页面需要的 dataset 转成事件；事件构造为纯函数，不得在组件内临时拼时间或自写排序。
- 数据导入注意：新代码 import 细粒度 store（`timeline-store.ts` 等），不要直接 import `src/api/store.ts` 聚合 barrel（会拖入无关依赖、触发增量构建全量重渲染）。

## 3. 时间语义

1. **精确时刻 vs 日期型（`isDateOnlyEntry`）**：
   - 精确时刻：`post`（`published_at`）、`memo`（`createdTs`）、`media`（`lastPlayedAt`）、`strava`（`start_date_local`）、以及**新版带 `lastReadAt` 的 `reading`** → 一律用 epoch 毫秒参与时刻比较。
   - 日期型（`isDateOnlyEntry` 为 `true`）：
     - `health`、`music`：恒为日期型（`id` 即日期），`time` 取北京时间当天 `00:00`（`healthDayTime` / `musicDayTime`）；
     - `reading`：**仅当 `data.lastReadAt` 不是有效数值（旧版 modureader 纯日期数据）时**才算日期型，时间回退为当天 `00:00`（`readingEntryTime`）；有 `lastReadAt` 时按真实时刻排。
     - 所有 `*-month` 月度卡：`isDateOnlyEntry` 返回 `false`（它们是精确到时刻的月末发布点，见 §4）。
2. **一切「天」按北京时间**：日键只用 `cnDateKey(ms)`（`src/lib/utils/help.ts`）。CI 在 UTC 时区跑，禁止用 `new Date().getDate()` 或浏览器本地时区拼日期。
3. **稳定全序比较器（`compareTimelineEntries`）**：依次比较——
   ① 北京日键 `cnDateKey` 降序 → ② 同一天内日期型条目排在非日期型之后（`isDateOnlyEntry`  true 排后）→ ③ `time` 降序 → ④ `KIND_ORDER` 固定序号升序 → ⑤ `timelineEntryId` 字典序升序。
   历史脉络：11-29 曾把 reading 置顶，12-19 按老板要求统一改为「全天/日期型卡在同一天内垫底」，跨天顺序不变。
4. **同日不跨页、按展示行数分页（`paginateTimeline`，`PAGE_SIZE = 20`）**：
   - 累计达到 `pageSize` **展示行数**且下一条跨天才开新页，**同一天永远不被拆到两页**。
   - 展示行数口径：同日相邻的同 kind 条目若属于 `SAME_DAY_GROUPED_KINDS`（`media`、`strava`、`neodb`）会在 `List.astro` 合成同一行，只计 1 个行额度；其余 kind 每条计 1 行。
5. **去重（`dedupeTimeline`，键为 `KIND_SOURCE[kind] + ':' + timelineEntryId(entry)`）**：
   - 稳定 id 取各源天然主键（如 `health`/`music` 的日期、阅读 `date`、月度卡 `month`）；上游缺 id 时回退为 FNV-1a 内容+时间确定性指纹（`~` 前缀）。指纹键发生碰撞时去重会 `console.warn`（不打印正文），不静默丢数据。
   - `media` 重复时合并（保留较新 `lastPlayedAt`、较大 `playedPercent`）；其它类型保留已排序的第一条。
6. **编辑**：位置仍按原发生时间（如 `createdTs` / `published_at`），避免编辑后旧帖跳到顶部；卡片可标「已编辑」。
7. **撤回/删除**：上游删除的记录在 `replace` 数据集中自然消失，不做「已删除」占位。
8. **未来时间**：`time > now + FUTURE_TOLERANCE_MS`（5 分钟）的记录在 `buildTimeline` 末尾**静默过滤丢弃**（不计数、不告警）。月度卡自身在构造时也按 `monthEndPublishTime(month) <= now` 过滤，未到最后一天 23:00 的当月不生成月度卡。

## 4. 聚合与月度汇总卡口径

- **剧集聚合**：同一剧集的多集合并展示（`mergeEmbyItems` / 卡片渲染层合并），标题用剧名、副信息显示最近一集 `SxxExx`。
- **阅读聚合**：同一天的多本书聚合在 `ReadingDay` 内，卡片展示当天书目明细。
- **7 类月度汇总卡（`*-month`）**：
  - kind：`strava-month`、`post-month`、`memo-month`、`media-month`、`reading-month`、`health-month`、`music-month`。
  - 发布时间：统一为**当月最后一天 23:00（北京时间）**的 epoch（`monthEndPublishTime`），主键为 `YYYY-MM`；到达该时刻且有记录的月份才生成。
  - **只在对应频道页展示**（如 `/timeline/music/` 展示 `music` + `music-month`）；**不进首页「全部」信息流、不进热力图、不计入 `countTimeline` 的任何计数**（`count` 遍历时显式 `continue` 跳过 `isMonthlySummaryKind`）。
  - 月度卡不计日期型（`isDateOnlyEntry = false`），因此它按 23:00 时刻落在当天非日期型序列中；为避免同日多张月末卡刷屏，首页干脆全剔除。
- **计数口径统一**：`countTimeline` 返回的是**事件数**（不含 `*-month`；`all` 与首页实际可见条目口径一致），不是原始上游 API 记录数，也不是合并后的卡片行数。页头「共 N 条」与分页 `total` 同源。`counts.readingAndMedia = reading + media` 仅作总览文案使用。

## 5. 公开性

- 时间线只消费可公开记录：memos 仅 `visibility === 'PUBLIC'`（除非显式设 `MEMOS_PUBLISH_VISIBILITIES`）、neodb 公开 mark、emby/reading/health/music 均来自本人公开快照。
- 可见性过滤在来源侧 + `src/lib/privacy.ts` / store 侧双层完成（见 `../adr/0003-fail-closed-privacy-layers.md`），时间线层不另写第三套可见性规则。
- 卡片不得输出带 token 的图片 URL、内网地址或非公开正文。

## 6. URL、渲染与交互契约

必须保持：

- URL 结构：`/timeline/<kind>/`（第 1 页）、`/timeline/<kind>/<n>`（第 n 页，`n ≥ 2`）；健康/音乐无有效数据时不生成空栏目路由（`if (!items.length) continue`）。
- 卡片结构与样式类名沿用 `ledger-*`、`memo-*`、`strava-*`，样式走 `src/styles/pages/timeline.scss` 与 `blocks/`，不进组件 `<style is:global>` 堆叠。
- 无限加载：分页 URL 可被客户端直接拉取追加；不得重复插入同一 `source+id` 的条目。
- 跳转：站内链接可达；外链走既有 `golink` 编码；图片懒加载并用 `image-meta.json` 预留尺寸防布局抖动。
- 月度卡与当日卡共用分页切页逻辑（`PAGE_SIZE = 20` 展示行），避免月末单页全是汇总卡。

**真实渲染验收清单**（改时间线后）：各频道首屏与翻页/无限加载、同日不跨页边界、月末 23:00 前后月度卡显隐、北京时间 00:00 前后归属、站内链接 200、320/768/1440（UI 改动加 375）无溢出、控制台无报错无重复卡。

## 7. 明确不做

- 不把时间线改造成客户端通用插件/状态库或虚拟列表。
- 不为月度汇总卡另建独立 URL 频道或把月度卡塞进首页/热力图计数。
- 不在 `TIMELINE_INCLUDE_NEODB` 未拍板恢复前重新放出 `/timeline/neodb/` 入口。
