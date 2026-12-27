# 部署、CI 触发与回滚 Runbook

> 适用范围：`astro-book` 静态站构建、外部数据同步、VPS 发布与版本回滚。
> 事实基线：2026-12-27 13:28–13:52（北京时间，UTC+8）只读实测；`.github/workflows/ci.yml` 与 `package.json` 取自远端 `main`（`42d23f2`）。
> 红色警示说明：GitHub 会剥离行内 `style` 颜色，本文统一用 GitHub 原生红色警告块 `> [!CAUTION]` 表达「红字高危」。
>
> 相关文档：[外部同步与触发中枢](./external-sync-and-triggers.md)｜[环境变量与密钥](./env-and-secrets.md)｜[排障速查](./troubleshooting.md)｜[数据接入](../operations/data-ingestion.md)｜[博客双源架构](../architecture/blog-dual-source.md)｜[数字花园架构](../architecture/digital-garden.md)｜[架构总览](../architecture/overview.md)｜[ADR-0002](../adr/0002-obsidian-dual-source-snapshot.md)｜[AGENTS.md](../../AGENTS.md)

---

## 1. 部署拓扑与边界总图

```text
┌──────────────────────────── 触发源 ────────────────────────────┐
│ Obsidian Vault push (55-Blog/ · 22-Knowledge/ · 34-Bases/ ...)  │
│ Ghost post/page Webhook · Emby Webhook · photo-api 一键发布      │
│ 9 个轻探针源 (Cron 空闲轮探测) · 手动 workflow_dispatch · push  │
│ 定时 schedule: '47 4 * * 0'（UTC = 北京时间每周日 12:47）       │
└──────────────────────────────┬─────────────────────────────────┘
                               ▼
        Callit 平台（NAS 192.168.1.12，Docker/Arcane 项目 callit）
        Worker: astro-sync-hub（id a12565ad-37bc-467c-9ca6-82344a6db8b1）
        Cron: 388908311115730944（* * * * *）→ 防抖队列（Redis KV）
        满足防抖/到期后 POST workflow_dispatch（inputs.sources, full="false"）
        入口：https://less.190102.xyz:4433/api/astro-sync-hub/*
                               │
                               ▼
        GitHub Actions：rebron1900/astro-book `.github/workflows/ci.yml`
        Checkout → setup-node(yarn cache) → yarn install（无条件）
        → Sync data（仅 schedule / dispatch）→ Commit data [skip ci]
        → Decide skip_build → Resolve blog source（BLOG_SOURCE）
        → Vault 克隆/缓存（garden + blog 脱敏快照，trap 清理原始库）
        → check:garden → 测试（push: astro check+全量 vitest；非 push: test:data）
        → yarn build（含 build-activity-records 等）→ 隐私双闸门
        → 仅 github.ref == 'refs/heads/main' && skip_build != '1'：
             ① SSH rsync -avzc --delete → VPS 182.254.147.27:/var/11ty-data
             ② Publish Fediverse（continue-on-error: true）
                               │
                               ▼
        VPS 182.254.147.27（A 记录直连，未走 Cloudflare 代理）
        Nginx（实测 nginx/1.30.7）直接服务静态目录 /var/11ty-data
        - error_page 404 /404.html（返回 HTTP 404 + 约 109KB 自定义 404 页）
        - /photos-api/* 反代相册后端（契约路径；Nginx 配置原文未直接读取）
        ⚠ Nginx 配置不在 astro-book 仓库内，CI 不管理它：
          只能由 1900 在 VPS 本机修改，本机（机器人容器）无 VPS SSH 权限。
```

边界一句话：GitHub 仓库和 CI 管「代码 + `src/data/*.json` 快照 + 静态产物 `dist/`」；Obsidian Vault 管笔记真源；Callit `astro-sync-hub` 管「何时触发」；R2 管相册/花园对象存储（独立系统）；VPS Nginx 配置与 `/var/11ty-data` 本机目录只能由 1900 在 VPS 上直接核对。

---

## 2. 三条最高危红线（先看再点按钮）

> [!CAUTION]
> **1. `workflow_dispatch` 传 `sources=blog` 会把 Obsidian 源直接部署到线上主站，不是隔离验证。**
> CI 把 `blog` 翻译成 `BLOG_REQUESTED=1` 和 `FORCE_BUILD=1`（单独选 `blog` 时还会因没有任何外部数据源而令 `GARDEN_ONLY=1`、跳过数据同步）。随后 `Resolve blog source` 强制 `BLOG_SOURCE=obsidian`、`NEED_BLOG=1`；而 `Deploy to VPS` 与 `Publish new posts to Fediverse` 的判断条件只有 `github.ref == 'refs/heads/main' && env.skip_build != '1'`，**完全不排除 `BLOG_REQUESTED=1`**。`ci.yml` 注释里「手动 `sources=blog` 只验博客链路」的说法已过期，勿信注释。

> [!CAUTION]
> **2. 普通无数据变化的 dispatch 会被 `skip_build=1` 静默跳过构建与部署。**
> `Decide whether to build`（仅 `schedule` / `workflow_dispatch` 执行）在 `changed=0` 且 `GARDEN_ONLY!=1`、`FORCE_BUILD!=1`、`SYNC_FULL!=1` 时写入 `skip_build=1`，直接跳过缓存恢复之后的全部构建、测试、rsync 和发嘟。改了样式/代码想靠手动 dispatch 上线，结果「CI 绿但线上没变」，多半就是这个原因——代码变更请走 `push` 到 `main`，强制重建花园用 `sources=garden`，全量校正用 `full=true`。

