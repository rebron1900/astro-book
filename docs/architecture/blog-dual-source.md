# 博客双源架构与 Obsidian 写作链路

本站博客长文与独立页支持两个构建期内容源：`ghost`（Ghost Content API 同步快照 `src/data/ghost.json`）与 `obsidian`（私有 Obsidian Vault `55-Blog/` 编译快照 `src/data/blog-obsidian.json`）。切换发生在**构建前/构建期**，不改变线上 CMS 服务，也不运行 Astro 服务端。

- 架构决策：[`../adr/0002-obsidian-dual-source-snapshot.md`](../adr/0002-obsidian-dual-source-snapshot.md)
- 历史一次性迁移报告（含 2026-11 迁移统计快照）：[`../archive/2026-11-migrations-research/2026-11-obsidian-blog-migration.md`](../archive/2026-11-migrations-research/2026-11-obsidian-blog-migration.md)

---

## 1. `BLOG_SOURCE` 取值与当前线上口径（务必先读）

### 代码行为（`src/lib/blog/source.ts`）

`resolveBlogSource(env)` 把 `BLOG_SOURCE` 去首尾空白、转小写：

- 空串 / 未设置 / `'ghost'` → `'ghost'`；
- `'obsidian'` → `'obsidian'`；
- 其它任何值 → **直接 `throw new Error`**（非法值不静默回退，防误配悄悄切源）。

消费方在 `src/api/stores/ghost-store.ts`（`export const blogSource = resolveBlogSource()`）：
- `ghost`：读 `src/data/ghost.json`；
- `obsidian`：读 `src/data/blog-obsidian.json`；**若文件不存在则抛错**并提示先运行 `node scripts/sync-blog.mjs`（fail-closed，不会静默退回 Ghost）。

### CI 行为（`.github/workflows/ci.yml`）

- 默认构建源：`vars.BLOG_SOURCE || 'ghost'`。
- 手动 `workflow_dispatch` 的 `sources` 参数只要包含 **`blog`**：设置 `blog_requested=1`、强制本次 `BLOG_SOURCE=obsidian` 并强制构建（`force_build=1`）。
- **`sources=blog` 不是隔离预览**：CI 的 `Deploy to VPS` 与 `Publish Fediverse` 条件只看 `github.ref == 'refs/heads/main' && env.skip_build != '1'`，**不排除 `blog` 请求**。因此手动 dispatch `sources=blog` 会直接以 `obsidian` 源构建并 **`rsync --delete` 发布到线上主站**。

> **统一现状口径（2026-12-27 核对）**：
> **代码默认回退 `ghost`；2026-12-27 run #1369（13:23 CST）与后续 run #1370（约 13:55 CST 完成部署，`generatedAt` 为 `2026-12-27T05:54:31.046Z`）实测线上产物均为 `obsidian`（`/cards-picker-index.json` 返回 `"source":"obsidian"`、`post=868`）；GitHub 变量 `vars.BLOG_SOURCE` 当前字面值待核实，手动传 `sources=blog` 会直接部署 `obsidian` 到线上主站。**
>
> 运维风险：若线上 `obsidian` 只是这两次 dispatch 手动传了含 `blog` 的 `sources`（#1370 的 `sources` 入参未在公开列表页展示）而仓库 `vars.BLOG_SOURCE` 仍为 `ghost`（或未设），那么**下一次普通 push 或不带 `blog` 的 sync-hub 自动派发都会按 `vars.BLOG_SOURCE || 'ghost'` 回落成 Ghost 源并覆盖线上**。确认方法：查 GitHub Settings → Variables 的 `BLOG_SOURCE`，或看 CI 构建日志中「本次构建内容源」一行。

## 2. 从 Vault 快照到页面：流水线

