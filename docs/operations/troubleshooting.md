# 运维排障速查（症状 → 只读检查 → 根因与处置 → 升级对象）

> 适用范围：`astro-book`（`https://www.1900.live` / `https://1900.live`）线上内容不更新、404、切源异常、Callit `astro-sync-hub` / `photo-api` 异常、CI 报错与季节性装饰问题。
> 事实基线：2026-12-27 13:28–13:55（北京时间）只读实测。命令中的 `<占位符>` 需运行时注入，**严禁把真实密钥值写进文档、聊天或公开 issue**。
> 红色警示说明：统一用 GitHub 原生 `> [!CAUTION]` 红色警告块表达「红字警示」。
>
> 相关文档：[部署、CI 与回滚](./deployment-and-rollback.md)｜[外部同步与触发中枢](./external-sync-and-triggers.md)｜[环境变量与密钥](./env-and-secrets.md)｜[数据接入](../operations/data-ingestion.md)｜[架构总览](../architecture/overview.md)｜[博客双源](../architecture/blog-dual-source.md)｜[相册系统](../architecture/photos-system.md)｜[活动与地图](../architecture/activity-and-maps.md)｜[主题与季节性](../architecture/theme-and-seasonal.md)｜[ADR-0003](../adr/0003-fail-closed-privacy-layers.md)｜[ADR-0006](../adr/0006-intervals-single-source-and-timeline-rules.md)｜[Timeline 规格](../specs/timeline-spec.md)｜[文档总索引](../README.md)

---

## 1. 排障四条军规（先守住，再动手）

> [!CAUTION]
> **只读先行，永远别一上来改配置、重启服务或重推。**
> - **看 HTTP 状态码，不看响应体大小**：本站自定义 404 页正文有 **109,499 B**（约 109KB），直接访问 `/404.html` 是 HTTP 200。看到「页面打开有内容」或「响应 109KB」就以为 200，是最常见的误判。
> - **「Worker 健康」≠「每个探针都正常」**：`/health` 顶层 `ok:true` 只代表 Worker 活着、`checks.kv === "ok"`；某个慢源或外部上游失败只体现在 `probe.states.<源>` 里。
> - **区分三段链路各自的状态**：① 源入队/防抖（sync-hub `/status`）→ ② CI 收到 dispatch 并构建（Actions run、`skip_build`）→ ③ rsync 到 VPS 并被 Nginx 吐出（线上 curl 与 `cards-picker-index.json`）。前一段绿不代表后一段跑了。
> - **回滚/重跑有副作用的动作前看授权**：`?retry=1` 真实 flush、`POST` 类探针强跑、`workflow_dispatch`、revert push 都会触发线上变更；本文标 `[只读]` 的命令才可以随时随手跑。本机没有 VPS SSH 权限（`root@182.254.147.27` 实测超时），不要尝试用本机密钥去登 VPS。

### 1.1 3 分钟只读体检包（可直接复制执行）

本环境有 `curl`、`node` 与 `jq`。

> 实测提示（2026-12-27 14:00 CST）：`jq-1.6` 解析当前线上 `cards-picker-index.json` 会报 `Invalid \uXXXX\uXXXX surrogate pair escape`（某条卡片摘要含孤立代理项转义，Node `JSON.parse` 可正常解析）。所以下文解析 `cards-picker-index.json` 统一用 `node -e`；`/health` 等接口用 `jq` 正常。

```bash
# 全部只读，无需任何密钥
echo "=== 1) 线上核心页面状态码（只看状态码） ==="
for p in / /now/ /archives/ /garden/ /photos/ /photos/admin/ /activity/ /rss.xml /sitemap-index.xml /sitemap-0.xml; do
  printf '%-22s ' "$p"; curl -s -o /dev/null -w '%{http_code}\n' --max-time 15 "https://www.1900.live$p"
done
printf '%-22s ' "/albums/"; curl -s -o /dev/null -w '%{http_code}\n' --max-time 15 https://www.1900.live/albums/
printf '%-22s ' "/all-the-styles/"; curl -s -o /dev/null -w '%{http_code}\n' --max-time 15 https://www.1900.live/all-the-styles/

echo "=== 2) 线上当前博客源与文章计数 ==="
curl -sS --max-time 15 https://www.1900.live/cards-picker-index.json | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);console.log(JSON.stringify({source:j.source,generatedAt:j.generatedAt,total:j.total,post:j.counts.post}))})'

echo "=== 3) sync-hub 公开健康、watch 白名单与异常探针 ==="
curl -sS --max-time 15 https://less.190102.xyz:4433/api/astro-sync-hub/health \
  | jq '{at, ok, kv: .checks.kv, pending, debounceSec, maxWaitSec, watch, intervals: .probe.intervalsSec, lastError: .probe.lastError, badProbes: [.probe.states | to_entries[] | select(.value.status != "ok") | {(.key): .value}]}'

echo "=== 4) photo-api 健康（经 Nginx 同源反代与直连各看一次） ==="
curl -sS --max-time 15 https://www.1900.live/photos-api/health | jq .
curl -sS --max-time 15 https://less.190102.xyz:4433/api/photos/health | jq .

echo "=== 5) rank 上游与仓库快照现状 ==="
curl -sS --max-time 10 https://divine-cell-831a.me-d1b.workers.dev/; echo
curl -sS --max-time 15 https://raw.githubusercontent.com/rebron1900/astro-book/main/src/data/rank.json; echo
```

管理端点（`/status`、`/flush?dry_run=1`）需要 `TRIGGER_SECRET`。安全做法：由操作者预先在 shell 会话里注入 `export HUB_SECRET=<安全渠道取得的值>`（不要写进脚本文件或命令历史），再用请求头：

```bash
BASE="https://less.190102.xyz:4433/api/astro-sync-hub"
AUTH=(-H "X-Trigger-Secret: ${HUB_SECRET:?请先安全注入 HUB_SECRET}")
# [只读] 队列、死信、退避、Cron 心跳
curl -sS --max-time 15 "${AUTH[@]}" "$BASE/status" | jq '{cronLastAt, queue, lastRun, flush, lockTtlSec}'
# [只读] flush 预览（不消费队列、不清退避）
curl -sS --max-time 15 "${AUTH[@]}" "$BASE/flush?dry_run=1" | jq '{mode, gate, wouldDispatch, wouldClearBackoff, retryInSec}'
```

