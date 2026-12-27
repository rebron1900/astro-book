# 外部同步与触发中枢（Callit `astro-sync-hub`）Runbook

> 适用范围：`astro-book` 外部数据源变更检测、Webhook 接收、防抖合并队列、向 GitHub Actions 派发 `workflow_dispatch` 的调度中枢。
> 事实基线：2026-12-27 13:47–13:50（北京时间）直接通过 `less` 拉取线上 `main.js` 全文核对 + 请求线上公开 `/health` 实测。下文不含任何 token / secret 值。
> 红色警示说明：统一用 GitHub 原生 `> [!CAUTION]` 红色警告块表达「红字铁律」。
>
> 相关文档：[部署、CI 与回滚](./deployment-and-rollback.md)｜[环境变量与密钥](./env-and-secrets.md)｜[排障速查](./troubleshooting.md)｜[数据接入](../operations/data-ingestion.md)｜[博客双源](../architecture/blog-dual-source.md)｜[相册系统](../architecture/photos-system.md)｜[ADR-0002](../adr/0002-obsidian-dual-source-snapshot.md)

---

## 1. 真实部署位置与平台坐标

| 项目 | 实测值 |
|---|---|
| 平台 | Callit（less）自建 Serverless Worker 平台，Node 22.19.0 |
| 宿主机 | NAS `192.168.1.12`（btrfs `/vol1/1000`，挂载含 `trimacl`） |
| Docker / Arcane 项目 | `callit`（项目 ID `ee3daeb2-f65e-4075-9842-686bd091bb18`，容器端口映射 `40029 -> 3100`） |
| 宿主机目录 | `/vol1/1000/docker/callit`（数据 `./data`、Redis `./redis-data`） |
| 公网入口 | `https://less.190102.xyz:4433`（Nginx 反代；Callit 配置 `LOG_LEVEL=warn` 防止日志打印 Token） |
| Worker 名称 / ID | `astro-sync-hub` / **`a12565ad-37bc-467c-9ca6-82344a6db8b1`** |
| HTTP 路由前缀 | `https://less.190102.xyz:4433/api/astro-sync-hub/*`（也支持 `?action=` 调用） |
| 定时 Cron | ID **`388908311115730944`**，表达式 `* * * * *`（每分钟） |
| 队列存储 | Callit `kv`（底层 Redis，真实 key 带平台前缀 `callit:kv:<namespace>:`），Worker 内逻辑分组常量 `GROUP = "astro-sync"` |
| Worker 超时预算 | 平台 15s 硬超时预算（探针整轮上限 12s、派发请求超时 12s，二者不会叠在同一轮执行） |
| 线上目录文件 | `main.js`、`config.local.json`（含密钥，**永不回显全文**）、`package.json`，以及若干 `main.js.bak-*` 备份（`README` 与测试文件只留本地，不在线上目录） |

补充平台护栏（排障与改代码前必知）：

- **Cron 鉴权原理**：Callit 平台按 Cron 唤起 Worker 时 `request` 为空（无路径/方法/查询串），事件带 `event.trigger === "cron"`。代码 `isCronInvocation` 只在 `trigger === "cron"` **且**不带 `x-forwarded-for`、`x-real-ip`、`x-hub-signature-256`、`x-ghost-signature` 头时判定为真 Cron。外部 HTTP 请求即使自己加 `trigger=cron` 或伪造空 path，只要经反向代理带了 `x-forwarded-for` / `x-real-ip` 就不会被当 Cron 放行。
- **KV key 规则**：Callit KV 的 userKey 只允许 Unicode 字母/数字及 `: _ - . /`，**最长 128 字节**；超长或含非法字符会让 Worker 执行失败（`exit status 1`）。本 Worker 的 key（如 `q:listenbrainz`、`probe:state:listenbrainz`、`flush:deadAlertTry`）均为安全 ASCII 短键；改键名时不要塞长 SHA/标题/中文长串。
- **Redis 持久化边界**：Callit Redis 用 RDB（100 changes / 300s），AOF 与 maxmemory 未确认、无定期快照备份。队列属于「可重建的短期状态」，但死信后队列在 Redis 里能保留靠 `QUEUE_TTL_SEC`（7 天）等过期时间，长期无人处理可能自然过期。
- **nsjail / btrfs 权限坑（真踩过）**：`/vol1/1000` 上新建文件/目录会继承父目录权限，父目录为 `000` 时新建文件也是 `000`；Worker 在 nsjail 子 user namespace 里按 **other 权限位**判权。因此 `/vol1/1000/docker/callit/data` 树下 Worker 代码目录必须 **目录 `755`、`main.js` 等代码文件 `644`**，否则直接 500 / 执行失败。
  - **注意 `config.local.json` 不要一刀切 `chmod 600`**：若平台是在 nsjail 内按文件读取它，`600`（other 不可读）会导致读配置失败；它的读取主体若确为宿主侧 root 守护进程才可收紧。改权限前只读确认读取方，改完立刻请求 `/health` 实测。