> [!CAUTION]
> **3. 线上当前博客源是 `obsidian`，但 GitHub 变量 `vars.BLOG_SOURCE` 字面值未核实。**
> - 代码回退逻辑：`REPO_BLOG_SOURCE = ${{ vars.BLOG_SOURCE || 'ghost' }}`（变量为空时回落 `ghost`）。
> - 已实测事实：2026-12-27 13:23 CST 完成的 run **#1369**（run id `52062013864`，1900 于 13:20 CST 在 `4759e2d` 手动 `workflow_dispatch` 触发）上线后，`https://www.1900.live/cards-picker-index.json` 为 `"source":"obsidian"`、`"post":868`（2026-12-27 13:48 CST 复查仍为 `obsidian`、`generatedAt: 2026-12-27T05:23:12.926Z`、`post:868`）。
> - 风险：若 #1369 是靠 `sources=blog` 临时强切、而 `vars.BLOG_SOURCE` 并未改成 `obsidian`，下一次普通代码 `push`（或不含 `blog` 的 sync-hub dispatch）会按 `vars.BLOG_SOURCE || 'ghost'` 切回 **Ghost 源**并 `rsync --delete` 覆盖全站。
> - **口径（按文档整理拍板）：代码默认 `ghost`；run #1369 实测线上产物为 `obsidian`（`post=868`）；变量 `vars.BLOG_SOURCE` 当前字面值待核实。** 合入任何文档或代码 PR 到 `main` 前先确认该变量，或做好切源验收预案。

---

## 3. 触发方式 × 行为后果矩阵

`ci.yml` 顶层触发器：`push`（`main`、`release/garden-safe-20261115`）、`schedule`（`'47 4 * * 0'`）、`workflow_dispatch`（`full` bool 默认 `false`、`sources` string 默认 `''`）。

### 3.1 `sources` 归一化规则（仅 `workflow_dispatch`）

- 处理顺序：转小写 → 删除所有空白 → 按英文逗号切分 → 去重。
- 别名：`music` 自动改写为 `listenbrainz`。
- 特殊项（不是外部数据源）：
  - `garden` → `GARDEN_ONLY=1`、`FORCE_BUILD=1`（跳过普通 `skip_build` 判定，强制重建花园）。
  - `blog` → `BLOG_REQUESTED=1`、`FORCE_BUILD=1`（强制本次用 `obsidian` 博客源并构建）。
- 只选了 `garden` 和/或 `blog`（没有任何外部数据源，`weighted=0`）：令 `GARDEN_ONLY=1`；若同时含 `blog` 还会令 `BLOG_ONLY=1`。**`BLOG_ONLY` 写进 `$GITHUB_ENV` 后全流程无任何引用，是冗余死变量**（后续判断只用 `BLOG_REQUESTED`、`GARDEN_ONLY`、`FORCE_BUILD`）。
- 空 `sources`（`''`）表示**全量外部数据源同步**（`SYNC_SOURCES` 为空，走全量分支并跑 `sync-book-covers.mjs`），**不等于只构建**。
- 已知外部数据源白名单（13 个）：`ghost emby memos reading neodb intervals flux map health listenbrainz rank imagemeta photos`。未知项直接 `exit 1`（不打印任何密钥）。
- 手动同步目标含 `ghost` 或 `memos` 且未显式包含 `imagemeta` 时，CI 自动追加 `imagemeta`。

### 3.2 矩阵

「跳过条件」一栏只列决定因素：非 push 在 `changed=0 && GARDEN_ONLY!=1 && FORCE_BUILD!=1 && SYNC_FULL!=1` 时 `skip_build=1`。

| 触发方式 | 数据同步 | `SYNC_FULL` | 博客源 | 测试 | 是否构建/部署到 VPS | 是否发嘟（Fediverse） | 备注 |
|---|---|---|---|---|---|---|---|
| `push` 到 `main` | 否（跳过同步与数据提交） | 未设（按 0） | `vars.BLOG_SOURCE \|\| 'ghost'`（不受 `push` 影响） | **`astro check` + 全量 `vitest`（`yarn test`）并行** | **总是构建并部署**（`push` 不跑 `Decide whether to build`，不会 `skip_build`） | 是（`continue-on-error: true`） | 代码上线的标准路径；**注意切源风险（见红线 3）** |
| `push` 到 `release/garden-safe-20261115` | 否 | 未设 | 同上 | `astro check` + 全量 `vitest` | 构建但不部署 | 否 | `Deploy` / `Publish` 均要求 `refs/heads/main` |
| `schedule` `'47 4 * * 0'` | **全量同步** + `sync-book-covers` | **`1`** | `vars.BLOG_SOURCE \|\| 'ghost'` | `yarn test:data` | `SYNC_FULL=1` 恒不跳过 → **强制构建部署** | 是（若整体成功到该步） | **UTC 04:47 = 北京时间每周日 12:47（不是凌晨 04:47）**；全量校正轨迹等历史数据 |
| `workflow_dispatch` `sources=''`（空） | 全量同步 + `sync-book-covers` | `full=true` 时 `1`，否则 `0` | `vars.BLOG_SOURCE \|\| 'ghost'` | `yarn test:data` | 有数据变化或 `full=true` 才部署；无变化 `skip_build=1` | 仅部署的那次执行 | 常用于手动全量刷数据 |
| `workflow_dispatch` `full=true`（含搭配 `sources`） | 按 `sources`（空则全量） | **`1`** | `vars.BLOG_SOURCE \|\| 'ghost'` | `yarn test:data` | **强制构建部署**（不受 `changed=0` 跳过） | 是 | 会忽略轨迹缓存全量重拉，同时清增量渲染缓存 |
| `workflow_dispatch` `sources=garden` | 跳过外部数据同步 | `full` 决定 | `vars.BLOG_SOURCE \|\| 'ghost'` | `yarn test:data` | **强制构建部署**（`FORCE_BUILD=1`） | 是 | 想只重建当前默认源的网站，但 `blog` 缓存命中条件见 §4.3 |
| `workflow_dispatch` `sources=blog` | 跳过外部数据同步（`GARDEN_ONLY=1`） | `full` 决定 | **强制 `obsidian`** | `yarn test:data` | **⚠ 直接构建并部署到线上主站** | **⚠ 是（有 cutoff 后新文才投递）** | **不是隔离验证；且会顺带重建花园产物（见 §4.3）** |
| `workflow_dispatch` `sources=<数据源>`（无 `blog`/`garden`/`full`） | 只同步指定源（含 `ghost`/`memos` 自动补 `imagemeta`） | `0`（除非 `full=true`） | `vars.BLOG_SOURCE \|\| 'ghost'` | `yarn test:data` | 有数据变化才构建部署；`changed=0` 跳过 | 仅部署时 | `sync-hub` 自动派发即此类（`full="false"`） |
| `workflow_dispatch` 含未知 `sources` 项 | 不执行（Normalize 步骤即 `exit 1`） | — | — | — | 否 | 否 | 安全失败，无副作用 |