GitHub Actions 只读入口（网页可直接看公开仓库 workflow）：
- workflow 列表：`https://github.com/rebron1900/astro-book/actions/workflows/ci.yml`
- 历史锚点 run #1368：`https://github.com/rebron1900/astro-book/actions/runs/52059156840`
- 历史锚点 run #1369（obsidian 源上线）：`https://github.com/rebron1900/astro-book/actions/runs/52062013864`

---

## 2. 高频症状速查总表

| # | 症状 | 第一时间只读检查 | 最常见根因 | 安全处置方向 | 升级给谁 |
|---|---|---|---|---|---|
| 1 | 数据/笔记改了，线上迟迟没变 | §1.1 体检包（`pending`、`badProbes`、`source`）+ `/status` `queue`/`cronLastAt` + Actions run 日志 `changed` / `skip_build` | 防抖 180s 未到期；`changed=0` → `skip_build=1`；探针只探新漏掉旧记录改动；`concurrency` 排队 | 等防抖/Cron；确认是真代码改动走 push，强制花园重建用 `sources=garden`（注意上线） | 守航初判 → 知行（切源/发布决策） |
| 2 | sync-hub 死信 / 退避 / 不派发 | `/status` `flush.deadLetter`、`flush.attempts`、`flush.lastError`、`lockTtlSec` | 4xx（如 422 CI 不认识 `sources` 项）满 3 次；5xx/429/网络满 12 次；PAT 失效 401 | 先修根因 → `dry_run=1&retry=1` 预览 → 确认后 `?retry=1` | 守航（Worker/CI 配置） |
| 3 | Worker 执行失败 / `exit status 1` / 500 | Callit 管理端看 Worker 日志与状态；NAS 查 `/vol1/1000/docker/callit/data` 权限 | btrfs 继承父目录 `000`，nsjail 下 other 不可读；KV key 含非法字符或 >128B；less 写回 UTF-8 拆字 | 目录 `755`、代码文件 `644`（注意 `config.local.json` 读取主体，见 §3.3） | 守航 → 承序（NAS/平台层） |
| 4 | `rank.json` 一直报错 / 内容是 `{"success":false,...}` | `curl` rank 上游；看仓库 `src/data/rank.json`；看 `/health` `probe.states.rank`；看 CI Sync 日志里的 `rank` warning | 上游 Worker 返回 **HTTP 200 + 错误 JSON 包装**：模块层未拦但**契约 `error: 'null?'` 已在写盘前拒绝**，`optional:true` 再把它降级为告警跳过，故仓库里 2026-11-27 遗留的旧坏文件一直未被替换；探针也只哈希文本 | **重跑构建/同步修不好**（也不会覆盖成新坏数据）；需修上游 Worker，并另行恢复一份有效 `rank.json` 快照 | 知行 / 筑成（代码/快照）+ 守航（上游 Worker 归属排查） |
| 5 | `/albums/` 或 `/all-the-styles/` 404（但响应 109KB） | `curl -w '%{http_code}'`；`cards-picker-index.json` 的 `source`；`/404.html` 对比 | 当前用 `obsidian` 源构建，本就不含这两个 Ghost 页 → `rsync --delete` 清掉旧目录；Nginx `error_page 404` 返回自定义 404 页 | 先确认是否有意切源；需保留旧 URL 则走重定向/静态兜底代码方案（不要删 `--delete`） | 知行 / 1900（拍板源与 URL 策略） |
| 6 | 线上文章/页面突然全变样（像换了内容源） | `cards-picker-index.json` `.source`；CI 日志 `本次构建内容源：`；`vars.BLOG_SOURCE`；`git log` | 变量 `BLOG_SOURCE` 未显式设/与上次不一致，`sources=blog` 或普通 `push` 触发切源后 `rsync --delete` 覆盖 | 确认目标源 → 显式设 `vars.BLOG_SOURCE` → 再触发对应源构建 | 知行 + 1900（立即，影响全站内容） |
| 7 | CI 整体 Success，但有 `Process completed with exit code 1` 注解 | 打开该 run 的 `Publish new posts to Fediverse` 步骤日志 | `publish-fedi.mjs` 失败，但该步 `continue-on-error: true` | 查失败原因（密钥/接口/超时）；核对是否部分已发再决定重试，**不要直接反复重跑全站** | 守航（fedi-bridge / 发布桥） |
| 8 | 全站超时、502/504、静态资源 403、SSH rsync 失败 | 本地 `curl -I --max-time 10`（域名与裸 IP 对照）、Actions `Deploy to VPS` 日志 | VPS 网络/Nginx 挂、`/var/11ty-data` 权限错、端口/密钥问题、磁盘满 | 本机无 VPS SSH，整理只读结果与命令包交 **1900** 在 VPS 处理 | **1900（VPS 本机，只有他能上）** |
| 9 | `activity-records` 一致性测试失败（`共享运动记录快照`） | `vitest run tests/lib/activity-records.test.ts`；`git status src/data/` | `activity-records.json` 与 `activities.json` 不同步；build 阶段重算发生在 CI 提交之后 | 本地重跑生成脚本刷新快照并单独提交，跑通数据测试再合入 | 筑成（数据/测试逻辑） |
| 10 | 12-28 00:00 后默认主题退了，但彩灯/雪花/圣诞老人还在 | 看 `src/seasonal/config.ts` 两个字段 | `defaultThemeUntil` 只管默认配色；`SeasonalDecor` 只看 `ACTIVE_SEASONAL_ID`，不看截止时间 | **无需 0 点紧急发版**；节后正常 PR 把 `ACTIVE_SEASONAL_ID` 改 `null` | 筑成 / 知行（排进节后待办） |

以下 §3 逐项展开命令、细节与边界。

---

## 3. 各症状详细 Runbook

### 3.1 数据更新了 / Webhook 推了，但线上没构建（`skip_build` / `changed=0` / 防抖 / 排队）

**只读检查顺序（按链路从上往下查）**：

1. **Worker 是否收到并入队**：请求公开 `/health` 看 `pending` 和 `probe.states`；带鉴权看 `/status` 的 `queue` 与 `eventsAccepted`（累计入队次数 `n:<source>`）。
   - 队列里 `lastAt` 距现在不到 `180s` 且 `firstAt` 距今不到 `600s`：还在防抖窗口内，正常，等下一次 Cron（每分钟一次，`cronLastAt` 应在 1 分钟内刷新）。
   - `cronLastAt` 超过 3 分钟没动：平台 Cron（id `388908311115730944`）没触发或 Worker 在入口报错，直接查 Callit Cron 列表与 Worker 日志。