```
Obsidian 私有仓库 rebron1900/Obsidian（分支 main）
  └─ 55-Blog/            博客文章与短代码（_pages/ 为独立页）
  └─ 22-Knowledge/ 等    数字花园（跨区 wikilink 目标）
        │
        │ CI：GARDEN_VAULT_TOKEN 只读 HTTPS 浅克隆到临时目录（trap 清理 .garden/vault 等）
        ▼
node scripts/sync-blog.mjs [--vault DIR | BLOG_VAULT_DIR] [--out FILE] [--include-drafts]
        │  · 默认 --vault 回退 .blog-migration-out（本地手跑需显式指定 Vault）
        │  · 默认 --out src/data/blog-obsidian.json（已被 .gitignore，不入库）
        │  · 报告写 .blog-migration-out/reports/blog-sync-report.json（BLOG_REPORT_DIR 可改，均 gitignored）
        ▼
scripts/lib/blog-sync.mjs :: buildBlogSnapshot
  · frontmatter.mjs：解析 frontmatter（slug 必填且唯一，冲突/缺失直接抛错 exit 1）
    - 默认跳过草稿/未发布项（draft:true、status: draft|private 等）；--include-drafts 仅本地调试用，CI 不传
    - 读取 src/config/tag-slugs.json 与 src/config/tag-registry.json（标签 slug 稳定映射与 internal 可见性表）
    - 读取 .garden/link-map.json（已发布花园公开键表，未同步花园时降级为空）解析跨区 wikilink
  · markdown.mjs：Markdown + 短代码 → 带 <blog-*> 白名单标签的 HTML
        ▼
validateBlogIntegrity(snapshot)  ← 构建前 fail-closed 引用与隐私校验（见 §4），不过则不写快照、exit 1
        ▼
src/data/blog-obsidian.json ──► ghost-store.ts (BLOG_SOURCE=obsidian) ──► Astro 路由渲染
```

CI 中 `blog-sync` 快照缓存（`src/data/blog-obsidian.json` 与报告）按 `Vault HEAD SHA + 同步脚本/配置 hashFiles` 精确 key 缓存（无 `restore-keys`）；`garden` 与 `blog` 同时需要 Vault 克隆时，即使 `garden` 缓存命中、`blog` 缓存未命中，Fetch 步骤也会克隆 Vault 但只跑 `sync:blog`（`need_garden=0`）。

## 3. 站点配置与作者解耦

- `src/config/site.ts`：站点标题、描述、导航等配置从静态 TS 配置导出，组件不再直接读 `ghost.json` 的 `settings`。
- `src/config/authors.ts`：`authorList` / `primaryAuthor` / `authors` 静态导出作者资料，博客切到 `obsidian` 源或本地无 Ghost 数据时仍可正常构建。
- 内容读取统一走 `src/api/stores/ghost-store.ts`（历史命名保留，实际已是双源 store），包括 `postsAll`、`tags` 等。

## 4. 构建期 fail-closed 校验（`scripts/lib/blog-integrity.mjs`）

`sync-blog.mjs` 在写 `blog-obsidian.json` **之前**调用 `validateBlogIntegrity(snapshot)`：

1. **`photos` 短代码引用校验**：`ids` 锁定的每一张照片 id 必须存在于本地 `src/data/photos.json` 且 `visibility === 'public'`。引用不存在的 id 或非公开照片 → 报错并拒绝写快照（即使本地残留了含私密项的旧快照也不放过）。相册/GPS 维度查询参数本身只会在前端匹配公开相册池，但若整份 `photos.json` 都缺失且有照片引用，也会报错。
2. **`card` 短代码引用校验**：`<blog-card kind id>` 的 `(kind, id)` 必须能在公开卡片索引中找到。索引由 `buildCardsIndex` 基于当前博客快照 + 本地 `memos.json`/`neodb.json` 等公开数据构建，**8 类 kind 只收公开条目**。找不到卡片即 fail-closed 报错（`getCard` 返回 `null`）。

卡片索引与 OB 插件公开端点：