### 3.3 测试与闸门（区分「跑什么」与「挡什么」）

- **测试分两类（以 `ci.yml` 实际 shell 条件为准，勿看上方旧注释）**：
  - `github.event_name == 'push'`：同一 step 并行跑 `yarn astro check` 与 `yarn test`（全量 `vitest run`），分别落日志，任一非 0 即失败。
  - `schedule` / `workflow_dispatch`：只跑 `yarn test:data`（数据/内容 schema 相关 vitest 子集）。
- **每次非跳过构建都跑的隐私/完整性闸门**（与博客源、测试类型无关）：
  1. 构建前 `yarn check:garden`；
  2. `yarn build` 后 `node --experimental-strip-types scripts/check-public-data.mjs`（扫描 `src/data` 与 `dist` 是否混入非公开 memos 内容，fail-closed）；
  3. `node scripts/check-no-modu-db.mjs`（防原始 `.db` / modureader 数据库进仓库或 `dist`）；
  4. `test -s dist/garden/index.html` 与构建后再次 `yarn check:garden`。
  设计缘由见 [ADR-0003](../adr/0003-fail-closed-privacy-layers.md)。

### 3.4 游离脚本触发边界（避免误以为 CI 会跑）

| 脚本 | 产出 | CI 是否自动跑 | 正确做法 |
|---|---|---|---|
| `scripts/sync-book-covers.mjs` | `src/assets/reading-cover/`、`public/emby-cover/` | **部分自动**：仅 `schedule`/`workflow_dispatch` 的 Sync data 内，空 `sources` 全量或目标含 `reading`/`neodb` 时跑；`push` 和 `yarn build` 不跑 | 封面变化依赖上述同步路径提交 |
| `scripts/sync-book-descriptions.mjs` | `src/data/book-descriptions.json`（NeoDB 公开 GET，可用 `NEODB_API_URL` 改源） | **完全不自动**（不在 CI、不在 `package.json` scripts） | 本地手动 `node scripts/sync-book-descriptions.mjs` 后人工审查提交 |
| `scripts/sync-photo-ratings.mjs` | `src/data/photo-ratings.json` | **不自动**：只能手动 `yarn sync:ratings` | 手动跑（源 `${PHOTO_RATINGS_API_BASE \|\| 'https://1900.live/photos-api'}/ratings`，公开免 key；失败保留旧文件并 exit 1）后人工提交 |
| `scripts/fetch-elevations.mjs` | `src/data/place-elevations.json` | **完全不自动** | 手动 `node scripts/fetch-elevations.mjs`（open-meteo 公开免 key；支持 `--dry-run`）后人工提交 |
| `scripts/build-activity-records.mjs` | `src/data/activity-records.json` | **每次 `yarn build` 第一步链里自动跑**；`sync-data.mjs` 在 `fullSync` 或含 `intervals` 时也重算 | 注意 CI 里它在 `Commit data changes` **之后**的 build 阶段才跑：若 build 间数据变化产生新 diff，不会随本次 CI 提交（见 [排障](./troubleshooting.md)） |

---

## 4. CI 缓存与防坑规则（为什么这样写，不要乱「优化」）

### 4.1 依赖安装与 `node_modules`

1. **只缓存 Yarn 包缓存，绝不缓存 `node_modules`**：使用 `actions/setup-node@v4` 的 `cache: 'yarn'`（按 `yarn.lock` 哈希算 key，对应 `~/.cache/yarn/v6`）。
   - 历史事故：仓库曾提交 `node_modules` 符号链接（文件模式 `120000`），缓存里的「已装好」`node_modules` 让 Yarn 判定 `Already up-to-date` 跳过安装，导致 devDependencies（`js-yaml`、`sass`、`vitest`）实际缺失，花园同步与构建死在缺包上。
