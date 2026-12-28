# 数据接入指南（外部数据 → `src/data/*.json`）

本文件是数据接入的**现行操作手册**：说明外部服务如何落成仓库里的 JSON、13 个来源与 14 份契约的边界、CLI 与门禁、游离同步脚本，以及新增来源的步骤。

- 架构决策记录：[`../adr/0001-build-time-data-ingest.md`](../adr/0001-build-time-data-ingest.md)
- 隐私三层防线与历史未决风险：[`../adr/0003-fail-closed-privacy-layers.md`](../adr/0003-fail-closed-privacy-layers.md)
- 外部触发中枢（Callit `astro-sync-hub`）与 CI 触发矩阵：[`deployment-and-rollback.md`](deployment-and-rollback.md)、[`external-sync-and-triggers.md`](external-sync-and-triggers.md)
- 历史设计稿与试点验收（只读归档）：[`../archive/2026-11-data-pilot/`](../archive/2026-11-data-pilot/)

> 最后核对：2026-12-27（基于 `cce9c2e` 代码实测整理；13 源 / 14 契约已全部走 registry + executor）。

---

## 1. 架构与端到端流程

站点页面**只读构建期本地 JSON 快照**：外部数据先由 `scripts/sync-data.mjs` 落成 `src/data/*.json` 并提交进仓库，`astro build` 不在页面数据层发请求。

> **「构建期零网络」的已知例外（OG 卡片）**：`src/components/shortcode/OGCard.astro` 的 frontmatter 调用 `fetchOGData` 直连原始外链 URL，抓取结果缓存在本地 `cache/og-cache.json`（gitignored，TTL **7 天**）。缓存未命中或过期时，构建阶段会对外发起 HTTP 请求。因此 `ci-local.mjs --offline` 只有在 OG 缓存已命中（或页面不含未缓存 OG 链接）时才能 0 出站通过；排查离线构建失败先看 `/tmp/ci-offline-net.log` 里是否为 OG 抓取。

```
外部服务 (Ghost / GTS Memos / NeoDB / Miniflux / intervals.icu / KMZ / WebDAV / ListenBrainz / photo-api / 排名 worker)
        │
        │  node scripts/sync-data.mjs [源...] [--dry-run] [--full]
        ▼
scripts/sync-data.mjs              参数解析、.env 白名单加载、调用 runSources、汇总退出码、重算 activity-records
        │
        ▼
scripts/lib/ingest/registry.mjs      源登记表（13 源：源名 → 模块路径 + optional）
        │
        ▼
scripts/lib/ingest/executor.mjs      runIngestSource(name)
   1. 动态 import 模块 → 校验 meta（id / optional / datasets / 契约版本）
   2. 必需凭据缺失 → code=auth（可选源只告警）
   3. 取 .cache/sync.lock（并发互斥，陈旧锁自动接管）
   4. 构造 ctx：只注入 meta 声明的环境变量；日志脱敏；
      fetchJson / fetchBinary（跟随 ≤5 跳、跨源剥敏感头）；
      previous / readData / fileStat / writeArtifact
   5. await collect(ctx)             ← 来源模块的职责：返回数据，不直接写主数据 JSON
   6. 单产物预检与合并：契约版本 / complete=false 拒写 →
      writeMode 为 merge/append 时先读 previous 按 key 合并（replace 直接用新数据）
   7. 对（合并后的）数据做非空检查（allowEmpty）与契约校验
      （主键唯一 → 字段类型 → 排序后置条件；一源多产物任一不过，整源一个文件都不写）
      → 全部通过后 JSON.stringify(data,null,2)+"\n" → 写 .<file>.tmp-<pid> → rename 原子替换
      （内容与旧文件逐字节相同则不写）
   8. 写盘成功后才更新 .cache/sync-state.json（最后成功时间与条数）
        │
        ▼
src/data/*.json  ──►  astro build（页面与 store 只读本地文件）
```

三条硬规则：

1. **执行器是主数据 JSON 的唯一写盘者**：来源模块不直接 `writeFileSync` 写 `src/data/*.json`，附属文件也只能通过 `ctx.writeArtifact()` 声明写出。
2. **契约先于写盘**：产物不合契约（或 `complete: false`）即抛错、保留旧文件；可选源（`optional: true`）失败只告警、不抬升整轮退出码。
3. **模块不是沙箱**：`scripts/lib/sources/*.mjs` 是在 Node 主进程内执行的普通代码，「不写盘」靠规范与代码评审约束，运行时无权限隔离。第三方来源代码进仓库前必须评审。

