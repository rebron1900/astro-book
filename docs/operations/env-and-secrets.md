# 环境变量、Secrets 与 Variables 运维手册

> 适用范围：`astro-book` 构建/同步、GitHub Actions、Callit `astro-sync-hub`、Callit `photo-api` 的环境变量与凭据归属、默认值、配对轮换关系。
> 安全声明：**本文不含任何真实 token、密钥、密码或哈希值**。所有值示例一律写作 `<placeholder>` 或变量名；代码中的非密默认值（URL、桶名、端口、TTL）如实列出，长哈希串（如 Cloudflare Account ID 32 位 hex、scrypt 输出）刻意用占位符或源码位置指代，防止被自动密钥扫描误判。
> 红色警示说明：统一用 GitHub 原生 `> [!CAUTION]` 红色警告块表达「红字警示」。
>
> 相关文档：[部署、CI 与回滚](./deployment-and-rollback.md)｜[外部同步与触发中枢](./external-sync-and-triggers.md)｜[排障速查](./troubleshooting.md)｜[数据接入](../operations/data-ingestion.md)｜[博客双源](../architecture/blog-dual-source.md)｜[相册系统](../architecture/photos-system.md)｜[ADR-0003](../adr/0003-fail-closed-privacy-layers.md)

---

## 1. 通用安全铁律（所有组通用）

1. **绝不把密钥写进**：Git 仓库（含 `.env` 提交）、`docs/`、聊天消息、工单/PR 描述、CI 日志 `echo`、浏览器前端 `PUBLIC_*` 变量、本地长期明文笔记。示例与文档统一用 `<placeholder>`。
2. **`PUBLIC_*` 会打进公开前端产物**：任何 `import.meta.env.PUBLIC_*` 都会被编译进公开 JS/HTML，所有访客可见。`PUBLIC_MAP_KEY` 这类公开 token 也必须在上游控制台做好域名（referrer）白名单限制。
3. **密钥存放位置**：GitHub 侧放仓库 `Settings → Secrets and variables → Actions`；Callit Worker 侧放对应 Worker 的 `config.local.json`（或平台管理的进程 env，env 优先级高于文件）；本机运维临时使用优先通过 OpenMausBot 安全凭据通道（`request_credential` 安全卡片 / Vault secretRef）注入环境变量，**不让机器人看到或复述值**。不要为了「对齐配置」把线上 `config.local.json` 内容复制到工作区或聊天。
4. **日志脱敏**：CI 与 Worker 报错日志只打印阶段名、HTTP 状态码和脱敏 `error`；Worker 用 `safeText` 清洗错误信息，配 `LOG_LEVEL=warn` 防止 Callit 平台日志打印 Token。排查时如需看配置，**只列键名或 `configured/missing` 状态，不打印 value**。
5. **轮换原则**：凡「两端配对」的变量必须**同一变更窗口内两端一起改**，改完立刻做只读健康检查（`/health` 的 `checks` 只报 `configured` 不够，要确认配对调用真的通）。优先采用「先让新凭据生效 → 切换两端 → 验证 → 再吊销旧凭据」，避免双端先后切换的空窗 401。

---

## 2. `vars.BLOG_SOURCE` 当前状态（诚实口径）

> [!CAUTION]
> **状态口径（必须原样保留到核实完成）：代码默认 `ghost`；run #1369 实测线上产物为 `obsidian`（`post=868`）；GitHub 变量 `vars.BLOG_SOURCE` 当前字面值待核实。**

- 代码读取：`.github/workflows/ci.yml` 的 `Resolve blog source` 用 `${{ vars.BLOG_SOURCE || 'ghost' }}`，`sources` 含 `blog` 时强制 `BLOG_REQUESTED=1` 覆盖为 `obsidian`（只支持 `ghost` 或 `obsidian`，其它值 CI 直接 `exit 1`）。
- 已核实证据：2026-12-27 13:48 CST 请求 `https://www.1900.live/cards-picker-index.json` 返回 `"source":"obsidian"`、`counts.post=868`、`generatedAt: 2026-12-27T05:23:12.926Z`（对应 run #1369，id `52062013864`，13:20 CST 手动 dispatch）；随后 **run #1370**（id `52065127529`，13:51:03 CST 手动 `workflow_dispatch`）上线后，14:00 CST 复核仍为 `"source":"obsidian"`、`post=868`（`generatedAt` 变为 `2026-12-27T05:54:31.046Z`，`total=5481`）。但 #1370 的 `sources` 入参未在公开列表页展示，不能排除它同样传了含 `blog` 的 `sources`，故变量字面值仍标「待核实」。
- 未核实原因：本机无 GitHub API 读取 PAT，匿名 API 共享出口 IP 限流已用尽，未直接读到仓库 Variable 字面值。
- 怎么核实与设定（由有权限的人在 GitHub `Settings → Secrets and variables → Actions → Variables` 查看/修改，或在 `1900` 本地已登录 `gh` 的机器上 `gh variable get BLOG_SOURCE -R rebron1900/astro-book`）：
  - 若长期切到 Obsidian 博客源：显式把 Variable `BLOG_SOURCE` 设为 `obsidian`，避免下次普通 `push` 回落 `ghost`。
  - 若需回滚博客源到 Ghost：把 Variable 改回 `ghost`（或删除）后触发一次构建；**注意 `sources=ghost` 只同步 `ghost.json` 数据，不会把博客源强制成 `ghost`**。
  - 核实后同步更新本文与 [博客双源架构](../architecture/blog-dual-source.md)，并注明核实时间与方式。

---

## 3. A 组：GitHub Actions Secrets

存放位置：GitHub 仓库 `rebron1900/astro-book` → `Settings → Secrets and variables → Actions → Secrets`。
使用范围：`ci.yml` 的 `Sync data`、`Resolve garden vault HEAD`、`Fetch and sync vault`、`Prepare build environment`、`Deploy to VPS`、`Publish new posts to Fediverse` 等步骤。`push` 触发不会跑外部数据同步，但**仍会用到** `CONFIG_FILE`（`Prepare build environment`）、`GARDEN_VAULT_TOKEN`（花园/博客快照克隆）、`VPS_*`（部署）与 `FEDI_PUBLISH_SECRET`（发嘟）。