2. **必须先 `yarn install --frozen-lockfile --check-files` 再同步数据**：该步无条件执行且不被 `skip_build` 门控。原因：`sync-data.mjs` 会动态加载 `flux` 源 → `feed-xml.ts` 顶层 `import 'linkedom'`，`linkedom` 是运行时依赖；干净 runner 上先同步后装包必报 `Cannot find package`。`--check-files` 用于防止「integrity 说装好了、实际缺文件」。

### 4.2 增量构建缓存 `astro-incremental`

- `path: node_modules/.astro`；`key: astro-incremental-${{ runner.os }}-${{ github.run_id }}`；`restore-keys` 只有前缀 `astro-incremental-${{ runner.os }}-`（恢复最近一份）。
- **key 必须带 `run_id`**：`actions/cache` 命中主 key 时不会写回新缓存，固定 key 会让第一次之后的构建永远用旧缓存。
- **key 里没有样式/组件文件哈希**（`AGENTS.md` 旧 §145 描述有误）；常规构建不清缓存，删除/改名页面由 Astro 增量构建的 `findOrphanedFiles` 处理。
- 只有 `SYNC_FULL=1` 才执行 `rm -rf node_modules/.astro/dist node_modules/.astro/incremental-build.json` 清渲染缓存。
- Astro 7 增量构建三条官方限制（详见 `AGENTS.md` 与 [架构总览](../architecture/overview.md)）：`build.concurrency > 1` 禁用；server islands 需固定 `ASTRO_KEY`；middleware 改动不触发缓存失效。新代码避免直接 import `store.ts` 聚合 barrel（曾触发增量全量重渲染）。

### 4.3 花园与博客快照缓存（`garden-sync` / `blog-sync`）

- **共同前置步骤 `Resolve garden vault HEAD`**：只要 `skip_build != '1'`（包括 `sources=blog`！），无条件用 `GARDEN_VAULT_TOKEN` 去 `ls-remote` 私有库 `rebron1900/Obsidian` 的 `HEAD`，校验 40 位 hex SHA。**因此即使只跑 `sources=blog`，`GARDEN_VAULT_TOKEN` 失效同样会阻断部署。**
- **`garden-sync` 缓存**：4 个路径——`.garden/content`、`.garden/link-map.json`、`.garden/manifest.json`、**`public/garden`**。即 `public/garden` 不是「不缓存」，而是作为 `garden-sync` 的第 4 个路径一起精确缓存。
  - key：`garden-sync-<os>-<Vault HEAD SHA>-<hashFiles(...)>`；`hashFiles` 覆盖 12 项输入（`sync-garden`/`check-garden`/`sync-blog` 脚本、`scripts/lib/blog-*`/`wikilink`/`block-tags`/`cards-index`、`src/config/garden.ts`、`src/lib/garden/**`、两个标签配置 JSON）。
  - **没有 `restore-keys`（精确匹配）**：SHA 或上述脚本/配置任一变化就重新克隆同步，绝不拿旧版产物顶替。
  - 命中且 `SYNC_FULL != '1'` 时跳过 `sync:garden`，但构建前后两次 `yarn check:garden` 照跑。
- **`blog-sync` 快照缓存**：仅 `NEED_BLOG == '1'` 恢复。路径为 `src/data/blog-obsidian.json` 与 `.blog-migration-out/reports/blog-sync-report.json`；key 与 `garden-sync` 共用同一组 Vault HEAD SHA 和 12 项 `hashFiles`（前缀 `blog-sync-`），同样**无 `restore-keys`**。`blog-obsidian.json` 不提交回仓库（`.gitignore` 忽略）。
- **混合命中时的实际行为**（读 `need_garden` / `need_blog` 内部判断）：
  - 外层 `Fetch and sync vault` 触发条件：花园未命中，或 `SYNC_FULL=1`，或（`NEED_BLOG=1` 且博客缓存未命中）。
  - 所以 `sources=blog` 若碰上「花园缓存未命中、博客缓存命中」：仍会克隆 Vault，但只跑 `sync:garden`、跳过 `sync:blog`（反之为镜像）。结论：不能假定 `sources=blog` 只动博客。
- **原始 Vault 绝不进缓存、日志不落敏感信息**：
  - 克隆用 `umask 077`，同步前显式切回 `umask 022`（否则 `public/garden` 镜像附件变 600/700，Nginx 读取返回 403）。
  - `trap` 在退出时清理 `.garden/vault`、askpass 脚本和 `.garden/vault-fetch.log`；只缓存脱敏产物。失败只报阶段名，不打印笔记路径/标题或带凭据 URL。

### 4.4 数据提交、`[skip ci]` 与并发

- `changed` 统计 `git status --porcelain src/data/ src/assets/reading-cover/ public/emby-cover/ | wc -l`（仅 `Sync data` 步骤写入）。
- 有变化时 CI 以 `github-actions[bot]` 提交 `chore(data): 定时同步外部数据源 [skip ci]`：
  - `[skip ci]` 阻止这次 push 再触发一条 CI，防自激死循环；**当前这条 run 不会因此退出**，继续构建并部署刚同步的数据。
  - push 前先 `git pull --rebase --autostash origin <分支>`，最多重试 3 次；浅克隆（`fetch-depth: 20`）找不到共同祖先时会先 `git fetch --unshallow` 再重试；3 次仍失败则整步失败退出，不会部署半同步状态。
  - 注意 CI 只 `git add` 上述三个路径：构建后阶段产生的其他改动不会被提交。
