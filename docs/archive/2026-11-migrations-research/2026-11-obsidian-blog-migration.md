> **【只读归档 · 不再维护】**
> - 归档日期：2026-12-27
> - 原路径：`docs/obsidian-blog-migration.md`
> - 现行替代文档：docs/architecture/blog-dual-source.md、docs/adr/0002-obsidian-dual-source-snapshot.md
> - 注意：本文仅作历史记录与证据留存，其中分支状态、文件路径、统计数据与待办均反映归档时点快照，请勿作为现行操作依据。

# Obsidian 博客迁移使用说明（一期 T3/T4/T5）

本仓库在 `feat/obsidian-blog-migration` 上支持双内容源切换与 Obsidian 短代码渲染。
**默认仍是 Ghost（`BLOG_SOURCE=ghost`），未推送、未合入 `main`、未改线上 Vault/服务。**

## 1. 一次性迁移（T3）

```bash
# 生成隔离产物 .blog-migration-out/55-Blog/ 与 reports/
node scripts/migrate-ghost-to-obsidian.mjs

# 附件转存完成后，用守航产出的映射表重跑（替换 17 个已转存的 cms.1900.live 附件）
# 兼容两种映射表写法：扁平 {old:new} 与守航的 {mapping:{old:new}}
node scripts/migrate-ghost-to-obsidian.mjs --attachment-map attachment-map.json
```

- 输出目录：`.blog-migration-out/55-Blog/YYYY/<中文标题>.md` 与 `_pages/<slug>.md`（gitignored）。
- 报告目录：`.blog-migration-out/reports/`
  - `conversion-reconciliation.md`：篇数/块数/重名/非法字符/空正文/长尾块/内部链接/附件对账
  - `redaction-report.md`：脱敏命中与零残留复扫（不打印令牌明文）
  - `attachments.json`：21 个 `cms.1900.live` 附件清单与待映射统计（17 已替换；`IE.zip`/`output.mp4` 源站 404、`juicy.mp3` 登录墙、`audio.min.js` 脚本示例 4 项如实待定）
  - `manifest.json`：产物清单与统计
- `<audio src>` 按可读 HTML 长尾保留（不再被静默丢成空串），`src` 同样走附件映射；正文里当文本提到的 `<audio>` 还原成 `&lt;audio&gt;`，不会吞掉后面的文字。
- 规则：中文标题作文件名、`slug` 写 frontmatter 锁死 URL（全局唯一强校验，显式拒绝 `.`、`..` 与控制字符）；27 篇 `_` slug 原样保留；10 篇空正文保留；`all-the-styles` 为 `draft: true` 并保留 `+07:36` 时区；`#地点-*` → `places`、`#相册-*` → `albums`、`#page-fullwidth` → `fullwidth`，不污染公开 `tags`；`bibi` 旧脚本/样式已清理。

## 2. 双源切换（T4）

```bash
# 解析 Vault（默认 .blog-migration-out，支持 BLOG_VAULT_DIR 指向目录）
node scripts/sync-blog.mjs
# 或指定目录：
BLOG_VAULT_DIR=/path/to/vault node scripts/sync-blog.mjs

# Ghost 源构建（默认）
BLOG_SOURCE=ghost yarn build

# Obsidian 源构建（先生成 blog-obsidian.json，再构建）
node scripts/sync-blog.mjs
BLOG_SOURCE=obsidian node scripts/build-cards-index.mjs
BLOG_SOURCE=obsidian npx astro build
```

- `scripts/sync-blog.mjs`：读取 `55-Blog/YYYY/*.md` 与 `55-Blog/_pages/*.md`；处理 `draft`/`status`（草稿/私密跳过）、默认摘要截取、全局 `slug` 唯一强校验（含 `.`/`..`/控制字符拦截）；输出 `src/data/blog-obsidian.json`（gitignored），报告固定写 `.blog-migration-out/reports/blog-sync-report.json`（不往 Vault 里写）。
- 站点配置：`src/config/site.ts`（站点设置/导航/脚本）与 `src/config/authors.ts`（作者）已拆出，不再依赖 Ghost `settings`/`authors`；`now/links/douban/map` 等页面有 `src/config/site-pages.ts` 兜底，缺 Ghost page 不再 throw。
- `cards-index.json`（8 类：post/memo/neodb/strava/reading/media/health/music）：
  - `node scripts/build-cards-index.mjs` → `cache/cards-index.json` + `.json.gz`（构建期渲染用，含完整对象）
  - 同时导出 **`cache/cards-picker-index.json`** + `.json.gz`（二期 PC 插件用的轻量检索索引：kind/id/rid/title/snippet/date/thumb/url/tags/visibility，剥离 `strava.polyline`、`music.tracks`、完整 `neodb.item` 与长 brief）
  - reading 稳定 ID：`<date>:<hash(title\0author)>`；neodb 用 `item.uuid`；health 仅收有身体数据的天
  - 实测：完整索引 raw ≈ 5.7 MB / gzip ≈ 1.67 MB；picker 索引 raw ≈ 2.33 MB / gzip ≈ 677 KB
  - 体积记录：`.blog-migration-out/reports/cards-index-size.json`
- `/photos/` 评分快照缓存：
  - `node scripts/sync-photo-ratings.mjs`（`PHOTO_RATINGS_API_BASE` 可覆盖接口地址）
  - 成功原子写入 `src/data/photo-ratings.json`；失败保留旧缓存并退出 1（不清空）
  - 构建期评分筛选同时有快照兜底
- Garden：`src/config/garden.ts` 的 `include` 已移除 `55-Blog`，`garden-published.json` 已删除 11 条 `/garden/55-blog/...` 条目，`exclude` 补齐 `99-Rsources/Archive/**` 大小写兜底。
- 老 `/albums/` 已下线：删除页面/`lib/albums.ts`/样式，`astro.config.mjs` 加 `/albums/` → `/photos/` redirect；真实 HTTP 301 由部署/运维在 CF/Nginx 配置。