2. **Webhook 是否根本没进 Worker**：
   - Obsidian：核对仓库名（只收 `rebron1900/Obsidian` 的 `main` 分支，`other_repository` / `other_branch` / `branch_deleted` 都是设计内忽略）、路径前缀（只有 `watch.garden` 4 项和 `watch.blog` 1 项会入队；只改 `11-Diary/` 等私人目录返回 `200 ignored no_public_changes` 是对的）。
   - 无明细/截断保守放行：若 GitHub push 报文有 2048 条 commits 或合并提交无文件列表，会双入队（`permissive:true`），仍会走到下一步看 `changed`。
   - Emby：只有 8 类 stop/complete/markplayed 事件入队，播放进度不入队。Ghost：纯草稿保存不入队。
3. **探针源没触发**：
   - 冷启动只建指纹基线（`coldStart:true`），第一次见到不触发构建。
   - **只探新不探旧**：改 7 天以前的 intervals 活动/健康数据、第 10 条以后的活动、非最新一条 memos/NeoDB/ListenBrainz，探针指纹不会变。改旧数据后想立即上线，用手动 `workflow_dispatch` 指定源或 `full=true`（**注意会真实部署线上**）。
   - **`flux` category 4 偏差**：`flux` 探针探全站最新一篇，CI 只同步 category 4。非 category 4 分类发新文 → 探针 `changed:true` → 派发 `sources=flux` → 同步后 `changed=0` → `skip_build=1`，Actions 页面显示成功但线上没变。这是**设计内吸收空跑**，不是坏了。
   - **`reading` 16 分片容错**：探针报 `阅读库 x/16 个分片失败` 时**整轮不落指纹、不入队**（404 不算失败），普通源失败后最多 5 分钟重试。查 WebDAV 是否抖动、URL 是否误带 `/modu`。
4. **CI 里 `changed` 与 `skip_build`**：
   - 打开 Actions run 日志看 `Sync data` 与 `Decide whether to build` 两行：
     - `changed` 只统计 `src/data/`、`src/assets/reading-cover/`（影视封面改走 TMDB 外链写入 `src/data/emby.json`，不再生成 `public/emby-cover/`）。
     - `skip_build=1` 条件（仅 `schedule` / `dispatch`）：`changed=0` 且非 `garden`、非 `blog`、非 `full=true`。
   - **典型场景：改了 `.astro`/CSS/组件代码后，用无数据变化的 `sources` 手动 dispatch** → 数据没变 → `skip_build=1` → 不部署。**正确做法**：代码改动 push 到 `main`（必跑 `astro check` + 全量 `vitest` 并部署）；纯想强制重建花园产物用 `sources=garden`（强制构建并部署）。
5. **CI 并发排队**：多条 run 排队时 `concurrency.group=deploy-main` 且 `cancel-in-progress: false`（不取消正在跑的），后面的 run 状态显示 `pending/queued` 很久。只读看 Actions 列表是否有正在 `in_progress` 的更早 run，等它跑完，**不要为了快而手动取消正在 `rsync` 的 run**（取消中途可能留下半同步目录）。

---

### 3.2 `astro-sync-hub` 死信、慢源超时与探针异常

#### A. 死信与退避（`dispatch_dead` / `backoff` / `dead_letter`）

**只读检查**：

```bash
# 需先安全注入 HUB_SECRET
curl -sS -H "X-Trigger-Secret: ${HUB_SECRET}" "https://less.190102.xyz:4433/api/astro-sync-hub/status" \
  | jq '{queue, flush: {attempts: .flush.attempts, retryInSec: .flush.retryInSec, deadLetter: .flush.deadLetter, deadAlert: .flush.deadAlert, lastError: .flush.lastError}, lastRun}'
```

**看 `flush.lastError` 里的 GitHub 状态码**：

- **`githubStatus` 401 / 403**：`GITHUB_TOKEN` 失效、过期或被吊销，或缺少 `astro-book` 的 `Actions: Read and write` 权限。非 429 的 4xx 重试 3 次就会进死信（`attempts` 达到 3 后 `deadLetter` 非空）。
- **`githubStatus` 422**：请求体 `sources` 含 CI 不认识的值，或 ref/workflow 错。典型：Worker 有源 CI 白名单没有（正常线上 `QUEUE_SOURCES` 14 项与 CI 白名单已对齐；若有人手工改了 `ci.yml` `known` 列表删了某个源就会 422）。检查最近 `ci.yml` 改动与 `inputs.sources` 内容。
- **`githubStatus` 429 / 5xx / `githubStatus: 0`**：限流、GitHub 抖动或 12s 请求超时（`FETCH_TIMEOUT_MS`）。这类最多重试 12 次才进死信，指数退避 60s 起、封顶 900s。

**处置（先修根因，再解除死信）**：

1. 修好 token/权限/`ci.yml` 白名单根因（若只修 GitHub 侧配置，不需要改 Worker）。
2. 先跑 `[只读]` 预览确认解除效果：

   ```bash
   curl -sS -H "X-Trigger-Secret: ${HUB_SECRET}" \
     "https://less.190102.xyz:4433/api/astro-sync-hub/flush?dry_run=1&retry=1" | jq .
   ```

   确认返回里 `mode:"dry_run"`、`wouldClearBackoff:true`、`gate:null`（或符合当前判断）、`wouldDispatch` 列出了期望的源、`consumed:[]`。
3. **确认获得发布授权后**，执行真实解除：

   ```bash
   curl -sS -H "X-Trigger-Secret: ${HUB_SECRET}" \
     "https://less.190102.xyz:4433/api/astro-sync-hub/flush?retry=1" | jq '{mode, consumed, retained, request, error}'
   ```

   成功返回 `200 mode:"dispatched"`；若又失败返回 `502`（`dispatch_failed` / `dispatch_dead`），说明根因没修好——**停下回去看 `lastError`，不要反复连刷 `?retry=1` 去打 GitHub**（会打满限流且 `attempts` 累加）。
4. 死信告警 Telegram 由 Worker 自己发到承序双向机器人（`TG_BOT_TOKEN` + `TG_CHAT_ID`），**你排查时不要手动再往同一个群重复发多条相同告警**；确认修好、队列清空（`/status` `queue:[]`）即可。新事件入队也会自动清死信标记，所以「死信自己好了」先查是不是来了一条新事件后真实派发成功了（看 `lastRun.ok` 与 `lastRun.at`）。