| Secret 名 | 必填 / 默认 | 用途与归属 | 配对 / 轮换关系 |
|---|---|---|---|
| `CONFIG_FILE` | **CI 构建与同步必填**（写入 `./.env`） | 多行 `.env` 文本，承载未在 `ci.yml` 单列 Secret 的环境配置（含 `FLUX_*` 等，见 D 组白名单）；`Prepare build environment` 会执行 `sed -i 's/^MAP_KEY=/PUBLIC_MAP_KEY=/' ./.env` 供前端地图读取 | 改里面任何一行等于改所有非 push/push 构建基础配置；**必须保留完整键值格式，别混入多余引号或注释吞掉键**；轮换其中某项时同步检查 E 组 sync-hub 同名探针配置 |
| `GARDEN_VAULT_TOKEN` | **必填**（非空且必须能 `ls-remote` 到 Vault HEAD） | 只读 fine-grained PAT，**仅授权私有库 `rebron1900/Obsidian` 的 `Contents: Read`**；用于克隆花园与 `55-Blog/` 快照 | **不是 `GITHUB_TOKEN`**（权限分离：这个只读 Vault，`sync-hub` 的 `GITHUB_TOKEN` 只写 astro-book Actions）。过期/被吊销会让**所有非跳过构建（含 `sources=blog`）**在 `Resolve garden vault HEAD` 失败阻断 |
| `INTERVALS_ICU_API_KEY` | 含 `intervals` 或 `health` 源同步时必填（全量/周日全量必用） | intervals.icu 运动与 wellness 同步 API Key（Basic 认证 `API_KEY:<key>`） | **与 E 组 `astro-sync-hub` 的 `INTERVALS_ICU_API_KEY` 同一把上游 Key**（`health` 也共用），轮换要两边同步改 |
| `INTERVALS_ICU_ATHLETE_ID` | 有代码/默认或需指定运动员时配（标识非严格密钥，但仍按 Secret 管理） | intervals.icu 运动员 ID（未显式设时 CI 侧由配置/默认逻辑处理，Worker 探针默认 `'0'` 语义见 E 组说明——建议显式配置避免探错账号） | 若改账号，`INTERVALS_ICU_API_KEY` 也要对应新账号；同步改 Worker 侧同名值 |
| `NEODB_TOKEN` | 同步 `neodb` 源时必填（Worker 探针缺它报 `missing`） | NeoDB 书影音 shelf 同步读取凭据 | **与 E 组 `astro-sync-hub` 的 `NEODB_TOKEN` 配对轮换**（`probeNeodb` 拉 `/me/shelf/<shelf>?page=1` 要带 Bearer） |
| `GOTOSOCIAL_URL` | `memos` 源按 GTS 模式同步/探测时需要（与 TOKEN 成对） | GoToSocial 实例地址（Mastodon 兼容 API） | **三件套整体配对**：`GOTOSOCIAL_URL` + `GOTOSOCIAL_TOKEN` + `GOTOSOCIAL_ACCOUNT_ID`；Worker 探针若只配 URL 或只配 TOKEN 会报 `missing`；CI 与 Worker 两侧同步改 |
| `GOTOSOCIAL_TOKEN` | 同上（成对必填） | GTS 访问令牌（Mastodon `Authorization: Bearer`） | 同上；泄露立即在 GTS 后台吊销重建并同时换 CI 与 Worker |
| `GOTOSOCIAL_ACCOUNT_ID` | GTS 账号 ID（可选加速：不配时探针调 `/verify_credentials` 现查，CI 同步亦可用） | 指定 GTS 账号 ID，避免每次探针多打一次身份查询 | 换账号时改；换 token 不换账号可不动 |
| `MAP_KMZ_URL` | 同步 `map` 源或启用 `map` 探针时必填 | 足迹 KMZ 文件地址（CI 同步下载 KMZ；Worker 探针只取它的 ETag/Last-Modified/Length 头） | **CI 与 E 组 Worker `MAP_KMZ_URL` 配对**：若 URL 带签名查询串且会过期，两端一起更新；Worker 探针要求响应至少带 `ETag`/`Last-Modified`/`Length` 之一 |
| `MODU_WEBDAV_URL` | 同步 `reading` 源时必填 | modureader 阅读数据只读 WebDAV **根地址（不带 `/modu` 后缀）** | **CI Secrets 与 E 组 Worker `MODU_WEBDAV_*` 三件套配对轮换**；URL 带不带尾斜杠均可（代码会归一），重复带 `/modu` 会变成 `/modu/modu/...` 404 |
| `MODU_WEBDAV_USER` | 同上（WebDAV 需要认证时） | WebDAV 用户名（Basic Auth） | 与 `MODU_WEBDAV_PASS` 成对，CI 与 Worker 同步改 |
| `MODU_WEBDAV_PASS` | 同上（WebDAV 需要认证时） | WebDAV 密码 | 同上 |
| `EMBY_BASE_URL` | 同步 `emby` 源时必填 | Emby 服务器内网/可达地址（只读访问，不写死在公开仓库里） | 改地址/端口时确认 GitHub runner 网络可达（Emby 走公网/内网穿透出口时）及 `EMBY_USER_ID` 在新实例有效；CI 侧配置（Worker 不跑 emby 数据同步，只用 Webhook） |
| `EMBY_USER_ID` | 同步 `emby` 源时必填 | Emby 用户 ID（标识） | 与 `EMBY_BASE_URL` 配套 |
| `EMBY_API_KEY` | 同步 `emby` 源时必填 | Emby API Key（只读查询观看记录） | 与 Emby 后台 API Key 配对轮换；**与 `EMBY_WEBHOOK_SECRET`（E 组）不同**，后者是 Emby Webhook 插件回调共享口令 |
| `LISTENBRAINZ_USER` | 非密钥（GitHub 这里存 Secret 只为管理统一） | ListenBrainz 用户名；CI 未设时回退代码默认用户名（公开接口，不需要 API Key） | 若改用户名，**CI `LISTENBRAINZ_USER` 与 Worker `LISTENBRAINZ_USER` 一起改**，否则探针与同步看两个账号 |
| `PHOTOS_API_BASE` | 可选，默认 `https://less.190102.xyz:4433/api/photos` | 相册公开清单 API 基址（CI `photos` 源读取 `/public-manifest`；`sources/photos.mjs` 默认 URL 同此） | 若改自建域名/路径，确认末尾不带 `/public-manifest`（同步代码自己拼路径）；NAS 离线时同步源为 `optional`，保留旧 `photos.json` |
| `PHOTOS_SYNC_TOKEN` | 与 photo-api 配对（photo-api 配了它则 CI **必填**，否则 `/public-manifest` 401） | CI 拉取相册公开清单的只读令牌（请求头 `X-Sync-Token`） | **两端同名同值铁律**：GitHub Secret `PHOTOS_SYNC_TOKEN` ↔ F 组 `photo-api` 的 `PHOTOS_SYNC_TOKEN`。轮换必须两边同一窗口改完，改后立即触发一次 `sources=photos` 验证不返回 401 且未意外清空清单（`photos` 同步有三层公开过滤） |
| `VPS_HOST` | 部署到 `main` 必填 | VPS 地址（生产为 `182.254.147.27`，域名/变量化管理） | 改 VPS 迁移时与 `VPS_USER`、`VPS_PORT`、`VPS_SSH_PRIVATE_KEY` 以及 VPS 上 `/var/11ty-data` 目录、Nginx root 配套；先由 1900 备好新机再改 Secret |
| `VPS_PORT` | 部署必填（SSH 端口） | SSH 端口 | 与 VPS `sshd_config` 一致 |
| `VPS_USER` | 部署必填 | SSH 登录用户（对 `/var/11ty-data` 有写权限） | 与 `VPS_SSH_PRIVATE_KEY` 配对；确认该用户对目标目录有写权限且不会破坏 `755/644` |
| `VPS_SSH_PRIVATE_KEY` | 部署必填 | CI `rsync` 用的 SSH 私钥（写入 `~/.ssh/id_rsa`，权限 `600`） | 轮换时先把**新公钥**加到 VPS 目标用户的 `authorized_keys`（保留旧公钥）→ 更新 GitHub Secret → 跑一次部署验证 → 再删旧公钥；切勿先删旧公钥造成锁死。目前 CI 写 `StrictHostKeyChecking no`（待加固见部署手册 §5.3） |
| `FEDI_PUBLISH_SECRET` | 可选（缺失时脚本安全跳过并 exit 0） | CI 调联邦宇宙发布桥接 Worker 的认证密钥（`scripts/publish-fedi.mjs`） | **与 Callit `fedi-bridge` Worker（id `60039500-f499-48b4-8880-783f29e40b0a`）的 `TRIGGER_SECRET` 配对**（bridge 复用 `gts-tg-notify` 相关密钥配置）。轮换需同步改 `fedi-bridge` 与该 Secret |

