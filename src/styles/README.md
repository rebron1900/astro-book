# 样式组织与工程门禁

本目录使用现代 Sass 模块（`@use`）与按加载范围分层的组织方式。核心约束：**任何样式改动以不改变现有视觉与层叠顺序为先**，并通过自动门禁防止巨石文件、无注释 `!important` 与无序 `@import` 回潮。

相关文档：

- [不可变基线体检记录](../../docs/reviews/css-audit-baseline.md)
- [本次样式规范化报告（Batch 0–4 证据与遗留说明）](../../docs/reviews/css-normalization-report.md)
- 排版令牌规范：`docs/specs/typography-design-system.md`

---

## 1. 四层加载结构

选层取决于「谁需要这份样式、什么时候加载」。

### 1. 全局层：`src/styles/book.scss`

由 `src/layouts/BaseLayout.astro` 引入一次，产物为 `dist/_astro/BaseLayout.<hash>.css`（当前实测未压缩 **212,478 B**，gzip 约 **42,801 B**）。

- `book.scss` 只做一件事：**按固定层叠顺序 `@use` 各模块**。禁止在 `book.scss` 里直接写选择器规则。
- 入口顺序即层叠顺序：令牌 `_defaults.scss` → 动效 `_motion.scss` → 主题 `themes/_auto.scss` → 排版令牌 `_typography.scss` → `normalize.css` → 工具类 `_utils.scss` → 骨架与品牌 `_main.scss`（`main/` 子模块）→ 底栏/透镜/字体/打印 → `_markdown.scss` → `_shortcodes.scss` → `_custom.scss`（`blocks/custom/` 子模块）→ 按需全局块与 `plugins/_vendor-tippy.scss`。
- 只放几乎每个页面都要用的全局样式与全局令牌。单页专用样式**不得**放进全局入口。

已拆出按需加载的全局外样式（继续走组件 frontmatter 引入，不要塞回 `book.scss`）：

- Artalk CSS 与 `blocks/comments.scss` → `components/islands/Comments.astro`
- `plugins/douban.css` 与 `blocks/og-card.scss` → `components/shortcode/OGCard.astro`
- `plugins/ghost-cards.css` → `components/blog/ContentMarkup.astro`、`pages/golink.astro`
- `blocks/_blog-embed.scss`（`blog-embed/` 子模块）→ `components/blog/ContentMarkup.astro`、`components/garden/GardenNoteView.astro`
- `blocks/garden-popover.scss` → `ContentMarkup.astro`、花园相关页面
- `blocks/garden-menu.scss` → `components/layout/GardenMenu.astro`
- `blocks/menu-other.scss` → `components/layout/MenuOther.astro`（原 `MenuOther.astro` 内 76 行 `is:global` 已外迁到这里，由 frontmatter `import` 引入以保持原有分块与顺序）

### 2. 页面层：`src/styles/pages/*.scss`

由页面或页面内组件 frontmatter `import`，只进入对应页面的 CSS chunk。

| 入口文件 | 主要引入位置 | 覆盖页面与内部模块 |
| --- | --- | --- |
| [pages/timeline.scss](pages/timeline.scss) | `components/islands/List.astro`、`CardBlock.astro` | 首页、时间线、文章内嵌卡片；10 个共享块 `@use` + `timeline/` 子模块 |
| [pages/timeline-month.scss](pages/timeline-month.scss) | `components/islands/TimelineMonthList.astro` | 时间线按月视图 |
| [pages/exercise.scss](pages/exercise.scss) | `pages/activity.astro` | `/activity/` 运动基础；按 `exercise/` 下 `base` / `map` / `stats` / `footprint` / `lens-buttons` 顺序 `@use` |
| [pages/activity.scss](pages/activity.scss) | `pages/activity.astro` | `/activity/` 双模式合并页；`activity/` 子模块 |
| [pages/photos.scss](pages/photos.scss) | `pages/photos/` 前台页面与 `PhotosBlock.astro` | 相册画布与灯箱；`photos/` 子模块 |
| [pages/photos-admin.scss](pages/photos-admin.scss) | `pages/photos/admin/index.astro` | 相册后台；`photos-admin/` 子模块 |
| [pages/links.scss](pages/links.scss) | `pages/links.astro` | `/links/`；`links/` 子模块 |
| [pages/tags.scss](pages/tags.scss) | `pages/tags.astro` | `/tags/` |
| [pages/archives.scss](pages/archives.scss) | `components/islands/ArchiveTimeline.astro` | `/archives/` |
| [pages/now.scss](pages/now.scss) | `pages/now/[...page].astro` | `/now/` |

