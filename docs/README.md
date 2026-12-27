# `astro-book` 文档总索引与维护规范

本文件是全项目文档的唯一总入口与维护规则说明。根目录 [`README.md`](../README.md) 面向快速上手，[`AGENTS.md`](../AGENTS.md) 面向开发与协作强约束（精简入口、规则与跳转），本文件负责把**所有现行文档、模块级 README、ADR 与只读归档**串成完整目录，并规定文档如何随代码一起健康演进。

- 最近核对：2026-12-27（T1–T5 文档整理，分支 `docs/reorg-20261227`）
- 文档自检命令：`node scripts/check-docs.mjs`（纯 Node ESM，零新增依赖）

---

## 1. 文档组织方式（Diátaxis 四象限 + ADR + 只读归档）

本仓库不强行按 Diátaxis 建四套同名目录，而是把四种文档职能映射到现有目录，避免同一事实写两遍：

| 职能（Diátaxis） | 回答的问题 | 本仓库落点 |
| --- | --- | --- |
| 入门与快速上手（Tutorials / Getting started） | 项目是什么、怎么把开发环境跑起来 | 根 [`README.md`](../README.md)、各模块目录 `README.md` 的入门段 |
| 操作手册（How-to guides / Runbooks） | 怎么同步数据、部署、切源、回滚、查密钥归属、排障 | [`operations/`](operations/)（5 篇） |
| 技术参考（Reference / Specs） | 时间线口径、排版令牌等精确契约与数值规范 | [`specs/`](specs/)（2 篇）与模块级 README 的参数表 |
| 解释与决策（Explanation） | 系统为什么这么分层、模块边界在哪、当初放弃了什么方案 | [`architecture/`](architecture/)（6 篇）与 [`adr/`](adr/)（`0001`–`0006`） |
| 历史凭证（非现行依据） | 迁移回执、旧评审、试点验收、过期计划当时发生了什么 | [`archive/`](archive/)（只读归档） |

**一句话原则**：操作性事实只在 `operations/` 写细；`architecture/` 讲结构与数据流并链接过去；`AGENTS.md` 只保留高频强约束与跳转链接；**代码与文档冲突时以代码实测为准并当场修文档**。

---

## 2. 根目录与模块级入口文档

| 文档 | 定位与阅读对象 |
| --- | --- |
| [`README.md`](../README.md) | 项目门面：技术栈、环境要求、快速开始、常用命令、提交前自检与文档入口 |
| [`AGENTS.md`](../AGENTS.md) | 开发/AI Agent 协作强约束：目录结构、命令、数据与隐私红线、CSS/交互/增量构建纪律、部署与验收边界 |
| [`src/lib/client/README.md`](../src/lib/client/README.md) | 客户端脚本约定：`onPageLoad` 挂载清理、模块清单、地图 loader 与 lightbox 组织 |
| [`src/styles/README.md`](../src/styles/README.md) | 样式组织约定：四层 CSS 结构、页面样式入口、按需引入与体积基线 |
| [`src/seasonal/README.md`](../src/seasonal/README.md) | 季节主题运行时与装饰：`ACTIVE_SEASONAL_ID` / `defaultThemeUntil` 语义、下线步骤与雪效实现（常量与配色细节以 [`architecture/theme-and-seasonal.md`](architecture/theme-and-seasonal.md) 和 `src/seasonal/config.ts` 为准） |
| [`src/lib/vendor/photo-canvas/README.md`](../src/lib/vendor/photo-canvas/README.md) | Vendored MIT `@afilmory/photo-canvas` 与上游的差异清单（升级上游前必核对） |

---

## 3. 架构说明 `architecture/`（6 篇）