---

## 4. B 组：GitHub Actions Variables（非密）

存放位置：GitHub `Settings → Secrets and variables → Actions → Variables`。

| 变量名 | 允许值 / 默认 | 行为与风险 |
|---|---|---|
| `BLOG_SOURCE` | `ghost` 或 `obsidian`；未设置/空时回退 `'ghost'` | 决定非 `blog` 请求构建用哪套博客内容源（`ghost.json` vs Vault `55-Blog` 快照 `blog-obsidian.json`）。**当前线上实际源为 `obsidian`，变量字面值待核实**（见 §2）。`sources` 含 `blog` 会无视本变量强制 `obsidian` 并部署上线 |

补充：`actions` 相关非密输入在 `ci.yml` `workflow_dispatch.inputs` 里定义（`full` bool、`sources` string），它们不是 Variable；CI `target` 信息（`GITHUB_REPO`、`GITHUB_WORKFLOW`、`GITHUB_REF`）在 Worker 侧属于 E 组配置。

---

## 5. C 组：前端构建期公开变量（`import.meta.env`）

> [!CAUTION]
> `PUBLIC_*` 变量会被打包进公开客户端 JS/CSS/HTML，**严禁把私钥、API Secret、管理口令放进任何 `PUBLIC_*`**。它们只在 `yarn build` 时读取，改后必须重新构建部署才生效（浏览器端不会动态读取 CI 环境）。

| 变量名 | 默认值 / 来源 | 用途与约束 |
|---|---|---|
| `PUBLIC_MAP_KEY` | 由 CI `Prepare build environment` 把 `.env` 里的 `MAP_KEY=` 改名为 `PUBLIC_MAP_KEY=` 生成 | Mapbox 公开访问 token（地图底图/样式）。**改名关系铁律**：源配置叫 `MAP_KEY`（在 `CONFIG_FILE` 里），前端只认 `PUBLIC_MAP_KEY`；改名后 sed 只在 `^MAP_KEY=` 行首生效，所以 `CONFIG_FILE` 里该行必须顶格以 `MAP_KEY=` 开头，且不要另写 `PUBLIC_MAP_KEY=` 又被覆盖混淆。必须在 Mapbox 控制台限制允许的域名 |
| `PUBLIC_PHOTOS_API_BASE` | 默认同源 `/photos-api` | 相册页面与后台前端调用的 API 基址；生产同源经 Nginx 反代到 `photo-api`（Worker `COOKIE_PATH` 默认 `/photos-api` 与之对应） |
| `PUBLIC_REACTIONS_API_BASE` | 代码内默认接口地址（Callit `reactions` 等） | 文章点赞/反应接口基址（公开读/写互动，配合限流与防刷，不放 secret） |
| `PUBLIC_STATS_API_BASE` | 代码内默认接口地址（Callit `site-stats`，Worker id `6eb3b71c-5a68-4219-b3e4-1ff946fd524d`） | 全站 PV/点赞统计接口基址（公开读，不放 secret） |
| `CDN_URL` | `.env` / 环境变量（`CDN_` 前缀也在 `.env` 白名单） | 静态资源 CDN 前缀（非密）；改了同样需重新构建 |

另注：构建期服务端变量 `BLOG_SOURCE` 由 CI `Resolve blog source` 写入 `$GITHUB_ENV` 供 Astro 构建读取（非 `PUBLIC_*`，不会直接作为前端公开环境变量名暴露，但生成的页面数据当然公开）。`process.env.BLOG_SOURCE` 与 `vars.BLOG_SOURCE` 关系见 §2。

---

## 6. D 组：本地 `.env` 与 `CONFIG_FILE`（白名单与手工脚本专用变量）

