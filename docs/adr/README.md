# 架构决策记录（ADR）

本目录存放 `astro-book` 的架构决策记录（Architecture Decision Records），解释「为什么当时这样选、约束是什么、放弃了哪些方案」。**ADR 记录的是决策而非操作手册**，具体参数和操作步骤以 `../operations/` 与 `../architecture/` 的现行文档为准。

## 规则（只增不改，用 Supersede 演进）

1. **编号与文件名**：`NNNN-kebab-case-title.md`（4 位序号单调递增，不复用废弃编号）。
2. **状态取值**：`Accepted`（生效中）/ `Superseded by ADR-NNNN`（被新 ADR 替代）/ `Deprecated`（已废弃）/ `Proposed`（提案中，未生效）。追溯补写的 ADR 标明「2026-12-27 追溯成文」与原决策落地时间。
3. **不可改历史结论**：已 Accepted 的 ADR 正文只允许修正错别字与失效链接路径；**决策变更请写新 ADR**，把旧 ADR 状态改为 `Superseded by ADR-NNNN`，新 ADR 头部注明 `Supersedes ADR-MMMM`。若只是同一决策下的参数演进（如新增数据源从 10 个变 13 个），在现行操作文档更新即可，必要时在 ADR「后续演进注记」加一行链接，不改写当时决策理由。
4. **写清证据与未决项**：每条 ADR 至少包含：状态与背景（Context）、决策（Decision）、备选方案与放弃原因（Alternatives）、后果与边界（Consequences）、关联代码/证据路径（References）、未决风险（如有）。

## ADR 模板

```markdown
# ADR-NNNN：决策标题

- **状态**：Proposed | Accepted | Superseded by ADR-NNNN | Deprecated
- **日期**：YYYY-MM-DD（成文日期；追溯记录注明原决策生效日期）
- **决策人 / 授权边界**：谁拍板、当时授权范围

## 背景（Context）
## 决策（Decision）
## 备选方案（Alternatives Considered）
## 后果与边界（Consequences）
## 未决风险（如有）
## 参考与证据（References）
```

## 索引

| 编号 | 标题 | 状态 | 一句话决策 |
| --- | --- | --- | --- |
| [0001](0001-build-time-data-ingest.md) | 构建期快照数据与 Ingest 执行器唯一写盘 | Accepted | 外部数据先落成 `src/data/*.json` 快照再离线渲染；来源模块只 `collect` 返回数据，registry + 版本契约校验 + 原子替换统一由执行器写盘，可选源失败保留旧数据 |
| [0002](0002-obsidian-dual-source-snapshot.md) | 博客双源切换采用构建前只读 Vault 快照（方案 A） | Accepted | 用 `BLOG_SOURCE` 在构建前从 Obsidian Vault 生成 `blog-obsidian.json` 快照，不改线上 CMS；短代码编译为白名单 `<blog-*>` 组件并构建期 fail-closed，下游 RSS/搜索/发嘟统一降级 |
| [0003](0003-fail-closed-privacy-layers.md) | 公开性默认拒绝（fail-closed）与三层隐私防线 | Accepted | 非公开内容默认不落地、消费侧再过滤、CI 发布闸门阻断；**显式记录未决风险：git 历史中旧 242 条非公开 memos 正文尚未处置（暂缓重写历史）** |
| [0004](0004-photos-manifest-and-vendored-canvas.md) | 相册公开清单快照、MIT vendored 画布、OSM 地图与后台直连 R2 | Accepted | 公开相册走 `photos.json` 快照离线渲染；漫游画布内聚 MIT `photo-canvas` 而非 AGPL `apps/*`；相册地图用 OSM 栅格避开 WebGL；后台 SolidJS 岛直连 `photo-api`/R2 presign，匹配静态 VPS 部署 |
| [0005](0005-client-router-lazy-assets-css-layers.md) | ClientRouter 生命周期、重资源按需加载、卸载 htmx 与 CSS 分层 | Accepted | 统一 `onPageLoad` 挂载/清理；Mapbox/Artalk/Tippy/季节 runtime 动态 import；CSS 四层与增量缓存冷构建纪律；卸载 `htmx` 改原生 `fetch + IntersectionObserver` |
| [0006](0006-intervals-single-source-and-timeline-rules.md) | 运动单源 intervals.icu、合并 `/activity/` 与时间线口径 | Accepted | 弃用旧 Strava 静态缓存双源合并；运动+足迹合并到 `/activity/` 双模式（旧路径 meta refresh 跳转）；时间线北京日键全序、同日不跨页、全天卡垫底、月度卡不计数 |