#### B. `memos` 等慢源超时，但 `/health` 整体 `ok:true`

- **现象**：`probe.states.memos.status === "error"`，`error` 含超时 / abort，`ms` 接近 `10000`；或者 `lastRun.results` 里其它源 `status:"throttled"`，整轮 `roundMs` 接近 `6000` 或 `11000`。而顶层 `ok:true`、`checks.kv:"ok"`。
- **根因**：memos 自架上游历史实测响应在 **1.3s–14.0s** 波动，Worker 已给 `memos` 单独 `10000ms` 预算仍偶有慢请求超过 10s。**这是上游慢，不是 Worker KV 挂了**。
- **重试节奏（重要，别误判成「不重试」）**：`memos` 是慢源（`isSlowProbe` 为真），探测失败后按**自己的周期（线上 1800s = 30 分钟）**重试，而不是普通源的 5 分钟。`PROBE_TIMEOUTS` 调整上限被夹在 11.5s（`12000 - 500`），调太大没用。
- **只读确认**：手动单源 dry_run 强测一次，不污染线上指纹：

  ```bash
  curl -sS -H "X-Trigger-Secret: ${HUB_SECRET}" \
    "https://less.190102.xyz:4433/api/astro-sync-hub/probe?source=memos&force=1&dry_run=1" | jq .
  ```

- **处置**：偶发 1 次超时直接观察下一轮；若连续几小时每次都 timeout 且上游 curl 实测也 >10s，去 NAS 查 memos / GoToSocial 服务负载（内存、CPU、容器重启、磁盘 IO），或由承序协助查 NAS 侧服务。**不要为了「消红」把 `memos` 从 `PROBE_ENABLED` 永久关掉**——关掉后动态更新只能靠周日全量。

---

### 3.3 Worker 执行异常、`exit status 1` 与 Callit btrfs 权限坑

**只读检查（在能访问 NAS `192.168.1.12` 的环境执行）**：

```bash
# 目录/文件权限（只看权限位与属主，不看内容）
ls -ld /vol1/1000/docker/callit /vol1/1000/docker/callit/data
find /vol1/1000/docker/callit/data -maxdepth 4 -name main.js -o -name package.json 2>/dev/null | xargs -r ls -l
# 查看 worker 目录下文件（config.local.json 只列文件名与权限，绝不 cat）
ls -l /vol1/1000/docker/callit/data/...   # 以 Callit 管理端或 list_worker_files 返回的真实相对路径为准
```

**根因与判读**：

1. **btrfs `000` 继承坑（已发生过的真实故障）**：`/vol1/1000` 挂载带 `trimacl`，父目录是 `000` 时新建的文件/目录权限也是 `000`。Worker 在 **nsjail 子 user namespace** 里按 other 权限位判权——即使容器主进程是 root 且 `CapEff` 含 `SYS_ADMIN`，Worker 子进程照样读不到 `000` 文件，表现为 500 或执行退出码非 0。
   - **处置（改 NAS 权限，需授权；改前说明范围）**：只针对 Callit 的 Worker 代码数据目录树修复为**目录 `755`、代码文件（`main.js`、`package.json` 等）`644`**。修完用 `ls -l` 复核权限位，并立刻 curl `/health` 与目标 Worker 健康端点验证。
   - **`config.local.json` 特殊提醒**：它含密钥且可能由 nsjail 内 Worker 进程直接读取。若它当前是 `644` 而代码能正常读到配置，**不要**机械执行 `chmod 600` 把它改成其它人都不可读——先确认读取主体，改成读得到的最小权限并实测 `/health` 各 `checks` 仍为 `configured`。
2. **KV key 非法导致 `exit status 1`**：Callit KV userKey 只允许 Unicode 字母/数字与 `: _ - . /`，最长 **128 字节**。改了代码里 key 命名后出现 exit 1，检查是否有中文/空格/换行混进 key 或拼接了超长字符串。`astro-sync-hub` 原生的 `q:*`、`n:*`、`probe:*`、`fp:*` 键都是合规的。
3. **文件写回后被 UTF-8 拆字（sha256 不符 / 多出 U+FFFD）**：less 通道偶发把多字节字符拆成 1–3 个替换符，回读字节数比预期多 `3×n` 字节。处置见 [外部同步与触发手册](./external-sync-and-triggers.md) §2.1 第 5 步：用本地已知完好的原文重新上传并回读比 sha256 与 U+FFFD=0，不要从写坏的线上副本再拉下来改。

---

### 3.4 `rank.json` 持续报错 / 友链排名数据异常（实测 2026-12-27）

**已核实的精确机制（比旧印象更细）**：

- 只读实测现在上游 `https://divine-cell-831a.me-d1b.workers.dev/` 返回 **HTTP 200**、`content-type: application/json`，正文恰好 **66 字节**：

  ```json
  {"success": false, "error": "Unexpected end of JSON input"}
  ```

  （仓库 `src/data/rank.json` 当前也是这 66 字节内容——注意它是 **2026-11-27 提交 `d693356` 留下的历史遗留快照**，GitHub 代码搜索/JSON 语法校验看到它「是合法 JSON」不代表数据是对的。）
- **现行代码下为什么它不会被覆盖、也不会自动恢复**（2026-12-27 在独立 worktree 用 `runIngestSource('rank', { fetchImpl: mock })` 模拟 HTTP 200 错误载荷实测）：
  1. `scripts/lib/sources/rank.mjs` 的 `try/catch` 只捕获 `ctx.fetchJson(...)` **抛出的异常**。上游返回 HTTP 200 且语法合法的 JSON 时，`fetchJson` 正常 resolve，`rank.mjs` 未检查 `data.success === false`，于是把错误对象作为正常 `outputs` 返回（不走模块内 `ctx.previous` 回退）。
  2. **契约层在写盘前拦截**：`scripts/lib/ingest/contracts.mjs` 的 `rank.status` 声明了 `shape: 'object'`、`fields: { myRank: 'object|null?', error: 'null?' }`（`allowEmpty: false`）。其中 `'null?'` 的含义是「**字段可缺省；一旦出现值必须为 `null`**」，不是「任意类型可空」。因此字符串 `error` 触发 `validateDataset` 报错 `字段 error 类型是 string，要求 null?`，执行器抛出 `code: 'contract'` 异常，**在临时文件与 rename 写盘阶段之前就中止，新错误对象不会落盘**。
  3. **`optional: true` 在最外层 `runSources` 兜住退出码**：`scripts/sync-data.mjs` 捕获该异常后按 `classifyFailure('rank') === 'warn'` 记入 `warnings`、打印 `[rank] 可选源同步失败，已跳过（保留现有数据）` 并继续跑后续源，整体同步 exit code 仍为 `0`（不会导致整轮 CI 失败）。所以仓库里那份旧坏 `rank.json` 既不会被新错误覆盖，也不会在持续失败期间被治好。
