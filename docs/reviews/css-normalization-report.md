# astro-book 样式规范化整理交付报告（Batch 0–4）

- 基线提交：`origin/main @ 084ff57f049dd85c601d47d1879f1678c922741f`
- 工作分支：`refactor/styles-normalization`（独立 worktree，唯一写者为筑成）
- Worktree 路径：`/data/workspace/bots/筑成/astro-book-css-normalization`
- 合并与发布状态：**未合并 `main`、未 push、未上线**；`origin/main` 在本地引用仍为 `084ff57`。
- 配套基线文档：[`css-audit-baseline.md`](css-audit-baseline.md)；现行规则与目录说明：[`src/styles/README.md`](../../src/styles/README.md)。

---

## 1. 各批次提交与交付摘要

| 批次 | Commit SHA | 交付内容与自测结果 |
| --- | --- | --- |
| Batch 0 不可变基线 | `26ef14c` | 清缓存冷构建基线（`ci-local.mjs` 当时 6 步全绿），固化 18 个产物 CSS、1758 个 HTML 路由规则流指纹与 78 组多主题多视口截图/计算样式基线，并做未改代码自重复对照（78/78 通过零错位门禁） |
| Batch 1 Sass 模块迁移 | `0d0d970` | 55 处活跃 `@import` 收敛（52 处转 `@use`，3 处 tippy 纯 CSS 移入位置不变的白名单 partial），删除空壳 `_variables.scss`，显式声明 `defaults`/`utils`/`badge` 跨文件符号依赖，`min-inline-size` 上移至嵌套规则上方消除 `mixed-decls`；18/18 产物 CSS sha256 与基线完全一致，`ci-local` 全绿 |
| Batch 2 巨石拆分与 `is:global` 治理 | `f0a4a5a` | 15 个非豁免 SCSS 巨石按连续区段拆为 49 个 partial（单 partial 均 ≤447 行），入口保留原顺序 `@use`；`MenuOther.astro` 的 76 行 `is:global` 外迁至 `blocks/menu-other.scss` 由 frontmatter `import`；**8 个测试文件**的原文读取改为按序拼接 partial 且不放宽断言；18/18 CSS sha256 仍与基线完全一致，`ci-local` 全绿 |
| Batch 3 语义安全治理 | `04bf7f0` | 删除 91 个严格三重零命中死规则块（约 752 行）与 7 个零引用自定义变量；浏览器 CSSOM 屏幕 78 组合 + `print` 实测后移除 3 处冗余 `!important`，非豁免保留的 `!important` 全部补具体原因注释；产物 CSS 净减 9,889 B；78 组视觉与计算样式对基线 0 错位，`ci-local` 全绿 |
| Batch 4 门禁与文档 | `160332e`（`160332edfe905195a18a1b391a2e4e3cc9b64e51`） | 新增 `stylelint`、`stylelint-scss`、`stylelint-config-standard-scss` 至 `devDependencies`（runtime `dependencies` 0 改动）；新增 `.stylelintrc.cjs`、`scripts/check-styles.mjs` 并接入 `scripts/ci-local.mjs`；重写 `src/styles/README.md`、同步 `AGENTS.md`；`ci-local` 8 步全绿、`check-docs.mjs` 通过 |
| Batch 4 独立审查后门禁补强 | 本报告同批脚本提交（仅改 `check-styles.mjs`、`ci-local.mjs` 与本报告，CSS/SCSS 0 改动） | 修复 `! important` / `!IMPORTANT` 绕过计数与注释检查；门禁遍历范围从 `.scss` 扩至 `.scss`+`.css`（显式豁免生成物 `animate-icons.css`、第三方 `normalize.css` 与既有 `plugins/**`、`_christmas.scss`）；tippy 白名单改为「总数恰为 3 且 3 条 multiset 各出现 1 次」；`ci-local.mjs --fast` 补跑 `check-styles.mjs --no-dist` |

Batch 4 汇总相对基线的关键 diff：

- `src/data/`：0 文件改动。
- `package.json`：仅新增 3 个 Stylelint `devDependencies` 与 `scripts["lint:styles"]`，runtime `dependencies` 键值与基线完全一致（脚本比对为 `true`）；`yarn.lock` 对应更新。
- `.github/workflows/ci.yml`：**0 改动**（按要求未改 CI workflow；GitHub Actions 远端不会自动多出样式门禁步骤，当前门禁在 `scripts/ci-local.mjs` 本地等价链路生效）。
- `git diff` 红线核验（对 `084ff57`）：`src/styles/plugins/_map.scss`、`src/lib/map.ts`、`src/pages/map.astro`、`src/styles/animate-icons.css`、`src/styles/seasonal/_christmas.scss`、`src/lib/privacy.ts` 全部为 **0 行改动**。

