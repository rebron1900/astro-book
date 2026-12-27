# 数字花园（`/garden/`）：发布架构、安全闸门与部署运维

数字花园把私有 Obsidian Vault（`rebron1900/Obsidian`）中**明确允许公开**的一部分笔记发布到 `/garden/`。核心设计是「默认拒绝 + 白名单目录 + 人工发布清单 + CI 双重校验」，任何一步失败都不部署，线上保留上一版。

- 配置真源：`src/config/garden.ts` 与 `src/config/garden-published.json`
- 同步与校验脚本：`scripts/sync-garden.mjs`（`yarn sync:garden`）、`scripts/check-garden.mjs`（`yarn check:garden`）
- 相关架构：[`overview.md`](overview.md)、[`blog-dual-source.md`](blog-dual-source.md)（共享 wikilink 解析与跨区反链）

---

## 1. 双重公开闸门（防私有笔记外泄的核心）

### 第一闸：同步白名单与黑名单（`src/config/garden.ts`）

当前关键配置（改动等于扩大/收缩公开面，必须在 PR 里显式 review）：

| 配置项 | 当前值 / 含义 |
| --- | --- |
| `publishMode` | **`'include'`**（默认全拦，只有 `include` 列出的目录/文件才是候选；根目录 `index.md` 是花园首页本体，白名单模式下始终保留） |
| `include` | **`['22-Knowledge', '34-Bases/Books']`**（目录及全部子目录；也支持 glob）。**列表在 include 模式下若为空会直接拒绝同步**，避免「以为只发两个目录结果全站都发了」 |
| `exclude`（安全底线） | `private/**`、`templates/**`、`Templates/**`、`.obsidian/**`、`.trash/**`、`11-Diary/**`、`44-Work/**`、`**/看板*.md`、`**/看板*.canvas`、`99-Rsources/archive/**`（含大写 Archive）、`**/*strava*.md`、`Strava/**`、`00-inBox/**`、`33-Canvas/**`、`66-Project/**`、`Excalidraw/**` |
| `excludeExtra` | `99-Rsources/Templates/**`、`99-Rsources/Assets/**`、`**/*.canvas`、`**/_draft/**`、`**/_private/**`（**即使在 `include` 白名单目录内也仍然生效，绝不会被白名单带回来**） |
| `skipDraft` / `requirePublish` | `skipDraft: true`（frontmatter `draft: true` 一律不发布）；`requirePublish: false`（暂不启用「必须显式 `publish: true`」的更严口径） |
| `lowercasePaths` | `true`（沿用旧站 URL 全小写约定；内部用 `slugifyFilePath` 逐段 slug 化，路径在 URL 层小写） |
| 附件限制 | `assetExts` 仅放行 `.png/.jpg/.jpeg/.gif/.webp/.svg/.pdf/.mp4/.mp3/.zip`；单附件 `maxAssetBytes` **≤ 20 MB**；附件镜像到 `public/garden/`（gitignored，会进 `dist/`） |
| 链接健康阈值 | `maxBrokenMissing: 40`（目标在 Vault 根本不存在——真坏链，防解析 bug）、`maxBrokenUnpublished: 80`（目标存在但未发布——撤稿/改名属预期，单独设阈值不混算） |
| `commentMinChars` | `120`（正文短于 120 字不挂评论区） |

`dynamicPublished`（仅针对机器自动同步的 `/garden/34-bases/books/` 书目笔记与伴随聚合/标签页）：

- 允许动态新增的笔记前缀 `notePrefixes: ['/garden/34-bases/books/']`，聚合页 `folders: ['/garden/34-bases/', '/garden/34-bases/books/']`，标签页 `tags: ['/garden/tags/book/']`；
- **只放宽「清单外新增」**：人工目录（`22-Knowledge` 等）仍严格走 `publishedManifest` fail-closed；已写入 `garden-published.json` 的旧路径若消失仍一律阻断；所有动态放行路径仍须过小写、非空、禁 `.`/`..`/空段、禁 `[\s?#&%\\]` 等边界校验（`src/lib/garden/core.ts` 的 `isAllowedDynamicNote` 等）。
- 原因：远端 Obsidian.git 书目同步数量未完全稳定时，避免书目增减误报「清单中路径消失」；稳定后可迁回静态清单开启防消失告警。