| 文档 | 覆盖内容 |
| --- | --- |
| [`architecture/overview.md`](architecture/overview.md) | **全景入口**：技术栈（Astro 7.4.11 / SolidJS / 无 htmx）、端到端数据与发布拓扑、页面与目录分层、运行时资源加载边界 |
| [`architecture/blog-dual-source.md`](architecture/blog-dual-source.md) | 博客双源（`ghost` / `obsidian`）解析与运行时解耦、Vault 快照生成、`55-Blog/` 短代码编译与 `<blog-*>` 白名单、下游降级、`BLOG_SOURCE` 现状与风险、双源页面集合差异 |
| [`architecture/photos-system.md`](architecture/photos-system.md) | 相册系统全景：公开清单 `photos.json` 与隐私过滤、WebGL2 漫游画布与静态降级、OSM 相册地图、灯箱 / Live Photo / 视频转码、V1–V4 分享卡、评分快照，以及后台 SolidJS 直连 `photo-api` / R2 presign 架构 |
| [`architecture/activity-and-maps.md`](architecture/activity-and-maps.md) | `/activity/` 运动+足迹双模式合并页、三套地图（运动/足迹 Mapbox、全站 `/map/`、相册 OSM）加载策略与主题读取、`exercise-routes.json` / `activity-records.json` / `place-elevations.json` 派生链、旧路由跳转与隐私边界 |
| [`architecture/digital-garden.md`](architecture/digital-garden.md) | 数字花园（`/garden/`）完整架构与部署手册：Vault 白名单与 `garden-published.json` 双闸门、`sync:garden` / `check:garden`、脱敏缓存（4 路径精确 key）、跨区 wikilink 与反链/图谱、标签注册表、CI 缓存与测试精度补注 |
| [`architecture/theme-and-seasonal.md`](architecture/theme-and-seasonal.md) | 8 套命名主题 + `auto` 排列约束、首屏防 FOUC 脚本、`localStorage` / `sessionStorage` 分工、圣诞限时默认 `defaultThemeUntil` 到期后的真实行为与节后撤装饰步骤（`ACTIVE_SEASONAL_ID = null`） |

---

## 4. 操作手册与 Runbook `operations/`（5 篇）

| 文档 | 什么时候读它 |
| --- | --- |
| [`operations/data-ingestion.md`](operations/data-ingestion.md) | **数据接入总手册**：13 个来源 / 14 份契约矩阵、`merge/append` 不变量、CLI 参数（逗号/空格）与退出码、`loadEnv()` 白名单、5 个游离脚本自动/手动触发矩阵、本地 6 步门禁（`ci-local.mjs`）与构建期 OG 出网边界、`rank.json` 精确机制 |
| [`operations/deployment-and-rollback.md`](operations/deployment-and-rollback.md) | **部署与回滚主 Runbook**：部署拓扑、触发方式 × 行为后果矩阵（含 `sources=blog` 直接上线警示）、CI 缓存与 `skip_build` 逻辑、rsync 双 exclude 与 404 判读、`revert -m` 父序号防呆与回滚盲区、历史发布锚点索引 |
| [`operations/external-sync-and-triggers.md`](operations/external-sync-and-triggers.md) | **外部同步中枢 `astro-sync-hub`**：Callit 线上真实位置与「线上 `main.js` 才是真源」修改铁律、各 Webhook 端点鉴权与监听前缀、9 源轻探针线上实测周期 vs 代码默认、防抖/捎带/死信退避/TG 告警、只读排障端点用法与平台护栏 |
| [`operations/env-and-secrets.md`](operations/env-and-secrets.md) | **环境变量全表（A–F 六组）**：GitHub Secrets / Variables / `PUBLIC_*` / `.env` 与 `CONFIG_FILE` 白名单 / `astro-sync-hub` / `photo-api` 配置、配对轮换关系、R2 生产桶域名与代码默认值差异（零密钥明文） |
| [`operations/troubleshooting.md`](operations/troubleshooting.md) | **排障速查**：「症状 → 只读检查命令 → 常见根因 → 处置 → 升级给谁」速查表与详细节（未构建、死信、btrfs 权限、`rank.json` 遗留坏快照、`/albums/` 404、切源突变、Fediverse 注解、圣诞装饰残留等） |

> **未决线上事实（所有文档统一口径）**：代码默认 `BLOG_SOURCE` 回退 `ghost`；2026-12-27 `run #1369`（13:23 CST）与 `run #1370`（约 13:55 CST 完成）实测线上产物均为 `obsidian`（`post=868`）；GitHub 变量 `vars.BLOG_SOURCE` 当前字面值待核实。手动传 `sources=blog` 会直接部署到线上主站。

---

## 5. 现行规范 `specs/`（2 篇）

| 文档 | 规范范围 |
| --- | --- |
| [`specs/timeline-spec.md`](specs/timeline-spec.md) | 时间线现行口径：频道映射（`post/memo/strava/health/reading/media/music`，`neodb` 开关）、`TimelineEntry` 类型与月度汇总卡、北京日键全序与同日不跨页、全天卡垫底规则（`health`/`music` 恒全天，`reading` 看 `lastReadAt`）、去重与未来容差 |
| [`specs/typography-design-system.md`](specs/typography-design-system.md) | 中文排版设计系统：字体栈与字号阶梯、根字号响应式规则、8 套配色主题与中文名、令牌对比度、标题/正文/表格/代码块规范与 `.page-title` 实测值 |