### 6.1 `.env` 加载白名单前缀（`sync-data.mjs` 的 `loadEnv()`）

`sync-data.mjs` 从 `./.env`（或 `SYNC_ENV_FILE` 指定路径）加载环境变量时按**前缀白名单**放行（防止任意键污染进程环境）。CI 里 `Sync data` 步骤先把 `${{ secrets.CONFIG_FILE }}` 原样写入 `./.env` 再调用脚本。

允许前缀：`GHOST_`、`NEODB_`、`FLUX_`、`MAP_`、`CDN_`、`INTERVALS_`、`GOTOSOCIAL_`、`MEMOS_`、`MODU_`、`LISTENBRAINZ_`、`EMBY_`、`PHOTOS_`。

> [!CAUTION]
> **`FLUX_URL` / `FLUX_KEY`（以及 `GHOST_*`、`MEMOS_*` 具体项）不在 `ci.yml` 的独立 Secret `env:` 列表里。**
> CI 跑 `flux` 同步靠的是 `CONFIG_FILE` 写进 `./.env` 提供它们；而 `astro-sync-hub` 的 `flux` **探针**读的是 Worker 自己 `config.local.json` 里的 `FLUX_URL`/`FLUX_KEY`（线上 `/health` 显示 `flux: configured` 只代表 Worker 侧配好了）。所以会出现「Worker 探针正常探测到变化，但 CI `sync` 因 `CONFIG_FILE` 缺 `FLUX_KEY` 失败/保留旧数据」或反过来的分裂现象。改 `FLUX_*` 时必须同时核对 **GitHub `CONFIG_FILE`** 与 **Worker `config.local.json`** 两处。

注意与 `loadEnv` 白名单的关系：`ci.yml` 的 `Sync data` step 已经通过 step `env:` 显式注入了 `INTERVALS_*`、`NEODB_TOKEN`、`GOTOSOCIAL_*`、`MAP_KMZ_URL`、`MODU_*`、`EMBY_*`、`LISTENBRAINZ_USER`、`PHOTOS_*` 等进程环境变量（进程 env 优先于 `.env` 文件值）；`CONFIG_FILE` 主要兜底未单列进 step `env:` 的键（如 `FLUX_*`）与构建期 `MAP_KEY`（经 `Prepare build environment` 改名为 `PUBLIC_MAP_KEY`）。

### 6.2 脚本级辅助变量（手动脚本与本地调试）

| 变量名 | 默认 | 说明 | 自动性 |
|---|---|---|---|
| `PHOTO_RATINGS_API_BASE` | `https://1900.live/photos-api`（代码内默认值） | `sync-photo-ratings.mjs` 评分快照源基址，公开接口无需密钥 | 仅手动 `yarn sync:ratings` |
| `NEODB_API_URL` | NeoDB 官方 API（脚本内置默认） | `sync-book-descriptions.mjs` 书籍简介源基址（公开 GET，无需 token） | 仅手动 `node scripts/sync-book-descriptions.mjs`（Worker 侧 `NEODB_API_URL` 同名默认同理） |
| `SYNC_ENV_FILE` | `./.env` | 指定 `sync-data.mjs` 读取的 env 文件路径（本地用不同 profile 时方便，不要指向会被 git 提交的文件） | 手动指定 |
| `SYNC_FULL` | CI 由触发类型决定（`'1'`/`'0'`） | 全量校正标志（忽略轨迹缓存、强制同步分支逻辑）；CI 由 `full=true` 或周日 schedule 写入 | 本地手动可 `SYNC_FULL=1 yarn sync:data`（写本地数据文件，慎用） |
| `BLOG_VAULT_DIR` / `BLOG_REPORT_DIR` | CI 传 `.garden/vault` 与 `.blog-migration-out/reports` | `sync-blog.mjs` 读取本地 Vault 克隆目录与报告输出目录（CI 不提交报告与原始快照） | CI 自动；本地跑 `yarn sync:blog` 需显式指向本地 Vault 路径 |
| `GARDEN_VAULT_DIR` | CI 传 `.garden/vault` | `sync:garden` 的 Vault 根目录 | CI 自动 |

---

## 7. E 组：Callit `astro-sync-hub` Worker 配置

存放位置：线上 Worker（id `a12565ad-37bc-467c-9ca6-82344a6db8b1`）目录 `config.local.json` 或进程 env（env 优先，空串视为未设置）。
**权限铁律**：`config.local.json` 含密钥，不要把内容贴出来；代码文件 `main.js` 在 btrfs + nsjail 下需 `644`（详见 [外部同步与触发中枢](./external-sync-and-triggers.md) §1 权限边界）。

### 7.1 触发与鉴权（`pick` 读取）

| 变量名 | 必填 / 默认 | 用途 | 配对 / 轮换关系 |
|---|---|---|---|
| `GITHUB_TOKEN` | **自动派发必填**（缺失时 flush 返回 503 `blocked`/`github_token_missing`，队列保留） | 调 GitHub `workflow_dispatch` API 的 fine-grained PAT | 权限应为 **仅 `rebron1900/astro-book` 仓库的 `Actions: Read and write`**（不要给它 `contents:write` 之外的仓库权限，更不能用只读 Vault 的 `GARDEN_VAULT_TOKEN` 代替——实测拿它访问 Obsidian 私库会 404 属预期权限隔离）。轮换时只换 Worker 这一处；`GITHUB_REPO`/`REF` 不变则无需改其它端 |
| `GITHUB_WEBHOOK_SECRET` | `/obsidian` 接收必填（缺则该端点 503） | 校验 GitHub Vault push 的 HMAC-SHA256 签名（或备用 secret） | **配对对象：GitHub 私有库 `rebron1900/Obsidian` → `Settings → Webhooks` 里指向 `/api/astro-sync-hub/obsidian` 那条 Webhook 的 Secret**。轮换先改仓库 Webhook 还是先改 Worker 会有一瞬 401——选低峰期连续改完，改后 GitHub Webhook 页面「Redeliver ping」或下一次真实 push 看 200 |
| `GHOST_WEBHOOK_SECRET` | `/ghost` 接收必填（缺则 503） | 校验 Ghost `X-Ghost-Signature` | 与 Ghost Admin → Settings → Advanced → Integrations → Custom integration 的 Webhook Secret 配对（Ghost 签名兼容 `sha256=<hex>` 及带 `t=`、`id=` 拼法）。若按迁移计划停 Ghost 回调，优先**停用对应 Webhook**而非删 Ghost 容器（见部署/迁移计划） |
| `EMBY_WEBHOOK_SECRET` | `/emby` 接收鉴权用（`/emby` 验 secret） | Emby Webhook 插件回调口令 | 与 Emby Webhook 插件里填的 URL secret/参数配对；与 `EMBY_API_KEY` 是两回事 |
| `TRIGGER_SECRET` | **管理端点与 `/photos` 必填**（缺则 `/photos` 503、admin 端点 401） | `/flush`、`/status`、`/probe` 鉴权（接受 Cron 除外）及 `/photos` 一键发布鉴权 | **三方配对铁律**：① 本 Worker `TRIGGER_SECRET` ↔ ② F 组 `photo-api` 的 `SYNC_HUB_SECRET`（photo-api 以 `X-Trigger-Secret` 调 `/photos`）↔ ③ 任何手动/脚本调用管理端点使用的 secret。轮换必须同步改 Worker 与 `photo-api` 的 `SYNC_HUB_SECRET`，否则相册后台「一键发布」立刻 401 |