---

## 2. 目录职责

| 路径 | 职责 |
| --- | --- |
| `scripts/sync-data.mjs` | CLI 入口：参数解析、`.env` 加载、调用执行器、汇总告警与退出码、按需重算 `activity-records.json` |
| `scripts/lib/ingest/registry.mjs` | 源登记表：`sources = { 源名: { module, optional } }`，新增来源只加一行 |
| `scripts/lib/ingest/contracts.mjs` | 14 份数据集契约：文件名、版本、形状、主键、字段类型、排序、空值策略、`writeMode` |
| `scripts/lib/ingest/validate.mjs` | 纯函数校验器：版本、字段类型、主键唯一、排序后置条件 |
| `scripts/lib/ingest/executor.mjs` | 执行器：加载模块、注入凭据、超时、取锁、校验、原子写、记状态 |
| `scripts/lib/ingest/state.mjs` | `.cache/sync-state.json`（成功记录）与 `.cache/sync.lock`（并发锁） |
| `scripts/lib/ingest/sensitive-headers.mjs` | 敏感头判定与跨源剥离（通用正则 + 来源 `meta.sensitiveHeaders`） |
| `scripts/lib/sources/<源>.mjs` | 13 个来源采集模块：导出 `meta` + `collect(ctx)` |
| `scripts/map/kmz-to-geojson.mjs` | 地图专用：KMZ → GeoJSON 与 GCJ-02→WGS-84 转换，零依赖纯函数（见 §8） |
| `scripts/sync-reading.mjs` | 阅读数据实现本体（`reading.mjs` 转调，直接写封面到 `src/assets/reading-cover/`） |
| `scripts/sync-emby.mjs` | 27 行兼容转发脚本（转调 ingest 执行器，旧调用入口兼容） |
| `scripts/check-public-data.mjs` | 隐私闸门：`src/data` 与 `dist` 里不得混入非公开 Memos |
| `scripts/check-no-modu-db.mjs` | 泄露闸门：git 索引与 `dist/` 不得有本地数据库/日记痕迹 |
| `scripts/ci-local.mjs` | 本地 CI 构建侧等价门禁（6 步，见 §4.3） |
| `src/api/stores/*.ts` | 构建期读取 `src/data/*.json` 的细粒度 store（页面优先 import 具体 store，勿直接 import 聚合 `store.ts`） |
| `.cache/` | 同步状态与锁（gitignore，不进仓库） |
| `tests/scripts/` | 各来源 ingest、契约、原子写与 CLI 参数测试 |

---

## 3. 13 个来源 / 14 份契约

下表按 `registry.mjs`、各源 `meta` 与 `contracts.mjs` 逐项核对（2026-12-27）：

