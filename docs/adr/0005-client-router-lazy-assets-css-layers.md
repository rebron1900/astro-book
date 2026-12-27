# ADR-0005：ClientRouter 生命周期、重资源按需加载、卸载 htmx 与 CSS 分层

- **状态**：Accepted（2026-12-27 追溯成文，P1/P2 重构与去 htmx 于 2026-12-27 合入 `main@4759e2d`）
- **授权边界**：保留 Astro SSG + ClientRouter 静态交互体验，不回退全局页面刷新或引入重型客户端路由框架

## 背景（Context）

站点早期叠加了三套互相打架的页面更新机制：Astro 自带 `<ClientRouter />`（View Transitions）、全局 `htmx`（局部换页/无限加载）以及散落在组件 `<script>` 里的裸 `astro:page-load` / `readyState` 双重初始化与 `window.onscroll` 覆盖式监听。后果：

- ClientRouter 换页后旧 DOM 被替换、旧监听器与第三方实例（Tippy/Artalk/Mapbox/GL 上下文）未清理而累积泄漏；
- 同一回调首次加载与换页被初始化两次（浮卡定位、灯箱事件重复绑定）；
- 为了支撑少量卡片和短代码，全站 HTML 内联了大体积脚本（单页季节脚本 ~72 KB）与 CSS（Ghost `ghost-cards` 全套 ~39 KB、Artalk ~37 KB 塞进全局），且全局样式与增量构建缓存叠加出现「旧页面引用已删除的旧 hash CSS」线上无样式事故；
- `/now/` 无限加载依赖 htmx 局部片段接口，与 Astro 静态分页产物结构不契合，还引入 `node-html-parser`、`@ts-ghost/content-api` 冗余依赖与类型包袱（`@ts-nocheck`）。

## 决策（Decision）

1. **ClientRouter 生命周期唯一入口 `onPageLoad()`**：所有浏览器交互统一通过 `src/lib/client/mount.ts` 的 `onPageLoad(init)` 挂载（首载与每次 `astro:page-load` 后执行，兼容无 ClientRouter 页面的 `DOMContentLoaded` 兜底）。`init` 返回的清理函数在导航前自动执行（移除 window/document 监听、断开 Intersection/Resize/MutationObserver、销毁 tippy/artalk/Mapbox/GL 实例、取消在途 fetch）。禁止手写 `astro:page-load` + `readyState` 双重初始化，禁止 `window.onscroll = ...` 覆盖式绑定。`<script is:inline>` 仅限首屏防 FOUC 或 `define:vars` 场景，且必须自带 dataset 去重与 `astro:before-swap` 清理。
2. **彻底卸载 htmx，改原生 `fetch` + `IntersectionObserver`**：移除 `htmx.org`、`node-html-parser`、`@ts-ghost/content-api` 依赖，改用项目内 `src/api/ghost-types.ts` 类型声明；`/now/` 分页由 `src/lib/client/now-infinite.ts` 原生请求后续静态分页页解析追加（由 `onPageLoad` 挂载，卸载时取消 observer 与 AbortController）。文章正文渲染走 `ContentMarkup.astro` 与项目自研 HTML 管线，不再依赖 `@ts-ghost/content-api`。
3. **重依赖与重型运行时按需动态 `import()`**：
   - Mapbox 统一由 `src/lib/client/mapbox-loader.ts` 的 `loadMapbox()` 动态下载（唯一例外是 `/map/` 的 `src/lib/map.ts` 静态 import）；相册地图 `photo-map.ts` 干脆用无 WebGL 的 OSM DOM 方案（ADR-0004）；
   - Artalk 及其 CSS 只在 `Comments.astro` 加载；Ghost 卡片样式 `ghost-cards.css` 只由 `ContentMarkup.astro` 与 `golink.astro` 按需引入；豆瓣卡片 CSS 与 `og-card.scss` 只在 `OGCard.astro` 引入；
   - 第三方卡片脚本由 `cards-loader.ts` 检测 DOM 类名后才动态拉 chunk；Tippy 统一从 `src/lib/client/tippy.ts` 池化封装导入（不裸 import 后各自实例化泄漏）；
   - 季节装饰脚本外提为 `src/seasonal/runtime/` 严格类型 ES 模块按需动态 `import()`，样式用 `?inline` 注入带 `transition:persist` 的 `.sx-layer`（每页 HTML 减少约 72 KB 内联脚本），非当前季节主题零运行时下载。