### 第二闸：人工发布清单 `src/config/garden-published.json` 与 `check-garden.mjs`

- `src/config/garden-published.json` 是**人工审查后提交**的已发布 URL/路径清单（配置键 `publishedManifest`）。
- 同步/校验在 CI 的行为：
  - CI 跑 `yarn sync:garden` 时**严禁带 `--write-published`**（不能由机器顺手把新增私有笔记写进人工清单）；
  - `yarn check:garden` 拒绝：内容为空、清单外的新增人工路径、清单中存在但本次同步消失的旧路径（动态白名单范围除外），以及不合规的路径边界；
  - 页面数据与构建产物只从 `.garden/` 与 `public/garden/` 生成（`.garden/link-map.json` 只含已发布笔记的公开键表），页面端不再直接读私有 Vault。

需要新增或撤回花园笔记时：先在本地跑 `yarn sync:garden` 核对同步摘要篇数与公开范围，处理旧 URL（注意全小写与 404），人工把要发布的路径补进 `src/config/garden-published.json`（或确认撤稿后的清单清理），审查后提交。**不要把原始私有笔记正文或调试日志贴进公开 Actions 日志。**

## 2. 同步产物、目录与生命周期

| 路径 | 是否入库 | 说明 |
| --- | --- | --- |
| `.garden/vault/` | 否（gitignored） | 用 `GARDEN_VAULT_TOKEN` 浅克隆的原始私有 Vault **临时副本**；CI 同步步骤用 `trap` 在退出时（无论成败）删除临时 askpass 认证脚本、原始克隆仓库与拉取日志 |
| `.garden/content/` | 否（gitignored） | 白名单过滤、脱敏并转换后的公开笔记镜像 |
| `.garden/link-map.json` | 否（gitignored） | 公开笔记键映射表（`notes`、`tags` 等），供路由、wikilink 解析、反链、标签索引与图谱共用 |
| `.garden/manifest.json` | 否（gitignored） | 本次同步清单与元数据 |
| `public/garden/` | 否（gitignored） | 按 `assetExts` / `maxAssetBytes` 镜像的公开附件，随 `astro build` 原样复制到 `dist/garden/` |
| `src/config/garden-published.json` | **是（入库）** | 人工维护的发布清单 |

前端与 JSON 端点只读 `.garden/` 派生数据（如 `src/lib/garden/tags.ts` 文件头明确「只读 `.garden/`，不碰 vault」），路由在 `src/pages/garden/`（`index.astro`、`[...slug].astro`、`tags/`）以及 `src/pages/garden-graph.json.ts`、`garden-meta.json.ts`、`garden-search-data.json.ts`。

## 3. wikilink、跨区反链、标签与关系图谱

- **共享 wikilink 纯函数**（`scripts/lib/wikilink.mjs`）：花园同步与 Obsidian 博客同步共用同一套 `[[目标#锚点|别名]]` 解析、候选键归一（`normalizeWikiKey`）与保护区跳过规则（代码块、行内代码、`<pre>/<code>/<script>/<style>` 不替换）。未发布或解析不到的链接**不输出目标 URL**，降级为别名或末尾文本，绝不泄露未发布笔记路径。
- **跨区反链**：
  - `src/lib/garden/backlinks.ts` 汇总指向某篇花园笔记的入链；**博客→花园反链只在 `BLOG_SOURCE=obsidian` 时**从 `blog-obsidian.json` 计算（`isObsidianBlogSource()` 守卫），防止 `ghost` 模式下读到本地残留的旧快照产生幽灵反链（`src/lib/garden/meta.ts` 同规则）。
  - 文章页反链展示组件：`src/components/blog/Backlinks.astro`。