- **平台运行其它事实**：请求体应用层不限制大小（`io.ReadAll`）、JSON 响应全缓冲、`headers` 是单值 map（一次只能返回一条 `Set-Cookie`）；`astro-sync-hub` 自身不依赖 Cookie。

---

## 2. 真源漂移红字铁律（改 Worker 前必读）

> [!CAUTION]
> **线上 `main.js` 才是真源！本地 `/data/workspace/bots/知行/astro-sync-hub/` 不是 git 仓库，且停在旧版。**
> - **线上实测**（2026-12-27 13:47 CST 重新拉取全文）：`main.js` **72,479 B**，SHA-256 前缀 `36d3dd7e…`（完整哈希现场用 `sha256sum` 算），共 1,717 行，`U+FFFD` 字符数为 **0**。包含 `listenbrainz` 探针、`blog`/`garden` 拆分与 `34-Bases/Books/`。
> - **本地参考目录**：`/data/workspace/bots/知行/astro-sync-hub/`（**无 `.git`**），`main.js` 仅 **67,680 B**（2026-12-12 旧版；有 `/photos` 端点，但**没有** `listenbrainz` 探针、没有 `blog`/`garden` 拆分、没有 `34-Bases/Books/`）。
> - **后果**：拿本地 67,680 B 旧版直接上传覆盖，会静默丢掉已上线的 `blog` 源拆分和 `listenbrainz` 探针；拿基于旧版生成的 `git apply` 补丁直接打线上文件，会因上下文失配失败或错位。

### 2.1 唯一允许的安全修改流程（6 步，缺一不可）

1. **拉线上基线到独立临时目录**（不要直接改知行旧参考目录）：通过 `less__get_worker_file`（`worker_id: "a12565ad-37bc-467c-9ca6-82344a6db8b1"`，`filename: "main.js"`）取线上 `main.js`，落盘 `work/main.js`，记录字节数、SHA-256、U+FFFD 计数。
2. **线上同目录备份**：在修改前把当前线上 `main.js` 原样写入 `main.js.bak-<yyyymmdd-hhmm>-<简短说明>`（例如 `main.js.bak-20261222-1812-pre-blog-split`）。**备份文件本身也要回读比对 sha256**，确认「备份 = 改前线上」才算有备份。
3. **在副本上改 + 本地测试**：在 `work/main.js` 上改；本地测试用与 `test/run.mjs` 相同的假 `callit` KV（不碰线上 Redis、不联网打 GitHub）跑全量测试并留原始通过数/耗时。测试断言源列表或白名单时，基线必须含线上已有的 `listenbrainz` 等全部特性。
4. **写回线上**：通过 `less__update_worker_file`（`filename: "main.js"`，`content` 为本地完整新文本）上传；若涉及新变量，先读线上 `config.local.json` 的键名列表（**只打印键名与非密配置，如 `PROBE_INTERVALS` 周期值、`VAULT_*` 前缀，绝不打印 token/secret 值**），保留原有全部键再改。
5. **回读字节级核对（防 less 通道 UTF-8 拆字）**：
   - less 文件读写通道**偶发把多字节 UTF-8 字符拆成 1–3 个 `U+FFFD`**（历史实测注释里的「入」「探」曾被拆坏，文件字节数多出 `3 × 替换符个数` 字节）。
   - 写回后必须 `less__get_worker_file` 重新拉取，检查：**`got === want`（逐字符严格相等）且 `Buffer.byteLength(got) === 预期字节数` 且 `sha256(got) === sha256(want)` 且 `!got.includes('\uFFFD')`**。
   - 若不一致（哈希不符或 U+FFFD 增加），不要猜哪里坏了，直接从本地已知完好的 `want` 重新上传一次再回读，直到逐字节相等；仍反复失败则停下排查，不要盲目连刷。
6. **线上只读冒烟**：请求公开 `GET /health` 确认 `ok:true`、`checks.kv === "ok"`、各凭据仍为 `configured`（不打印配置值）、`watch` 前缀符合预期；再看 `/status`（带鉴权）确认 `pending` / `flush` 正常。部署记录写入房间 `room_plan` 的 `deploy-*` 页，并把线上新 `main.js` 备份留档。