- **为什么探针也是 `status:"ok"`**：`astro-sync-hub` 的 `probeRank` 只拉文本算 sha256（拒绝 >1MB），**不做 JSON 解析也不校验业务字段**。错误内容固定后哈希稳定，所以探针显示 `status:"ok", changed:false`，不会触发 `rank` 入队，更不会告警。

**只读确认命令**：

```bash
curl -sS -i --max-time 10 https://divine-cell-831a.me-d1b.workers.dev/ | head -20
curl -sS --max-time 15 https://raw.githubusercontent.com/rebron1900/astro-book/main/src/data/rank.json; echo
wc -c <(curl -sS --max-time 15 https://raw.githubusercontent.com/rebron1900/astro-book/main/src/data/rank.json)
```

**处置（诚实边界：重跑 CI 没用）**：

- **反复重跑 sync 或构建不会修好它**：现行契约已经挡住了新错误载荷写盘，但每次同步只会继续复用并保留仓库里那份旧的坏 `rank.json`（rank 自身 `changed=0`，若本轮无其它数据变化普通 dispatch 还会 `skip_build=1`）。
- 正确修复方向（属代码/上游/数据变更，需另行立项与审批，不在本次文档任务内混改）：
  1. **治本**：找到 `divine-cell-831a` 这个上游 Worker 的部署方，修复它内部的 `Unexpected end of JSON input`（上游自己在读某个 JSON 时失败，多半是它所依赖的数据源返回空响应）；上游恢复合法载荷（非空对象且无字符串 `error` 字段）后，下一轮正常 `sync-data` 即可通过契约并自动覆盖旧坏文件；
  2. **可选加固 `scripts/lib/sources/rank.mjs`**（交筑成/知行评估）：在模块内主动识别 `data && (data.success === false || data.error)` 并视为失败——若希望复用旧快照，需确保 `ctx.previous()` 里是好的旧数据（当前仓库旧文件本身已坏，直接回传 `previous` 只是再次触发契约报错告警，**必须在模块或运维侧先恢复一份有效快照**才有意义）；
  3. **清理存量坏快照**：若上游短期修不好，可由负责人确认后用一份人工核验过的有效 `rank.json` 替换并单独提交（勿手改成伪造数据，可临时改为合法的最小结构需先确认页面消费字段）。
- **影响面与升级**：当前 `rank.json` 是坏包装对象，消费它的页面按空/异常字段降级显示，**不会阻断整站构建或数据同步（仅产生一条可选源 warning）**。升级给 **知行 / 筑成**（决定快照替换与模块加固）并知会 **守航 / 1900**（确认上游 Worker 归属与修复窗口）。

---

### 3.5 `/albums/` 或 `/all-the-styles/` 404 判读（或旧附件「删不掉」）

**只读三步判断**：

```bash
for p in /albums/ /all-the-styles/ /404.html; do
  printf '%s -> ' "$p"
  curl -s -D - -o /dev/null --max-time 15 "https://www.1900.live$p" | grep -iE '^HTTP/|^etag:|^content-length:' | tr '\r\n' ' '; echo
done
curl -s https://www.1900.live/cards-picker-index.json | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);console.log(JSON.stringify({source:j.source,generatedAt:j.generatedAt,post:j.counts.post,total:j.total}))})'
curl -s https://www.1900.live/sitemap-0.xml | grep -cE '/(albums|all-the-styles)/' || true
```

**判读矩阵**：

- **状态码 404 + ETag 与 `/404.html` 相同 + 大小约 109,499 B**：命中的是自定义 404 页。若同时 `cards-picker-index.json` 的 `source` 是 `obsidian`，这是**切到 Obsidian 源的预期结果**（这两页来自 Ghost 的 `pages` 与特定 `posts`），不是 Nginx 坏了、也不是 `.prerender/` 或 `/garden/99-Rsources/Assets/` 两个 exclude 删的（exclude 只保护、从不删除）。完整证据链见 [部署手册 §5.4](./deployment-and-rollback.md)。
- **状态码 200 但看着像 404 内容**：检查是不是浏览器/框架客户端路由渲染，或服务端 200 兜底；用 `curl -s -o /dev/null -w '%{http_code}\n'` 复核原始响应码。
- **反过来，以为某张从源里删掉的花园附件也会消失**：去访问它的 URL——因为 `/garden/99-Rsources/Assets/` 被 rsync exclude，VPS 旧文件仍在，URL 依然 200。要真正下线必须由 **1900** 在 VPS 删掉对应旧文件（先确认无其它页面引用）。

**处置原则**：

- 若老板本意就是全站切 `obsidian` 源，且接受这两页下线 → **什么都不用改**，不是缺陷；如需保留入口可加明确跳转链接（代码变更）。
- 若老板要求老 URL（如收藏夹里的 `/albums/`）不 404 → 两个正规方案选一个（均需代码/配置评审，不要靠手工往 VPS `dist` 目录塞文件，下次 rsync 非排除项仍可能清掉）：
  - 在 Astro 侧为兼容 URL 写显式静态跳转页（`meta refresh`/规范链接）或在 Nginx 加精确 `location = /albums { return 301 ...; }`（Nginx 方案只能 1900 改，且 `301` 目标页自身必须在线上源下存在）；
  - 对 `/all-the-styles/` 这类草稿/私有状态差异文章，确认它本来是否该公开——**不要为了让它出来而打开 `--include-drafts` 或放宽隐私闸门**（隐私红线见 [ADR-0003](../adr/0003-fail-closed-privacy-layers.md)）。

---

### 3.6 切源导致页面突变（`obsidian` ↔ `ghost` 来回跳）