---

## 2. 前后指标对照

统计口径统一为「剥离 `/* */` 与 `//` 注释后的代码内容」（同时列出 Spec 的含注释裸文本口径作参考）：

| 指标 | 基线 `084ff57` | 整理后（Batch 4） | 说明 |
| --- | --- | --- | --- |
| `src/styles/` 文件数 | 92（86 `.scss` + 6 `.css`） | 143（137 `.scss` + 6 `.css`） | 增加的是按职责拆出的 partial；所有新增 partial 均从入口可达（模块可达性脚本核验） |
| 源码总体积 / 行数 | 930,265 B / 34,071 行 | 932,177 B / 33,587 行 | 源码含新增原因注释与 `@use` 头；**编译后产物 CSS 净减 9,889 B** |
| 非豁免 SCSS 最大单文件行数 | 1,630 行（`_main.scss`） | 550 行（`blocks/_reaction.scss`） | 门禁预算 600 行；其余保留 >500 行仅 `_defaults.scss` 543（令牌源头）、`_reaction.scss` 550、`_article-toc.scss` 503，均在 500–600 原则内 |
| 代码级 `@import` 数 | 55（含注释裸文本 70） | 3（**SCSS `@import` 为 0**，3 处全是白名单纯 CSS） | 白名单为 `plugins/_vendor-tippy.scss` 内 3 行 tippy `.css`，原因见 §4 |
| `@use` 数量（代码级） | 23（Spec 基线口径） | 140 | 覆盖入口与子模块显式依赖 |
| Sass 编译弃用警告 | 1 类（`mixed-decls`） | **0** | 19 个入口 `sass.compile` 警告为 0，Vite 冷构建日志 `DEPRECATION WARNING` 计数为 0 |
| `!important` 总数（代码级 / 裸文本） | 152 / 155 | 149 / 152 | 净减 3 处代码级 `!important` |
| 其中：非豁免代码级 `!important` | 127 | **124**（**124/124 全部带具体原因注释**） | 非豁免范围与 `.stylelintrc.cjs`、`check-styles.mjs` 一致（排除 `plugins/**` 与 `_christmas.scss`） |
| 其中：豁免区 `!important` | 25（`plugins/*.css` 17 + `_christmas.scss` 8） | 25（未动） | 第三方 CSS 与红线节日代码保持原样 |
| `#hex` 代码出现次数 | 564 | 560 | 减少的 4 处来自删除 4 个零引用 `--vp-c-brand-*` 变量值 |

### 保留的 124 处非豁免 `!important` 原因分类

- 覆盖 Artalk 第三方组件皮肤/布局（含弹层内样式）：27 处
- `prefers-reduced-motion` 降低动态效果强制覆盖：24 处
- 覆盖 Tippy 第三方浮层与箭头默认样式：18 处
- 蜜罐字段强制隐藏防覆盖（`.nl-hp`）：11 处
- 打印媒体下覆盖屏幕装饰：9 处（另含 Firefox 打印兼容修复 1 处，合计 10 处打印相关）
- Mapbox 标记/Popup/默认控件覆盖：12 处
- 相册画布模式显隐与入场动效控制、hidden 属性保护、其他具名组件间距/伪元素覆盖：其余约 20 处（每处行内注释均写明具体原因）

---

## 3. 产物 CSS 体积与等价/对比证据

### 3.1 各 CSS chunk 字节变化

18 个产物 CSS 中 **14 个与基线 sha256 逐字节一致**，仅以下 4 个因删除死 CSS 而缩小：

| CSS chunk | 基线未压缩 B | 当前未压缩 B | 变化 | 当前 gzip B | 体积预算上限（+5%） |
| --- | --- | --- | --- | --- | --- |
| `BaseLayout.*.css` | 213,144 | 212,478 | -666 | 42,801 | 223,102 |
| `timeline.*.css` | 102,736 | 100,914 | -1,822 | 16,555 | 105,960 |
| `activity.*.css` | 78,985 | 71,650 | -7,335 | 11,680 | 75,233 |
| `photos.*.css` | 69,980 | 69,914 | -66 | 12,093 | 73,410 |
| **全部 18 个合计** | **691,529** | **681,640** | **-9,889（-1.43%）** | — | **715,722** |