- `concurrency: { group: deploy-main, cancel-in-progress: false }`：同一时间只跑一条部署链，**后来的排队、不取消正在跑的**（避免两个 `rsync --delete` 并发互相删补造成瞬时 404）。排队期间表现为「代码已 push 但线上迟迟没更新」，先看 Actions 队列再催工。
- Job `permissions: contents: write`（为了 bot 推 `chore(data)` 回当前分支）。

---

## 5. rsync、权限、Nginx 与 404 判读

### 5.1 唯一生产部署命令（原文）

```bash
rsync -avzc --delete --chmod=D755,F644 \
  --exclude='.prerender/' \
  --exclude='/garden/99-Rsources/Assets/' \
  -e "ssh -p $VPS_PORT" dist/ $VPS_USER@$VPS_HOST:/var/11ty-data
```

- 目标：VPS `182.254.147.27` 的 `/var/11ty-data`（`VPS_HOST` / `VPS_PORT` / `VPS_USER` 由 GitHub Secrets 注入），文件权限固定目录 `755`、文件 `644`。
- `-c` 按校验和比对内容（每次构建都会重写 mtime，不靠 mtime 判断变化，避免全量重传）。
- `-avzc` 不带 `-o/-g`（未指定数字属主保留），权限由 `--chmod` 明确控制。

### 5.2 两个 `--exclude` 的精确语义

在 `rsync --delete` 下，被 `--exclude` 的路径**既不从 `dist/` 新传，也不会被 `--delete` 删除**（源端保护）：

1. `.prerender/`：排除 Astro 预渲染临时目录；VPS 上已有的同名目录不会被本次 rsync 清理。
2. `/garden/99-Rsources/Assets/`（注意前导 `/`，锚定 `dist/` 根下的这一确切路径）：VPS 上已有的旧附件继续保留可访问，**从 Vault 或仓库源里删掉某张附件图片，不会把 VPS 上的旧文件删掉**。
   - 实测直接访问该目录 URL 返回 Nginx `403`（目录无索引，属正常安全配置，不是文件丢了）。
   - 要彻底撤下一个已上线过的敏感/错误附件，**必须人工在 VPS 删除 `/var/11ty-data/garden/99-Rsources/Assets/...` 对应文件**（只由 1900 操作）；`git revert` 撤不掉它。
   - 两个 exclude 之外的所有 `dist/` 内容均受 `--delete` 管辖：本次构建产物里不存在、VPS 上存在的文件会被删除（旧孤儿页面清理由此保证）。

### 5.3 `StrictHostKeyChecking no` 现状与加固方向

- CI `Deploy to VPS` 向 `~/.ssh/config` 追加 `StrictHostKeyChecking no`，`~/.ssh/id_rsa` 权限 `600`，`~/.ssh` 权限 `700`。
- **现状风险（待加固项，未改线上）**：未固定 VPS host key，首次/重装后若遭遇中间人替换 IP 有理论劫持风险。
- 加固方案（需另行审批变更 CI）：在 GitHub Secrets 增配只读 `VPS_HOST_KEY`（预先用可信渠道核对指纹的 `host public key`），CI 写入 `~/.ssh/known_hosts` 并改 `StrictHostKeyChecking yes`、`UserKnownHostsFile ~/.ssh/known_hosts`。不要在没有备份私钥与确认指纹前直接改。

### 5.4 为什么 `/albums/` 与 `/all-the-styles/` 是 404（2026-12-27 实测）

只读复核结果（2026-12-27 13:48 CST 再次确认）：

| URL | HTTP 状态码 | 响应体大小 | 说明 |
|---|---:|---:|---|
| `/` | 200 | 304,867 B | 正常 |
| `/photos/` | 200 | 491,174 B | 正常 |
| `/activity/` | 200 | 583,641 B | 正常 |
| `/albums/` | **404** | **109,499 B** | 自定义 404 页 |
| `/albums`、`/albums/index.html`、`/albums/节气/` | **404** | 同自定义 404 | 全部不存在 |
| `/all-the-styles/`、`/all-the-styles/index.html` | **404** | **109,499 B** | 自定义 404 页 |
| `/404.html` | **200** | **109,499 B**（ETag `"6b30a0c7-1abbb"`） | 直接访问 200，但返回内容就是 404 页 |

排障要点：**必须看 HTTP 状态码，绝不能看响应体大小或「页面能打开」就判断页面存在**。404 响应有 109KB 是因为 Nginx 配了 `error_page 404 /404.html;`（且 `/404.html` 未标 `internal`），把自定义 404 页正文以 404 状态码返回。

根因链（不是 `--exclude` 删的）：

1. `albums`（「影集」）在 `ghost.json` 的 **`pages`** 里，Ghost 源 `getStaticPaths` 会生成 `/albums/`；Obsidian 源只从 `55-Blog/_pages/` 生成页面，线上快照没有它。
2. `all-the-styles` 在 `ghost.json` 的 **`posts`**（`type: post`）里；Obsidian 源从 `55-Blog/` 生成 `blog-obsidian.json` 时，frontmatter 过滤会剔除 `draft: true`、`status: draft|private` 等未发布项（CI 调 `sync-blog.mjs` 未加 `--include-drafts`），快照不含它。
3. #1369 用 `obsidian` 源构建，`dist/` 里本来就没有这两页 → `rsync --delete` 把 VPS 上旧 Ghost 构建留下的目录删了 → Nginx 走 `error_page 404 /404.html`。线上 sitemap（`sitemap-0.xml`，HTTP 200）也不含这两个 URL；本地用默认 `ghost` 源构建的 `dist/` 则仍含有它们。
4. **未核实边界**：本机无 VPS SSH 权限（`ssh root@182.254.147.27` 实测超时），无法直接 `ls /var/11ty-data` 或读 Nginx 配置原文，严格说不能 100% 排除另有针对 `/albums` 的 `location` 规则。要最终坐实，由 1900 在 VPS 跑这条只读命令：

   ```bash
   ls -ld /var/11ty-data/albums /var/11ty-data/all-the-styles 2>&1; grep -rnE 'albums|all-the-styles|error_page' /etc/nginx/
   ```