### 7.2 目标仓库、白名单与防抖参数

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `GITHUB_REPO` | `rebron1900/astro-book` | dispatch 目标仓库（owner/repo） |
| `GITHUB_WORKFLOW` | `ci.yml` | dispatch 的 workflow 文件名（不是显示名 `CI`，必须是文件名） |
| `GITHUB_REF` | `main` | dispatch 目标分支（必须与线上 `ci.yml` 所在分支一致；改成非 main 分支意味着该分支 `ci.yml` 也要认识 `sources` 里的所有源） |
| `VAULT_REPO` | `rebron1900/Obsidian` | `/obsidian` 只接受这个仓库的 push（忽略 `astro-book` 防自激） |
| `VAULT_BRANCH` | `main` | `/obsidian` 只接受该分支 push |
| `VAULT_GARDEN_PREFIXES` | `22-Knowledge/,34-Bases/Books/,index.md,99-Rsources/Assets/` | 命中入队 `garden` 的前缀列表（逗号分隔） |
| `VAULT_BLOG_PREFIXES` | `55-Blog/` | 命中入队 `blog` 的前缀列表 |
| `VAULT_WATCH_PREFIXES` | 旧键（当前线上 `legacy:false` 未用） | 兼容键：若设置会按 blog 前缀拆成 garden/blog（拆分结果在 `/health` 以 `watch.legacy:true` 提示）。迁移完后建议清空/移除旧键，避免新加的 `VAULT_GARDEN_PREFIXES` 与旧逻辑混淆 |
| `DEBOUNCE_SEC` | `180`（范围 5–3600s） | 源静默防抖秒数（线上 `/health` 实测 180） |
| `MAX_WAIT_SEC` | `600`（范围 10–86400s） | 自首次入队最大等待秒数（线上 `/health` 实测 600） |
| `EMBY_EVENTS` | 8 类默认列表 | 逗号分隔，覆盖默认 Emby 事件白名单（见触发手册 §4.4） |

### 7.3 探针与告警配置

| 变量名 | 默认值（线上实测差异见触发手册 §6） | 配对 / 备注 |
|---|---|---|
| `GOTOSOCIAL_URL` / `GOTOSOCIAL_TOKEN` / `GOTOSOCIAL_ACCOUNT_ID` | 无默认（探针 mode 取决于是否配 GTS；线上凭据为 `gotosocial`） | **与 A 组 GitHub Secrets 同名项配对**：CI 真正拉 memos 数据用它们，Worker 探针用它们测最新一条指纹。换 GTS token 必须两边同步换 |
| `MODU_WEBDAV_URL` / `MODU_WEBDAV_USER` / `MODU_WEBDAV_PASS` | 无默认（线上 `reading` 探针 `configured`） | **与 A 组同名三件套配对**；`MODU_WEBDAV_URL` 为 WebDAV 根（不带 `/modu`） |
| `NEODB_TOKEN` | 无默认（线上 `neodb` 探针 `configured`） | **与 A 组 `NEODB_TOKEN` 配对** |
| `NEODB_API_URL` / `NEODB_SHELVES` | `https://neodb.social/api` / `complete` | 自定义 NeoDB 实例或监测 shelf 列表时配；改 shelf 要和 CI 数据口径对齐，否则探到了 CI 不同步的 shelf 会空跑 |
| `INTERVALS_ICU_API_KEY` / `INTERVALS_ICU_ATHLETE_ID` | 无 Key 默认 / Athlete ID 默认 `'0'`（代码默认） | **与 A 组同名项配对**（`intervals` 与 `health` 两个探针共用同一 Key 和 Athlete ID；`INTERVALS_ICU_API_KEY` 同时用于两者，缺一不可） |
| `FLUX_URL` / `FLUX_KEY` | 无默认（线上 `flux` 探针 `configured`） | **与 GitHub `CONFIG_FILE` 内的 `FLUX_URL`/`FLUX_KEY` 配对**（见 §6.1 红字）。Worker 请求头用 `X-Auth-Token: <FLUX_KEY>`（Miniflux API 认证头） |
| `MAP_KMZ_URL` | 无默认（线上 `map` 探针 `configured`） | **与 A 组 `MAP_KMZ_URL` 配对** |
| `MEMOS_URL` | 代码默认旧 Memos 公开 API 地址（仅未配 GTS 时回退使用） | 公开只读兜底；一旦配了 GTS URL+TOKEN 就走 GTS 不再用它 |
| `RANK_URL` | 代码默认 `https://divine-cell-831a.me-d1b.workers.dev/` | `rank` 探针目标；改它需确认 CI `rank` 源（`scripts/lib/sources/rank.mjs` 内写死默认 URL，目前 CI 侧不吃 `RANK_URL` 同名 env——见 `rank.mjs` 常量）只改 Worker 探针会导致探针和同步看不同地址，**默认两边保持一致、不要单独改一边** |
| `LISTENBRAINZ_USER` | 代码默认用户名（`listenbrainz` 凭据状态为 `public`） | **与 A 组 `LISTENBRAINZ_USER` 配对**（公开 ListenBrainz 用户名，非密钥） |
| `PROBE_INTERVALS` | 代码默认各源周期（线上已被覆盖，实测值见触发手册 §6 表） | 格式 `memos=1800,rank=7200`；**只接受 `PROBE_SOURCES` 内的合法源名且秒数 >0**，未知源名/非法值静默忽略。改完调 `/health` 看 `probe.intervalsSec` 核实，不要只看文件 |
| `PROBE_TIMEOUTS` | `memos=10000`（其它源走默认 5000ms） | 格式 `memos=11000,neodb=6000`；单请求上限被夹在 500ms–11500ms。`/health` `timeoutsMs` 只显示非默认覆盖项 |
| `PROBE_ROUND_TIMEOUT_MS` | 默认 `6000`（有慢源到期自动抬到慢源预算+1s，封顶 `12000`） | **显式配了这个键会变成硬上限**（不再自动为慢源放宽）！设成过小值会让慢源永远超时被掐。非明确需要不要手动配 |
| `PROBE_ENABLED` | 默认全部 9 个 `PROBE_SOURCES` | 逗号分隔启用列表（线上实测 9 个全开）。把源从 `PROBE_ENABLED` 拿掉只是不自动探，源本身仍可被手动 `/probe?source=x` 调起 |
| `TG_BOT_TOKEN` | 无默认（线上 `telegram` 凭据 `configured`） | 死信告警机器人 token（**只写变量名，任何文档/日志禁止写值**）。建议用承序双向机器人 token（`TG_BOT` 体系）而非纯通知旧机器人，以便收告警后直接回复；必须与老板全局 TG 通知约定一致 |
| `TG_CHAT_ID` | 默认老板私聊 `5078412276`（chat id 非密钥） | 死信告警接收会话（与全局规则一致：发承序双向机器人私聊） |
| `DEAD_ALERT_RETRY_SEC` / 未配置重试探针间隔 | 默认 `30` 秒（补发间隔）/ 未配 token 时每 1800s（30 分钟）探一次 | 测试时曾用 `DEAD_ALERT_RETRY_SEC=1` 验证重试上限；生产用默认即可，避免对 TG API 高频重试 |