---

## 3. 配置读取与鉴权通用规则

### 3.1 配置来源优先级

`getConfig()` 的 `pick(key, fallback)` 顺序：

1. 进程环境变量 `process.env[key]`（非空白字符串才采用，自动 `.trim()`）；
2. 同目录 `config.local.json` 的 `local[key]`（同样非空白才采用，自动 `.trim()`）；
3. 代码 `fallback`。

所有布尔开关（如 `immediate`、`dry_run`、`retry`、`force`）统一认字符串 `'1'` 或 `'true'`（不区分大小写）。`config.local.json` 只在 Worker 本地/配置中，**绝不写进响应或日志**；`/health` 只返回 `configured/missing/public` 或 `gotosocial` 这类状态标签。

### 3.2 通用 secret 提取顺序

`secretFromRequest(req)` 按以下优先级取密钥：

1. HTTP 头 `X-Trigger-Secret`
2. 查询参数 `?secret=`
3. 查询参数 `?token=`

下文 curl 示例统一写占位符 `<TRIGGER_SECRET>` / `<WEBHOOK_SECRET>`，执行时从密钥管理器/安全注入环境变量读取，不要把真实值粘进聊天、工单或公开日志（含 `?secret=` 的 URL 会进访问日志，**优先用请求头 `X-Trigger-Secret` 而不是查询参数**，只有 GitHub/Ghost Webhook 配置本身要求时才用 secret 参数）。注意：`/obsidian` 校验的是 `cfg.githubSecret`（`GITHUB_WEBHOOK_SECRET`），`/ghost` 校验 `GHOST_WEBHOOK_SECRET`，`/emby` 校验 `EMBY_WEBHOOK_SECRET`，其它管理端点统一校验 `TRIGGER_SECRET`（**四者不要混用**）。

---

## 4. 端点、鉴权与入队事件规则

代码顶部常量（线上版）：

- `PROBE_SOURCES`（9 个）：`["memos","reading","neodb","intervals","flux","map","health","rank","listenbrainz"]`
- `QUEUE_SOURCES`（14 个，**真正的 flush 出队名单**）：`["ghost","emby","garden","blog","photos", ...PROBE_SOURCES]`
- `DATA_SOURCES`（12 个）：`["emby","memos","ghost","neodb","flux","intervals","health","map","reading","rank","imagemeta","listenbrainz"]` —— **声明后未引用的死代码（无害）**。它既不含 `garden`/`blog`/`photos`，也不是出队依据；看到它不要误以为 `blog`/`garden` 不会被 flush 消费。
- 入队源 `blog`、`garden`、`photos` 是**调度源**而非 `sync-data.mjs` 的数据源名（CI 在 Normalize 阶段把 `garden`/`blog` 转成构建标志；`photos` 在 CI `sources` 白名单里会触发照片清单同步）。

### 4.1 路由总表

| 路由（挂在 `/api/astro-sync-hub` 下；亦可用 `?action=`） | 方法 | 鉴权 | 作用与主要响应 |
|---|---|---|---|
| `/health` | GET | 公开（无鉴权） | 200 体检：`ok`、`worker`、`checks`（kv、githubToken、各 webhook/trigger secret 是否 `configured`）、`target`、`probe`（`enabled`/`intervalsSec`/`timeoutsMs`/`credentials`/`lastRun`/`states`）、`watch`、`debounceSec`、`maxWaitSec`、`lockTtlSec`、`pending`（队列非空源个数，非事件总数）。**不回显任何密钥值** |
| `/status` | GET | `TRIGGER_SECRET` 或真 Cron | 队列明细 `queue[]`（`source/count/first/last`）、累计计数 `eventsAccepted`、`lastRun`、`cronLastAt`（最近一次真 Cron 心跳 ISO 时间）、`probes`、`flush`（`attempts`/`retryInSec`/`deadLetter`/`deadAlert`/`deadAlertTry`/`lastError`）、`lockTtlSec` |
| `/obsidian`（别名 `/github`） | POST | `GITHUB_WEBHOOK_SECRET`：`X-Hub-Signature-256` HMAC-SHA256 或 secret | GitHub Vault push 分流到 `garden` / `blog`（详见 §4.2） |
| `/ghost` | POST | `GHOST_WEBHOOK_SECRET`：`X-Ghost-Signature` 或 secret | Ghost 内容变更入队 `ghost`（详见 §4.3） |
| `/emby` | POST | `EMBY_WEBHOOK_SECRET`：secret（及请求体事件过滤） | Emby 看完事件入队 `emby`（详见 §4.4） |
| `/photos` | POST | **`TRIGGER_SECRET`**（未配置返回 503 `trigger_secret_not_configured`） | photo-api 一键发布入队 `photos`；`?immediate=1`（或 body `immediate`）立即强制 flush（详见 §4.5） |
| `/flush` | GET | `TRIGGER_SECRET` 或真 Cron（真 Cron 空请求自动走此动作） | 防抖到期检查、跨源捎带派发；支持 `?dry_run=1` 与 `?retry=1`（详见 §5） |
| `/probe` | GET | `TRIGGER_SECRET` 或真 Cron | 手动跑轻探针：`?source=<源名>`（可空=全部到期源）、`?force=1`（忽略节流）、`?dry_run=1`（预览不写状态/指纹、不入队）；未知 `source` 返回 400 `unknown_source` 并附 `sources` 列表 |