---

## 6. 架构决策记录 `adr/`（ADR）

总规则与模板见 [`adr/README.md`](adr/README.md)。核心原则：**ADR 只增不改**——已 Accepted 的决策如需变更，写新 ADR 并在旧 ADR 标 `Superseded by ADR-NNNN`；普通参数演进只改 `operations/` 或 `architecture/`。

| 编号与链接 | 决策主题 |
| --- | --- |
| [ADR-0001](adr/0001-build-time-data-ingest.md) | 构建期快照数据与 Ingest 执行器唯一写盘（含 OG 缓存出网前提） |
| [ADR-0002](adr/0002-obsidian-dual-source-snapshot.md) | 博客双源切换采用构建前只读 Vault 快照（方案 A） |
| [ADR-0003](adr/0003-fail-closed-privacy-layers.md) | 公开性默认拒绝（fail-closed）与三层隐私防线；**未决风险：git 历史中旧 242 条非公开 memos 正文未重写（暂缓处置）** |
| [ADR-0004](adr/0004-photos-manifest-and-vendored-canvas.md) | 相册公开清单快照、MIT vendored 画布、OSM 地图与后台直连 R2 |
| [ADR-0005](adr/0005-client-router-lazy-assets-css-layers.md) | ClientRouter 生命周期、重资源按需加载、卸载 htmx 与 CSS 分层契约 |
| [ADR-0006](adr/0006-intervals-single-source-and-timeline-rules.md) | 运动单源 intervals.icu、合并 `/activity/` 与时间线口径 |

---

## 7. 只读归档 `archive/`（4 个目录，仅作历史溯源）

**`docs/archive/` 内的一切内容都不是现行规范**，顶部均带只读归档横幅（注明归档日期 `2026-12-27`、原路径与现行替代文档）。归档文件内的相对链接保留原文快照、不做断链强校验；`scripts/check-docs.mjs` 仍会检查归档横幅与全库明文密钥。

| 归档目录 | 内容 | 现行替代入口 |
| --- | --- | --- |
| [`archive/2026-06-superpowers/`](archive/2026-06-superpowers/) | 6 月 Phase 1 / Phase 2 重构计划与设计稿（4 份）：目录分层、strict TS 与 Vitest 体系等早期蓝图 | [`architecture/overview.md`](architecture/overview.md)、[`../AGENTS.md`](../AGENTS.md)、[`adr/`](adr/) |
| [`archive/2026-08-handoffs-research/`](archive/2026-08-handoffs-research/) | PC 状态后端 HAPI WebSocket 协议档案、早期个人 lifestream 设计模式调研（2 份） | HAPI 协议字段仅供溯源；现行架构见 [`architecture/overview.md`](architecture/overview.md) |
| [`archive/2026-11-data-pilot/`](archive/2026-11-data-pilot/) | 2026-11-26 数据模块化试点 4 份规范/验收/隐私证据 + 3 份独立复核报告（共 7 份）。**注意**：隐私证据中的「历史 242 条非公开正文」风险已转记 ADR-0003 | [`operations/data-ingestion.md`](operations/data-ingestion.md)、[`adr/0001-build-time-data-ingest.md`](adr/0001-build-time-data-ingest.md)、[`adr/0003-fail-closed-privacy-layers.md`](adr/0003-fail-closed-privacy-layers.md) |
| [`archive/2026-11-migrations-research/`](archive/2026-11-migrations-research/) | intervals 迁移调研、Ghost 地点标签盘点 `.md` 与写回回执 `.json`（**成对保留，勿拆开单删**）、Astro 7 增量构建调研（含 3 条官方限制）、Obsidian 博客一次性迁移快照（共 5 个文件） | [`architecture/activity-and-maps.md`](architecture/activity-and-maps.md)、[`../AGENTS.md`](../AGENTS.md) §增量构建、[`architecture/blog-dual-source.md`](architecture/blog-dual-source.md) |

> 另：已删除的 `docs/handoffs/2026-11-10-bot-team-handoff.md`（旧机器路径、失效会话 ID、已提交完的工作树状态）不再保留，需要时从 git 历史追溯。房间共享 `room_plan` 中的 `deploy-*` 部署记录页继续保留，不随本仓库文档归档删除。

---

## 8. 文档生命周期与代码同步映射

### 8.1 三类生命周期规则

