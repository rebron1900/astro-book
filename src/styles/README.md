# 样式组织约定

这个站的 CSS 分四层，选哪层取决于「谁需要这份样式、什么时候加载」。

## 1. 全局层：`src/styles/`（每个页面都会加载）

入口是 `src/styles/book.scss`，`BaseLayout.astro` 引入一次，产物是一份公共 CSS（约 143KB）：

- `_defaults.scss` / `_variables.scss` / `themes/`：设计令牌、主题变量
- `_typography.scss`：全站文字排版令牌（字体栈、字号阶梯、行高、字重、字距）。页面级 / 共享块 / 组件样式直接用 `var(--fs-*)`、`var(--lh-*)`、`var(--font-*)`，不要再手写字体栈或 11px 以下的中文字号。
- `_radius.scss`：全站圆角令牌与曲率策略（`--radius-2xs`~`--radius-pill`/`--radius-circle` 阶梯与语义别名、`--corner-shape: squircle` 开关、默认连续圆角与 `round` 排除清单）。原生 `corner-shape: squircle` 在不支持的浏览器自动回落普通圆角；**不要改动存量 `border-radius` 数值**，圆形头像/圆点/正圆图标按钮、`.sx-layer` 圣诞子树、`.tippy-arrow` 与 hint 小三角必须留在 `round` 排除清单里；新排除项不要混入 `::-webkit-*`/`::-moz-*` 厂商伪元素（会把整条选择器列表作废），也不要依赖 `corner-shape` 继承（它不继承）。
  - **正圆维护边界**：百分比圆角由「手写类清单（第 1/5 组）+ 内联属性选择器（`[style*='border-radius:50%']` / `[style*='border-radius: 50%']` / `[style*='border-radius:100%']` / `[style*='border-radius: 100%']`）」共同兜底。手写类清单覆盖不了未来新增的未登记 CSS 类：新增带 `border-radius: 50%` / `100%` 的 CSS 类正圆（或等宽高 `999px`/`12px`/`8px` 等固定圆钮、计数圆徽标）时，必须同步把该类登记到 `_radius.scss` 的 `round` 排除清单及 `tests/lib/continuous-corners.test.ts` 的 `requiredRound`（或用内联样式命中上述属性兜底）；非正方形胶囊、进度条保持 squircle 无需登记。
- `normalize.css` / `_main.scss` / `_markdown.scss` / `_shortcodes.scss`：基础重置、排版、文章正文
- `_fonts.scss` / `plugins/`：字体、第三方样式与覆盖（tippy、ghost、medium-zoom 等）
- `_custom.scss`：主题自有样式（书页框架、侧栏热力图、友邻/活动等**跨页面**的部分已陆续拆出，见下）

只放「几乎每个页面都用到」的东西。这里的每一行都会出现在所有页面的公共 CSS 里，新增前先确认它真的全局。

已经拆出去的：

- `artalk/dist/Artalk.css`（约 37KB）→ `components/islands/Comments.astro`，评论页才加载（首页 / 时间线 / 运动页不再背它）。
- `plugins/douban.css`（约 15KB）→ `components/shortcode/OGCard.astro`，只有渲染 OG 卡片的页面才加载。

> 固定装饰渐变（`_defaults.scss` 的 `@mixin gradientback`）由 `BaseLayout.astro` 里的 `<div class="page-bg" aria-hidden="true">` 承载。它是 `position: fixed; z-index: 0`：压在 `body` 底色之上、`.container` 正文之下。**不要给它 `view-transition-name`** —— 一旦有名字，过渡期间浏览器会把它的快照画在所有内容之上，表现为「右上角/左下角冒出一块背景色，动画结束又消失」。几何不要绑到 `html.<theme>` 上（主题类是运行时加的，换页有空窗期）。

