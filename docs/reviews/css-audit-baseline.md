# 样式规范化不可变基线（Batch 0）

- 基线提交：`084ff57f049dd85c601d47d1879f1678c922741f`（`origin/main`）
- 工作分支：`refactor/styles-normalization`（独立 worktree，未改 `main`）
- 构建环境：Node v24.24.0、Yarn 1.22.22；因宿主机默认 `NODE_ENV=production`，安装 devDependencies 与运行 `ci-local.mjs` 显式使用 `NODE_ENV=development`。

## 1. 源码体检指标

| 指标 | 基线值 | 说明 |
| --- | --- | --- |
| `src/styles/` 样式文件数 | 92（`.scss` / `.css`） | 总计 930,265 B / 34,071 行 |
| `.astro` 内 `<style>` | 14 文件 / 15 块 / 647 行 | `GardenGraphPanel.astro` 含 2 块（1 块默认 scoped、1 块 7 行 `is:global`）；`MenuOther.astro` 为 76 行 `is:global` |
| 活跃 `@import`（去注释后） | 55 处 | 含 `book.scss`、`timeline.scss`、`exercise.scss`、`blocks/_timeline-sidebar.scss`、`seasonal/_index.scss` 等；裸文本含注释 70 处 |
| `!important`（去注释后） | 152 处 | 裸文本约 155 处 |
| `#hex` 字面量 | 564 处 | 含令牌源头 `_defaults.scss` |
| Sass 编译弃用警告 | 1 类（`mixed-decls`） | `_main.scss` 在嵌套规则后声明 `min-inline-size: 0`，构建日志与 Vitest 编译均出现 |

## 2. 冷构建与测试基线

清 `node_modules/.astro`、`.astro`、`dist` 后执行 `NODE_ENV=development node scripts/ci-local.mjs`：6 步全部 PASS。

- `astro check`：PASS（23.4s）
- `vitest run`：156 个测试文件、1563 个用例全部通过（16.6s）
- 生成 cards-index：PASS（0.5s）
- 冷构建 `astro build`：PASS（35.8s，1755 个页面；本地 `.garden/content` 不存在，数字花园集合为空态基线）
- `check-public-data` / `check-no-modu-db`：PASS

构建产物 CSS：

- `dist/_astro/*.css` 共 **18 个文件，合计 691,529 B**（最小化后未压缩字节）。
- 最大公共入口 `BaseLayout.DT5sbwy9.css`：**213,144 B**。其中含类选择器的规则 939 条；按静态 HTML `class` 属性初筛，479 条规则只在 ≤3 个路由出现（含由 JS/Solid 动态拼接类名的规则，不能仅凭静态 HTML 删除）。
- 1758 个 HTML 页面按文档顺序展开外链与内联样式后的规范化规则序列已做指纹固化；全站唯一样式表内容指纹 38 份。

## 3. 视觉与计算样式不可变基线

- 代表路由 13 条：`/`、`/ghost-blog-implementation-douban-watch-list/`（含 `.kg-*`、代码、表格、TOC）、`/all-the-styles/`、`/timeline/post/`、`/timeline/memo/`、`/timeline/media/`、`/now/`、`/activity/`、`/photos/`、`/garden/`、`/links/`、`/tags/`、`/archives/`。
- 矩阵：桌面 `1440×900` + 移动 `390×844` × `light` / `dark` / `onojyun` = **78 组**。
- 每组包含：顶部/中部/底部 3 个固定视口截图（PNG）+ 核心元素 `getComputedStyle` 快照（35 项布局/颜色/字体/边框属性 + 几何 rect）。
- 采集确定性控制：Chromium 159 无头、固定种子 `Math.random`、Playwright Clock 虚拟时间步进并冻结、阻断跨域与异步 `fetch` 分页、关闭 CSS transition/animation 与原生 caret、分段滚动使 `content-visibility: auto`（`.ledger-row`）按真实高度渲染并等待 DOM 稳定。
- **自重复验证（未改代码跑两次对比）**：78/78 通过零错位门禁（计算样式差异 0、`scrollY` 序列一致、截图尺寸一致、抗锯齿阈值外差异像素 ≤200），其中 69/78 连一个像素都完全相同；1758/1758 路由 CSS 规则流 100% 一致。

基线与证据副本存放于仓外证据目录（不入库）：`css-normalization-evidence/batch0-base`。