通用错误语义：非允许方法返回 `405 method_not_allowed`；未鉴权返回 `401 unauthorized`；对应 webhook secret 未配置返回 `503 *_not_configured`；未匹配路径返回 `404 unknown_action` 与可用 `actions` 列表。

### 4.2 `/obsidian` 双 watch 前缀与保守放行

- **头与报文**：GitHub `X-GitHub-Event`（不区分大小写）：`ping` 返回 `200 {ok:true,pong:true}`；非 `push` 返回 `200 ignored:true reason:"event_not_push"`。
- **验签**：`X-Hub-Signature-256: sha256=<64位hex>`（对原始 body 做 HMAC-SHA256 后 `timingSafeEqual`）或 `secretFromRequest` 等于 `GITHUB_WEBHOOK_SECRET`。
- **仓库/分支白名单（防自激与误触发）**：
  - `repo` 非空且不等于 `cfg.vaultRepo`（默认 `rebron1900/Obsidian`）→ `200 ignored` `reason:"other_repository"`（**明确拒绝 `astro-book` 自身的 push**，否则构建产物仓库 push 会反过来触发构建造成自激）。
  - `body.deleted === true` → `200 ignored` `branch_deleted`。
  - `ref` 非空且不等于 `refs/heads/${VAULT_BRANCH}`（默认 `main`）→ `200 ignored` `other_branch`。
- **线上 `/health` 实测前缀（2026-12-27 13:47 CST）**：
  - `watch.garden` = `["22-Knowledge/", "34-Bases/Books/", "index.md", "99-Rsources/Assets/"]` → 入队 `garden`；
  - `watch.blog` = `["55-Blog/"]` → 入队 `blog`；
  - `watch.legacy` = `false`（当前未依赖旧键 `VAULT_WATCH_PREFIXES` 迁移结果）。
  - 前缀匹配语义：`matchesWatchPath` 会去掉路径前导 `/`，并把前缀尾部 `/` 去掉后做 `p === prefix || p.startsWith(prefix + "/")` 比较——所以 `index.md` 只匹配根目录 `index.md` 本身，`22-Knowledge/` 匹配整个目录树。
- **分流与保守放行**：
  - 无文件明细 / 可能丢明细（满足任一：`commits.length === 0`、`commits.length >= 2048`（GitHub push commits 上限截断）、提取到的 `added/modified/removed` 路径总数 `paths.length === 0`，例如合并提交）→ **保守同时入队 `garden` 和 `blog`**：202，`queued:["garden","blog"]`，`permissive:true`，`reason` 分别为 `no_commits` / `commits_truncated` / `no_file_details`。
  - 有明细：只命中 garden → `202 queued:"garden"` + `matchedPaths`（前 10 条）；只命中 blog → `202 queued:"blog"` + `matchedBlogPaths`（前 10 条）；两者都命中 → `202 queued:["garden","blog"]`（固定 `garden` 在前、`blog` 在后）+ 两个 `matched*` 数组 + `counts`。
  - 都不命中 → `200 ignored:true reason:"no_public_changes"`，附 `checkedPaths` 与 `watch` 列表（注意旧版 `reason` 是 `no_public_garden_changes`，新版已改名，写监控匹配时别只匹配旧字符串）。
  - 白名单配置键：新键 `VAULT_GARDEN_PREFIXES` / `VAULT_BLOG_PREFIXES`；旧键 `VAULT_WATCH_PREFIXES` 若仍在配置里会按 `55-Blog` 前缀拆成 blog、其余归 garden（`watch.legacy` 变 `true`；若拆完 garden 为空则回退默认 garden 列表，避免静默停发）。前缀列表配成空字符串/纯逗号也会回退默认值。