| 源 | optional（失败语义） | 必需凭据 `credentials` | 可选凭据 `optionalCredentials` | 数据集 → 产物文件 | 契约形状 / 允许空 / 排序 |
| --- | --- | --- | --- | --- | --- |
| `emby` | ✔ 可选（告警） | `EMBY_BASE_URL` `EMBY_USER_ID` `EMBY_API_KEY` | — | `emby.viewing` → `emby.json`（封面调 less `/api/astro-sync-hub/cover/watch` 写 TMDB 外链 URL，仅明确查空（`ok:true` 且 `cover:null`）写 `null` 首字占位（429/5xx/`no_key`/畸形响应等查询故障优先保留旧封面，无旧封面才落 `null`），不落本地文件） | list / 不许空 / `lastPlayedAt` desc |
| `memos` | 必需（失败 exit 1） | —（优先 GTS，缺失走公开 API 兜底） | `GOTOSOCIAL_URL` `GOTOSOCIAL_TOKEN` `GOTOSOCIAL_ACCOUNT_ID` `MEMOS_PUBLISH_VISIBILITIES` | `memos.list` → `memos.json` | list / 不许空 / `createdTs` desc |
| `ghost` | 必需 | `GHOST_API_URL` `GHOST_API_KEY` | `GHOST_API_POST_LIMIT` | `ghost.content` → `ghost.json` | object（`countField: posts`）/ 不许空 |
| `neodb` | 必需 | `NEODB_TOKEN` | `NEODB_API_URL` `NEODB_SHELVES` `SYNC_FULL` | `neodb.marks` → `neodb.json` | object（`countField: data`）/ 不许空 |
| `flux` | 必需 | `FLUX_URL` `FLUX_KEY` | `FLUX_READER_PROXY` | `flux.feed` → `flux.json`；`flux.lost` → `flux-lost.json` | 两份 list，要么都写要么都不写；后者允许 `[]` |
| `intervals` | 必需 | `INTERVALS_ICU_API_KEY` | `INTERVALS_ICU_ATHLETE_ID` `SYNC_FULL` | `intervals.activities` → `activities.json` | list / 不许空 / `start_date_local` **asc** |
| `health` | ✔ 可选 | `INTERVALS_ICU_API_KEY` | `INTERVALS_ICU_ATHLETE_ID` | `intervals.health` → `health.json` | list / 不许空 / `id` **asc** |
| `map` | 必需 | `MAP_KMZ_URL` | `SYNC_FULL` | `map.geojson` → `geojson.json` | object（`countField: features`）/ 不许空 |
| `reading` | ✔ 可选 | `MODU_WEBDAV_URL` | `MODU_WEBDAV_USER` `MODU_WEBDAV_PASS` | `reading.digest` → `reading.json`（封面直写 `src/assets/reading-cover/`） | object（`countField: days`）/ 不许空 |
| `rank` | ✔ 可选 | — | — | `rank.status` → `rank.json` | object（`error` 仅允许缺省或为 `null`、`myRank` 可选对象；其余未声明字段放行）/ 不许空 |
| `photos` | ✔ 可选 | —（有 token 则带 `X-Sync-Token`） | `PHOTOS_API_BASE` `PHOTOS_SYNC_TOKEN` | `photos.manifest` → `photos.json` | object（`countField: photos`）/ **允许空** |
| `imagemeta` | 必需 | — | — | `imagemeta.sizes` → `image-meta.json` | map（`size_<url>` / `error_<url>`）/ 不许空 |
| `listenbrainz` | ✔ 可选 | —（公开接口，无需 key） | `LISTENBRAINZ_USER`（不设用模块内默认用户名） | `listenbrainz.music` → `music.json` | list / 不许空 / `id` desc |

补充说明：