---

## 8. F 组：Callit `photo-api` Worker 配置（相册后端）

- 源码工作目录：`/data/workspace/bots/守航/photo-api-next`（TypeScript 分层源码，**`dist/main.js` 是构建产物、禁止手改**）；线上运行在 Callit（Worker id `94da5260-b095-4a3b-b4b0-faf7a07b2a21`，路由 `/api/photos/*`），Nginx 在同源 `/photos-api/*` 反代到它。
- 全部变量可写进该 Worker 的 `config.local.json` 或进程 env（**env 优先，空串视为未设置**）；schema 唯一真源在源码 `src/contracts/config.ts`（README 契约表与 `validate-contracts` 门禁对齐）。`GET /api/photos/health` 只报 `configured/missing`，不回显密钥。
- 浏览器上传流程：管理员在 `/photos/admin/` 调 `POST /admin/uploads/presign` → 浏览器拿 **Presigned PUT URL 直传 Cloudflare R2**（二进制不过 Worker、也不需要 Astro/VPS/GitHub 配任何 R2 写密钥）→ `POST /admin/photos/commit` 写元数据。

### 8.1 R2 对象存储（核心密钥在这里，不在 GitHub）

> [!CAUTION]
> **R2 生产值 ≠ 代码/README 默认值，混用会把照片传到错误的桶或拼出 GoToSocial 域名的死链。**
> - **生产实际值（运维事实）**：公开桶 **`astro-photos-public`**，公开访问域名 **`https://photos.996288.xyz`**，私有桶 **`astro-photos-private`**。
> - **代码默认值（`src/contracts/config.ts` 与 README 表格）**：公开桶默认 **`gotosocial`**（这是另一个桶！），公开域默认 **`https://s3.996288.xyz`**（该域名指向 GoToSocial 媒体桶，对 `astro-photos-public` 的对象会返回 **404**）。私有桶默认 `astro-photos-private` 碰巧与生产一致，但公开桶与公开域若漏配就会指错。
> - 验证过的旁证：`s3.996288.xyz` 对 `astro-photos-public` 对象返回 404；`photo-api` 当前 `R2_PUBLIC_BASE` 生产配置是 `https://photos.996288.xyz`。改 Worker 配置时务必保持 `R2_PUBLIC_BUCKET=astro-photos-public` 与 `R2_PUBLIC_BASE=https://photos.996288.xyz` 成对一致。

| 变量名 | 必填 / 代码默认值 | 说明与配对 |
|---|---|---|
| `R2_ACCOUNT_ID` | 代码默认已内置当前 Cloudflare 账户 ID（32 位 hex，源码 `src/contracts/config.ts` 可查；非密钥但属账户标识，本文用 `<cloudflare-account-id>` 代指不重复字面量） | Cloudflare 账户 ID；与下面 S3 凭证属于同一 Cloudflare 账户，换账户时整套 R2 四项一起换 |
| `R2_ACCESS_KEY_ID` | **必填**（密钥） | R2 S3 API Token 的 Access Key ID | 
| `R2_SECRET_ACCESS_KEY` | **必填**（密钥） | R2 S3 API Token 的 Secret Access Key | 
| `R2_ENDPOINT` | 默认 `https://<account>.r2.cloudflarestorage.com`（`<account>` 代入 `R2_ACCOUNT_ID`） | S3 兼容端点；仅本地 mock 或特殊网络覆盖 | 
| `R2_PUBLIC_BUCKET` | 默认 `gotosocial`（**生产必须配成 `astro-photos-public`**） | 公开原图/缩略图/视频桶 | 
| `R2_PRIVATE_BUCKET` | 默认 `astro-photos-private`（生产同值；无自定义域、关闭 r2.dev） | 私有照片桶与元数据备份桶（`backups/` 前缀） | 
| `R2_PUBLIC_BASE` | 默认 `https://s3.996288.xyz`（**生产必须配成 `https://photos.996288.xyz`**） | 公开桶自定义域（公开 URL 拼接前缀，尾斜杠代码会归一） | 
| `PUBLIC_PHOTO_PREFIX` | `photos/pub/` | 公开桶内照片 key 前缀（避免碰 GoToSocial 同账户旧对象） | 
| `PRIVATE_PHOTO_PREFIX` | `photos/priv/` | 私有桶内照片 key 前缀 | 
| `BACKUP_PREFIX` | `backups/` | 元数据快照在私有桶里的前缀（`/admin/backup` 写 `photos-meta-<ts>.json` 与 `latest.json`） | 
| `PRESIGN_TTL_SEC` | `600`（允许 60–3600s） | 浏览器直传 Presigned PUT 有效期 | 
| `PRIVATE_GET_TTL_SEC` | `180`（允许 60–3600s） | 私密图预览短效 GET URL 有效期 | 
| `MAX_UPLOAD_BYTES` | `41943040`（40 MiB，允许 1MiB–200MiB） | 单张原图上传上限 | 
| `MAX_VIDEO_BYTES` | `104857600`（100 MiB，允许 1–500MiB） | Live Photo 视频上限（presign 服务端权威校验） | 