### 3. 共享块层：`src/styles/blocks/`

- 被 Sass `@use` 的 partial 以 `_` 开头（如 `_filter-chips.scss`、`_strava-card.scss`），在 `@use` 中省略下划线与扩展名并写**显式相对路径**（例如 `@use '../blocks/filter-chips';`）。
- 被 Astro frontmatter 直接 `import` 的样式文件写**显式完整路径**（例如 `../../styles/blocks/_blog-embed.scss`、`../../styles/blocks/strava-embed.scss`）。Vite 对含完整文件名的路径能正常解析带 `_` 的文件，新代码优先沿用各文件已有的显式路径写法。
- 拆分成多文件的巨石模块保留原入口文件作为纯 `@use` facade，partial 放在同名子目录（如 `_main.scss` → `main/`、`_newsletter.scss` → `blocks/newsletter/`）。**facade 内的 `@use` 顺序就是原层叠顺序，禁止按字母排序或调整**。

当前巨石子目录对照：

| 原入口 facade | partial 子目录 | 子文件数 |
| --- | --- | --- |
| `_main.scss` | `main/` | 4 |
| `_custom.scss` | `blocks/custom/` | 3 |
| `pages/timeline.scss`（自有规则部分） | `pages/timeline/` | 4 |
| `pages/exercise/_footprint.scss` | `pages/exercise/footprint/` | 4 |
| `pages/exercise/_stats.scss` | `pages/exercise/stats/` | 4 |
| `pages/exercise/_base.scss` | `pages/exercise/base/` | 3（原全局块 `@use` 保留在入口） |
| `pages/photos/_canvas.scss` | `pages/photos/canvas/` | 4（`live-pulse` 保留在入口） |
| `pages/photos/_lightbox.scss` | `pages/photos/lightbox/` | 3（`live-pulse` 保留在入口） |
| `pages/photos/_lightbox-side.scss` | `pages/photos/lightbox-side/` | 3 |
| `pages/activity.scss` | `pages/activity/` | 3 |
| `pages/links.scss` | `pages/links/` | 3 |
| `blocks/_newsletter.scss` | `blocks/newsletter/` | 3 个规则子模块 + 1 个纯 mixin `_mixins.scss` |
| `blocks/_blog-embed.scss` | `blocks/blog-embed/` | 4 |
| `blocks/_music-mini.scss` | `blocks/music-mini/` | 3 |
| `blocks/timeline-sidebar/_health.scss` | `blocks/timeline-sidebar/health/` | 2 |

### 4. 组件内 `<style>`

- 只服务单个组件内部结构时用默认 scoped `<style>`。
- 仅第三方 DOM（Mapbox、Artalk）、Solid 岛内部节点或多组件共用且已有全局约定的类名使用 `is:global`。**不再新增只包含 `<style>` 的纯样式 `.astro` 组件**。
- 已有 `is:global` 组件说明：`GardenGraphPanel.astro` 主体约 205 行是**默认 scoped**（迁移到全局会破坏作用域，保留不动），仅末尾 7 行弹窗滚动锁 `is:global` 留在组件内；`MenuOther.astro` 的 76 行 `is:global` 已迁至 `blocks/menu-other.scss`。
- `_markdown.scss` 当前 469 行，虽含嵌套但属于单一紧耦合 `.markdown` 规则族，已低于行数预算，不强行凑行数再拆。