---

## 6. 标准回滚 Runbook（`git revert`，严禁 `--force` 推 `main`）

> [!CAUTION]
> **回滚代码会顺带决定「下一次用什么博客源」。**
> 回滚后 push 触发的是普通 `push` 流水线：博客源取 `vars.BLOG_SOURCE || 'ghost'`，**不会保留某次手动 `sources=blog` 的临时强制结果**。动手前先想好回滚后应当是 `ghost` 还是 `obsidian`：若线上当前是 `obsidian` 而变量实际是空/`ghost`，回滚代码的同时会把博客源切回 Ghost（见 §5.4 的删页效应与 §2 红线 3）。

### 6.1 先弄懂 `git revert -m N` 的 `-m` 是什么

`git revert -m N <merge_sha>` 的含义是：**把第 N 个父提交当作要保留的主线，撤销该 merge 相对这个父提交引入的全部改动**。

- `-m 1`：保留第 1 父，撤销 merge 带进来的另一侧改动。适用于**常规在 `main` 上合入特性分支/PR 的 merge**（第 1 父通常就是合入前的旧 `main`）。
- `-m 2`：保留第 2 父，撤销 merge 相对第 2 父引入的改动。只有当第 2 父才是你想回到的主线状态时使用。
- **父序号不能背，必须现场看**：分支合入方向不同，父顺序就会不同。

实测对照（2026-12-27 `git log` / `git rev-list --parents` 核实）：

| Merge 提交 | 第 1 父（`parent1`） | 第 2 父（`parent2`） | 要回到哪一侧 | 正确参数 |
|---|---|---|---|---|
| `4759e2d`（`merge: 同步远端最新 main 数据（31b0139）`） | `c0518e0`（特性整合侧） | `31b0139`（发布前 main 数据提交侧） | 回到发布前 main（`31b0139`） | **`-m 2`**（误用 `-m 1` 方向相反） |
| `c0518e0`（`merge: 合入 feat/hr-lamp-wire…`） | `6d9322c`（旧 main 侧） | `cce9c2e`（特性分支头） | 回到旧 main（`6d9322c`） | **`-m 1`**（误用 `-m 2` 会把特性分支内容留下） |
| 普通非 merge 提交（如 `42d23f2` 数据提交） | 只有 1 个父 | 无 | 直接撤销该提交 | **不加 `-m`**（加了 `-m` 会直接报错） |

### 6.2 操作步骤

前置：确认有发布/回滚授权（回滚会真实部署线上）。`origin` 若是 HTTPS 无凭据，用 SSH 部署钥推：`GIT_SSH_COMMAND="ssh -i $HOME/.ssh/astro-book-deploy -o IdentitiesOnly=yes"`（机器本地已有这把 key，勿把私钥内容打印出来）。

```bash
# 1) 实时确认远端 main 锚点（不要信文档里写死的 SHA）
git fetch origin main
git ls-remote origin refs/heads/main
git log --pretty='%h parents=%p %s' -5 origin/main

# 2) 找到要撤销的 merge 完整 SHA，用 cat-file 二次核对父顺序
git cat-file -p <merge_sha> | grep '^parent '
# 输出两行：第一行是 parent1，第二行是 parent2

# 3) 从最新 origin/main 开回滚分支（不在脏工作区直接干）
git checkout -b hotfix/rollback-<topic> origin/main

# 4) 执行 revert（merge 填正确的 -m 序号；普通提交不加 -m）
git revert --no-edit -m <1或2> <merge_sha>

# 5) 核对 tree 差异：必须与「期望恢复到的目标父提交」比对
git diff --stat <期望保留的父提交SHA> HEAD
git status --porcelain
```

关于第 5 步的判读（极易误判）：

- `git revert` 是把「`<目标父>..<merge_sha>` 的 diff 取反」应用到**当前 HEAD**（即最新 `origin/main`，如 `42d23f2`）上，**不是把 HEAD 直接重置成目标父提交**。
- 因此：若 `<merge_sha>` 之后 `main` 上只有刻意保留的新数据提交（例如 `42d23f2` 的 `src/data/music.json` 等 `[skip ci]` 提交），那么 `git diff --stat <目标父> HEAD` 应当**只剩这些刻意保留的差异**（理想情况下为空，或仅 `src/data/` 预期文件），绝不能把特性代码又留回来。
- 若 `git diff` 里出现了非预期的代码/模板/配置文件改动，停下不要推，重新检查 `-m` 是否用错或中途是否有冲突解决残留。

推送方式（二选一，**永远不加 `--force`**）：

```bash
# 方式 A（推荐，走 PR 评审）：推分支后开 PR
git push origin hotfix/rollback-<topic>

# 方式 B（紧急且已获授权直推 main）：非强推，远端有新提交会被拒绝而不是覆盖
GIT_SSH_COMMAND="ssh -i $HOME/.ssh/astro-book-deploy -o IdentitiesOnly=yes" \
  git push git@github.com:rebron1900/astro-book.git HEAD:refs/heads/main
```