1. **活跃文档（根 `README.md` / `AGENTS.md`、`src/**/README.md`、`docs/architecture/`、`docs/operations/`、`docs/specs/`）**：
   - 必须与当前 `main` 代码保持同步；改动代码的同一 PR/提交里同步修改对应文档，不留「以后再补」的漂移。
   - 一次性验收数字、某次 run 状态或临时分支进度写进去时必须标注日期与「快照」，并在事过境迁后清理或改为指向 Runbook 的通用规则，避免堆积成第二个「试点验收长文」。
   - 不再适用的旧文档：先确认其中**仍有价值且未迁移的不变量/护栏**已并入现行文档，再用 `git mv` 移入 `docs/archive/<分类目录>/` 并在顶部加上统一归档横幅，**不要在原目录留着过时正文**。
2. **归档文档（`docs/archive/**`）**：
   - **只读不改写正文**：只允许移动目录、补充/修正顶部归档横幅里的「现行替代文档」链接，以及修复明文密钥泄露（若历史误贴密钥须脱敏）。
   - 后续发现归档内容有历史误会，不要改原文，在现行文档中写明正确事实。
3. **ADR（`docs/adr/`）**：按 [`adr/README.md`](adr/README.md) 执行「只增不改、Supersede 演进」。允许的小修仅限错别字、失效链接路径，或经明确标注的「后续演进注记」（不改变原决策理由）。

### 8.2 代码改动 → 必查文档映射表

| 你改了什么代码/配置 | 同步检查并更新这些文档 |
| --- | --- |
| `scripts/lib/sources/*`、`registry.mjs`、`contracts.mjs`、`executor.mjs` / `validate.mjs`、`scripts/sync-data.mjs` | [`operations/data-ingestion.md`](operations/data-ingestion.md)（源/契约数、字段约束、`optional` 语义、退出码）；写盘不变量变化时评估新 ADR 或修订 ADR-0001 演进注记 |
| 游离脚本（`scripts/sync-book-*.mjs`、`sync-photo-ratings.mjs`、`fetch-elevations.mjs`、`build-activity-records.mjs`）或 `package.json` scripts | [`operations/data-ingestion.md`](operations/data-ingestion.md) §5 自动/手动矩阵、根 `README.md` 与 `AGENTS.md` 的数据例外说明 |
| `.github/workflows/ci.yml`（触发器、cron、缓存、`skip_build`、rsync 参数、Secrets/变量名） | [`operations/deployment-and-rollback.md`](operations/deployment-and-rollback.md)、[`operations/external-sync-and-triggers.md`](operations/external-sync-and-triggers.md)（若涉及派发契约）、[`operations/env-and-secrets.md`](operations/env-and-secrets.md)、`AGENTS.md` CI 小节 |
| Callit `astro-sync-hub` 或 `photo-api` 线上配置/端点 | [`operations/external-sync-and-triggers.md`](operations/external-sync-and-triggers.md)、[`operations/env-and-secrets.md`](operations/env-and-secrets.md)、[`operations/troubleshooting.md`](operations/troubleshooting.md)（**改 Worker 本身仍须遵守先拉线上 `main.js` 基线备份的铁律**） |
| `BLOG_SOURCE` 逻辑、`scripts/sync-blog.mjs`、短代码编译或 `<blog-*>` 组件、`build-cards-index.mjs` | [`architecture/blog-dual-source.md`](architecture/blog-dual-source.md)、[`operations/data-ingestion.md`](operations/data-ingestion.md)（若涉 CI 步骤）、ADR-0002（仅决策变化时写新 ADR） |
| `/photos/` 前台、`AdminApp` 后台、分享卡/Live Photo、vendored `photo-canvas` 本地补丁 | [`architecture/photos-system.md`](architecture/photos-system.md)、[`../src/lib/vendor/photo-canvas/README.md`](../src/lib/vendor/photo-canvas/README.md)（每次改 vendored 目录必更新差异表）、ADR-0004 |
| `/activity/`、运动/足迹/相册地图控制器、`footprint*` 或派生数据脚本 | [`architecture/activity-and-maps.md`](architecture/activity-and-maps.md)、[`operations/data-ingestion.md`](operations/data-ingestion.md) |
| 花园同步脚本、`src/config/garden.ts`、花园白名单/缓存路径 | [`architecture/digital-garden.md`](architecture/digital-garden.md)（含 `public/garden` 缓存路径与精确 key 规则） |
| `src/config/theme.ts`、`src/seasonal/config.ts`、配色 SCSS、`Head.astro` 主题内联脚本 | [`architecture/theme-and-seasonal.md`](architecture/theme-and-seasonal.md)、[`../src/seasonal/README.md`](../src/seasonal/README.md)、[`specs/typography-design-system.md`](specs/typography-design-system.md) |
| 时间线 store、`src/lib/timeline.ts`、月度卡或 `countTimeline` 口径 | [`specs/timeline-spec.md`](specs/timeline-spec.md)、ADR-0006（若变更「同日不跨页/月度卡不计数」等核心口径需新 ADR） |
| 全局样式分层、`src/lib/client/*` 生命周期与 loader 约定、增删重型第三方依赖（如重新引入 htmx） | [`../src/styles/README.md`](../src/styles/README.md)、[`../src/lib/client/README.md`](../src/lib/client/README.md)、`AGENTS.md` 与 [`architecture/overview.md`](architecture/overview.md)；涉及 ADR-0005 核心取舍须写新 ADR Supersede |
| 目录结构调整、`AGENTS.md` 中提到的路径/命令/强约束变化 | `AGENTS.md`、根 `README.md`、本文件 `docs/README.md` 及所有引用旧路径的活跃 `.md` 与源码注释（全局搜旧路径） |