---

## 2. Sass `@use` 与令牌规则

1. **禁止 Sass `@import`**。唯一例外是 [plugins/_vendor-tippy.scss](plugins/_vendor-tippy.scss) 内 3 行显式 `.css` 第三方 `@import`（`tippy.css`、`border.css`、`shift-away-subtle.css`）。
   - 为什么不能改成 `@use` 内联或挪去 `BaseLayout.astro`：这 3 份 CSS 同时被 `ExerciseStats.tsx` 以 ESM 方式 `import`，与 Vite 的模块去重和 CSS chunk 分配共享顺序。实测改为 `@use` 或 frontmatter ESM `import` 会移动 tippy 规则块位置并改变部分路由的规则数量；保留原位置纯 CSS `@import` 时产物 CSS 与基线逐字节一致，且 Sass 对显式 `.css` 的 `@import` **不产生弃用警告**。
2. **跨文件 Sass 变量与 mixin 必须显式声明来源**：
   - 入口 facade 的 `@use` 排在最上方，然后才是业务样式；模块内部的 `@use` 也必须在其他规则之前。
   - 使用 `_defaults.scss` 的 `$padding-*`、`$mobile-breakpoint` 等 Sass 变量时用 `@use '<相对路径>/defaults' as *;`；使用 `_utils.scss` 的 `outline`/`fixed`/`spin` mixin 用 `@use '.../utils' as *;`；使用 `card-badge` 系列 mixin 用 `@use '.../badge' as *;`。
   - 子模块即便在主入口里看似「已经加载过 defaults/utils」，只要自身引用了其中的 Sass 变量或 mixin，就必须自己写 `@use`（独立 `sass.compile` 与 IDE 解析都依赖显式声明）。
3. **Sass 局部变量就近最小化**：只在某个 partial 内使用的循环变量留在该 partial 内；跨 partial 共享的纯 mixin 放独立无 CSS 输出的 `_mixins.scss`（参考 `blocks/newsletter/_mixins.scss`）。纯 mixin 模块的 `@use` 不会向产物 CSS 注入重复规则。
4. **`mixed-decls` 弃用规则**：声明写在嵌套规则之后时会触发 Sass `mixed-decls` 警告。处理方式是**在同一规则块内**把该属性移到嵌套规则上方（仅移动该独立属性，不改选择器、不拆出 `:is()` 新规则），禁止用会改变选择器结构的拆包方式。

### 令牌分层

- **全局设计令牌**：`_defaults.scss`（颜色体系 mixin、`--gray-*`、圆角 `--radius-*` 等，`:root` 与主题 `html.<theme>` 定义）与 `themes/_auto.scss`。
- **排版令牌**：`_typography.scss` 的 `--fs-*`、`--lh-*`、`--font-*`。正文与组件字号优先用 `var(--fs-*)`，不要手写字体栈或过小中文字号。排版阶梯作为设计契约整体保留，不因为个别档位暂未被引用就删档。
- **动效令牌**：`_motion.scss` 的时长与缓动变量。
- **组件私有变量**：组件/页面内部的 `--nl-*`、`--sb-*`、`--toc-*`、`--rail-*`、`--photo-*` 等就近定义在所属 partial 顶部。新增私有变量前先确认不会被同层重名覆盖；零引用变量会被清理或避免新增。

### 硬编码颜色替换原则

只允许把硬编码 `#hex` 替换成**完全等价**的 CSS 颜色令牌，严禁「颜色差不多」近似替换：