## 3. 正文短代码语法（T5）

| 短代码 | 语法要点 | 渲染 |
| --- | --- | --- |
| 单图 | `![alt](url)`，图注下一行 `*caption*`，宽图行尾 `<!-- wide -->` | 文章轻灯箱 |
| `gallery` | ```` ```gallery ```` 每行 `src | alt` | 随文静态多图 |
| `photos` | ```` ```photos ```` 支持 `search` `album` `year` `camera` `lens` `focal` `rating` `tags` `tagMode` `sort` `limit`；或用 `ids: [id1, id2]` 静态锁定 | 沉浸灯箱 +「查看全部」带条件跳 `/photos/` |
| `card` | `kind: post\|memo\|neodb\|strava\|reading\|media\|health\|music`、`id: ...`、可选 `fallback: ...` | 复用时间线原卡片，外包 `[data-embed-card]` |
| `bookmark` | `url/title/description/author/publisher/icon/thumbnail` 静态字段 | 静态书签卡（构建零网络） |
| `embed` | `src: ...`，`title: ...` | 16:9 iframe |
| `video` | `src: ...`，可选 `poster/width/height` | 原生 video |
| callout | `> [!info] 标题`、`> [!faq]- 标题` | `.callout` 提示块 |

- **构建期 fail-closed**：`photos ids` 引用非公开/不存在照片、`card` 引用不存在/非公开条目时，`sync-blog` 校验失败不写产物，渲染组件也会抛错阻断构建。
- **下游降级**：`rss.xml.ts`、`search-data.json.ts` 与 `scripts/publish-fedi.mjs` 摘要会把短代码降级为友好 HTML/纯文本，不漏出 fenced 语法。
- **灯箱隔离**：`zoom.ts` 排除 `[data-embed-card]` 与 `[data-blog-photos]` 内图片；`PhotosBlock` 走独立沉浸灯箱。
- **R2 修复**：`RemotePicture.astro` 与 `scripts/lib/sources/imagemeta.mjs` 同时覆盖 **`s3.996288.xyz`** 与 **`photos.996288.xyz`**（相册桶公网域名，旧附件转存在这里），两者 `.gif` 都跳过 `/cdn-cgi/image/`、图片尺寸走 Range 头字节解析。
- **URL 协议白名单**：`embed`/`bookmark`/`video` 只放行 `http(s):` 与站内相对路径，`javascript:`/`data:` 等一律不渲染（`src/lib/blog/safe-url.ts`）。
- **属性顺序不再是契约**：`<blog-card>/<blog-photos>/…` 统一走 `block-tags` 按属性名解析；重排属性、缺 `data-fallback` 都不会绕过隐私校验、漏算 cacheKey 或丢降级文案。
- **互动键不变**：PV/Artalk 评论键 `/<slug>/`（尾斜杠）、点赞 rid `post:<slug>`、联邦映射裸 slug。

## 4. 自测与报告复跑

```bash
# 单测（含新增迁移/双源/短代码/降级/缓存/评分/隐私测试）
npx vitest run

# 类型检查
npx astro check

# 双源构建对拍
BLOG_SOURCE=ghost node scripts/build-cards-index.mjs && npx astro build
cp -r dist /tmp/dist-ghost-baseline
rm -rf dist node_modules/.astro/dist node_modules/.astro/incremental-build.json
BLOG_SOURCE=obsidian node scripts/sync-blog.mjs
BLOG_SOURCE=obsidian node scripts/build-cards-index.mjs && npx astro build
node scripts/compare-blog-sources.mjs --ghost-dist /tmp/dist-ghost-baseline --obsidian-dist dist

# 隐私与泄露闸门
node scripts/check-public-data.mjs
node scripts/check-no-modu-db.mjs

# 本地等价全量检查（类型 + 单测 + cards-index + 两道闸门）
node scripts/ci-local.mjs --fast
```

## 5. CI 接入（方案 A：构建前从只读 Vault 生成快照）

- `ci.yml` 复用既有的 `GARDEN_VAULT_TOKEN` 只读克隆（与花园同一份 Vault HEAD），在 `trap` 清理 `.garden/vault` **之前**跑 `BLOG_VAULT_DIR=.garden/vault node scripts/sync-blog.mjs`。
- 只缓存脱敏产物 `src/data/blog-obsidian.json` 与 `.blog-migration-out/reports/blog-sync-report.json`（key 带 Vault HEAD + 同步脚本哈希）；**不缓存 `.garden/vault`**，也不打印令牌/笔记标题。
- `workflow_dispatch.inputs.sources` 新增 `blog`：`sources=blog` 只验证博客链路（强制重建、不拉外部数据），也可 `blog,garden` 组合。
- **默认仍 `BLOG_SOURCE=ghost`**：切流前把仓库变量 `vars.BLOG_SOURCE` 设为 `obsidian` 即整体切换；未设置时 `main` 构建完全不受影响。
- 发嘟脚本 `scripts/publish-fedi.mjs` 同步支持 `BLOG_SOURCE` / `--source` 双源，切流后新文照常发嘟（裸 slug 与 `published_at` 语义不变）。
- 依赖：`astro-sync-hub` 需拆出 `blog` 分支并补 `34-Bases/Books/` 监听前缀（由部署运维执行）。

对拍报告：`.blog-migration-out/reports/dual-source-parity.md`。
发嘟/上线前注意：真正发布、合并 `main`、推 `origin`、同步线上 Vault 与配置 CF/Nginx 301 需由主负责人确认并交部署运维执行。
