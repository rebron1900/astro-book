# Obsidian 博客迁移使用说明（一期 T3/T4/T5）

本仓库在 `feat/obsidian-blog-migration` 上支持双内容源切换与 Obsidian 短代码渲染。
**默认仍是 Ghost（`BLOG_SOURCE=ghost`），未推送、未合入 `main`、未改线上 Vault/服务。**

## 1. 一次性迁移（T3）

```bash
# 生成隔离产物 .blog-migration-out/55-Blog/ 与 reports/
node scripts/migrate-ghost-to-obsidian.mjs

# 附件转存完成后，用守航产出的映射表重跑（替换 20 个 cms.1900.live 附件）
node scripts/migrate-ghost-to-obsidian.mjs --attachment-map attachments-map.json
```

- 输出目录：`.blog-migration-out/55-Blog/YYYY/<中文标题>.md` 与 `_pages/<slug>.md`（gitignored）。
- 报告目录：`.blog-migration-out/reports/`
  - `conversion-reconciliation.md`：篇数/块数/重名/非法字符/空正文/长尾块/内部链接/附件对账
  - `redaction-report.md`：脱敏命中与零残留复扫（不打印令牌明文）
  - `attachments.json`：20 个 `cms.1900.live` 附件清单与待映射统计
  - `manifest.json`：产物清单与统计
- 规则：中文标题作文件名、`slug` 写 frontmatter 锁死 URL（全局唯一强校验）；27 篇 `_` slug 原样保留；10 篇空正文保留；`all-the-styles` 为 `draft: true` 并保留 `+07:36` 时区；`#地点-*` → `places`、`#相册-*` → `albums`、`#page-fullwidth` → `fullwidth`，不污染公开 `tags`；`bibi` 旧脚本/样式已清理。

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

- `scripts/sync-blog.mjs`：读取 `55-Blog/YYYY/*.md` 与 `55-Blog/_pages/*.md`；处理 `draft`/`status`（草稿/私密跳过）、默认摘要截取、全局 `slug` 唯一强校验；输出 `src/data/blog-obsidian.json`（gitignored）。
- 站点配置：`src/config/site.ts`（站点设置/导航/脚本）与 `src/config/authors.ts`（作者）已拆出，不再依赖 Ghost `settings`/`authors`；`now/links/douban/map` 等页面有 `src/config/site-pages.ts` 兜底，缺 Ghost page 不再 throw。
- `cards-index.json`（8 类：post/memo/neodb/strava/reading/media/health/music）：
  - `node scripts/build-cards-index.mjs` → `cache/cards-index.json` + `.json.gz`
  - reading 稳定 ID：`<date>:<hash(title\0author)>`；neodb 用 `item.uuid`；health 仅收有身体数据的天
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
- **R2 修复**：`RemotePicture.astro` 对 R2 `.gif` 跳过 `/cdn-cgi/image/`；`scripts/lib/sources/imagemeta.mjs` 同时扫描 `s3.996288.xyz` 图片（Range 头字节解析尺寸）。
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
```

对拍报告：`.blog-migration-out/reports/dual-source-parity.md`。
发嘟/上线前注意：真正发布、合并 `main`、推 `origin`、同步线上 Vault 与配置 CF/Nginx 301 需由主负责人确认并交部署运维执行。
