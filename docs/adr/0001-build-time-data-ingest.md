# ADR-0001：构建期快照数据与 Ingest 执行器唯一写盘

- **状态**：Accepted（2026-12-27 追溯成文，记录 2026-11-26 数据模块化试点确立并在后续推广到全量来源的决策）
- **授权边界**：不改变站点纯静态 SSG + VPS Nginx 的交付形态，不引入服务端数据库或运行时 CMS 代理

## 背景（Context）

早期站点把外部数据抓取逻辑内联在 `scripts/sync-data.mjs` 的 `SOURCES` 表与各段裸函数里：各来源自己写 `src/data/*.json`、超时与重试不一致、跨源跳转可能把鉴权头带给第三方域名、失败时用空结果覆盖好数据、上游返回半截分页（`complete=false`）也直接落盘。同时站点要控制 VPS 运维成本，不能为页面数据引入常驻后端服务。

## 决策（Decision）

1. **构建期快照优先**：外部数据一律先同步为仓库内的 `src/data/*.json` 快照，Astro 页面与 `src/api/stores/*` 在构建时只读本地 JSON 文件离线渲染；数据更新通过同步任务提交 `chore(data): … [skip ci]` 再触发构建发布。
2. **来源三层收敛**：`registry.mjs`（只登记模块路径和 `optional`、不顶层 import）+ `contracts.mjs`（显式 schema 版本、形状、字段类型、主键唯一、排序后置条件、空值策略）+ `executor.mjs`（统一执行与写盘）。新增来源不改执行器；`sources/<id>.mjs` 只导出 `meta` 与 `collect(ctx)` 返回 `{ outputs }`。
3. **执行器是唯一主数据写盘者**：
   - 只向模块注入 `meta.credentials` / `meta.optionalCredentials` 声明的环境变量；`ctx.fetchJson` 统一超时、手动跟随 ≤5 跳、跨源剥离敏感头（通用正则 + `meta.sensitiveHeaders`）与日志脱敏；
   - `complete === false`、契约校验失败或 `allowEmpty: false` 遇空时**拒写并保留旧文件**；一源多产物（如 `flux` 两份 JSON）先全写 `.tmp-<pid>` 临时文件再逐个 `rename` 原子替换，内容逐字节不变则跳过写盘；
   - `.cache/sync.lock` 并发互斥（冲突退出码 2），`.cache/sync-state.json` **只在写盘成功后更新**（`merge/append` 合并模式先在内存与旧数据按 `key` 合并再统一校验原子写，游标只在落盘成功后推进）。
4. **可选源（`optional: true`）容错**：远端打盹/超时/返回坏数据只告警、保留旧快照、不抬升整轮退出码；必需源失败则整轮 exit 1（已写成功的其它源不回滚）。`registry`/`write`/`lock` 属工程配置或并发故障，不降级为可选告警。
5. **模块非沙箱边界**：承认来源模块在 Node 主进程运行，「不写盘」靠规范与评审约束而非权限隔离，不投入做插件平台、自动发现或插件市场。

## 备选方案（Alternatives Considered）

- **构建时实时并发拉取所有外部 API（不落 JSON）**：构建时长与上游抖动直接绑死，GitHub Actions 一次 429 或慢源就让整站发布失败；且页面构建与数据获取无法分别缓存重试。放弃。
- **运行时服务端渲染 + 数据库/Redis（SSR/BFF）**：需要 VPS 常驻 Node 进程、数据库备份、鉴权与更多运维面，违背纯静态低成本部署目标。放弃。
- **保留各源自由 `fs.writeFileSync`**：试点中已证明会出现部分文件写了新数据、部分写了空数组的撕裂状态。放弃。

## 后果与边界（Consequences）

- **正面**：数据可审计（git diff 可看每次快照变化）、构建可重复、失败源不污染旧数据、新增数据源有统一测试与契约模板；13 个来源已全部迁入执行器，`sync-data.mjs` 旧 `SOURCES` 表清空为 `{}`。
- **代价与例外**：
  1. 外部内容更新有「同步提交 → CI 构建 → rsync」分钟级延迟，不实时；
  2. 仓库体积随 JSON 快照增长（快照历史留在 git 中）；
  3. **「构建期零网络」有 OG 卡片例外**：`OGCard.astro` 调 `fetchOGData` 在 `cache/og-cache.json`（TTL 7 天）未命中时仍在构建期直连原 URL，离线等价构建需缓存预热；
  4. `reading` 封面写 `src/assets/reading-cover/` 由 `sync-reading.mjs` 直写、不在执行器原子替换路径内（属已记录的既有例外）；
  5. 游离脚本（书籍简介、评分、海拔）不在 CI 自动链里，必须人工跑并提交（见 `docs/operations/data-ingestion.md` §5）。

## 参考与证据（References）

- 代码：`scripts/sync-data.mjs`、`scripts/lib/ingest/{registry,contracts,executor,state,validate,sensitive-headers}.mjs`、`scripts/lib/sources/*.mjs`
- 现行手册：`docs/operations/data-ingestion.md`
- 历史设计稿与试点验收（只读归档）：`docs/archive/2026-11-data-pilot/`