**症状**：博客文章数骤变（如 `post` 从 868 变成 Ghost 的 865 或反之）、某批 slug 突然 404 或恢复、`cards-picker-index.json` 的 `"source"` 字段变了、`/archives/` 与 RSS 列表整体换了一批文章、正文短代码渲染结果不同。

**只读定位**：

1. 看线上当前源：

   ```bash
   curl -s https://www.1900.live/cards-picker-index.json | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);console.log(JSON.stringify({source:j.source,generatedAt:j.generatedAt,post:j.counts.post,total:j.total}))})'
   ```

2. 看最近触发部署的 CI run（GitHub Actions 页面）：
   - 是 `push` 触发还是 `workflow_dispatch` / `schedule`？点进去看 `Resolve blog source` 步骤打印的 **`本次构建内容源：...`**，以及 `Normalize sync sources` 里的 `blog_requested=`。
3. 核对 GitHub `Settings → Secrets and variables → Actions → Variables` 里 `BLOG_SOURCE` 的字面值（本机无 API 权限读它，需有权限的人在网页看或本地 `gh variable get BLOG_SOURCE`）。

**根因组合**：

- 变量 `BLOG_SOURCE` 没设（空）→ 默认 `ghost`；上一次部署是手动 `sources=blog`（临时强制 `obsidian`）→ **下一次任何普通 `push` 或不含 `blog` 的 sync-hub 派发都会切回 `ghost` 并 rsync `--delete`**。
- 反过来：变量已是 `obsidian`，有人手动 `workflow_dispatch` 传了 `sources=ghost` 想「切回 Ghost」——**结果页面还是 `obsidian`**！因为 `sources=ghost` 只是同步 Ghost 外部 JSON 数据，`blog_requested` 仍为 0，`Resolve blog source` 仍读 `vars.BLOG_SOURCE`（`obsidian`）。**想切回 `ghost` 必须改 Variable `BLOG_SOURCE=ghost`（或删除它走默认）再构建，没有 `sources` 参数能强制 Ghost 博客源。**

**处置**：

- **先冻结非必要发布**，别连续触发不同源的 dispatch（每次都在全站切换源并 `rsync --delete`）。
- 明确目标源后：
  - 目标 `obsidian`：确认 Variable `BLOG_SOURCE=obsidian`（避免下次 push 再跳走），然后走正常构建上线；`sources=blog` 只在明确要部署 `obsidian` 到主站时用。
  - 目标 `ghost`：把 Variable `BLOG_SOURCE` 改回 `ghost` 或删除，再触发一次普通构建（例如 `sources=garden` 强制构建，或在 Variable 改好后触发一次只含小数据变化的同步——最稳的是确认无代码变更顾虑后由 1900 网页上 Run workflow `sources=garden`），上线后按 [部署手册 §6.3](./deployment-and-rollback.md) 验收路由与 `source`。
- 架构背景与降级规则见 [博客双源架构](../architecture/blog-dual-source.md) 与 [ADR-0002](../adr/0002-obsidian-dual-source-snapshot.md)。

---

### 3.7 Fediverse 步骤报 `Process completed with exit code 1`（但 CI 绿）

**现象**：Actions run 显示绿色 `Success`，但摘要页有一条或多条 annotation：`Process completed with exit code 1`（run #1369 已实测此现象）。

**为什么整体还是绿**：`ci.yml` 的 `Publish new posts to Fediverse` 设了 **`continue-on-error: true`**——站点已经 `rsync` 部署成功了，发嘟失败不应把已上线站点标红，所以只留失败 annotation。

**只读检查**：

1. 点进该 run 日志，找 **`Publish new posts to Fediverse`** 步骤（在 `Deploy to VPS` 之后），看 `publish-fedi.mjs` 的具体报错：
   - 若日志显示「缺少 `FEDI_PUBLISH_SECRET`」：按脚本契约应**安全跳过并以 exit 0 退出**；所以真的出现 exit code 1 通常**不是单纯缺 secret**，而是调用发嘟接口失败（401/403 鉴权失败、HTTP 5xx、超时、网络错误）或脚本内未捕获异常。以步骤日志为准。
   - cutoff 规则：只投递 cutoff `2026-12-11T02:30Z` 之后发布的新文章，历史 865 篇旧文本就该被跳过（**旧文 0 命中是预期**，不是 bug）。切到 `obsidian` 源后首次构建，重点核对脚本读的字段映射与 cutoff 比较是否把旧快照里的旧日期文章误判成「新文」——在没确认前**不要手动重跑发嘟脚本**，防 865 篇刷屏。

**处置与边界**：

- **外部实际投递结果未核实**时，CI 绿只能说明站点部署成功；去实例侧（或 `fedi-bridge` 的映射记录）只读确认目标新文是否已产生嘟文，再决定是否需要人工补发或忽略。
- 若确认为 `FEDI_PUBLISH_SECRET` ↔ `fedi-bridge` `TRIGGER_SECRET` 不一致导致 401/403：按 [环境变量手册 §9](./env-and-secrets.md) 配对轮换后，再评估补发方式（**先确认哪些已发成功，防重发**）。
- **升级对象**：守航（fedi-bridge 与发布桥配置排查）；涉及发嘟策略/切源后过滤口径改代码找知行、筑成。

---

### 3.8 Nginx / VPS 故障、rsync 部署失败或资源 403（升级给 1900，本机无 SSH）

**本地可做的只读边界检查**：

```bash
# 分别测 www 与裸域（A 记录直连 182.254.147.27，未走 Cloudflare 代理）
curl -sS -I --max-time 10 https://www.1900.live/ | head -12
curl -sS -I --max-time 10 https://1900.live/ | head -12
curl -sS -o /dev/null -w 'connect=%{time_connect}s tls=%{time_appconnect}s total=%{time_total}s code=%{http_code}\n' --max-time 15 https://www.1900.live/
```

- `server: nginx/1.30.7` 有返回但业务路径 404 → 服务活着，看 §3.5 / §3.6（多半是源切换删页，不要当服务器宕机处理）。
- 连接超时 / TCP 不通 / 全站 502/504 → 可能是 VPS 宕机、Nginx 停止、带宽/网络或反代上游故障；本机无 VPS SSH（`182.254.147.27:22` 实测连接超时），**到此为止，升级给 1900**。
- CI `Deploy to VPS` 步骤报错：
  - `Permission denied (publickey)` → 查 `VPS_SSH_PRIVATE_KEY` 与 VPS `authorized_keys` 配对，或密钥刚轮换未同步。
  - `rsync: ... Permission denied` 写文件失败 → VPS 上目标目录属主/权限被改过（rsync `--chmod=D755,F644` 只能设置它能创建/写动的文件权限）。
  - `Connection timed out` → VPS 网络或 SSH 端口（`VPS_PORT`）不通。