**非环境变量但必须运维配置：Cloudflare R2 CORS**

- R2 CORS 规则在 **Cloudflare 后台（R2 → 桶 Settings → CORS policy）或 Cloudflare API** 单独维护，不在 `config.local.json`、也不在 Astro 仓库里。
- 生产 `astro-photos-public` 的 read 与 upload 规则需放行线上源 `https://www.1900.live`（以及需要的 `https://1900.live`、本机开发源 `4321/4805/4808` 等，按实际上传/读取页面来源核对）。`astro-photos-public` 与账户 ID 已在 2026-12-19 加入 `https://www.1900.live` 并回读生效。
- **传播窗口**：R2 CORS 改动后 Cloudflare 边缘缓存有传播延迟，已缓存的旧响应最长约 **4 小时**（对象缓存 `max-age=14400`）可能仍带旧 ACAO 头。改完 CORS 立刻测浏览器上传失败时，先看响应 `access-control-allow-origin` 是不是旧缓存（换带随机 query 的新 URL 测，或等缓存过期），不要反复盲改规则。
- S3 写入 Access Key（如 R2 管理 token）只对授权桶有效——例如仅对 `astro-photos-public` 有效的 key 写别的桶会 403/404，不要以为一个 key 通吃所有桶。

### 8.2 管理员鉴权、Cookie 与 CORS

| 变量名 | 必填 / 默认值 | 说明与配对 |
|---|---|---|
| `ADMIN_PASS_HASH` | **生产必填**（密钥级敏感哈希，但比明文强） | scrypt 口令哈希，格式 `scrypt$<N>$<r>$<p>$<salt-base64>$<hash-base64>`（参数示例 `N=16384, r=8, p=1`）。用源码 README 给的 `node:crypto` `scryptSync` 命令本地生成后填入，**不保留明文口令**。后台登录限流：15 分钟 5 次失败锁定、全局 15 次锁定 |
| `ADMIN_PASSWORD` | 默认无（**仅本地 mock**） | 配合 `ALLOW_PLAIN_ADMIN_PASSWORD=1` 的本地测试明文口令；**生产严禁配置** |
| `ALLOW_PLAIN_ADMIN_PASSWORD` | 默认 `'0'` | **生产必须保持 `'0'`**（防误开明文口令后门） |
| `COOKIE_SECURE` | 默认 `'1'` | 生产 HTTPS 必须 `1`（Cookie 仅 HTTPS 传输）；仅本地 `http://` 联调可临时设 `0` |
| `COOKIE_PATH` | 默认 `/photos-api` | 与生产同源反代路径一致（Cookie 名 `pb_admin_sid`）；若改 Nginx 反代前缀必须同步改它，否则浏览器不携带 Cookie 导致后台 401。本地 mock 常用 `/` |
| `CORS_EXTRA_ORIGINS` | 默认已内置线上 `1900.live` 相关来源与本地 `4321/4805/4808`（源码契约含基础白名单） | 额外放行 Origin（逗号分隔）。新增前端域名同时注意浏览器 Cookie 模式写操作的 CSRF 校验：同源 Cookie 写请求要求合法 `Origin` 与头 `X-Requested-With: photo-admin`（Bearer 模式不受 CSRF 限制） |

### 8.3 发布联动与 CI 读取配对

| 变量名 | 默认值 | 说明与配对 |
|---|---|---|
| `SYNC_HUB_URL` | `https://less.190102.xyz:4433/api/astro-sync-hub` | `/admin/publish` 与 AI 自动发布转发目标（基址，不含 `/photos` 子路径，代码自行拼接） | 
| `SYNC_HUB_SECRET` | 无默认（必须与 hub 一致才能发布） | **与 E 组 `astro-sync-hub` 的 `TRIGGER_SECRET` 严格同值**（作 `X-Trigger-Secret` 发送）。轮换配对见 §7.1 | 
| `GITHUB_TOKEN` | 可选（仅立即发布 fallback 用） | photo-api 兜底直接调 GitHub `workflow_dispatch` 的 token（需对 `astro-book` 有 `Actions: RW`）；正常路径优先走 `SYNC_HUB_URL`，只有 fallback 才用它 | 
| `GITHUB_REPO` / `GITHUB_WORKFLOW` / `GITHUB_REF` | `rebron1900/astro-book` / `ci.yml` / `main` | fallback dispatch 目标，与 E 组对应三项保持一致 | 
| `PHOTOS_SYNC_TOKEN` | 无默认（未设置时 `/public-manifest` 不强制 `X-Sync-Token`） | **与 A 组 GitHub Secret `PHOTOS_SYNC_TOKEN` 严格同值**。一旦在 photo-api 设了它，CI 侧必须同步配置，否则 CI `photos` 同步 401（不过 `photos` 为 `optional` 源，会保留旧 `photos.json` 不炸站，但相册永远不更新） | 

### 8.4 AI 自动打标与告警（`AI_TAG_*`、`TG_*`）