直推成功后这条 `push` 会走完整 CI（`astro check` + 全量 `vitest` → `build` → 隐私闸门 → `rsync` → Fediverse）。若只想回滚代码而保留最新 `src/data/`，见 §6.4 第 1 条。

### 6.3 回滚后验收清单（全部实测过才算完成）

1. **CI 绿灯**：Actions 对应新 `main` HEAD 的 run `conclusion == success`（注意 `Publish new posts to Fediverse` 因 `continue-on-error: true` 失败只会有黄色 annotation，不影响绿勾——确认这一点本身是否符合预期）。记录 run 编号与链接。
2. **线上源与内容锚点**：
   ```bash
   curl -s https://www.1900.live/cards-picker-index.json | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);console.log(JSON.stringify({source:j.source,generatedAt:j.generatedAt,counts:j.counts}))})'
   ```
   确认 `source` 符合回滚目标（`ghost` 或 `obsidian`），不是意外切源。
3. **核心路由状态码（用 `-o /dev/null -w '%{http_code}'`，别看响应体大小）**：

   ```bash
   for p in / /now/ /archives/ /garden/ /photos/ /photos/admin/ /activity/ /rss.xml /sitemap-index.xml /404.html; do
     printf '%-24s ' "$p"; curl -s -o /dev/null -w '%{http_code}\n' --max-time 15 "https://www.1900.live$p"
   done
   curl -s -o /dev/null -w 'nonexistent -> %{http_code}\n' "https://www.1900.live/rollback-check-not-exist-$(date +%s)/"
   ```

   期望：前 11 个全部 `200`，不存在的随机路径 `404`。
4. **目标特性回退确认**：回滚的功能点（如旧页面、旧脚本引用、特定样式或接口字段）在线上 HTML/JSON 中按预期消失或恢复；确认本次回滚没有引入新的 404（对照 §5.4 的双源页面差异，别把源差异当代码回滚失败）。
5. **登记发布回执**：在格物院房间 `room_plan` 记录一条 `deploy-<yyyymmdd>-<topic>` 页面（写明新 SHA、回滚掉的 SHA、CI run id、线上核验时间与结果、未核项），不要删旧 `deploy-*` 历史页。

### 6.4 「不在代码回滚范围内」清单（revert 管不到的东西）

| 对象 | `git revert` 对它的实际影响 | 独立回滚/处置方式 |
|---|---|---|
| **`src/data/*.json` 数据快照** | **会被连带 revert 回旧值**（因为 merge diff 含它们）。若只想退代码保数据：revert 后从回滚前 `origin/main` 恢复 `git checkout <回滚前SHA> -- src/data/`（或重新跑对应源同步），单独提交，并跑过 `test:data` 一致性测试后再推 | 单独提交恢复最新数据；推送前确认 CI 的 `activity-records` 一致性测试不会挂 |
| VPS 上被 exclude 的旧文件（`.prerender/`、`/garden/99-Rsources/Assets/` 等） | 完全不动（既不传也不删） | 由 1900 在 VPS 人工核对并删除指定文件（需先备份/确认无引用） |
| Cloudflare R2 桶对象与相册元数据（公开桶 `astro-photos-public`、私有桶 `astro-photos-private`） | 完全不动 | 元数据走 photo-api `POST /admin/backup`（私有桶 `backups/`）与 `POST /admin/restore`（需 `confirm: "RESTORE_OVERWRITE"`，恢复前会自动再备份当前状态）；对象删除需按相册后台删除流程，严禁直接清桶 |
| Obsidian Vault 笔记（含 `55-Blog/`） | 完全不动（笔记不在 astro-book 仓库） | 用 Vault 自身版本历史 / fast-note-sync 历史版本恢复，或从本地 T1/迁移备份还原；恢复后 push 会重新触发同步 |
| Callit `astro-sync-hub` 线上 `main.js` / `config.local.json` | 完全不动（不在 GitHub 仓库） | 用同目录备份 `main.js.bak-<时间>-<说明>`（如 `main.js.bak-20261222-1812-pre-blog-split`）恢复 `main.js`，或从备份内容写回；写后回读 sha256 与 U+FFFD 检查。配置回滚同理先备份再改。详见 [外部同步与触发中枢](./external-sync-and-triggers.md) |
| Callit `photo-api` Worker 代码 | 完全不动 | 守航目录 `/data/workspace/bots/守航/photo-api-deploy/` 下有 `rollback-photo-api.js`（`node rollback-photo-api.js <已核实备份目录>`，回读 sha256 校验）及历史 `rollback-*.js`（部分写死旧备份目录与超时，**用前必须先读脚本确认它恢复哪个备份**，禁止盲跑） |
| 已发到 Fediverse（GoToSocial）的嘟文 | **不会撤回、不会删除** | 在实例后台/管理端按嘟文逐条删除；重新构建前确认 `publish-fedi.mjs` cutoff 与 fedi-bridge 映射，防重发或漏发 |
| VPS Nginx 配置（`/etc/nginx/...`） | 完全不动（不在仓库） | 只能由 1900 在 VPS 把 `<conf>.bak-<时间>` 拷回原路径 → `nginx -t` 通过 → `nginx -s reload`（平滑 reload，不 restart） |
| GitHub Secrets / Variables（含 `vars.BLOG_SOURCE`） | 完全不动 | 在 GitHub Settings → Secrets and variables → Actions 手动改回；改后确认下一次构建日志 `本次构建内容源：...` |