### 4.3 `/ghost` 事件过滤

- 事件来源：优先 `X-Ghost-Event` 头，否则 body `event`/`type`（小写归一）；无事件名时识别 Ghost 原生 `{post:{current,previous}}` 或 `{page:{current,previous}}`（`site` 等其它顶层键返回 `200 ignored` `reason:"event_not_relevant"`）。
- 只关心 `post.` / `page.` 前缀事件：`member.*`、`site.changed` 等噪音忽略。
- **纯草稿保存忽略**：`current.status` 为 `draft` 且不是「从 `published` 撤回为草稿（`previous.status === 'published'`）」时返回 `200 ignored` `reason:"ghost_draft_only"`；下线文章（draft ← published）与正式发布/更新放行入队 `ghost`。

### 4.4 `/emby` 8 类事件白名单

- 事件名来源：`X-Emby-Event` 头或 body 的 `Event` / `event` / `NotificationType`（统一 `.toLowerCase()`）。
- 默认白名单（代码 `DEFAULT_EMBY_EVENTS`，可用 `EMBY_EVENTS` 逗号覆盖）共 **8 类**：
  `playback.stop`、`playback.stopped`、`playback.complete`、`playback.completed`、`playback.finished`、`playback.scrobble`、`item.markplayed`、`markplayed`。
- 播放开始/暂停/进度（如 `playback.start`、`playback.progress`）不入队，返回 `200 ignored` `reason:"event_not_relevant"`；命中则入队 `emby`。

### 4.5 `/photos` 与 `immediate=1` 的区别

- 鉴权只用 `TRIGGER_SECRET`（**不是** `GITHUB_WEBHOOK_SECRET`）。它对应 `photo-api` 侧 `SYNC_HUB_URL` + `SYNC_HUB_SECRET`（两者值相等，轮换见 [环境变量与密钥](./env-and-secrets.md)）。
- 默认（`immediate` 未传或非 `1/true`）：`enqueue("photos")`，返回 `202 {ok:true, queued:"photos", count, firstAt, lastAt, flushInSec}`，进入正常防抖/捎带流程（防抖 180s 后由下一次 Cron flush 派发）。
- `?immediate=1`：入队 `photos` 后立即执行 `handleFlush(..., {force:true})`：**跳过防抖阈值**，把当前**所有 pending 源**（含 `photos` 及其它尚未到期源）一起立刻打包 dispatch。它仍受 `lock:flush` 互斥、死信/退避门控（未带 `retry=1` 时）约束。

---

## 5. 防抖、跨源捎带、快照出队与退避死信

### 5.1 入队、防抖与跨源捎带

- 队列键：每源 `q:<source>`（JSON：`{first, last, count}`，TTL 7 天）与累计计数器 `n:<source>`（TTL 30 天）。
- 每次 `enqueue` 把 `last` 更新为当前时间（首次入队保留 `first`），并 `clearFailure`（清除退避与死信标记及死信告警标记——**新内容事件本身就能解除上一轮的退避/死信**，让新变更具备派发资格）。
- 出队到期阈值（线上 `/health` 实测）：`DEBOUNCE_SEC = 180s`（自最近一次事件静默满 3 分钟）或 `MAX_WAIT_SEC = 600s`（自首次入队起最多等 10 分钟），满足 `now - last >= debounceMs || now - first >= maxWaitMs` 即到期。
- **跨源捎带（piggyback）**：`handleFlush` 只要发现 `due.length > 0`，就把**当前全部 pending 源（不只是到期的）**按 `source.localeCompare` 字母序排序，组装成 `ready` 列表，派发一次 `workflow_dispatch`：
  - 请求：`POST https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}/dispatches`（默认 `rebron1900/astro-book`、`ci.yml`，超时 `FETCH_TIMEOUT_MS = 12000`ms）。
  - body：`{"ref":"main","inputs":{"sources":"<ready.join(',')>","full":"false"}}`（如 `sources=blog,garden`、`sources=emby,ghost`）。`full` 恒为字符串 `"false"`（外部增量触发不会把 CI 推成全量重拉）。
