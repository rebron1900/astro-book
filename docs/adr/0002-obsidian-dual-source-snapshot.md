# ADR-0002：博客双源切换采用构建前只读 Vault 快照（方案 A）

- **状态**：Accepted（2026-12-27 追溯成文，原决策自 2026-11 博客迁移一期 `feat/obsidian-blog-migration` 起实施，12 月已上线）
- **授权边界**：不改线上 Ghost / Obsidian Vault 服务本身，不在 VPS 上跑内容同步守护进程

## 背景（Context）

作者写作工具迁到 Obsidian（Vault 目录 `55-Blog/`），同时站点历史上有大量 Ghost 文章、标签与独立页，需要支持平滑切流与随时回退。站点是纯静态构建（GitHub Actions 构建后 rsync 到 VPS Nginx），希望：

- 不把私有 Obsidian Vault 整体公开，也不让 CI 产物夹带私有笔记；
- 切源只影响「构建时读哪份内容」，回退只需改仓库变量重新构建；
- 短代码（相册、卡片引用、画廊等）不能在 RSS / 搜索 / 外部发嘟里露出未渲染的代码围栏；
- 引用私密照片或不存在的卡片时必须阻断发布（fail-closed），不能静默输出空块或泄露信息。

## 决策（Decision）

采用**方案 A：构建前只读 Vault 快照**，而不是运行时 CMS 代理或仓库内嵌内容子模块：

1. **环境变量开关**：`BLOG_SOURCE` 支持 `ghost`（默认，未设/空值回退 `ghost`）与 `obsidian`（非法值直接抛错）。`src/api/stores/ghost-store.ts` 作为双源入口分别读 `src/data/ghost.json` 或 `src/data/blog-obsidian.json`（缺失时抛错，不静默回退）。
2. **只读 Vault 快照编译**：CI 用只读 fine-grained PAT（`GARDEN_VAULT_TOKEN`）浅克隆私有 Vault 到临时目录，运行 `scripts/sync-blog.mjs` 生成 gitignored 的 `src/data/blog-obsidian.json`（报告写 gitignored 目录），克隆原仓库与认证脚本用 `trap` 在退出时删除。**`blog-obsidian.json` 不入库**。
3. **站点配置与内容源解耦**：`src/config/site.ts` 与 `src/config/authors.ts` 静态导出站点配置与作者，组件不再强依赖 `ghost.json.settings/authors`。
4. **短代码编译为白名单 `<blog-*>` 标签**：`markdown.mjs` 把 `gallery/photos/card/bookmark/embed/video` 六类围栏短代码编译成 `<blog-gallery>`、`<blog-photos>`、`<blog-card>`、`<blog-bookmark>`、`<blog-embed>`、`<blog-video>`，由 `ContentMarkup.astro` 映射到专门 Astro 组件。参数在编译期严格校验（如 `limit` 1..500 整数、`caption` ≤500 字、`card.kind` 限 8 类枚举）。
5. **构建前 fail-closed 完整性校验**：`validateBlogIntegrity` 在写快照前检查所有 `photos` `ids` 必须是 `photos.json` 里 `visibility === 'public'` 的照片、`card(kind,id)` 必须在公开卡片索引中存在；失败则**不写产物、exit 1**。
6. **下游统一降级**：`src/lib/blog/degrade.ts` 把 `<blog-*>` 块转换为友好 HTML 或纯文本供 RSS、搜索数据与发嘟摘要使用，绝不泄露原始 fenced 短代码或裸自定义标签。
7. **卡片选择器索引公开给 OB 插件**：`build-cards-index.mjs` 除生成内部 `cache/cards-index.json` 外，还写出 `public/cards-picker-index.json` 随站部署到 `/cards-picker-index.json`（带 `source` 与 `generatedAt` 字段），供本地 Obsidian 插件拉取候选卡片并在作者写作时回填 `id`。
8. **共享 wikilink 与防幽灵反链**：`scripts/lib/wikilink.mjs` 供博客与花园同步共用，解析不到的链接降级为纯文本、绝不输出未发布路径；跨区反链（花园反链里的博客入链）只在 `isObsidianBlogSource()` 为真时纳入博客快照，避免 `ghost` 模式读到本地残留快照。
9. **CI 切换口径**：CI 构建源取 `vars.BLOG_SOURCE || 'ghost'`；手动 `workflow_dispatch` 的 `sources` 包含 `blog` 时本次强制 `obsidian` 并强制构建（`force_build=1`）。`blog-sync` 缓存与 `garden-sync` 一样按 Vault SHA + 脚本/配置哈希精确缓存（无 `restore-keys`）。