AI 配置也可以在后台 `/admin/ai/config` 页面保存（保存后以 Redis KV 里的配置为准，优先级高于初始环境变量；后台 API 对 `AI_TAG_API_KEY` **只回显尾号**）。调小/轮换密钥时注意「环境变量已改但 Redis 里存的还是旧值」导致看似不生效。

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `AI_TAG_ENABLED` | `'0'`（总开关默认关） | `'1'` 开启 AI 打标队列 |
| `AI_TAG_BASE_URL` | 无默认 | OpenAI 兼容网关基址（支持填到 `/v1` 或完整 `/v1/chat/completions`） |
| `AI_TAG_API_KEY` | 无默认（网关密钥，敏感） | 网关鉴权 Key；只经安全渠道写入，后台只回显尾号 |
| `AI_TAG_PRIMARY_MODEL` / `AI_TAG_FALLBACK_MODEL` | 无默认 | 主视觉模型 ID / 备用视觉模型 ID |
| `AI_TAG_PROMPT` | 内置中文 Prompt | 自定义标签提示词，支持 `{maxTags}` 占位符 |
| `AI_TAG_MAX_TAGS` | `3`（1–10） | AI 单张标签上限（手工/XMP 标签仍为 10） |
| `AI_TAG_AUTO_PUBLISH` | `'1'` | 打标队列清空后自动防抖触发发布（走 `SYNC_HUB_URL` + `SYNC_HUB_SECRET`） |
| `AI_TAG_TIMEOUT_MS` | `15000`（1000–30000ms） | 单次 AI 请求超时（适配 Callit 侧超时预算） |
| `AI_TAG_FAILURE_THRESHOLD` | `3`（1–20） | 主模型连续失败多少次后切备用模型/熔断 |
| `AI_TAG_COOLDOWN_MINUTES` | `15`（1–1440） | 冷却阶梯基数（15 → 30 → 60 分钟递增） |
| `AI_TAG_PRIMARY_PER_MINUTE` | `5` | 主模型每分钟调用上限 |
| `AI_TAG_PRIMARY_PER_DAY` | `200` | 主模型每日调用上限 |
| `AI_TAG_PRIMARY_LIMIT_ACTION` | `fallback` | 主模型触顶动作：`fallback`（转备用）或 `pause`（暂停队列） |
| `AI_TAG_FALLBACK_PER_DAY` | `100` | 备用模型每日硬上限 |
| `AI_TAG_MAX_RETRIES` | `3`（1–10） | 单张照片最大重试次数（手动打过的标签 `manual` 或非空标签默认拒绝覆盖，`409`，需 `force` 才强制） |
| `TG_BOT_TOKEN` / `TG_CHAT_ID` | 无默认（未配置时告警只写 Redis 状态不发 TG） | 预留告警通道变量名（**不写任何 token 值**）；若启用，与全局规则一致指向承序双向机器人与其私聊 chat id |

---

## 9. 密钥轮换速查（哪些必须一起改）

| 配对组 | 位置 1 | 位置 2（/3） | 漏改一端的典型症状 |
|---|---|---|---|
| 相册只读清单令牌 | GitHub Secret `PHOTOS_SYNC_TOKEN` | `photo-api` `PHOTOS_SYNC_TOKEN` | CI `photos` 拉取 401（`optional` 保留旧快照，页面看似「不更新」） |
| 一键发布触发口令 | `astro-sync-hub` `TRIGGER_SECRET` | `photo-api` `SYNC_HUB_SECRET` | 相册后台「一键发布」401，CI 无新 run |
| Vault Webhook 签名 | `astro-sync-hub` `GITHUB_WEBHOOK_SECRET` | GitHub `rebron1900/Obsidian` Webhook Secret | Obsidian push 全部 401，笔记改动不入队 |
| Vault 只读克隆 PAT | GitHub Secret `GARDEN_VAULT_TOKEN` | 无（GitHub PAT 本身） | 所有非跳过构建在 `Resolve garden vault HEAD` 失败（含 `sources=blog`） |
| sync-hub 派发 PAT | `astro-sync-hub` `GITHUB_TOKEN` | 无（GitHub PAT 本身，仅 `astro-book` `Actions: RW`） | flush 派发 GitHub 401/403 → 重试后退避/死信，TG 告警 |
| 私钥部署对 | GitHub Secret `VPS_SSH_PRIVATE_KEY`（私钥） | VPS 目标用户 `~/.ssh/authorized_keys`（公钥） | CI `Deploy to VPS` 权限拒绝（Permission denied publickey） |
| 相册发嘟密钥 | GitHub Secret `FEDI_PUBLISH_SECRET` | `fedi-bridge` Worker `TRIGGER_SECRET` | Fediverse 步骤 `exit code 1`（401/403），但站点整体仍绿（`continue-on-error`） |
| intervals / NeoDB / GTS / WebDAV / MAP_KMZ | GitHub 对应 Secrets（部分也经 `CONFIG_FILE`） | `astro-sync-hub` `config.local.json` 同名键 | Worker 探针正常入队，CI 同步失败或保留旧数据（或反之） |
| Flux RSS | GitHub `CONFIG_FILE` 里的 `FLUX_URL` / `FLUX_KEY` | `astro-sync-hub` `FLUX_URL` / `FLUX_KEY` | Worker `flux` 探针 `configured` 但 CI `flux` 同步失败；或 CI 正常但探针 `missing` 永不自动触发 |
| R2 公开桶坐标 | `photo-api` `R2_PUBLIC_BUCKET` = `astro-photos-public` | `photo-api` `R2_PUBLIC_BASE` = `https://photos.996288.xyz` | 两个必须成对；错配成默认 `gotosocial` / `s3.996288.xyz` 时图片 404 或传进错误桶 |

---

## 10. 写完后的脱敏自查口径

本文档遵循以下机械自查规则（交付方已在落盘后用脚本扫描全部 4 份 Runbook）：

- 无常见 token 前缀模式：`ghp_`、`gho_`、`ghs_`、`github_pat_`、`sk-`、`xox*`、`AKIA`、私钥 PEM 块头、非占位 `Bearer <长串>`。
- 无未截断的 32/40/64 位十六进制哈希或密钥串（历史锚点只写 7 位 git 短 SHA；`main.js` sha256 只写前 8 位加省略号 `36d3dd7e…`；Cloudflare Account ID 不写字面值）。
- 所有口令、密钥、签名示例均为 `<大写占位符>` 或变量名，不含真实凭据；不出现明文 `ADMIN_PASSWORD` 生产值、`scrypt$...$...` 实参哈希。
- 若后续有人补充真实 SHA 或账户 ID，请用 `scripts/check-docs.mjs`（T5 引入）与独立人工复核两道关再合入 `main`。