- **快照出队防竞态**：派发前先记 `flushedLast = Map(source -> last)`；GitHub 返回 2xx 后用 `releaseDispatched` 逐源核对：只有 `current.last <= flushedLast.get(source)` 才删除 `q:<source>`，**派发 HTTP 请求在途期间新入队的事件保留到下一轮，不误删**。
- **互斥锁**：`lock:flush`，TTL `120s`（`/health` 与 `/status` 暴露 `lockTtlSec`）。锁占用时不重复并发派发。
- **探针执行时机**：只有**真平台 Cron**（`opts.viaCron`）且本轮 `due.length === 0`（无到期源可派发）时才顺带 `runProbes`；手动 HTTP `/flush` 空闲时不跑探针（要手动跑请用 `/probe`）。探针结果只写队列状态，不改变本轮 flush 返回。
- **Cron 心跳**：真 Cron 每次进入 `handleFlush` 先写 `cron:last`（ISO 时间，TTL 7 天），`/status` 的 `cronLastAt` 就是它——`cronLastAt` 超过 2–3 分钟不更新，优先怀疑 Callit Cron 停了或 Worker 入口在进 `handleFlush` 前报错。

### 5.2 派发失败退避、死信与 Telegram 告警

| 失败类型 | 判定 | 最大尝试次数 | 退避间隔 | 满次数后行为 |
|---|---|---:|---|---|
| 永久性（非 429 的 HTTP 4xx，如 401/404/422） | 配置/入参错误（典型：Worker 派发了 CI 不认识的 `sources` 项导致 422；或 PAT 权限失效 401） | `3`（`MAX_ATTEMPTS_PERMANENT`） | 指数退避：基础 `60s` 翻倍，上限 `900s`（15 分钟） | 进入死信：`flush:dead` 落标记，停止自动派发但**保留队列** |
| 暂时性（HTTP 429、5xx、网络错误、请求超时） | GitHub 限流/抖动/超时 | `12`（`MAX_ATTEMPTS_TRANSIENT`） | 同上（60s → 120s → … 封顶 900s） | 同上 |

- KV 失败状态键：`flush:attempts`、`flush:nextAt`、`flush:dead`、`flush:lastError`、`flush:deadAlert`、`flush:deadAlertTry`（TTL 7 天）。退避期间 Cron/HTTP flush 返回 `202` `mode:"backoff"`（带 `retryInSec`），**不会打 GitHub API**；死信后返回 `mode:"dead_letter"`，不再发 workflow_dispatch，也不重复刷告警。
- **死信 Telegram 告警**：发到老板指定的双向聊天机器人（使用 Worker 配置的 `TG_BOT_TOKEN` 与 `TG_CHAT_ID`，默认 chat id 为老板私聊 `5078412276`；**严禁在文档/日志/响应里写 token 值**）。
  - 只成功发一次即标记 `deadAlert.sent`；若 Telegram 返回非 2xx 或网络失败，最多补试 3 次（间隔 30s，可用 `DEAD_ALERT_RETRY_SEC` 覆盖）。
  - 未配置 `TG_BOT_TOKEN` 时不联网，每 30 分钟探一次「配置好了没」，补齐后可补发；手动 `?retry=1` 会清掉告警标记（若再次进死信可重新告警）。
- **解除方式**：
  1. 任何**新事件正常入队**自动解除退避和死信（但解除不代表根因已修，下次派发还会再试）；
  2. 管理员显式调用 `/flush` 带 **`?retry=1`**：先清 `flush:nextAt`、`flush:dead` 及死信告警标记，然后立即尝试本次 flush（保留 `attempts` 计数——若根因没修好继续失败，会在当前计数上累加，不会无限清零重来）。
  - 建议排障顺序：**先 `/flush?...&dry_run=1&retry=1` 预览**，确认 `gate` 会变 `null`、`wouldDispatch` 合理，再调真实 `?retry=1`。

### 5.3 已知并发边界（KV 无 CAS）

Callit `kv` 只提供基本 `get/set/delete/increment`，没有事务/CAS。Worker 代码虽已用 `lock:flush` 与 `last` 快照保护主流路径，但「读队列 → 派发 → 按快照删除」之外，极端并发下 `read` 到 `delete` 的微小窗口理论上仍可能漏掉一次合并入队的计数/时间（下一事件或下一分钟探针自愈）。不要把调度中枢当成精确消息队列（exactly-once），它的设计目标是「至少触发到一次全量/增量构建，多触发可由 CI `changed=0` 吸收」。

---

## 6. 9 源轻探针周期表（线上实测 vs 代码默认）

数据时间：2026-12-27 13:47 CST 请求 `GET /health` 与线上 `main.js` 源码核对。线上配置通过 `PROBE_INTERVALS` 覆盖了代码默认值——**运维排期以「线上周期」列为准**。