- **标签索引与 slug**：
  - 花园标签数据来自 `.garden/link-map.json`（同步阶段已合并大小写变体为 `key/display/variants`），`src/lib/garden/tags.ts` 再补一层 Quartz 层级累加（如 `privacy/email` 同时计入 `/garden/tags/privacy/`），保证层级父标签页可访问。路径 slug 统一走 `src/lib/garden/core.ts` 的 `slugifyFilePath`。
  - 仓库根的 `src/config/tag-slugs.json` 与 `src/config/tag-registry.json` 是**特殊/内部标签的稳定 slug 与可见性映射表**（如 `#album`→`hash-album`、`#page-fullwidth`→`hash-page-fullwidth`、`#地点-*`→`hash-di-dian-...`，`visibility: "internal"`），在 `sync-blog.mjs` 与 CI 花园/博客缓存哈希中引用；它们不是全量花园标签清单，不要手工把普通花园标签往里塞。
- **关系图谱**：
  - 图数据纯函数在 `src/lib/garden/graph.ts`（`buildGardenGraph`、`layoutGardenGraph` 构建期预排坐标、`subgraphAround` 局部图），`src/lib/garden/graph-index.ts`（`getGardenGraph()`）缓存构建结果。
  - 全站图谱 JSON 端点：`/garden-graph.json`（`src/pages/garden-graph.json.ts`）；全站图谱弹层组件 `src/components/garden/GardenGraphPanel.astro` 在**打开时才 fetch `/garden-graph.json`**，局部图数据随页面 JSON 内联。
  - 客户端画布渲染：`src/lib/client/garden/graph-view.ts`（行为参考 Quartz `graph.inline.ts` 并本地化扩展：半径 `2 + √degree`、初始 `alpha=0` 直接用构建期坐标不烧首屏帧、拖拽才加热 `alphaTarget(0.3)` 松手衰减、额外 `forceCollide` 防撞 + 弱回中 `forceX/Y(0.03)` 防漂移、缩放 `[0.25, 4]` 光标锚点、拖拽按画布像素夹紧、4px 阈值区分点击跳转与拖拽、`theme-changed` 重新取色、`prefers-reduced-motion` 关闭过渡插值）。
  - 花园左栏目录树交互：`src/lib/client/garden/menu.ts`（折叠状态持久化、滚动位置恢复与边缘渐隐）。

## 4. CI 构建与缓存的真实规则（修正旧版三处偏差）

工作流文件：`.github/workflows/ci.yml`。以下规则以 2026-12-27 `ci.yml` 实测为准：

1. **一次性 Secret 配置**：`GARDEN_VAULT_TOKEN` 是只授权私有仓库 `rebron1900/Obsidian` 的 fine-grained PAT（`Contents: Read-only`，`Metadata: Read-only`），保存在 GitHub Actions Secrets（**只进 Secret**，不能进代码、聊天或日志）。其余数据源 Secret 与 `CONFIG_FILE` 保持独立配置。
2. **临时 Vault 克隆与 `trap` 清理**：原始仓库只临时克隆到 `.garden/vault`；同步步骤退出时清理临时认证脚本（askpass）、原始仓库与拉取日志。原始私有 Vault **绝不进 Actions 缓存、不上传 artifact**。读笔记走 HTTPS 只读令牌；这不代表 VPS SSH 连接已加固（CI 的 VPS `StrictHostKeyChecking no` 现状见 `../operations/deployment-and-rollback.md`）。
3. **`garden-sync` 缓存（含 `public/garden`，精确 key，无 `restore-keys`）**：
   - `path` 共 **4 项**：`.garden/content`、`.garden/link-map.json`、`.garden/manifest.json`、**`public/garden`**。
   - key：`garden-sync-<runner.os>-<Vault HEAD SHA>-<hashFiles(...)>`，其中 `hashFiles` 覆盖 12 项同步相关文件（`sync-garden.mjs`、`check-garden.mjs`、`sync-blog.mjs`、`blog-sync.mjs`、`wikilink.mjs`、`blog-integrity.mjs`、`block-tags.mjs`、`cards-index.mjs`、`src/config/garden.ts`、`src/lib/garden/**`、`src/config/tag-slugs.json`、`src/config/tag-registry.json`）。
   - **无 `restore-keys`**（精确匹配，绝不用旧 Vault 的缓存顶替）。`public/garden` 不是「完全不缓存」，而是打包在这个 `garden-sync` 缓存的 4 个路径之一里。