---

## 9. 文档自检脚本 `scripts/check-docs.mjs`

纯 Node ESM（仅用 `node:fs` / `node:path`），不需要安装新依赖，也不修改 `package.json`：

```bash
node scripts/check-docs.mjs
```

- **扫描范围**：根 `README.md` 与 `AGENTS.md`、`src/**/README.md`、`docs/**/*.md`（自动跳过 `node_modules/`、`.astro/`、`dist/`、`.git/` 等目录）。
- **4 类检查与规则名**（错误逐行打印为 `file:line: rule message`，任一 error 退出码为 `1`，全过为 `0`）：
  1. `broken-link`：**活跃文档**相对 Markdown 链接目标必须存在（剥离围栏代码块与行内代码后解析；忽略 `http(s)://`、`mailto:` 等外部协议和纯 `#anchor`；`docs/archive/**` 跳过此项旧断链检查）。
  2. `archive-banner`：`docs/archive/**/*.md` 顶部 30 行内必须含 `归档` 标记及 `2026-12-27`（或 `历史记录`）归档信息。
  3. `secret-pattern` / `secret-bearer` / `placeholder-residue` / `encoding-replacement`：**全范围（含 `archive/`）**扫描常见明文密钥前缀（`ghp_`/`gho_` 等长串、`github_pat_`、`sk-` 长串、`xox*`、`AKIA`、PEM 私钥块头）、非占位 `Bearer <长串>`、正文中裸露的 `{{...}}` 占位残留（代码块/行内代码中的 GitHub Actions `${{ ... }}` 表达式合法，但 `{{SECRET_...}}` 类残留连代码块内也不允许）以及 UTF-8 替换乱码 `U+FFFD`。
  4. `table-columns`：**活跃文档** GFM 表格列数一致性（跳过围栏代码块，按 GFM 规则识别未转义 `|`——含行内代码里的未转义 `|`，转义 `\|` 不算分隔符）。
- **建议接入点**：任何文档改动或文件移动/重命名后、提交前手动跑；`ci-local.mjs` 与 GitHub Actions 门禁当前未自动调用它（本轮纯文档整理不改 `package.json` / `ci.yml`）。

---

## 10. 安全与脱敏铁律

1. **严禁写入任何真实密钥、Token、Cookie、私钥、R2 Access Key 或后台口令**（包括写进「示例配置」「排障输出粘贴」「历史复核报告」）。
   - 文档里只写**变量名**（如 `PHOTOS_SYNC_TOKEN`、`GARDEN_VAULT_TOKEN`）和占位示例（如 `<placeholder>`、`${VAR}`）。
   - 贴 CI / Worker 日志或命令输出前先脱敏；不要把真实 token 截一半贴出来当「证据」（哈希指纹也只保留短前缀）。
2. **前端公开变量红线**：`PUBLIC_*` 会编进公开浏览器产物，只允许放公开可暴露的接口基址与公开 token（如 Mapbox 公开 `pk.` token），**永远不放管理密钥、R2 写密钥或同步读令牌**；`photo-api` 的 R2 密钥只存 Worker 侧，浏览器上传走 presign URL。
3. **仓库外真源引用**：Callit Worker、VPS Nginx 等不在本仓库的组件，文档只记录定位信息、路径与「先备份/只读验证」流程，不把 `config.local.json` 或 Nginx 私有配置全文贴进仓库。