## 备选方案（Alternatives Considered）

- **方案 B：线上运行时实时请求 Obsidian/GitHub/Vault API 或自建 Headless CMS 适配服务**：需要给静态站加代理层或在浏览器暴露内容接口，增加 VPS/Worker 运维面、缓存失效复杂度与私有库泄露风险；且回退切源不再是「改一次构建变量」。放弃。
- **把 Vault 作为 git submodule 提交进公开仓库**：私有 Vault 历史会完整暴露进公开 git 历史，绝对不可接受。放弃。
- **把短代码直接渲染成普通 HTML 写死在 Markdown 字符串里**：失去 Astro 组件的交互（相册筛选联动、灯箱、卡片实时元数据映射）与类型化数据访问。放弃。

## 后果与边界（Consequences）

- **正面**：切源不动线上 Vault/Ghost 服务；快照不入 git 减少仓库膨胀和隐私面；短代码编译期校验让作者写作错误在 CI 阶段就暴露；OB 插件可直接读线上公开索引。
- **代价与注意点（运维必须知情）**：
  1. **`sources=blog` 直接发布线上主站**：CI 的 `Deploy to VPS` 不排除 `blog_requested`，手动 `sources=blog` 会以 `obsidian` 源构建并 `rsync --delete` 覆盖线上，并非隔离预览。另外 sync-hub 正常推送 `55-Blog/` 也会合并派发含 `blog` 的 dispatch，构建源同样被强制为 `obsidian`（这是 Obsidian 博客自动上线的设计路径，而普通 `push main` 代码提交仍按 `vars.BLOG_SOURCE`）。
  2. **源差异导致页面集合差异**：`obsidian` 源独立页只来自 `55-Blog/_pages/`；Ghost 独有的 `/albums/`（`pages` 里的「影集」页）与 `/all-the-styles/`（Ghost `posts` 里的文章，在 Obsidian 被草稿/未发布规则过滤）在 `obsidian` 构建中不存在，上线时会被 `rsync --delete` 从 VPS 删除并返回 404（这是切源预期结果而非部署 bug，详见 `docs/architecture/blog-dual-source.md` §8）。
  3. **索引体积**：卡片索引随内容增长（2026-12 快照 raw 约 6.56 MB / picker 约 2.41 MB），全量索引只用于构建期与 gzip 缓存，OB 插件读的是 picker 轻量版。
  4. **未决核实项（2026-12-27 快照）**：代码默认回退 `ghost`；2026-12-27 run #1369（13:23 CST）与 run #1370（约 13:55 CST 完成部署）实测线上产物均为 `obsidian`（`post=868`）；GitHub 变量 `vars.BLOG_SOURCE` 当前字面值待核实（不能排除两次均手动传了含 `blog` 的 `sources`）。若 `vars.BLOG_SOURCE` 未改为 `obsidian`，下一次普通 `push main` 会回落到 `ghost` 源覆盖线上。文档与 Runbook 在核实前统一保留此口径。

## 参考与证据（References）

- 代码：`src/lib/blog/source.ts`、`src/api/stores/ghost-store.ts`、`src/lib/blog/{degrade,block-tags,cards-index}.ts`、`scripts/sync-blog.mjs`、`scripts/lib/{blog-sync,blog-integrity,wikilink}.mjs`、`scripts/lib/blog/{frontmatter,markdown}.mjs`、`src/components/blog/*.astro`、`scripts/build-cards-index.mjs`、`.github/workflows/ci.yml`
- 现行文档：`docs/architecture/blog-dual-source.md`
- 归档迁移快照：`docs/archive/2026-11-migrations-research/2026-11-obsidian-blog-migration.md`