| 源 | 线上周期（`/health` `intervalsSec`） | 代码默认 `DEFAULT_PROBE_INTERVALS` | 单请求预算（默认/线上） | 指纹口径与探针局限 | `/health` 凭据状态（实测） |
|---|---:|---:|---|---|---|
| `memos` | **1800s（30 分钟）** | 900s（15 分钟） | **10000ms（10s，慢源覆盖）** | 优先 GoToSocial 模式（`GOTOSOCIAL_URL`+`TOKEN` 齐）：取账号最新 1 条 status 的 `id` 与 `edited_at`/`created_at`；未配 GTS 时回退旧 Memos 公开接口 `?limit=1` 的 `id`/`updatedTs`。**只探最新一条**，编辑更早的动态探不到 | `gotosocial` |
| `listenbrainz` | 1800s（30 分钟） | 1800s（30 分钟） | 5000ms（默认） | 公开接口 `api.listenbrainz.org/1/user/<user>/listens?count=1`，指纹为最新 1 条的 `listened_at` + `recording_msid`；无需 token | `public` |
| `neodb` | 3600s（1 小时） | 3600s（1 小时） | 5000ms（默认） | 并发请求各 shelf（默认 `complete`，可 `NEODB_SHELVES` 覆盖）`?page=1`，指纹含首条 `post_id/created_time`、当前页条数 `marks.length` 和总页数 `pages`；**任一 shelf 请求失败整轮失败** | `configured` |
| `flux` | 3600s（1 小时） | 3600s（1 小时） | 5000ms（默认） | 探全站最新一篇：`${FLUX_URL}/entries?limit=1&order=published_at&direction=desc`（指纹 `id:published_at:total`）。**但 CI 同步只取 category 4**（`/categories/4/feeds` 下订阅）：其他分类发新文会让探针报 `changed` → 派发 → 同步无数据变化 → `changed=0` → `skip_build=1` 空跑一轮（设计如此，不会错） | `configured`（需 `FLUX_URL`+`FLUX_KEY` 两者） |
| `health` | **10800s（3 小时）** | 7200s（2 小时） | 5000ms（默认） | intervals.icu `wellness?oldest=7天前(中国日界)&newest=今天`，指纹为各日 `id:updated` 排序拼接；改 7 天以外的历史健康数据探不到 | `configured`（需 `INTERVALS_ICU_API_KEY`） |
| `intervals` | **10800s（3 小时）** | 900s（15 分钟） | 5000ms（默认） | intervals.icu `activities` 最近 7 天、`limit=10`（`fields=id,start_date,start_date_local`），指纹为 `id@start_date` 排序。**只探最近 7 天前 10 条**：改更旧活动或第 10 条之后的活动不触发增量探针 | `configured`（需 `INTERVALS_ICU_API_KEY`） |
| `reading` | **10800s（3 小时）** | 3600s（1 小时） | 5000ms（默认） | 对 `<MODU_WEBDAV_URL>/modu/record-log-v1/<0-9a-f>/` 16 个十六进制分片并发 `PROPFIND`（`Depth:1`），只看 `.db` 文件的 mtime 与大小，**不下载任何 `.db`**。`404` = 该分片暂无书不算失败；**但只要有任一分片超时/非 404 失败，整轮判失败且绝不更新指纹**（防失败分片被当空目录造成指纹来回抖动），等下次重试；若 16 个目录一个 `.db` 都没有也判失败 | `configured`（需 `MODU_WEBDAV_URL`；根 URL **不要带 `/modu`**） |
| `map` | 21600s（6 小时） | 21600s（6 小时） | 5000ms（默认） | 先 `HEAD`（非 2xx 则退 `GET` + `Range: bytes=0-0`）取 `MAP_KMZ_URL` 的 `ETag` / `Last-Modified` / `Content-Length(Range)` 头，拿到头立即 cancel body，绝不整包下载 KMZ；三个头全缺则报错 | `configured`（需 `MAP_KMZ_URL`） |
| `rank` | 21600s（6 小时） | 21600s（6 小时） | 5000ms（默认） | 拉 `RANK_URL`（默认 `https://divine-cell-831a.me-d1b.workers.dev/`）原始文本，拒绝声明或实际长度 **>1MB** 的响应，对**文本做 sha256** 作指纹——**不做 JSON 解析与业务字段校验**（详见 [排障](./troubleshooting.md) 的 `rank.json` 条目） | `public` |

### 6.1 超时与重试参数细节（源码实测，避免误读 `/health`）