- 同一个令牌可能在不同主题下值不同，也可能在组件局部被覆盖。替换前必须在**全部主题**下验证计算色一致，且确认该令牌不在组件类选择器内被局部重定义。
- 本轮实测非豁免源码 271 处 `#hex` 与「全 7 主题恒定且仅根级定义的令牌」精确匹配数为 **0**，因此未做 hex 令牌替换（`_defaults.scss` 令牌源头与 `_christmas.scss` 不在此列）。

---

## 3. `!important` 与 `@layer` 规则

- **非豁免 SCSS**（即除 `src/styles/plugins/**` 与 `src/styles/seasonal/_christmas.scss` 以外的 `.scss` 文件）：
  - 每处代码级 `!important` 必须在同一行带原因注释：`/* 原因：<具体原因> */`。
  - 非豁免总数不得超过 **124**（`check-styles.mjs` 内置上限，只减不增）。删除已有 `!important` 前需确认不会影响未覆盖页面/状态；交互态伪类、`prefers-reduced-motion`、`[hidden]`、第三方（Artalk/Tippy/Mapbox）覆盖项默认保留。
- 豁免文件内的 `!important` 同样不鼓励新增；`plugins/_map.scss` 属红线禁动区，一律不改。
- **`@layer` 评估结论（本轮暂缓，不引入）**：本站 CSS 同时来自 `BaseLayout` 全局 SCSS、页面 frontmatter chunk、组件 scoped `<style>`、`SeasonalDecor` 的 `?inline` 样式串以及运行时动态注入的 Artalk/Mapbox/Tippy 第三方样式。CSS Cascade Layers 中**未分层样式优先级高于所有已分层样式**，且层顺序依赖跨 `<link>`、内联 `<style>` 与动态注入样式的首次出现顺序。在当前多源混合加载下强上 `@layer` 存在未受控的层叠反转风险；现阶段用「显式有序 `@use` + 禁止乱序调整 + 体积与 `!important` 门禁」已经足够稳住层叠契约。

---

## 4. 工程门禁与 CI 本地集成

| 命令 | 检查内容 |
| --- | --- |
| `yarn lint:styles` | Stylelint 扫描 `src/styles/**/*.scss` 与非忽略 `.css`（规则见根目录 `.stylelintrc.cjs`） |
| `node scripts/check-styles.mjs` | 19 个 Sass 入口 0 编译警告、零 Sass `@import`（白名单除外）、`!important` 注释与数量上限、单文件 ≤600 行、`dist/_astro/*.css` 体积预算（+5%） |
| `node scripts/check-styles.mjs --no-dist` | 仅跑源码与 Sass 编译检查（未构建 `dist` 时使用） |
| `node scripts/ci-local.mjs` | 本地 CI 等价门禁全量 8 步（`--fast` 跳过构建与产物体积预算步骤） |

`scripts/ci-local.mjs` 全量步骤顺序：

1. `astro check` 类型检查
2. `vitest run` 全量测试（含直接编译或读取样式源码的测试）
3. `stylelint` 样式规范检查
4. `build-cards-index.mjs` 生成卡片索引
5. `astro build` 冷/增量构建
6. `check-styles.mjs`（此时 `dist/_astro` 已生成，体积预算必检）
7. `check-public-data.mjs` 隐私闸门
8. `check-no-modu-db.mjs` 泄露闸门

### CSS 体积预算（基线 +5%）

预算在 `scripts/check-styles.mjs` 中以「Batch 3 实测基数 × 1.05 向上取整」计算：

| CSS chunk | Batch 3 实测未压缩大小 | 门禁上限（约 +5%） |
| --- | --- | --- |
| `BaseLayout.*.css` | 212,478 B | 223,102 B |
| `timeline.*.css` | 100,914 B | 105,960 B |
| `activity.*.css` | 71,650 B | 75,233 B |
| `photos.*.css` | 69,914 B | 73,410 B |
| `links.*.css` | 18,460 B | 19,383 B |
| `index.*.css` | 30,005 B | 31,506 B |
| `dist/_astro/*.css` 全部 18 个 chunk 合计 | 681,640 B | 715,722 B |