### 3.2 结构等价与视觉零错位证据

1. **Batch 1 / Batch 2 编译 CSS 等价**：每批清缓存冷构建后对比 `dist/_astro/*.css` 与 1758 个 HTML 页面按文档顺序展开的规则序列，均为 **18/18 文件 sha256 与基线相同、1758/1758 路由规则流一致**（Batch 1 文件名 hash 也全部未变，如 `BaseLayout.DT5sbwy9.css`）。Batch 1 和 Batch 2 未各跑完整浏览器截图（产物 CSS 字节级完全一致，浏览器输入字节相同），Batch 3 跑了两轮完整 78 组浏览器截图/计算样式回归。
2. **Batch 3 视觉与计算样式零错位**：
   - 矩阵：13 条核心路由（`/`、含 `.kg-*`/代码/表格/TOC 的文章页 `/ghost-blog-implementation-douban-watch-list/`、`/all-the-styles/`、`/timeline/post/`、`/timeline/memo/`、`/timeline/media/`、`/now/`、`/activity/`、`/photos/`、`/garden/`、`/links/`、`/tags/`、`/archives/`）× `light`/`dark`/`onojyun` × `1440×900` 与 `390×844` = **78 组**。每组含顶部/中部/底部 3 张视口截图与核心元素 35 项 `getComputedStyle` 属性及几何 rect 快照。
   - 为防止采集抖动做了确定性控制：固定随机种子、虚拟时钟步进并冻结、阻断跨域与异步分页 fetch、关闭 CSS transition/animation 与原生 caret、分段滚动使 `.ledger-row` 的 `content-visibility: auto` 按真实高度渲染、统一时间标签文本并归一 `fold.ts` 的 JS 折叠测量类状态，且每 10 个任务重启浏览器避免多 context 内存累积。
   - 结果（基线新构建 `batch0-base-v2` 对最终构建 `batch3-final-v2`）：**78/78 通过零错位门禁**（`computedDiffCount = 0`、截图尺寸一致、`scrollY` 序列一致、阈值外差异像素 ≤200），其中 **73/78 逐像素 0 差异**（其余 5 组仅点状下划线的微弱抗锯齿差异，计算样式 0 差异）。
   - 产物 CSS 相对基线**零新增样式规则**（仅删除死规则、死变量与 3 处 `!important` 优先级及无害注释；唯一一处选择器组合写法差异来自压缩器对含死类兄弟选择器的合并变化，该死类在 DOM 中零命中）。
   - 仓外证据根目录：`/data/workspace/bots/筑成/css-normalization-evidence/`（`batch0-base-v2`、`batch3-final-v2`、`batch3-important-audit2.json`、`batch3-metrics-compare.json`、`batch4-ci-local.log`、工具脚本在 `tools/`）。

---

## 4. 关键取舍与未做项说明

1. **3 处 tippy 纯 CSS `@import` 白名单（SCSS 模块 `@import` 已清零）**：
   - 实测改为 Sass `@use` 内联、或把 `@import` 混排在 `@use` 之后（触发 Sass 规则错误）、或挪到 `BaseLayout.astro` frontmatter ESM `import`，都会导致 tippy 规则块在产物中位移并改变部分路由的规则数（因 `ExerciseStats.tsx` 也 ESM `import` 了 `tippy.js/dist/tippy.css`，涉及 Vite 跨 chunk 去重）。
   - 最终方案：3 行原样 tippy `.css` `@import` 放 `src/styles/plugins/_vendor-tippy.scss`，在 `book.scss` 原位置 `@use` 该 partial。Sass 对显式 `.css` 的 `@import` 原样透传且 **0 弃用警告**，Vite 输入顺序与基线一致，换来 18/18 产物 CSS sha256 不变。已在 `check-styles.mjs` 与 `.stylelintrc.cjs` 中锁定仅此白名单。

2. **硬编码颜色未强行替换为令牌**：非豁免 271 处 `#hex` 与「在全部 7 个主题下计算色完全相同、且只在根级 `:root`/`html.<theme>` 定义、不被组件局部覆盖的令牌」精确匹配数为 **0**。其余 hex 对应随主题变化的色值、半透明阴影或组合渐变，强换令牌会改变其他主题表现。按 Spec「不凭感觉近似替换」原则本轮 **0 处近似替换**，并在 README 写明后续替换门槛。