**升级给 1900 时附上的信息包（直接复制给他在 VPS 本机执行，全是只读）**：

```bash
# 以下由 1900 在 VPS 本机执行（机器人无 SSH 权限，不能代跑）
nginx -t
systemctl status nginx --no-pager -l | head -40
ss -lntp | grep -E ':(80|443)\b'
df -h /var /tmp
free -m
ls -ld /var/11ty-data /var/11ty-data/garden /var/11ty-data/assets 2>&1
grep -rnE 'server_name|root |error_page|photos-api|location' /etc/nginx/ | head -60
tail -n 50 /var/log/nginx/error.log
```

- **权限标准**：网站静态目录必须目录 `755`、文件 `644` 且 Nginx worker 用户（如 `www-data`/`nginx`）可读可 traverse 父目录。若发现 `600/700`（历史上克隆 vault 的 `umask 077` 若没切回 `022` 就会传染 `public/garden` 附件），1900 修对应子树权限后 reload 验证；`astro-book` CI 代码里已在同步前显式 `umask 022`。
- **Nginx 配置改动与回滚纪律**：Nginx 配置**不在仓库**，CI 不会恢复它；任何修改都必须先 `cp <conf> <conf>.bak-$(date +%Y%m%d-%H%M%S)` 备份，改后 `nginx -t` 显示 `syntax is ok` / `test is successful` 才能 `nginx -s reload`（平滑 reload，不断现有连接）。回滚 = 拷回 `.bak` → `nginx -t` → `nginx -s reload`。机器人（守航）只提供修改 diff 建议与只读验证，不代操作 VPS。

---

### 3.9 `activity-records` 一致性测试失败（`与 activities.json 的 compactRecords 结果逐字一致`）

**对应测试**：`tests/lib/activity-records.test.ts` → describe `共享运动记录快照` → 用例 `与 activities.json 的 compactRecords 结果逐字一致`（以及体积约束用例 `去掉 polyline 以控制体积`）。

**只读/本地测试检查**：

```bash
# 看工作区是否有未提交的数据快照差异（只读）
git status --porcelain src/data/activities.json src/data/activity-records.json src/data/intervals.json
# 跑该单测（只读测试，不手改快照）
yarn vitest run tests/lib/activity-records.test.ts
# 看最近一次构建/同步改动记录（只读）
git log --oneline -8 -- src/data/activities.json src/data/activity-records.json
```

**常见根因**：

1. 有人手动改了 `src/data/activities.json`（或合并分支时一边改了 `activities.json` 一边保留了旧 `activity-records.json`），却没重算派生的 `activity-records.json`。
2. **CI 步骤顺序盲区**：`package.json` 的 `build` 第一步链里会跑 `build-activity-records.mjs`，而 CI 的 `Commit data changes` 在 `Build Astro project` **之前**；若本次同步改了 `activities.json` 且已提交，但同步阶段没重算（只在 `fullSync` 或含 `intervals` 时才在 `sync-data` 里重算），build 阶段重算出的新 `activity-records.json` 不会随本次 CI 提交回仓库，导致下一条 `push` CI 测试失败（Run #630 教训的延续形态）。

**处置（本地修复属写文件操作，先确认分支干净、在独立分支做）**：

1. 跑生成脚本刷新快照：`node --experimental-strip-types scripts/build-activity-records.mjs`（或由 `SYNC_FULL=1` / `intervals` 同步重算）。
2. 再跑 `yarn vitest run tests/lib/activity-records.test.ts` 确认通过，并建议跑 `yarn test:data` 防连带时间线规则失败。
3. 只把 `src/data/activity-records.json`（及对应源数据，若本次确属数据更新）作为独立 `fix(data): ...` 提交推到修复分支/PR；走正常 push CI 验证。不要直接把未验证的重算结果 `git add` 混进无关 PR。
- 规则背景见 [ADR-0006](../adr/0006-intervals-single-source-and-timeline-rules.md)、[Timeline 规格](../specs/timeline-spec.md) 与 [数据接入](../operations/data-ingestion.md)。升级给筑成（若频繁在 CI 复现，需评估把重算移到 `Commit data changes` 之前）。

---

### 3.10 圣诞装饰在 2026-12-28 0 点后仍显示

**现象**：过了 `2026-12-28 00:00`（北京时间），访客默认配色不再是圣诞夜（退回自己原来选的主题），但页面上的彩灯、雪堆、飘雪、圣诞老人雪橇以及配色菜单里的「圣诞夜」选项仍然存在。

**为什么这是预期、不需要半夜发版**（源码 `src/seasonal/config.ts`、`Head.astro`、`SeasonalDecor.astro` 核实）：

- `src/seasonal/config.ts` 里两个开关管的不是一回事：
  - `defaultThemeUntil: '2026-12-28T00:00:00+08:00'` + `defaultTheme: true`：只控制「截止时间前默认显示该主题」。到期后浏览器内联脚本判断 `Date.now() < defaultSeasonalUntilMs` 为 false，自动改用 `localStorage.theme || 'auto'`，**不会写/污染 `localStorage`**；访客当次标签页手动切过主题则靠 `sessionStorage.seasonalManualTheme` 保持。
  - `ACTIVE_SEASONAL_ID = 'christmas'`：控制季节主题是否激活与**页面装饰是否挂载**。`SeasonalDecor.astro` 只看 `ACTIVE_SEASONAL?.id === 'christmas'`，**不看 `defaultThemeUntil`**；配色菜单项同样来自激活的季节主题注册表。
- 所以「配色自动恢复，但装饰还在」完全符合当前代码逻辑，不是缓存问题，也不需要紧急热修。

**只读检查**：

- 仓库源码：打开 `src/seasonal/config.ts` 看 `ACTIVE_SEASONAL_ID` 与 `defaultThemeUntil`。
- 浏览器侧只读：无痕窗口打开站点看默认 `data-theme`（或 html 主题属性）是否已非 `christmas`，同时确认 DOM 里圣诞装饰仍存在；清理缓存前先确认本地 `localStorage.theme` 是什么（若是之前手动存的值也会影响显示颜色，区分「默认配色」与「手动选择」）。