4. **地图/WebGL 等重活延迟到过渡后初始化**：通过 `src/lib/client/idle.ts` 的 `afterTransition()` 等 View Transition 结束、再两帧与 `requestIdleCallback` 后才创建地图/WebGL，避免换页动画掉帧。
5. **CSS 四层划分与增量构建冷构建纪律**：
   - 四层：全局 `book.scss`（设计令牌、基础排版、真全局样式）→ 页面级 `src/styles/pages/*.scss`（frontmatter import，只随该页 chunk 加载）→ 共享块 `src/styles/blocks/*.scss`（Sass `@import` 用 `_` 前缀，Vite 直接 import 不带 `_`）→ 组件 scoped `<style>`（仅 `is:global` 命中第三方/岛节点时例外）；
   - 不再新增「只含 `<style>` 的 `.astro` 纯样式组件」；单页组件样式放 `blocks/` 由页面 scss 引入，避免 dev 下 `<style is:global>` 不生效陷阱；
   - 业务代码 `@ts-nocheck` 清零（仅 vendored `src/lib/cards.ts`、`src/lib/coco-message.ts` 保留），业务 `as any` 不新增。

## 备选方案（Alternatives Considered）

- **保留 htmx 与 ClientRouter 并存，只写桥接适配**：两套机制都拦截点击与历史记录，冲突面大且 htmx 模板解析额外吃 `node-html-parser` 依赖；静态站本身已有分页 HTML，`fetch` + DOMParser 十几行就能替代。放弃。
- **去掉 ClientRouter，全站回退多页原生跳转（MPA）**：牺牲相册/季节画布跨页连续（`transition:persist` 雪与画布状态不中断）与无刷新翻页体验。放弃。
- **为了增量构建提速在 CI 把样式指纹硬写进 cache key**：会让任何样式小改都退化成全量构建且 key 膨胀；当前做法是保留 Astro 依赖图缓存 + 每周 `SYNC_FULL` 兜底 + 本地改样式冷构建验证。放弃改 CI key 公式。

## 后果与边界（Consequences）

- **正面**：P1/P2 上线实测首页 HTML 由 377.5 KB 降至 300.6 KB（每页季节脚本减少 ~72 KB），`BaseLayout.css` 降至约 205.7 KB（205,736 B），`htmx` 产物引用为 0；冷首屏浮卡定位（`brand-listen`）在动态偏移回调修复后误差 ≤0.5px；第三方实例在 View Transitions 下可正确销毁重建。
- **边界与已知小尾巴**：
  1. **CSS 增量缓存陷阱仍在**：Astro 7 `incrementalBuild` 下只改 Sass `@import` 链里的全局样式时，缓存 HTML 可能仍引用旧 hash CSS 而旧 CSS 已被清理；本地验证必须清 `node_modules/.astro/dist` 与 `incremental-build.json` 冷构建，改样式上线后关注首屏样式。Astro 7 官方限制：`build.concurrency > 1` 禁用增量、server islands 需固定 `ASTRO_KEY`、middleware 改动不触发缓存失效。
  2. CI 的 `astro-incremental` 缓存 key 是 `astro-incremental-<os>-<run_id>`、`restore-keys` 只按前缀恢复最近一份（**不含**样式文件哈希），排查线上样式串旧版本时先怀疑缓存而非怀疑代码没合入。
  3. 新代码必须 import `src/api/stores/<具体>-store.ts` 细粒度模块，直接 import `src/api/store.ts` 聚合 barrel 会破坏本 ADR 的按需加载/增量缓存粒度。
  4. `/now/` 无限加载留有 2 个非阻断小 P2 backlog：末页未同步地址栏 URL 的问题复核（线上已观察到 `/now/2` 同步，但末页边界行为可再验）、Ctrl/Cmd 点击 `<a class="loader">` 修饰键新开标签被拦截（后续小修处理，不阻塞架构）。

## 参考与证据（References）

- 代码：`src/lib/client/mount.ts`、`now-infinite.ts`、`mapbox-loader.ts`、`cards-loader.ts`、`tippy.ts`、`idle.ts`、`src/components/islands/Head.astro`、`src/components/blog/ContentMarkup.astro`、`src/seasonal/`、`package.json`、`astro.config.mjs`、`src/styles/`
- 规范：`AGENTS.md` §3/§4/§6/§9、`src/styles/README.md`、`src/lib/client/README.md`、`src/seasonal/README.md`
- 上线记录：2026-12-27 `main@4759e2d`，CI run #1368（SUCCESS），发布归档 `deploy-20261227-hr-lamp`