3. **死规则保留保守边界**：删除前做了 `src/`（剥离 `<style>` 块，避免把类自身定义当命中）+ 全部 `dist/**/*.html`（剥离内联 `<style>`）+ `src/data`/`scripts`/`public`/`tests/` 语料 + 前端 vendor 包（Artalk、Mapbox、tippy 等）+ 多段连字符动态拼接前缀的五重防护。不确定或有动态拼接嫌疑的一律保留。早期分析里曾被误判为候选的 `atk-*`、`mapboxgl-popup`、`medium-zoom` 相关规则均保留未删。

4. **`!important` 仅移除 3 处（保守原则）**：浏览器 CSSOM 逐个去掉 `important` 优先级后，对比命中元素**全部计算属性**在 78 组屏幕组合及 `print` 媒体下是否变化。候选初筛约 40 项，再排除 CSSOM shorthand 展开伪命中、Artalk 第三方变量、蜜罐字段与动效属性后，仅 3 处（代码块 `white-space`、悬浮栏移动端 `inset-inline-start`、相册画布 `will-change`）映射到唯一单行非 shorthand 声明并移除。`_markdown.scss` 里打印态 `hr` 的 `!important` 属覆盖主题装饰用途，保留并注明原因。

5. **组件 `is:global` 外迁取舍**：`MenuOther.astro` 76 行已迁出且 CSS 规则流 100% 等价；`GardenGraphPanel.astro` 约 205 行主体经核实是默认 **scoped** `<style>`（仅末尾 7 行是 `is:global`），迁到全局会破坏作用域，按 Spec「不破坏 scoped 行为」条件保留。

6. **`@layer` 评估结论：暂缓引入**：当前样式同时来自全局 SCSS、页面 chunk、scoped `<style>`、`?inline` 季节样式以及运行时动态注入的 Artalk/Mapbox/Tippy。Cascade Layers 中未分层样式优先于所有分层样式，跨 `<link>`、内联与动态 `<style>` 的层顺序无法静态穷举，强上有层叠反转风险。已通过显式有序 `@use`、禁止调整 facade 顺序及 `!important`/体积门禁稳定优先级。

---

## 5. 验证记录（实际跑过的命令与结果）

所有本地命令在独立 worktree 下执行。因宿主机环境全局设了 `NODE_ENV=production`（会让 Yarn 1 跳过 devDependencies），安装依赖与跑本地 CI 均显式使用 `NODE_ENV=development`；为应对宿主同期其他任务的大内存 JVM 编译，传了 `NODE_OPTIONS=--max-old-space-size=2048` 与 `VITEST_MAX_WORKERS=2`（仅限制进程内存/并发，不改测试断言与业务代码）。

- `NODE_ENV=development yarn install --frozen-lockfile`（基线依赖安装）→ 成功；追加 `yarn add --dev stylelint@16.26.1 stylelint-scss@6.14.0 stylelint-config-standard-scss@14.0.0` → 成功（11.6s）。
- Batch 1 / 2 / 3 各自清缓存 `rm -rf node_modules/.astro .astro dist` 后跑 `node scripts/ci-local.mjs` → 各批 6 步全绿（Vitest 均为 **156 文件 / 1563 用例通过**）。
- 单独验证过 `vitest run --maxWorkers=1`（156/1563 通过）与 Stylelint 负向测试（构造拼错的 `colr` 属性经 `--stdin` 输入，退出码为 2，证明未知属性检查有效拦截）。
- Batch 4 最终集成后冷构建 `NODE_ENV=development node scripts/ci-local.mjs`（含 `lint:styles` 与 `check-styles.mjs` 的 8 步版本）→ **8/8 全部 PASS，退出码 0**（最近一次总耗时约 85s；`astro check` 0 error、`stylelint` 0 问题、`check-styles` 19 个 Sass 入口 0 警告且预算全过、隐私与泄露闸门通过）。
- `node scripts/check-docs.mjs` → 通过（见提交前最后一次运行输出）。
- 独立审查后门禁小修（仅改 `scripts/check-styles.mjs`、`scripts/ci-local.mjs` 与本报告，CSS/SCSS 0 改动）：
  - 修改前复现 `! important`/`!IMPORTANT`、tippy 少 1 行、非豁免 `.css` 含 `@import`/`!important` 均错误返回 `exit 0`；修改后负向用例（`! important`、`!IMPORTANT`、tippy 缺 1 行、tippy 总行数 3 但重复 multiset、非豁免 `.css` 含 `@import` 或 `!IMPORTANT`）全部 `exit 1` 被拦，既有注释保留并改写为 `! important` 的正向对照 `exit 0`，临时改动均逐字节还原。
  - `NODE_ENV=development VITEST_MAX_WORKERS=2 node scripts/ci-local.mjs --fast` → 7/7 PASS，实测执行「样式门禁 check-styles（源码与 Sass）」步骤；全量 `NODE_ENV=development VITEST_MAX_WORKERS=2 node scripts/ci-local.mjs` → 8/8 PASS（156 文件 / 1563 用例通过）。
  - 全量构建后 `dist/_astro/*.css` 18/18 sha256 与改动前清单完全一致；`src/styles`、源码与全部红线文件 diff 均为 0；`node scripts/check-docs.mjs` 通过。

