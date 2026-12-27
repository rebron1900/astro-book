# astro-book（1900 的数字花园与 Lifestream 静态站）

基于 **Astro 7.4.11** 的个人静态站点（生产域名 `https://www.1900.live`），聚合 Ghost / Obsidian 博客、GoToSocial（Memos）随记、intervals.icu 运动与足迹、modureader 阅读、Emby 影视、ListenBrainz 音乐、健康数据、NeoDB 书影音、数字花园笔记与相册。

- 包管理器：**Yarn 1.22.22**（`packageManager` 已锁定；不要用 npm / pnpm，避免 lockfile 分叉）。
- Node.js：**22**（GitHub Actions CI 使用 Node 22）。
- 渲染模式：纯静态预渲染（SSG）+ **Astro ClientRouter**（View Transitions）+ 少量 Solid 交互岛 + 原生 ES 模块客户端脚本；**不使用 htmx**（已卸载）。
- 部署链路：GitHub Actions 构建 → SSH `rsync` 同步 `dist/` 到 VPS Nginx；外部数据由定时任务与 Callit `astro-sync-hub` 触发同步并自动提交。

## 快速开始

```bash
# 1. 安装依赖（与 CI 一致使用 frozen lockfile）
yarn install --frozen-lockfile

# 2. 准备 .env（已被 gitignore，严禁提交真实密钥）
#    按需填入 GHOST_* / INTERVALS_ICU_* / NEODB_TOKEN / MODU_WEBDAV_* / GOTOSOCIAL_* / MAP_KMZ_URL 等；
#    本地不跑数据同步、只用仓库已提交的 src/data/*.json 开发时，可以不填任何密钥。
touch .env

# 3. 本地开发（默认读取本地 JSON 快照，BLOG_SOURCE 默认 ghost）
yarn dev

# 4. 生产构建与预览
yarn build
yarn preview
```

> 所有可用环境变量名与存放位置见 `docs/operations/env-and-secrets.md`。`PUBLIC_*` 变量会打进公开前端产物，**严禁**把密钥写进 `PUBLIC_*`。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `yarn dev` / `yarn start` | 启动 Astro 开发服务器 |
| `yarn build` | 生产构建：动画图标 → `activity-records.json` → 卡片索引 `cards-picker-index.json` → `astro build` 到 `dist/` |
| `yarn preview` | 本地预览 `dist/` 构建产物 |
| `yarn astro check` | TypeScript / Astro 类型检查（须 0 error） |
| `yarn test` / `yarn test:data` | Vitest 全量测试 / CI 非 push 构建使用的数据子集测试 |
| `yarn sync:data` | 通过 registry + executor 同步 13 个外部数据源到 `src/data/*.json`（支持 `ghost,intervals` 逗号或空格分隔） |
| `yarn sync:garden` / `yarn check:garden` | 同步数字花园 Vault 白名单笔记 / 校验脱敏产物 |
| `yarn sync:blog` | 从 Obsidian Vault 快照生成 `src/data/blog-obsidian.json`（需 Vault 路径，见博客双源文档） |
| `yarn sync:ratings` | 手动拉取照片评分快照到 `src/data/photo-ratings.json`（CI 不自动跑） |
| `yarn build:cards` / `yarn build:icons` | 单独生成卡片选择器索引 / 构建动画图标 |
| `node scripts/ci-local.mjs` | 本地 CI 构建侧等价门禁（6 步；`--fast` 跳过 `astro build`；`--offline` 验证断网构建） |

辅助手动数据脚本：`scripts/sync-book-covers.mjs`（书籍封面）、`scripts/sync-book-descriptions.mjs`（NeoDB 简介）、`scripts/fetch-elevations.mjs`（足迹点海拔）、`scripts/build-activity-records.mjs`（运动派生统计）。哪些 CI 自动跑、哪些必须手动提交，见 `docs/operations/data-ingestion.md` §5。

## 提交前自检（Definition of Done 简版）

```bash
# 改了样式或客户端脚本分块时，先清增量缓存避免旧 CSS hash 引用：
rm -rf .astro node_modules/.astro dist

node scripts/ci-local.mjs
node scripts/check-docs.mjs     # 文档断链 / 归档横幅 / 疑似明文密钥检查
```

完整规则、样式四层划分与客户端脚本挂载约定见根目录 [`AGENTS.md`](AGENTS.md)。

## 目录速览

- `src/pages/` — 路由页面（`/activity/` 运动+足迹合并页、`/timeline/[kind]/` 7+1 频道、`/photos/` 相册与 `/photos/admin/` 后台、`/garden/` 数字花园、`/now/`、`/map/` 等）。
- `src/api/stores/` — 构建期读取 `src/data/*.json` 的细粒度 store（新代码直接 import 具体 store；`src/api/store.ts` 仅为兼容 barrel）。
- `src/components/` — Astro 组件与 Solid 岛（`shortcode/`、`blog/`、`photos/`、`islands/`、`layout/`、`ui/`）。
- `src/lib/` — 纯函数与数据层（不可访问 `window`/`document`）；`src/lib/client/` — 浏览器专用脚本。
- `src/styles/` — 四层样式体系（`book.scss` 全局 + `pages/` 页面级 + `blocks/` 共享块 + 组件 `<style>`）。
- `src/data/*.json` — 构建期数据快照（除 `book-meta.json`、`book-title-overrides.json` 人工维护外均由同步脚本生成，不要手改）。
- `scripts/` — 数据同步（registry + contracts + executor）、构建辅助、CI 门禁与隐私/泄露检查。
- `tests/` — Vitest 单元测试。

## 文档入口

- **文档总索引与维护规范**：[`docs/README.md`](docs/README.md)
- **开发与协作强约束（AI Agent 必读）**：[`AGENTS.md`](AGENTS.md)
- **架构总览**：[`docs/architecture/overview.md`](docs/architecture/overview.md)
- **架构决策记录（ADR）**：[`docs/adr/README.md`](docs/adr/README.md)
- **数据接入手册**：[`docs/operations/data-ingestion.md`](docs/operations/data-ingestion.md)
- **部署、回滚、外部触发与排障 Runbook**：[部署与回滚](docs/operations/deployment-and-rollback.md)、[外部触发](docs/operations/external-sync-and-triggers.md)、[环境变量](docs/operations/env-and-secrets.md)、[排障速查](docs/operations/troubleshooting.md)

## 许可

站点原创代码沿用仓库既有许可约定；`src/lib/vendor/photo-canvas/` 为 MIT 许可的上游引擎内聚副本（见各自目录 `LICENSE` 与 README 差异表）。