---

## 7. 历史回滚锚点与发布回执索引（截至 2026-12-27 13:52 CST）

### 7.1 关键提交锚点（只作历史对照，实际操作前必须重新 `ls-remote`）

| 短 SHA | 父提交 | 含义与角色 |
|---|---|---|
| `6d9322c` | `469f781` | `feat/hr-lamp-wire` 任务前远端 `main` 锚点（`chore(data)` 数据提交） |
| `c0518e0` | `6d9322c`, `cce9c2e` | `merge: 合入 feat/hr-lamp-wire`（第 1 父 `6d9322c` 是旧 main，第 2 父 `cce9c2e` 是特性头；回滚它用 `-m 1`） |
| `31b0139` | `6d9322c` | 构建/合并期间远端 `main` 推进到的数据提交（仅 `music.json` 等 `[skip ci]`），是 `4759e2d` 的**第 2 父** |
| `4759e2d` | `c0518e0`, `31b0139` | 2026-12-27 12:51:41 非强推合入 `main` 的发布合并；**回滚它回 `31b0139` 必须用 `-m 2`** |
| `42d23f2` | `4759e2d` | 紧随其后的 `chore(data)` `[skip ci]` 数据提交；2026-12-27 13:40–13:41 `git ls-remote` 实测远端 `refs/heads/main` 为它 |
| `40a2247` | `42d23f2` | 13:54:16 CST 由 `github-actions[bot]` 提交的 `chore(data): 定时同步外部数据源 [skip ci]`，仅改 `src/data/emby.json` 与 `src/data/music.json`（+129/-8 行，零代码/CI 变动）；**13:59:45 CST `git ls-remote` 实测远端最新 `main` 为它**（全 SHA `git ls-remote` 实时取） |

### 7.2 CI Run 与线上部署回执

- **Run #1368**（run id `52059156840`）：`push` 触发 `4759e2d`，**SUCCESS，耗时 4m44s**，约 2026-12-27 12:56 CST 完成部署。本地冷门禁 6/6 PASS（148 文件 / 1,520 用例、1,752 页、33,685 处 `/_astro/` 资源 0 断链）。线上抽查：`/now/` 不再引用 `htmx`、主 CSS 降至 `205,736 B`、浮卡冷首屏定位误差 0.5px。房间记录页：`deploy-20261227-hr-lamp`。
- **Run #1369**（run id `52062013864`）：2026-12-27 **13:20 CST 由 1900 在 `4759e2d` 手动 `workflow_dispatch`** 触发，**13:23 CST 完成上线**，线上 `cards-picker-index.json` 实测 `"source":"obsidian"`、`"post":868`（`memo:2792` 等，`total:5480`，`generatedAt: 2026-12-27T05:23:12.926Z`）。CI 页面整体 Success，但带 1 条 `Process completed with exit code 1` annotation（符合 `Publish new posts to Fediverse` `continue-on-error` 步骤失败特征；**Fediverse 外部实际投递结果未核实**）。
  - **注意**：该次部署在 `room_plan` 里**目前没有独立的 `deploy-*` 页面**（2026-12-27 13:50 CST 读 `room-plans` manifest 核实），溯源时以本表与 GitHub Actions run 页面为准。
- **Run #1370**（run id `52065127529`）：2026-12-27 **13:51:03 CST** 在 `main` 上手动 `workflow_dispatch`（`Manually run`，actor 为仓库 owner 本人）触发，耗时 **4m14s**、`SUCCESS`（约 13:55 CST 完成）。期间产生数据提交 `40a2247`（只改 `emby.json`/`music.json`）；上线后 14:00 CST 复核线上 `cards-picker-index.json`：`"source":"obsidian"`、`"post":868`、`media` 由 265 变 `266`、`total` 由 5480 变 `5481`、`generatedAt: 2026-12-27T05:54:31.046Z`。其 `sources` 具体入参不在公开列表页展示，**仍不能仅凭它断定 `vars.BLOG_SOURCE` 的字面值**。
- **`jq` 版本坑（14:00 CST 实测）**：本机 `jq-1.6` 解析 13:54 新版线上 `cards-picker-index.json` 会报 `Invalid \uXXXX\uXXXX surrogate pair escape`（某条卡片摘要含孤立代理项转义；Node `JSON.parse` 正常解析）。本文所有 `cards-picker-index.json` 检查命令因此统一改用 `node -e` 解析。
- **2026-12-22 `astro-sync-hub` blog 拆分上线**：线上 `main.js` 更新为 72,479 B（sha256 前 8 位 `36d3dd7e…`），同目录备份 `main.js.bak-20261222-1812-pre-blog-split`；`/health` 的 `watch.garden` 含 `34-Bases/Books/`、`watch.blog=["55-Blog/"]`、`legacy=false`。房间记录页：`deploy-20261222-blog-split`。
- 房间 `room_plan` 现存 `deploy-*` 页 slug（不要清理，属唯一的历史回执索引）：
  - `deploy-20261222-blog-split`（astro-sync-hub blog 拆分 + `55-Blog` 入库）
  - `deploy-20261227-timeline-monthly`（全分类月末统计卡片上线）
  - `deploy-20261227-hr-lamp`（`feat/hr-lamp-wire` 合入 `4759e2d` 发布，对应 #1368）
  - 相关计划索引页：`docs-reorg-plan-20261227`、`docs-reorg-plan-20261227-2`（文档整理方案）。