- **`health`（2026-12 新增）**：intervals.icu wellness（静息心率 / 睡眠 / 步数 / 体重），复用 `INTERVALS_ICU_API_KEY`，产出 `health.json`，在时间线对应 `health` kind。
- **`listenbrainz`（2026-12 新增）**：ListenBrainz 听歌记录按天聚合为 `music.json`，补齐封面与流派；CI 手动参数里的 `music` 是 `listenbrainz` 的别名（见 §4.1）。
- **`photos`**：拉 `${PHOTOS_API_BASE}/public-manifest`（默认 `https://less.190102.xyz:4433/api/photos`），模块 `normalizeManifest` 只保留公开字段、脱敏 GPS；拉取失败时主动回传 `previous` 复用旧快照（`allowEmpty: true` 是因为「暂无公开照片」是合法状态）。
- **`rank` 现状与精确拦截机制（2026-12-27 本地模拟执行核实）**：仓库内 `src/data/rank.json` 仍是 **2026-11-27 遗留**的上游错误载荷 `{"success": false, "error": "Unexpected end of JSON input"}`（66 B）。当前链路行为分三层：① 上游返回 HTTP 200 的合法 JSON 时，`rank.mjs` 的 `ctx.fetchJson` 正常 resolve（模块未检查 `success === false`，故不触发模块内部回传 `previous` 的 catch 分支）；② 执行器在写盘前跑 `validateDataset`，而 `rank.status` 契约声明了 `error: 'null?'`（可选字段，但若存在必须是 `null`），字符串 `error` **契约校验失败并抛错（`code: 'contract'`），不会写入新文件**；③ `sync-data.mjs` 因 `rank` 为 `optional: true` 将该异常归为 `warnings`（打印「可选源同步失败，已跳过（保留现有数据）」，exit code 仍为 `0`），磁盘上旧文件原样保留。因此：重跑同步既不会把新错误载荷写进去，也不会自动清掉/治好仓库里那份旧坏快照（页面读不到有效字段时按空态降级显示，不阻断构建）。详见 [排障 Runbook §3.4](./troubleshooting.md#34-rankjson-持续报错--友链排名数据异常实测-2026-12-27)。
- **14 份契约当前 `writeMode` 全为 `replace`**，但执行器仍完整支持 `'merge' | 'append'`（`mergeByKey` 按 `key` 合并旧记录）及「游标只在原子写盘成功后推进」的状态写入顺序。当前 `state.mjs` 只记录 `lastSuccessAt` 与条数，未存增量游标；将来接入增量游标时必须坚持写盘成功后再写游标。
- **`ghost` null 归一**：Ghost Content API 邮件版/无正文条目会返回 `html: null`、`excerpt: null`、`reading_time: null`，落盘前统一归一为 `''`（`reading_time` 省略），不编 `0`、不留 `null`。

---

## 4. 调用入口、参数与退出码

### 4.1 同步数据

```bash
node scripts/sync-data.mjs                     # 全部 13 个源
node scripts/sync-data.mjs ghost               # 只跑一个源
node scripts/sync-data.mjs ghost,intervals     # 逗号分隔（支持）
node scripts/sync-data.mjs ghost neodb         # 空格分隔（也支持，可混用）
node scripts/sync-data.mjs --dry-run           # 全部源，跑请求与契约校验但不写盘
node scripts/sync-data.mjs map --dry-run       # 单源预览
node scripts/sync-data.mjs --full              # 忽略增量缓存（等价 SYNC_FULL=1）
yarn sync:data                                 # = node scripts/sync-data.mjs
```

- **参数解析**：`parseSourceArgs` 按 `/[\s,]+/` 切分，**逗号与空格都支持**，自动去空、去重保序；以 `--` 开头的开关不当作源。
- **位置参数含未知源名**：打印 `未知源: ...（可用: ...）` 警告，只跑其中识别出的源；若参数**全部**是未知源名，则 `only` 为空、**跑 0 个源并以 exit 0 结束**（注意别把拼错源名当成「已同步」）。
- **非法 `--flag` 开关**：`parseFlags` 报错并在开头直接退出，**exit 64**（`参数错误，未执行同步`）。
- **环境变量来源**：
  1. 配置文件（默认仓库根 `.env`，可用 `SYNC_ENV_FILE` 指定其它路径；测试用 `SYNC_ENV_FILE` 指向不存在路径隔离真实凭据）；
  2. `process.env` 只接受 `loadEnv()` 白名单前缀：`GHOST_`、`NEODB_`、`FLUX_`、`MAP_`、`CDN_`、`INTERVALS_`、`GOTOSOCIAL_`、`MEMOS_`、`MODU_`、`LISTENBRAINZ_`、`EMBY_`、`PHOTOS_`。新增来源若用别的前缀，必须加进 `loadEnv()`。
  - 注意 `SYNC_FULL` 由 CLI 的 `--full` 或进程环境 `SYNC_FULL === '1'` 判定后显式注入 `env.SYNC_FULL`；`CONFIG_FILE` 里的 `FLUX_*` 等在 CI 由写 `.env` 步骤提供（进程 env 若带这些前缀也会覆盖 `.env`）。

退出码：

| 退出码 | 含义 |
| --- | --- |
| `0` | 无硬失败源（可选源失败只告警；或位置参数全为未知源名导致跑 0 个源） |
| `1` | 至少一个必需源失败，或脚本抛出未捕获异常 |
| `2` | 同步被并发锁拦截（拿不到 `.cache/sync.lock`） |
| `64` | CLI 参数错误（非法 `--` 开关），未执行任何同步 |

### 4.2 `--dry-run`、离线构建与写盘边界

| 动作 | 写 `src/data/` | 写 `.cache/` | 发网络请求 |
| --- | --- | --- | --- |
| 正常同步 | 有变化才原子替换 | 成功后写 state；全程持锁 | 是 |
| `--dry-run` | **不写**（仍跑完整契约校验） | 不写 state；仍取锁并释放 | **是**（不是离线模式） |
| `--full` / `SYNC_FULL=1` | 同上 | 同上 | 是，且忽略增量缓存 |
| `ci-local.mjs --offline` | 只读 | 不涉及 | **否**（preload 拦截 fetch/net/dns/http 出站；OG 缓存已命中时方可通过） |

例外：`reading` 封面由 `scripts/sync-reading.mjs` 直写 `src/assets/reading-cover/`（页面用 `import.meta.glob` 消费），不在执行器原子替换路径内；若后续契约失败可能留下孤儿封面文件，页面按 key 取不到就不显示。

### 4.3 本地 CI 等价门禁（6 步）

```bash
node scripts/ci-local.mjs            # 全量 6 步
node scripts/ci-local.mjs --fast     # 跳过 astro build，只跑其余 5 步（含对已有 dist 的两道闸门）
node scripts/ci-local.mjs --offline  # 构建阶段注入出站断网 preload
```

`scripts/ci-local.mjs` 顺序固定为 **6 步**：

1. `npx astro check`（类型检查）
2. `npx vitest run`（全量单元测试）
3. `node scripts/build-cards-index.mjs`（生成卡片索引；注意它**直接调脚本**，不链 `build-activity-records.mjs`）
4. `npx astro build`（`--fast` 时跳过本步，故全量共 6 步、`--fast` 为 5 步）
5. `node scripts/check-public-data.mjs`（隐私闸门）
6. `node scripts/check-no-modu-db.mjs`（泄露闸门）

> 与 `yarn build` 的区别：`package.json` 的 `yarn build` 依次跑 `build-anim-icons.mjs` → `build-activity-records.mjs`（`--experimental-strip-types`）→ `build-cards-index.mjs` → `astro build`。`ci-local.mjs` 假定 `activity-records.json` 与动画图标已是最新（CI 在同步阶段或 `yarn build` 链里处理）。跑 `ci-local.mjs` 前清缓存：
> `rm -rf .astro node_modules/.astro dist`（增量缓存 CSS 旧 hash 陷阱见根目录 `AGENTS.md` §6）。

### 4.4 CI 自动触发 vs 手动触发

- GitHub Actions 定时：`.github/workflows/ci.yml` 的 cron `'47 4 * * 0'` 为 **UTC 时间（北京时间每周日 12:47）**，或手动 `full=true` 时 `SYNC_FULL=1` 全量同步。
- 日常数据刷新主要由 NAS Callit 平台的 **`astro-sync-hub`** Worker 每分钟 cron / webhook / 轻探针合并后 `workflow_dispatch` 派发 `sources=...` 到 `main`（详细探针周期、防抖与合并规则见 `external-sync-and-triggers.md`）。
- `sync-data.mjs` 在 `fullSync` 或目标含 `intervals` 且非 `dryRun` 时会**立即重算 `activity-records.json`**，避免提交 `activities.json` 后下一次 CI 先跑 `yarn test` 时一致性测试失败（Run #630 教训）。

---

## 5. 五个游离/派生脚本的自动与手动触发矩阵

并非所有 JSON / 封面都在 `yarn sync:data` 里生成，下表是全部来源与派生脚本的总账：

| 脚本 | 产出 | `sync:data` 是否包含 | CI 是否自动跑 | 手动命令与触发条件 |
| --- | --- | --- | --- | --- |
| `sync-book-covers.mjs` | 阅读封面 `src/assets/reading-cover/` | 否（CI 单独步骤调用） | **自动**（仅 schedule/dispatch 的 Sync data 内）：空 sources 全量后跑；定向 sources 含 `reading` 或 `neodb` 时跑。**push 不跑** | `node scripts/sync-book-covers.mjs`（改封面逻辑或补封面后手动跑并提交） |
| `sync-book-descriptions.mjs` | `src/data/book-descriptions.json`（NeoDB 公开 GET，无需 token；可用 `NEODB_API_URL` 改源） | 否 | **完全不自动跑**（不在 CI、不在 `package.json` scripts、不在 `sync-data`） | `node scripts/sync-book-descriptions.mjs`（`--force` 全部重取），跑完人工提交 |
| `sync-photo-ratings.mjs`（`yarn sync:ratings`） | `src/data/photo-ratings.json` | 否 | **不自动跑**（只能手动触发） | `yarn sync:ratings`（源 `${PHOTO_RATINGS_API_BASE \|\| 'https://1900.live/photos-api'}/ratings`，无需密钥；失败保留旧文件并 exit 1），跑完人工提交 |
| `fetch-elevations.mjs` | `src/data/place-elevations.json`（按 `geojson.json` 调 Open-Meteo 免 key 接口取海拔） | 否 | **完全不自动跑** | `node scripts/fetch-elevations.mjs`（支持 `--dry-run`），跑完人工提交；新增足迹标点后需跑 |
| `build-activity-records.mjs` | `src/data/activity-records.json`（运动+足迹派生统计，供 `/activity/` 岛屿消费） | 是（`fullSync` 或含 `intervals` 时重算） | **自动**：`yarn build` 第一步链内必跑；`sync-data` 在含 intervals/full 时也跑 | `node --experimental-strip-types scripts/build-activity-records.mjs` |
| `sync-data.mjs` 常规 13 源 | 见 §3 各 JSON | 是 | push 不同步；schedule/dispatch 按 `sources` 定向同步并提交 `[skip ci]` | `yarn sync:data -- [源...]` |

另外两份**人工维护**数据（不要当同步产物手改后又被覆盖搞混）：

- `src/data/book-meta.json`：人工定稿书籍信息（如 `description`），优先级**高于** `book-descriptions.json`。
- `src/data/book-title-overrides.json`：人工书籍标题覆写（在 `src/lib/book-title*` / 阅读展示链消费）。

---

## 6. registry、契约与通用不变量

### 6.1 登记表约束

- `registry.mjs` 只登记模块路径与 `optional`，**不顶层 import 模块**（避免加载登记表产生副作用）。
- `meta.id` 必须等于 registry 的键；`meta.optional` 必须与 registry `optional` 一致，不一致按 `code=registry` **硬失败**（即使该源标了可选，`registry` / `write` 两类配置或落盘错误也不降级为告警）。
- `meta.datasets` 每个 dataset 必须已在 `contracts.mjs` 定义；`meta.datasetVersions` 必须与契约 `version` 一致。

### 6.2 契约字段与三种 shape

```js
'example.feed': {
    version: 1,            // 字段增删或语义变更必须 +1，并同步来源 meta.datasetVersions
    file: 'example.json',  // 写入 src/data/ 的文件名
    writeMode: 'replace',  // replace | merge | append（merge/append 按 key 合并旧记录）
    key: 'id',             // list 主键（默认 'id'，比较时统一转字符串）
    allowEmpty: false,     // 空输出且不允许 → 抛 code=empty，保留旧文件
    description: '…',
    orderBy: 'publishedAt', // 可选：排序后置条件
    orderDir: 'desc',       // 'desc'（默认）| 'asc'
    item: { id: 'string', title: 'string', publishedAt: 'number|null' }
}
```

类型语法：`string | number | boolean | null | array | object`，`|` 表示联合，末尾 `?` 表示字段可缺失（**不等于可 `null`**，`null` 必须显式写进联合，如 `'object|null?'`）。

| shape | 顶层 | 校验内容 | 现有使用者 |
| --- | --- | --- | --- |
| 省略 / `list` | 数组 | `item` 字段、主键唯一、`orderBy` | emby、memos、flux×2、intervals、health、listenbrainz |
| `map` | 扁平映射（键带前缀） | 键前缀白名单、值类型 | imagemeta |
| `object` | 对象 | `fields` 逐字段（未声明字段放行）、`countField` 取条数 | ghost、neodb、map、reading、rank、photos |

- 嵌套数组字段用 `{ type:'array', item:{…}, key?, allowEmpty?, orderBy?, orderDir? }`；省略 `key` 不做唯一性校验（如 `geojson.features`）。
- 排序后置条件比较时缺失字段当 `0`（`firstOrderViolation`），可空字段配降序时注意空值落点。
- **`merge` / `append` 语义**：当 `writeMode` 为 `merge` 或 `append` 时，执行器先读 `previous` 并用 `mergeByKey(previous, data, key)` 合并（新记录覆盖同 key 旧值，未出现旧记录保留；`replace` 则直接使用新数据），随后对合并结果统一做非空检查（`allowEmpty`）与契约校验，全部通过后再统一原子写盘；因此合并后的结果同样受「非空与契约」保护，失败不会留下半截合并文件。

---

## 7. 鉴权、超时、重试与跨源敏感头

| 机制 | 实现位置 | 行为 |
| --- | --- | --- |
| 凭据注入 | `executor.mjs` `buildContext` | 只把 `meta.credentials` / `meta.optionalCredentials` 里列出的变量交给模块 `ctx.env`；其余一律不给 |
| 缺必需凭据 | `runIngestSource` | 抛 `code='auth'`，不发请求 |
| 超时（单请求） | `ctx.fetchJson(url, opts, timeoutMs)` | 默认 20s，`AbortController` 到点中断 |
| 超时（整体） | `runIngestSource` | `collect()` 整体 5 分钟，到点抛 `code='upstream'` |
| 重试 | 仅 `neodb` | 每页最多 3 次、退避 1s/2s、页间 150ms；401/403 不重试 |
| 重定向 | `fetchWithTimeout` | 自行跟随最多 5 跳；第六跳按 `upstream` 失败；303（及 301/302 非 GET）改 GET 丢 body |
| 跨源剥头 | `stripSensitiveHeaders`（`sensitive-headers.mjs`） | 跳转 `origin` 变化时剥敏感头，同源保留；判定取两层并集：① 头名含 `auth/cookie/token/secret/session/api-key/password/credential/signature`（`author`、`tokenizer` 例外），② 来源 `meta.sensitiveHeaders`（如 `emby` 的 `x-emby-token`、`flux` 的 `x-auth-token`、`photos` 的 `x-sync-token`） |
| 日志脱敏 | `sanitize()` | 已知密钥值替换为 `***`；URL query 中 `api_key`/`token` 等敏感参数脱敏；错误文案只带 URL path 不带 query |

失败分类：

| `error.code` | 产生场景 | 必需源 | 可选源 |
| --- | --- | --- | --- |
| `auth` | 缺凭据；HTTP 401/403 | 计失败（exit 1） | 告警，保留旧文件 |
| `upstream` | 网络错误、429、5xx、超时、重定向超限 | 计失败 | 告警 |
| `contract` / `incomplete` / `empty` | 契约不符 / `complete:false` / 空输出禁空 | 计失败 | 告警 |
| `lock` | `.cache/sync.lock` 被活进程占用 | **整轮 exit 2**（无论源是否 optional） | 同左 |
| `registry` / `write` | 登记表/meta 配置不一致、写盘失败 | 计失败 | **也计失败**（不区分可选性） |

原子写与并发：先写 `src/data/.<file>.tmp-<pid>` 再 `rename`（多产物先全部写完临时文件再逐个 rename，失败清理临时文件）；序列化结果与旧文件相同则跳过写盘（`changed` 不计数）；`.cache/sync.lock` 记录 PID 与时间，进程死亡或锁超 30 分钟自动接管。

---

## 8. 地图特殊链：KMZ → `geojson.json`

`map` 源拉取的是 Google My Maps 导出的 `.kmz`（`MAP_KMZ_URL`），页面消费的是 GeoJSON `FeatureCollection`（`src/data/geojson.json`，当前 127 个 `Point` 要素）。转换由零依赖纯函数 `scripts/map/kmz-to-geojson.mjs` 完成（仅用 `node:zlib` 与内置 `TextDecoder`，不 spawn Python、不写临时目录），执行器统一校验与原子写盘。

要点：

- 有旧 `geojson.json` 且非 `SYNC_FULL` 时带 `If-Modified-Since`，`304` 直接复用本地文件。
- 解压只取精确名 `doc.kml`（仅支持 store(0)/deflate(8)，不支持 ZIP64），命名空间只认 `http://www.opengis.net/kml/2.2`；按 `Placemark` 顺序读取 `name`/`description` 属性。
- 几何顺序 `Point` → `LineString` → `Polygon`（后者覆盖前者）；**只有 `Point` 做 GCJ-02→WGS-84 转换**，`LineString`/`Polygon` 不转换坐标（继承旧 Python 实现的已知不一致，真实数据当前全是 `Point` 所以无影响）。
- `Point` 必须正好 `经度,纬度,高度` 三段；无几何 Placemark 丢弃；非法输入抛中文 `Error` 且不动 `src/data`。
- 页面只把 `properties.name` 与 `geometry` 用于标点，**`description` 不当游记来源**；游记靠 `#地点-<标点名>` 标签匹配（见 `docs/architecture/activity-and-maps.md`）。
- 历史调研里「未与 Python 对跑 / 反向构造样本 127 条验证」等一次性验收记录见归档 `../archive/2026-11-data-pilot/` 与 `../archive/2026-11-migrations-research/`，不再作为待办。

---

## 9. 公开数据三层防线

1. **来源侧**：`memos` 模块只保留 `MEMOS_PUBLISH_VISIBILITIES` 允许的可见性，默认 `PUBLIC`；全被过滤时直接报错，不用空数组覆盖旧文件。`photos` 只请求 `/public-manifest` 并二次脱敏。
2. **消费侧**：`src/lib/privacy.ts` 与 `src/api/stores/*` 读取时再过滤一次。
3. **CI 发布闸门**：`check-public-data.mjs`（`src/data` + `dist`）与 `check-no-modu-db.mjs` 在每次非跳过构建都执行，失败阻断部署。

**注意**：git 历史里仍留有 2026-11-26 之前提交的旧 242 条非公开 memos 正文（历史克隆已包含），未授权重写 git 历史，暂缓处置——详见 `../adr/0003-fail-closed-privacy-layers.md` §未决风险。

---

## 10. 新增一个来源：最小完整步骤

1. 新建 `scripts/lib/sources/example.mjs`，导出 `meta`（`id`、`optional`、`credentials`、`optionalCredentials`、`datasets`、`datasetVersions`）与 `collect(ctx)`，只通过 `ctx.fetchJson` 取数并返回 `{ outputs: [{ dataset, data, complete: true }] }`，不写盘。
2. 在 `scripts/lib/ingest/contracts.mjs` 增加 `'example.feed'` 契约（版本 1，字段增删后 `version + 1` 并同步 `meta.datasetVersions`）。
3. 在 `scripts/lib/ingest/registry.mjs` 的 `sources` 加一行 `example: { module: '../sources/example.mjs', optional: false }`。
4. 若使用新环境变量前缀，把前缀加进 `scripts/sync-data.mjs` 的 `loadEnv()` 白名单；若需在 GitHub Actions 自动同步，确认变量已在 `CONFIG_FILE` 或 workflow Secret/Variable 中配置（`.github/workflows/ci.yml` 的改动交部署负责人评估）。
5. 附属文件在 `meta.artifacts` 声明 `{ dir, dataset, description }` 并用 `ctx.writeArtifact` 写出，不要直接 `fs.writeFileSync`；影视封面自 2026-12-28 起不再走本地产物，改由 `emby` 调 less `/api/astro-sync-hub/cover/watch` 解析 TMDB 外链（`TMDB_READ_TOKEN` / `TMDB_API_KEY` 配置在 less Worker 环境变量）后直接写入 `emby.json` 的 `cover` 字段，仅明确查空（`200 {ok:true, cover:null}`）写 `cover: null`（页面首字占位）；`no_key`、429/5xx/超时及非 `ok:true` 畸形响应等异常优先沿用上一版已有封面（无旧封面才落 `null`），同步后清理仓库内遗留 `public/emby-cover/` 并跑一次 `emby` 数据同步即可刷新海报。
6. 在 `tests/scripts/ingest-example.test.ts` 覆盖四件事：冻结输入形状、真实 `src/data` 过契约（如适用）、失败语义（401→`auth`、空数据→`empty`、旧文件字节不变）、原子写无 `.tmp` 残留；测试一律用临时 `projectRoot` 与隔离的 `env` / `SYNC_ENV_FILE` 指向不存在路径，**绝不拿真实凭据在单测里联网**。
7. 跑 `node scripts/sync-data.mjs example --dry-run` 与 `node scripts/ci-local.mjs` 验证。

---

## 11. 测试与常见排障

常用命令：

```bash
npx vitest run tests/scripts/        # 数据接入与同步脚本测试
npx vitest run tests/api/            # store 与数据一致性测试
npx astro check
node scripts/ci-local.mjs --offline  # 离线等价构建门禁（注意 OG 缓存前提）
```

| 症状 | 先看哪里 |
| --- | --- |
| `缺少凭据 X` 且未发请求 | `meta.credentials` 名称是否与 `.env` 一致；新前缀是否在 `loadEnv()` 白名单；`SYNC_ENV_FILE` 是否指错 |
| 拼错源名「成功」退出 0 | `parseSourceArgs` 对全未知位置参数返回空列表；检查启动日志 `开始同步 [...]` 里到底列了哪些源 |
| `契约校验失败（N 处）` | 用 `validateDataset` 看具体字段；上游结构变化需升 `contract.version` 与 `meta.datasetVersions` |
| `未拉完（complete=false）` | 来源分页中断主动拒写保护旧数据；查上游分页或网络稳定性 |
| 数据没更新但显示「成功」 | 序列化后与旧文件逐字节相同（`changed` 不加），或可选源失败后回传了 `previous` |
| exit 2 | `.cache/sync.lock` 被其它同步进程持有（或 30 分钟内陈旧锁未清）；确认无并发后清理 |
| `ci-local --offline` 构建卡在出站请求 | `cache/og-cache.json` 未命中 OG 链接；先在有网环境跑一次预热 OG 缓存再离线验证 |