**节后彻底撤装饰流程（计划内待办，走正常 PR，不在纯文档分支混改代码）**：

1. 把 `src/seasonal/config.ts` 中 `ACTIVE_SEASONAL_ID` 改为 `null`（保留 `SEASONAL_REGISTRY` 定义以便明年复用，注释已写明 `null = 完全关闭`）。
2. 同步检查/更新 `src/seasonal/README.md`（含文档里旧的 `exercise-map/geometry.ts` 路径应修为 `exercise-map.ts` 的漂移，属文档清单既定小修）。
3. 跑本地测试与构建（确认非 push 全量测试通过、圣诞装饰组件不再渲染、主题列表回到非季节主题集合）。
4. 合入 `main` 前**先核实 `vars.BLOG_SOURCE`**（见 §3.6 切源红线——节后撤装饰 PR 走普通 push，博客源取决于变量！），上线后只读验收装饰消失。
- 架构细节见 [主题与季节性架构](../architecture/theme-and-seasonal.md)。

---

## 4. 其它容易踩的衍生症状

| 症状 | 快速定位 | 原因与正确做法 | 升级 |
|---|---|---|---|
| 花园/博客构建日志报 `Missing GARDEN_VAULT_TOKEN` 或 `Garden vault HEAD SHA 解析失败` / `Garden vault fetch failed` | 看失败步骤名是 `Resolve garden vault HEAD` 还是 `Fetch and sync vault` | `GARDEN_VAULT_TOKEN` 为空、过期、PAT 权限不含 `rebron1900/Obsidian` Contents:Read，或私有库不可用。**所有非跳过构建（包括只选 `blog`）都会被这一步拦住**（fail-closed 防没数据硬发） | 由 1900 更新/确认 PAT 后重跑；CI 流程问题找守航 |
| `yarn check:garden` 构建前或构建后失败 | 看 `check:garden` 报错行（fail-closed） | 白名单/反链/公开产物校验未过；`garden` 缓存命中时也会跑检查。不要跳过闸门强行部署，按报错修 Vault 源或配置 | 筑成（规则）/ 知行（内容口径） |
| 相册 `/photos/` 很久没更新，但站点其他数据正常更新 | 看 CI `Sync data` 是否有 `photos` 源 `warn`；`curl https://www.1900.live/photos-api/health` | `photos` 是 `optional: true` 源：NAS 离线、photo-api 重启或返回 5xx 时只告警、保留旧 `src/data/photos.json`，绝不清空公开相册或阻断整站构建。若 `PHOTOS_SYNC_TOKEN` 401 同理保留旧快照 | 守航（photo-api / token 配对排查） |
| 相册后台能登录但「一键发布」401 | 看 `/admin/publish` 返回与 sync-hub `/photos` 鉴权 | photo-api `SYNC_HUB_SECRET` ≠ sync-hub `TRIGGER_SECRET`；或 `SYNC_HUB_URL` 配错 | 守航 |
| 浏览器往 R2 上传报 CORS 错，但后台接口本身通 | 浏览器 DevTools Network 看 presign 后 PUT 的响应头 `access-control-allow-origin` | R2 CORS 没放行当前 Origin，或刚改 CORS 命中了最长约 4h 的边缘旧缓存（`max-age=14400`） | 守航（有 R2 CORS 权限 token）/ 1900（Cloudflare 后台） |
| `workflow_dispatch` 选了很多 `sources` 但只同步了一部分 / 空跑 | 看 `Normalize sync sources` 打印的 `SYNC_SOURCES` 与 `garden_only` | 只选 `garden`/`blog`（无外部数据源）时 `SYNC_SOURCES` 刻意置空跳过数据同步；`music` 会被改名成 `listenbrainz`；含 `ghost`/`memos` 会自动补 `imagemeta` | 守航 |

---

## 5. 升级联络矩阵（谁有权做什么）

| 角色 | 负责范围 | 典型交给他什么 | 权限边界（不要找他代做的原因） |
|---|---|---|---|
| **守航**（本运维 Runbook 作者） | CI/部署脚本、Callit `astro-sync-hub` 与 `photo-api` Worker、fedi-bridge、R2 CORS、发布与回滚执行 | sync-hub 死信、部署 401/rsync 失败、Worker 备份回滚、探针超时初判 | 无 VPS `182.254.147.27` SSH 权限；无 GitHub Variables/Secrets 页面直接读取权限 |
| **筑成** | 业务代码、Astro 构建、增量缓存、数据源 adapter、测试与隐私闸门 | `activity-records` 一致性失败、构建报错、`rank.mjs` 快照校验加固、`ACTIVE_SEASONAL_ID` 下线 PR | 不在未确认 `vars.BLOG_SOURCE` 时随意把代码合进 `main` |
| **知行**（开发负责人） | 跨团队协调、发布窗口与切源决策、文档与代码合入拍板 | `obsidian`/`ghost` 源切换拍板、迁移发布窗口、跨模块争议升级 | 重大切源与停机变更仍需 1900 最终确认 |
| **明鉴**（代码审查） | 上线前独立复核、回滚 PR/代码补丁审查 | Worker 补丁复核、回滚分支 diff 与测试证据复核 | 审查结论不替代生产发布授权 |
| **承序**（总管）/ NAS 平台协助 | NAS Docker / Callit 平台层故障、跨部门协调 | Callit 容器整体异常、btrfs 挂载/权限大范围异常、NAS 重启后的平台恢复 | 平台级重启影响所有 Worker（含 reactions、stats、fedi），必须告知影响面 |
| **1900**（老板本人） | **VPS 本机一切操作**（Nginx 配置与 reload、`/var/11ty-data` 人工清理与权限、SSH/authorized_keys、VPS 磁盘/进程）；**GitHub Secrets / Variables 修改与确认**；密钥与外部账户最终拍板 | VPS 宕机/Nginx 故障、确认/修改 `vars.BLOG_SOURCE`、轮换 GitHub Secrets、删 VPS 旧附件 | 这些事情只有他有权限做，机器人只能给精确只读命令和 diff 草案 |

> 给老板（1900）汇报时的格式：先说「线上当前状态 + 影响范围（是否全站、是否切了源）→ 已查到哪一段（只读证据 + 时间）→ 需要你亲自做的 1 件事（给出可直接复制的只读命令或后台点击路径）→ 做完后我会怎么验证与回滚」。
