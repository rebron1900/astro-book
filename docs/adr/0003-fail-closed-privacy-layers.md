# ADR-0003：公开性默认拒绝（fail-closed）与三层隐私防线

- **状态**：Accepted（2026-12-27 追溯成文，决策自 2026-11-26 隐私核验与数据模块化试点确立）
- **授权边界**：保护线上公开产物不含非公开正文；**本 ADR 不授权重写 git 历史**（历史改写需老板单独明确授权并评估协作影响）

## 背景（Context）

站点同时聚合 GoToSocial / Memos 随记（有 `PUBLIC`、`UNLISTED`、私信等可见性）、相册（有 `public` / `owner_only` / `private`）、私有 Obsidian 花园与 `55-Blog/` 博客，以及阅读 WebDAV 等个人数据源。2026-11-26 本地核验曾发现 `src/data/memos.json` 及构建产物里混入非公开 memos 正文（当时样本 2,910 条中 242 条非公开），证明「只在模板渲染时判断可见性」不足以保护隐私——因为 JSON 快照入库、`dist/` 静态文件、搜索数据、RSS、客户端 JS 拉取的 JSON 都可能绕过模板判断。

## 决策（Decision）

确立 **fail-closed（默认拒绝，显式允许才放行）** 原则与**三层隐私防线**，任何一层都不单独信任：

1. **第一层：来源侧最小落地**：
   - `memos` 源（`scripts/lib/sources/memos.mjs`）只保留 `MEMOS_PUBLISH_VISIBILITIES` 白名单允许的可见性，**默认只有 `PUBLIC`**；只有显式配置 `MEMOS_PUBLISH_VISIBILITIES=public,unlisted` 才额外放行 `UNLISTED`（默认不含）。过滤后全空时抛错拒写，绝不用空数组覆盖已有非空快照。
   - `photos` 源只请求 `photo-api` 的 `/public-manifest`（后端只返 `public`），模块 `normalizeManifest` 再裁剪字段并脱敏 GPS（不把私有桶 key 或原始精确坐标写进公开 JSON）。
   - `photos` / `card` 短代码在 `sync-blog.mjs` 写快照前经 `validateBlogIntegrity` 校验：引用的照片/卡片必须公开存在，否则拒绝生成 `blog-obsidian.json`。
   - 数字花园同步走 `publishMode: 'include'` 目录白名单 + `exclude`/`excludeExtra` 安全底线（如 `11-Diary/**`、`private/**`、草稿）+ `garden-published.json` 人工发布清单双层闸门，CI 禁止 `--write-published`，原始 Vault 克隆 `.garden/vault` 由 `trap` 强制清理且不进缓存/artifact。
2. **第二层：消费侧 store 再过滤**：
   - `src/lib/privacy.ts` 统一公开性判定；`memos-store`、`ghost-store`、`src/api/stores/photos.ts` 等 store 在构建读取快照时再过滤一次。相册 store 额外执行 `albumScopeAllowed`：只属于非公开相册的照片即使自身字段被误标也不进入 `publicPhotos`（未归入任何相册且 `visibility === 'public'` 的独立照片除外）。跨区反链、搜索数据、RSS 均从已过滤的 store 取数。
3. **第三层：CI / 本地构建发布前硬闸门**：
   - `node scripts/check-public-data.mjs`：检查 `src/data` 与 `dist` 产物中不得出现非公开 memos 特征；**只输出条数与文件名，绝不把命中正文打印进公开 Actions 日志**。支持 `--features-from <仓库外备份.json>` 用泄露样本备份做回归复测。
   - `node scripts/check-no-modu-db.mjs`：防止本地阅读数据库/日记敏感文件被提交或打包进 `dist/`。
   - 这两道闸门在 `scripts/ci-local.mjs` 与 GitHub Actions **每次非跳过构建**（push / schedule / dispatch 一视同仁）都强制执行，失败即阻断 VPS 部署，线上保留上一版。

## 备选方案（Alternatives Considered）

- **只在页面模板渲染时过滤非公开条目**：会导致非公开正文仍躺在 `dist/` 的 JSON、搜索索引或客户端脚本可 fetch 的端点里，静态站等于公开。放弃。
- **默认把 `UNLISTED` 当作可公开同步到仓库 JSON，前端再隐藏**：把「不链接」当成「不可见」，在静态站里 `UNLISTED` 同样能被 URL 枚举或抓 JSON 读到。放弃（默认只 `PUBLIC`）。
- **出错时告警但继续部署（warning-only）**：隐私泄露不可逆，必须 fail-closed 阻断发布。放弃。