- 普通源单请求预算：`PROBE_TIMEOUT_MS = 5000`（5s）。`probeTimeoutFor` 用 `cfg.probeTimeouts[source] || 5000` 并夹在 `200ms ~ (12000 - 500)ms（11.5s）` 之间。
- **`/health` 的 `probe.timeoutsMs` 只列出非默认覆盖项**：`parseProbeTimeouts` 从默认 `{memos:10000}` 起步合并 `PROBE_TIMEOUTS` 字符串，所以线上 `timeoutsMs` 只显示 `{"memos":10000}` **不代表其它源没设超时**（其它源走代码默认 5000ms）。
- 慢源判定（`isSlowProbe`）：单请求预算高于普通源（当前只有 `memos`，10000ms）。
  - 慢源探测失败后重试间隔 = **它自己的完整周期**（`memos` 线上为 1800s/30 分钟），**不是** 5 分钟——避免把本来就慢的上游越打越慢。
  - 普通源探测失败后重试间隔 = `min(intervalMs, 300s)`（即最多 5 分钟后重试，不等完整 1h/6h 周期）。
- 整轮预算：代码默认 `PROBE_ROUND_TIMEOUT_MS = 6000`（6s）；当本轮有慢源到期时放宽到「慢源预算 + 1s」（即约 11s），上限 `PROBE_ROUND_MAX_MS = 12000`（12s），给 15s 的 Worker 平台超时留出派发/回包余量。
- **逐源落盘**：每探测完一个源就立即写它的状态/指纹/入队（`fp:<source>`、`probe:state:<source>`），所以即使整轮后半段被 Worker 超时掐断，前面已成功的源不会白跑、下一分钟也不会全部重探。`probe:next:<source>` 存节流下次到期时间。
- 冷启动与预览：`fp:<source>` 不存在时为冷启动——只写基线指纹，`coldStart:true, changed:false, wouldEnqueue:false` **不触发构建**；`?dry_run=1` 下连冷启动基线都不落盘，只返回「如果跑会怎样」。

---

## 7. 运维常用命令（只读为主；写操作均需授权）

以下统一用环境变量读入密钥，避免命令行直接粘真实 secret 后落进 shell history：

```bash
# 用法：先从安全位置把 <TRIGGER_SECRET> 注入环境变量 HUB_SECRET（勿写进仓库/聊天）
BASE="https://less.190102.xyz:4433/api/astro-sync-hub"
AUTH=(-H "X-Trigger-Secret: ${HUB_SECRET:?请先注入 HUB_SECRET}")

# 1) 公开体检（无需密钥）：看 KV、watch、探针周期与源状态
curl -sS --max-time 15 "$BASE/health" | jq '{ok, kv: .checks.kv, pending, watch, debounceSec, maxWaitSec, intervals: .probe.intervalsSec, badProbes: [.probe.states | to_entries[] | select(.value.status != "ok") | {(.key): {status: .value.status, error: .value.error}}]}'

# 2) 看队列、死信、退避与 Cron 心跳（只读）
curl -sS --max-time 15 "${AUTH[@]}" "$BASE/status" | jq '{cronLastAt, queue, lastRun, lockTtlSec, flush}'

# 3) 手动触发单源探针预览（dry_run=1 不写指纹、不入队；只读等价）
curl -sS --max-time 20 "${AUTH[@]}" "$BASE/probe?source=memos&force=1&dry_run=1" | jq .

# 4) 手动单源正式探针（force=1 忽略节流；写队列状态，需授权）
curl -sS --max-time 20 "${AUTH[@]}" "$BASE/probe?source=listenbrainz&force=1" | jq .

# 5) flush 预览：只看当前会不会派发、会带哪些 sources、是否解除死信（不消费队列、不改状态）
curl -sS --max-time 15 "${AUTH[@]}" "$BASE/flush?dry_run=1" | jq .
curl -sS --max-time 15 "${AUTH[@]}" "$BASE/flush?dry_run=1&retry=1" | jq '{mode, gate, wouldDispatch, wouldClearBackoff, consumed}'

# 6) 确认根因（如 CI sources 422 白名单）已修复后再解除死信并立即派发（写操作，需授权）
curl -sS --max-time 25 "${AUTH[@]}" "$BASE/flush?retry=1" | jq '{mode, consumed, retained, request}'

# 7) photo-api 侧只读健康（核对 R2 / 配置状态标签，不回显密钥）
curl -sS --max-time 15 "https://less.190102.xyz:4433/api/photos/health" | jq .
```

排障联动：CI 收到 dispatch 之后的 `skip_build`、缓存、`rsync` 与回滚问题见 [部署、CI 与回滚](./deployment-and-rollback.md)；症状索引见 [排障速查](./troubleshooting.md)。