4. **缓存命中时跳过什么、不跳过什么**：
   - 当 `garden_cache` 命中且非 `SYNC_FULL` 时，**跳过 `sync:garden`**（复用缓存里已脱敏的公开镜像），**不克隆 Vault 也能跑后续校验**。
   - 例外：若 `NEED_BLOG=1` 且 `blog_cache` 未命中，Fetch 步骤仍会克隆 Vault，但内部 `need_garden=0`——**只跑 `sync:blog`、不跑 `sync:garden`**。
   - **每次非跳过构建都跑 `yarn check:garden`**（构建前与构建后各检查一次，覆盖公开端点与站内链接）；隐私闸门 `check-public-data` 与 `check-no-modu-db` 也每次都跑。
5. **测试范围与构建方式（非 push 不跑全量 `test`）**：
   - `github.event_name == 'push'`：并行跑 **`yarn astro check` + 全量 `yarn test`**，**不做数据同步**。
   - `schedule` / `workflow_dispatch`：**只跑 `yarn test:data` 子集**，不单独跑全量 `vitest`。
   - `schedule` cron `'47 4 * * 0'` 是 **UTC 时间（北京时间每周日 12:47）**，命中该 cron 或手动 `full=true` 时 `SYNC_FULL=1`。
   - **手动 `workflow_dispatch` 传 `sources=blog`（或同时含 `garden,blog`）会直接构建并部署到线上主站**（`Deploy to VPS` 不排除 `blog_requested`），不是隔离预览环境。
6. **rsync 附件目录排除**：部署命令为
   `rsync -avzc --delete --chmod=D755,F644 --exclude='.prerender/' --exclude='/garden/99-Rsources/Assets/' dist/ <user>@<host>:/var/11ty-data`。
   - `/garden/99-Rsources/Assets/` 的语义是「**既不新传、也不删除**」：同步配置 `excludeExtra` 本来就不镜像该目录，而 rsync `--exclude` 进一步保护 VPS 上**历史遗留**的旧附件不被 `--delete` 清掉（实测目录 URL 返回 Nginx 403，无目录索引）。
   - 反过来说：**从源 Vault 删掉某张历史附件图片，不会删除 VPS 上这个排除目录里的旧文件**；要彻底撤下只能由有 VPS 权限的 1900 登 VPS 手工清理对应文件（其他 `dist/garden/` 下的普通产物则完全受 `--delete` 管辖）。

## 5. 发布前门禁与回滚

一次涉及花园规则或内容的变更要顺利上线，本地/CI 必须全过：

- `yarn sync:garden`（CI 不带 `--write-published`）与两次 `yarn check:garden`；
- `astro check`（push）/ 对应 `test` 或 `test:data`；
- `yarn build`（冷构建时先清 `node_modules/.astro/dist` 与 `incremental-build.json`）以及隐私/泄露闸门。

缺 `GARDEN_VAULT_TOKEN`、Vault 浅克隆失败、任何 `check:garden` 失败或隐私闸门失败都会**阻断部署，线上保留上一版**。

**回滚代码/配置**：按 `../operations/deployment-and-rollback.md` 的标准流程 `git revert`（merge commit 先核对父序号再定 `-m N`）后非强推 `main` 走 CI 重新部署。**注意回滚边界**：`revert` 不会清理 VPS 上 `/garden/99-Rsources/Assets/` 的旧附件，也不会撤回已发出的 Obsidian/Vault 改动本身（Vault 内容要改回 Vault 仓库并推送，让下一次同步镜像到新快照）。

## 6. 上线核验清单

- Actions 对应 run 成功，确认 `sync:garden` / `check:garden` / 隐私闸门与 `rsync` 均绿；
- 线上访问 `/garden/`（200）、抽查新增笔记 URL 与标签聚合页 `/garden/tags/<slug>/`、打开一篇笔记底部反链与图谱弹层（`/garden-graph.json` 200）；
- 抽查笔记内 wikilink 与跨区博客链接可达、图片附件正常加载（不在 `99-Rsources/Assets/` 的旧附件另核 VPS 状态）；
- 旧花园域名重定向与 Nginx 配置是 VPS 独立运维项，不随代码部署自动变更。