## 后果与边界（Consequences）

- **正面**：单层逻辑失误（比如上游 API 默认返回了非公开字段、有人误改了 JSON）不会直接变成线上泄露；现行 `src/data/memos.json`（截至 2026-12-27 实测 2,786 条）全部为 `PUBLIC`，隐私闸门已常态化运行。
- **成本与纪律**：
  - 新增任何数据源或导出端点（`.json.ts`）时，必须审查是否暴露非公开字段并补对应测试/过滤，不能绕过 store 直接 `import data from '../data/xxx.json'` 原样输出未过滤列表（本 ADR 约束的是可见性，而非禁止读取公开快照本身）；
  - 日志与错误提示严禁打印正文或私密字段，只打印计数、ID 或脱敏元数据；
  - `--dry-run` 同步仍发网络请求（不是离线模式），测试时必须用 `SYNC_ENV_FILE` 指向不存在路径隔离真实 `.env` 凭据。

## 未决风险（Unresolved Risk —— 必须向负责人公开呈现）

> **【未决安全遗留项：git 历史仍保留旧 242 条非公开 memos 正文，暂缓重写历史】**
>
> 1. **事实**：2026-11-26 的隐私核验（归档原文 `docs/archive/2026-11-data-pilot/2026-11-26-privacy-evidence.md`）确认，上述三层防线与 `check-public-data.mjs` 清理了**当前工作区、`src/data/memos.json` 和 `dist/` 构建产物**里的非公开 memos，但**没有重写 git 提交历史**。
> 2. **暴露面**：在 2026-11-26 之前的旧提交中，那 **242 条非公开 memos 正文仍完整存在于公开 GitHub 仓库的历史 commit / tree 对象里**。任何人在修复前克隆（clone / fetch）过该仓库的历史副本，本地也已持有这些正文（历史克隆已外泄）；仅删除最新提交中的文件**无法**撤回已发生的克隆，也不会让 GitHub 上旧 commit URL 立即失效。
> 3. **当前处置决策（2026-12-27 知行按 1900「都由你来决定」授权拍板）**：**记入本 ADR 未决风险、暂缓重写 git 历史**，维持现行三层隐私防线 + CI 阻断。理由：重写 git 历史（filter-repo / BFG）需要 force push `main`、改写所有现有分支/tag 基底、同步所有本地 worktree 与 fork/克隆，操作风险大且**无法收回已经克隆出去的旧副本**。
> 4. **后续可选处置路径（需老板 1900 单独拍板，不在纯文档/常规开发授权内执行）**：
>    - **路径 A（可立即做、低风险）**：评估将 GitHub 仓库从 Public 改为 **Private**（减少陌生第三方新拉历史，但已克隆副本仍在外；且需确认仓库改私有对 GitHub Actions 额度、Pages/部署配置、`GARDEN_VAULT_TOKEN` 授权范围的影响）；
>    - **路径 B（彻底清理公开历史对象）**：在维护窗口用 `git filter-repo` 重写历史剔除含非公开正文的文件/字段 → 非强推规则豁免后的协调强推 → 通知 GitHub 清理 dangling 缓存引用（旧 commit URL 在 GC/联系 support 前仍可能通过直接 SHA 访问）→ 全部本地 worktree 与协作者重新克隆；
>    - **无论选哪条路径**，都要先假设那 242 条正文已被存档副本看到，涉及敏感个人信息的内容以源头撤回/知悉范围评估为准。

## 参考与证据（References）

- 代码：`src/lib/privacy.ts`、`scripts/lib/sources/memos.mjs`、`scripts/lib/sources/photos.mjs`、`src/api/stores/photos.ts`、`scripts/lib/blog-integrity.mjs`、`scripts/check-public-data.mjs`、`scripts/check-no-modu-db.mjs`、`src/config/garden.ts`、`scripts/check-garden.mjs`
- 历史核验证据（只读归档）：`docs/archive/2026-11-data-pilot/2026-11-26-privacy-evidence.md`
- 数据手册隐私章节：`docs/operations/data-ingestion.md` §9