### Stylelint 规则取舍说明

`.stylelintrc.cjs` 基于 `stylelint-config-standard-scss`（使用 `stylelint-scss` 与 SCSS 语法解析），开启 `property-no-unknown`（仅白名单实验属性 `corner-shape`）、`block-no-empty`、`declaration-block-no-duplicate-properties`（允许连续不同值的回退写法）以及预设自带的未知单位/未知函数/未知伪类等结构规则。

显式关闭的规则类别与原因：

- 纯格式空行/颜色记法/数值精度规则：交给 Prettier 与代码评审，不在门禁里强迫改写现有颜色与数值字面量。
- `selector-class-pattern`、`keyframes-name-pattern`：历史类名众多，不强行套用新命名正则。
- `no-descending-specificity`、`no-duplicate-selectors`：**为防止自动修复建议诱导重排规则或合并非相邻同名选择器**——本项目层叠顺序与视觉绑定，这类重排有真实错位风险。
- `property-no-vendor-prefix`：iOS/Safari 的 `-webkit-mask-*` 等前缀为真实需要。

Stylelint 忽略文件：`animate-icons.css`（生成物）、`normalize.css`（第三方 reset）、`plugins/**`（第三方 CSS、`_map.scss` 禁动区与 tippy 白名单）、`seasonal/_christmas.scss`（约定保留代码）。

---

## 5. 禁动区与红线文件（改动必须为 0）

以下文件不在常规样式重构范围内，`git diff` 必须保持 0 改动：

- `src/styles/plugins/_map.scss`、`src/lib/map.ts`、`src/pages/map.astro`（`/map/` 历史禁动区；注意 `src/styles/pages/exercise/_map.scss` 是运动页地图样式，**不是**该红线文件，正常纳入治理与 lint）
- `src/styles/seasonal/_christmas.scss`（约定保留的节日代码；入口 `seasonal/_index.scss` 用 `@use './christmas'` 加载，文件本体不改）
- `src/styles/animate-icons.css`（由 `scripts/build-anim-icons.mjs` 生成，绝不手改）
- `src/data/*.json`、`src/lib/privacy.ts`、`package.json` 的 runtime `dependencies`（Stylelint 相关依赖只进 `devDependencies`）

---

## 6. 冷构建、缓存与测试约定

1. **增量缓存陷阱**：项目开启了 `experimental.incrementalBuild`，缓存位于 `node_modules/.astro` 与 `.astro`。只改样式后本地验证必须清缓存跑冷构建，避免旧 HTML 引用已不存在的旧 hash CSS：

   ```bash
   rm -rf node_modules/.astro .astro dist
   NODE_ENV=development node scripts/ci-local.mjs
   ```

2. **环境变量注意**：如果宿主机或 shell 全局设了 `NODE_ENV=production`，Yarn 1 默认跳过 `devDependencies`（会导致 `@astrojs/check`、`vitest`、`stylelint`、`sass` 缺失），此时安装与运行本地门禁请显式带 `NODE_ENV=development`。内存紧张的机器可加 `VITEST_MAX_WORKERS=2` 限制 Vitest worker 并发。
3. **修改样式源码与移动文件时同步测试**：`tests/styles/` 与部分 `tests/lib/*.test.ts` 直接 `readFileSync` 样式文件或 `sass.compile` 入口。拆分模块后，读取原文的测试必须同步读取新 partial 列表（按原顺序拼接，保留所有正向与负向断言）；`compile` 入口测试保持引用原入口 facade 路径。
4. **提交前最低要求**：`yarn lint:styles`、`node scripts/check-styles.mjs`（需先有 `dist`）、`yarn astro check`、`yarn test`、冷构建 `astro build`、`node scripts/check-docs.mjs`（改了文档时）。合并发布须另经负责人与独立审查确认，不在样式整理任务内直接上线。