### 复跑方式（交给明鉴 / 知行）

```bash
cd /data/workspace/bots/筑成/astro-book-css-normalization
git checkout refactor/styles-normalization
# 若当前 shell 有 NODE_ENV=production，先解除或显式指定 development
NODE_ENV=development yarn install --frozen-lockfile
rm -rf node_modules/.astro .astro dist
NODE_ENV=development VITEST_MAX_WORKERS=2 node scripts/ci-local.mjs
node scripts/check-docs.mjs
```

如需预览构建产物方便浏览器检查，可用 `astro preview` 或静态服务指向 `dist/`；团队统一 dev 预览端口约定为 `0.0.0.0:4321`（切换前确认端口占用并先停旧预览进程，本任务收尾不会擅自启动长期占用 4321 的服务，除非交接时明确报告）。

---

## 6. 遗留风险与未覆盖场景（如实说明）

1. **视觉矩阵范围有限**：本轮像素与计算样式自动比对覆盖 13 条核心路由 × `light`/`dark`/`onojyun` × 2 个视口。以下场景**未做逐像素穷举**：其余主题 `auto`、`yayu`、`yuhang`、`herblue`、`dbushell`（hex 令牌替换因按 7 主题恒定性筛选未做近似替换而天然不影响这些主题；死规则与 `!important` 移除主要影响已验证组件，但仍建议明鉴抽查）；悬停、抽屉展开、弹窗打开、滚动中途、真机触摸与打印纸张实际输出未逐像素比对（`!important` 候选额外做了 `print` 计算属性断言与 `:hover` 排除保留）。
2. **本地数据边界**：本地构建未拉取数字花园私有 vault（`.garden/content` 不存在），构建产物中 garden 集合为空，因此 `/garden/` 基线覆盖的是花园空态外壳而非真实笔记内容详情。默认构建内容源为仓库提交的 `ghost` 快照，未另跑 `BLOG_SOURCE=obsidian` 构建分支（本轮仅改样式层，不动内容源逻辑，但 `obsidian` 正文若含独有的内联类名，其死规则删除已把 `src/data/` 纳入检索，Obsidian 构建特有的动态正文类建议由明鉴在审查时留意）。
3. **远端 CI 未运行**：`.github/workflows/ci.yml` 按要求未修改，远端 GitHub Actions 尚未运行新加的样式步骤；本地等价脚本 `scripts/ci-local.mjs` 8 步已全绿。`.stylelintrc.cjs` 为贴合项目关掉了部分格式/命名规则（理由已写入配置与 README），后续若要收紧格式规范需单独一批 `stylelint --fix` 处理并复测视觉。
4. **仓外基线临时目录**：为做紧邻背靠背的基线对照，曾短暂使用 `/data/workspace/bots/筑成/css-baseline-worktree-084ff57` 临时 detached worktree（仅读不改源）；**该临时 worktree 在 Batch 4 交付前已清理移除**（复核 `git worktree list` 无此条目且目录不存在），仓外仅保留证据目录 `css-normalization-evidence/`，正式分支 worktree 为 `astro-book-css-normalization`。
5. **授权边界**：本交付不代表已批准合并或上线。需先由明鉴做独立质量与浏览器回归审查，再由 1900/知行拍板是否合入 `main`，发布由守航按非强推流程执行。