- `scripts/build-cards-index.mjs`（`yarn build:cards`，且在 `yarn build` 链与 `ci-local.mjs` 第 3 步中执行）输出：
  - `cache/cards-index.json`（+ `.gz`）：构建期内部完整索引；
  - `cache/cards-picker-index.json`（+ `.gz`）：轻量选择器索引；
  - **`public/cards-picker-index.json`**：每次构建写入并随站公开部署到 **`/cards-picker-index.json`**，供本地 Obsidian 插件远程拉取选择卡片；它带 `source`（`ghost`/`obsidian`）与 `generatedAt` 字段，因此也是线上当前内容源的探针。

## 5. 短代码与 `<blog-*>` 组件映射

`scripts/lib/blog/markdown.mjs` 把 ```` ```<lang> ```` 围栏块（`SHORTCODE_LANGS`：`gallery`、`photos`、`card`、`bookmark`、`embed`、`video`）解析参数（支持 JSON、YAML 或按行 `key: value`）后编译成 HTML 标签，属性经 HTML 转义，正文再经 `marked` 渲染（短代码块用占位 token 保护不被 Markdown 段落包裹）。前端在 `src/components/blog/ContentMarkup.astro` 的 `Markup` 组件映射里注册为对应 Astro 组件：

| Obsidian 写法（fenced code） | 编译产物标签 | 渲染组件 | 参数与约束（源码实测） |
| --- | --- | --- | --- |
| ```` ```gallery ```` | `<blog-gallery data-images="...">` | `GalleryBlock.astro` | `images` 列表（或简写值），`alt` 等字段经 JSON 序列化进属性 |
| ```` ```photos ```` | `<blog-photos data-params="...">` | `PhotosBlock.astro` | 字符串筛选键：`search`、`album`、`year`、`camera`、`lens`、`focal`、`rating`、`sort`（仅 `newest`/`oldest`）；`tags` 数组、`tagMode`（`or`/`and`）、`ids`（锁定模式）；`limit` 必须是 **`1..500` 整数**；`caption` 折叠空白后 **≤500 字**。`ids` 锁定模式下也可叠加 `limit` 与 `caption` |
| ```` ```card ```` | `<blog-card kind="..." id="..." data-fallback="...">` | `CardBlock.astro` | `kind` 必须是 8 类之一：**`post` / `memo` / `neodb` / `strava` / `reading` / `media` / `health` / `music`**；`id` 必填；可选 `fallback` 文本 |
| ```` ```bookmark ```` | `<blog-bookmark data-fields="...">` | `BookmarkBlock.astro` | `url`、`title`、`description` 等字段打包 JSON |
| ```` ```embed ```` | `<blog-embed src="..." title="...">` | `EmbedBlock.astro` | `src`（**别名 `url` 也支持**）必填，`title` 可选；渲染前经 `sanitizeExternalUrl` 清洗 URL |
| ```` ```video ```` | `<blog-video src="..." ...>` | `VideoBlock.astro` | `src`（别名 `url`）必填，可选 `poster`、`width`、`height` |

Markdown 其他扩展规则：

- **Callout**：`> [!type]+ 标题` / `> [!type]- 标题` / `> [!type]` 编译为 `<div class="callout callout-...">` 或折叠 `<details class="callout ...">`（`+` 默认展开并加 `open`，`-` 默认收起）；类型别名表把 `abstract/tldr`→`note`、`hint`→`tip`、`done`→`success` 等归一到 8 类样式。
- **标题锚点**：`h1–h6` 自动生成与 Ghost 规则一致的 `id`（去 ASCII 标点、空白转 `-`、小写、UTF-8 百分号编码，重名追加 `-1`、`-2`）。
- **图片**：普通 `![alt](url)` 渲染标准图片（图注/宽图标记按既有正文样式处理）；R2 附件域名约定见 §7。

## 6. wikilink、跨区反链与下游降级

- **wikilink 共享纯函数**（`scripts/lib/wikilink.mjs`）：博客同步与花园同步共用同一套 `[[目标#锚点|别名]]` 解析（`normalizeWikiKey`：NFC、统一 `/`、去 `.md`、折叠空白、小写；候选键含完整路径、去扩展名、文件名、文件夹笔记目录）。
  - 保护区：围栏代码块、行内代码、HTML `<pre>/<code>/<script>/<style>` 内部**不做替换**。
  - 跨区链接：博客里的笔记链接若命中 `.garden/link-map.json`（已发布花园公开键表）则指向 `/garden/...`；解析不到的链接**绝不输出未发布路径**，降级为别名或目标最后一段文本。
- **跨区反链（Blog ↔ Garden）**：`src/lib/garden/backlinks.ts` 与 `src/lib/garden/meta.ts` 计算花园笔记反链时，**仅当 `isObsidianBlogSource()`（即 `BLOG_SOURCE=obsidian`）为真**才读取 `blog-obsidian.json` 纳入博客→花园反链；`ghost` 源下即使本地残留旧的 `blog-obsidian.json` 也忽略，避免「幽灵反链」。文章页底部反链组件为 `src/components/blog/Backlinks.astro`（及花园视图对应组件）。
- **下游降级（`src/lib/blog/degrade.ts`）**：RSS（`src/pages/rss.xml.ts`）、`search-data.json`、发嘟摘要等不走完整 Astro 组件渲染的通道，统一通过降级函数把 `<blog-gallery>`、`<blog-photos>`、`<blog-card>`、`<blog-bookmark>`、`<blog-embed>`、`<blog-video>` 替换为友好 HTML 或纯文本（如相册图列表/链接、卡片标题链接、书签链接等），**绝不把原始 ```` ```gallery ```` 围栏语法或裸 `<blog-*>` 标签漏到订阅源与外部时间线**。

## 7. 图片附件与外部资源

- 博客正文/短代码里的图片多为外链图床（R2 `https://s3.996288.xyz/`、`https://photos.996288.xyz/`、CDN 等）。例如 `gallery-layout.ts` 会把 GTS `https://social.1900.live/fileserver/` 前缀映射到 `https://s3.996288.xyz/` 并去掉缩略图后缀 `!xxxw` 取原图。
- 构建期图片尺寸由 `image-meta.json`（`imagemeta` 源采集）预置给 `RemotePicture` 等组件，避免 CLS。
- **写博客或加新图床域名前注意**：相册嵌入短代码、外链图片域名白名单、图片元数据抓取（`imagemeta.mjs`）以及可能的远端图片组件域名列表需要同步确认，不要默认所有外链图床都已被图片代理/尺寸索引覆盖。

## 8. 内容源差异与旧 URL（避免误判为回归）

`astro.config.mjs` 的 `redirects` 当前只有 3 条：`/strava/`、`/exercise/`、`/exercise/footprint/` → `/activity/`（静态 meta refresh）。**没有** `/albums/` → `/photos/` 的重定向，仓库里也没有 `_redirects` 或 `.htaccess`。

不同源构建出的页面集合不同，加上 CI `rsync --delete` 会删除 VPS 上本次 `dist/` 没有的文件：

| URL | `ghost` 源 | `obsidian` 源 | 原因 |
| --- | --- | --- | --- |
| `/albums/` | **有**（Ghost `pages` 中 slug=`albums` 的「影集」页由 `[slug].astro` 生成；`src/pages/albums/` 并不存在） | **无**（Obsidian 页面只来自 `55-Blog/_pages/`，当前快照无此页） | 线上切到 `obsidian` 源后（run #1369，2026-12-27 13:23）被 `rsync --delete` 删除，返回站点 404 页（Nginx `error_page 404 /404.html`） |
| `/all-the-styles/` | **有**（在 Ghost `posts` 里） | **无**（Obsidian 源对应笔记被草稿/未发布规则过滤或不在 `55-Blog/`） | 同上：切源后线上 404 是预期差异，不是部署丢失 |

因此：**切源/撤稿导致某 URL 线上 404 时，先看 `/cards-picker-index.json` 的 `source` 和该 URL 是否属于当前源数据**，不要第一反应去改路由或回滚代码。