> 现行固定背景是 `.spatial-bg`（`components/layout/SpatialBackground.astro` + `blocks/_spatial-bg.scss`，2026-12 加入）：它同样**没有** `view-transition-name`，改用 `transition:persist="spatial-bg"` 让 ClientRouter 换页时复用同一节点，从而不重绘、不闪烁；并且不画不透明底色，正文与 `onojyun` 纸纹保持在上层可见。`/photos`、`/map`、`/photos/admin` 渲染时组件直接跳过。`page-bg` 的说明保留作为历史记录。

## 2. 页面层：`src/styles/pages/*.scss`（只随对应页面加载）

由页面（或页面内组件）在 frontmatter 里 `import`，只在用到它的页面产出 CSS chunk：

| 文件 | 引入位置 | 覆盖页面 |
| --- | --- | --- |
| `pages/timeline.scss` | `components/islands/List.astro` | 首页、时间线、分页 |
| `pages/timeline-month.scss` | `components/islands/TimelineMonthList.astro` | 时间线按月视图 |
| `pages/exercise.scss`（base/map/stats/footprint） | `pages/activity.astro` | /activity/（运动 / 足迹双模式） |
| `pages/links.scss` | `pages/links.astro` | /links/ |
| `pages/tags.scss` | `pages/tags.astro` | /tags/ |
| `pages/archives.scss` | `components/islands/ArchiveTimeline.astro` | /archives/ |
| `pages/now.scss` | `pages/now/[...page].astro` | /now/ |

页面级样式约定：

- 用页面前缀避免冲突：运动页 `ex-`、友链页 `pv-`、标签页 `tags-`、相册页沿用 `astro-masonry-`。
- 页面级 scss **不经过 book.scss 的变量上下文**：不要直接写 `$font-size-12` 之类的 Sass 变量（会编译失败），需要时用字面量或单独 `@use`。
- 页面级 scss 允许用 Sass 嵌套，但现状大多是扁平 CSS，保持原样即可。

## 3. 共享块：`src/styles/blocks/*.scss`（被两个以上页面复用）

- `_filter-chips.scss`：类型筛选条（首页时间线 + 运动页），由页面级 scss `@import` 引入。
- `_metric-icons.scss`：指标小图标基础尺寸，全局引入（首页与运动页的卡片都要用）。
- `strava-embed.scss`：Strava 图表短代码样式，由 `components/shortcode/Strava.astro` 自己引入——组件没被用到时这份样式也不会进任何页面。
- `scroll-reveal.scss`：滚动进入动画，由 `ScrollReveal.astro` 引入。

规则：

- 被 scss `@import` 的块用下划线开头（`_filter-chips.scss`），Sass 会按 partial 解析。
- 被 Astro frontmatter `import '....scss'` 直接引入的块**不能**用下划线开头（`strava-embed.scss` / `scroll-reveal.scss`），因为 Vite 不走 Sass partial 解析。

## 4. 组件层：组件自己的 `<style>`

- 只服务该组件内部结构与样式、不会被别的页面复用时，直接写在组件里，Astro 默认加 scope（如 `PhotosBlock.astro`、`ProfileCard.astro`、`pages/404.astro`）。
- 只有下面几种情况才用 `<style is:global>`：
  - 需要命中第三方 DOM（Mapbox 控件、artalk 评论区）；
  - 需要命中 Solid 岛渲染的节点；
  - 样式类由多个组件共同输出（如首页的 `.ledger-*`、`.memo-*` 卡片）。

## 迁移/维护提示

- 新增页面样式时优先放 `src/styles/pages/`，不要在组件里堆 500 行 `<style is:global>`；纯样式组件（只含 `<style>` 的 `.astro`）不再新增。
- 从一个页面搬到另一个页面之前，先 `grep` 内联类名确认消费方（`grep -rl 'class-name' dist --include=*.html` 最可靠，构建产物里没出现的类基本就是死代码）。
- 本项目开启了 `experimental.incrementalBuild`：Astro 会缓存已构建页面。**改完 CSS 本地验证前**先清掉 `node_modules/.astro/dist/` 和 `node_modules/.astro/incremental-build.json` 再 `yarn build`，否则可能看到旧页面引用旧 hash 的 CSS（CI 冷构建不受影响）。
