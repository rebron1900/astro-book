# `astro-book` 中文文字排版设计规范（Typography Design System）

> **版本**：v1.1（2026-12-27 小修：同步 8 套命名主题与中文名、修正根字号矛盾与 `.page-title` 速查参数）  
> **适用范围**：`astro-book` 全站静态页面、Markdown/MDX 长文、六大时间线、运动/足迹/书影专题页及动态渲染浮层（Artalk 评论、Tippy 气泡、搜索结果、Garden Canvas 图谱）  
> **单一事实来源（SSOT）**：令牌定义于 `src/styles/_typography.scss` 与 `src/styles/_defaults.scss`；任何页面或组件禁止绕过令牌手写散落字号、裸色值或硬编码字体栈。

---

## 一、设计原则（Manifesto）

`astro-book` 是一个以简体中文长文、个人手账时间线与生活数据记录为核心的书卷风个人站点。排版体系以「克制、清晰、可读、持久」为第一原则，融合 **W3C CLREQ**、**WCAG 2.1 AA**、**Apple HIG**、**Ant Design**、**赫蹏（Heti）** 与 **Yohaku（余白）** 的核心共识：

1. **留白即结构（余白原则）**：用稳定的字号阶梯、呼吸感行高与清晰的中性灰层级建立阅读秩序，不靠描边、光晕阴影、过度加粗或高饱和装饰抢夺文字注意力。
2. **三角色字体分工**：无衬线（Sans）承载全站默认正文、页面标题、导航与 UI 功能；衬线（Serif）仅用于莫比乌斯（`onojyun`）主题单独设置的阅读体验；等宽（Mono）承载代码、日期与数据指标；每一角色都具备完整的简体中文优先回退链。
3. **三档中性灰与硬对比度底线**：表面灰（`--gray-100..400`）、边框/装饰灰（`--gray-500`，**永不用于可读文字**）、文字灰（`--text-muted` / `--gray-700` / `--body-font-color`）严格分层；全站 8 套命名配色主题（含季节主题 `christmas`）所有可读文字与链接状态必须满足 **WCAG 2.1 AA ≥ 4.5:1**（`auto` 为跟随系统明暗的解析模式，不是独立配色表）。
4. **中文密排与禁合成伪形**：中文正文默认 `letter-spacing: 0`（密排）；禁止中文伪斜体（`italic` / `oblique`）；克制中文粗体，标题避免触发 CJK 字体 `700` 合成发糊。
5. **可读字号硬下限**：全站禁止任何 `< 11px` 文字；所有可读中文辅助信息、标签、元信息、链接下限为 **12px（`--fs-xs`）**，仅极端紧凑的图表坐标/角标允许使用 **11px（`--fs-2xs`）**。
6. **无单位行高与响应式等比缩放**：所有 `line-height` 必须使用无单位数值（兼容 WCAG 1.4.12 文本间距覆写）；字号令牌以 `rem` 定义，随 `html` 大屏根字号（`16px` → `>=1680px: 17px` → `>=2200px: 18px`）等比放大。
7. **令牌即契约**：严禁通过全局 `*` 施加 `-webkit-text-stroke`、`text-shadow` 或 `letter-spacing`；严禁在文字调优中越界修改页面布局与非文字装饰效果。

---

## 二、字体栈与字重层级

### 2.1 三角色字体栈（定义于 `src/styles/_typography.scss`）

| 角色 | Token | 完整回退栈 | 适用场景 |
| --- | --- | --- | --- |
| **衬线（Serif）** | `--font-serif` | `'Noto Serif CJK SC', 'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', Georgia, 'Noto Serif TC', serif` | **仅用于莫比乌斯（`onojyun`）主题**的正文 / 标题 / 书页主体（简体优先）；全站默认正文与其它主题不使用 |
| **无衬线（Sans）** | `--font-sans` | `-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif` | **全站默认正文与页面标题**、侧栏导航、按钮、表单、筛选条、元信息标签、Tippy 浮层、数据卡片标签 |
| **等宽（Mono）** | `--font-mono` | `'JetBrains Mono', 'JetBrainsMono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace` | 行内代码、代码块、版本号、日期戳、坐标/指标编号 |

### 2.2 字重令牌与 CJK 克制层级

| Token | 数值 | 语义与适用范围 |
| --- | --- | --- |
| `--fw-normal` | `400` | 正文、列表、引用、表单输入、常规导航 |
| `--fw-medium` | `500` | 正文次级标题（`h4`、`h5`、`h6`）、导航激活态、轻强调标签 |
| `--fw-semibold` | `600` | 正文主层级标题（`h1`、`h2`、`h3`）、表头（`th`）、正文加粗（`strong`/`b`/`dt`） |
| `--fw-bold` | `700` | **仅限**纯数字 KPI、非 CJK 品牌标识或高密度数据看板主数值；禁止用于中文长文标题以防 CJK 合成粗体发糊 |

**标题字重单调约束**：`.markdown` 内严格保持 `h1–h3 (600)` ≥ `h4–h6 (500)` > `body (400)`，禁止出现子标题比父标题更粗的层级倒挂，禁止使用不稳定相对关键词 `font-weight: bolder`。

---

## 三、字号、行高与字距令牌

### 3.1 字号阶梯（Type Scale）

基准 `1rem = 16px`（桌面常规屏），大屏按 `html` 根字号（`17px` / `18px`）自动等比缩放：

| Token | 值 | 16px 基准实算 | 角色与使用边界 |
| --- | --- | --- | --- |
| `--fs-3xl` | `clamp(1.875rem, 1.65rem + 1vw, 2.25rem)` | 30px – 36px | 预留特大标题令牌（当前页面主标题未使用，实际口径见下方注） |
| `--fs-2xl` | `1.75rem` | 28px | 预留大标题令牌（当前页面主标题未使用，实际口径见下方注） |
| `--fs-xl` | `1.5rem` | 24px | 页面主标题 / 模块大标题 |
| `--fs-lg` | `1.25rem` | 20px | 次级模块标题 |
| `--fs-md` | `1.125rem` | 18px | 导语 / 强调段落 / 卡片主标题 |
| `--fs-base` | `1rem` | 16px | **UI / 非长文文字基准** |
| `--fs-prose` | `0.9375rem` | 15px | **中文长文正文基准**（`.markdown`，行高 `--lh-prose` 1.8） |
| `--fs-sm` | `0.875rem` | 14px | 侧栏导航、卡片摘要、表格、脚注、评论正文 |
| `--fs-xs` | `0.75rem` | 12px | **可读中文硬下限**：元信息、标签、TOC、图注、时间线侧栏辅助文字、链接索引 |
| `--fs-2xs` | `0.6875rem` | 11px | **极端紧凑特例**：仅限热力图/图表坐标轴、极小角标与数字微标，**严禁**用于中文正文、说明或摘要 |

> **页面主标题口径**：`.page-title`（含文章帖与花园笔记的 `.page-title--article`）与首页 `.timeline-intro-title` 全站统一——桌面 `1.5rem`（24px），移动端（`≤47.84rem`）`1.35rem`（21.6px）；不再为文章帖、花园笔记或首页导语单独放大。
>
> 长文正文 `.markdown` 基准字号 `--fs-prose 0.9375rem`（15px，16px 基准屏下），行高 `--lh-prose 1.8`；`rem` 随 `html` 大屏根字号在 ≥1680px 放大到 `17px`、≥2200px 放大到 `18px`（见 `_main.scss`），正文同步等比缩放。
>
> 正文 `.markdown` 标题阶梯采用平滑 `clamp()` 响应，且严格满足「页面主标题 > h1 > h2 > h3 > h4 > h5 > h6 > 正文」不倒挂：`h1`（1.2–1.3rem／19.2–20.8px） > `h2`（1.1–1.18rem／17.6–18.9px） > `h3`（1.02–1.06rem／16.3–17px） > `h4`（0.98rem／15.7px） > `h5`（0.9375rem／15px） > `h6`（0.875rem／14px + `--gray-700`）。

### 3.2 无单位行高（Line Height）

| Token | 值 | 适用场景 |
| --- | --- | --- |
| `--lh-tight` | `1.35` | `h1–h6` 标题、大号 KPI 数值（比西文 1.1–1.2 略宽松，避免多行中文标题上下粘连） |
| `--lh-snug` | `1.5` | 侧栏导航、按钮、卡片元信息、图注、Tippy 浮层、`details summary` |
| `--lh-normal` | `1.65` | 评论（Artalk）、引用块、列表、脚注、卡片摘要、短文 |
| `--lh-prose` | `1.8` | 中文长文正文（`.markdown`），15px × 1.8 = 27px，兼顾汉字方块呼吸感与段落连续扫视 |

### 3.3 字距（Tracking）

| Token | 值 | 适用场景 |
| --- | --- | --- |
| `--tracking-tight` | `-0.02em` | 大号数字 KPI、紧致大标题 |
| `--tracking-normal` | `0` | **中文正文、段落、列表默认密排**（严禁全局正字距） |
| `--tracking-wide` | `0.04em` | 大写英文 eyebrow 标签、极少量全大写导航标识 |

---

## 四、8 套主题色彩对比度矩阵

### 4.1 三档中性灰语义分层

参照 Yohaku 三档中性灰原则，映射到 `astro-book` 的 8 套配色主题变量（7 套常驻主题定义于 `src/styles/_defaults.scss`，季节主题 `christmas` 定义于 `src/styles/seasonal/_christmas.scss`；菜单 `desc` 以 `src/config/theme.ts` 为准）：

- **表面与分隔档（Surface / Border）**：`--body-background`、`--gray-100`、`--gray-200`、`--gray-300`、`--gray-400`、`--gray-500`。其中 **`--gray-500` 仅允许用于边框、滚动条滑块、装饰性分割线或非文字控件状态，禁止作为任何可读文字的 `color`**。
- **次要文字档（Secondary / Muted Text）**：`--text-muted`、`--gray-600`、`--gray-700` / `--color-text-secondary`，全部保证与主题背景对比度 **≥ 4.5:1**。
- **主文字与链接档（Primary / Interactive）**：`--body-font-color`、`--color-link`、`--color-hover-link`，全部保证 **≥ 4.5:1**。

### 4.2 8 套主题 WCAG 2.1 AA 实测对比度矩阵

| 主题 | 背景色 | 正文 `--body-font-color`（对比度） | 弱化文字 `--text-muted`（对比度） | 次要文字 `--gray-700`（对比度） | 链接 `--color-link`（对比度） | 悬停 `--color-hover-link`（对比度） |
| --- | --- | --- | --- | --- | --- | --- |
| `light`（月牙白） | `#ffffff` | `#1a1d21`（**16.91:1**） | `#5c6670`（**5.85:1**） | `#57606a`（**6.39:1**） | `#0055bb`（**6.96:1**） | `#004499`（**9.18:1**） |
| `dark`（极夜黑） | `#181818` | `#e9ecef`（**14.97:1**） | `#9aa4ad`（**7.01:1**） | `#b6bcc2`（**9.27:1**） | `#84b2ff`（**8.28:1**） | `#589ff2`（**6.47:1**） |
| `yayu`（雅余黄） | `#222222` | `#e3cc94`（**10.10:1**） | `#b9a877`（**6.77:1**） | `#d3bd8a`（**8.65:1**） | `#c5900d`（**5.58:1**） | `#e5b43c`（**8.28:1**） |
| `yuhang`（昱行粉） | `#44403c` | `#f6f8fa`（**9.65:1**） | `#cfc9c2`（**6.25:1**） | `#e2ddd7`（**7.61:1**） | `#eb99a1`（**4.70:1**） | `#fbadb5`（**5.75:1**） |
| `herblue`（她的蓝） | `#0b0c1b` | `#a6b4d2`（**9.31:1**） | `#8b97b8`（**6.67:1**） | `#9aa8c6`（**8.12:1**） | `#7b88c8`（**5.72:1**） | `#8fa4ff`（**8.24:1**） |
| `onojyun`（莫比乌斯） | `#e6dece` | `#434343`（**7.40:1**） | `#5f5b52`（**5.06:1**） | `#4a4e57`（**6.24:1**） | `#8b2e2d`（**6.22:1**） | `#ab3b3a`（**4.59:1**） |
| `dbushell`（香草绿） | `#363030` | `#fdf9ef`（**12.31:1**） | `#b8b0a8`（**6.05:1**） | `#e0d9cf`（**9.24:1**） | `#98e6c8`（**8.93:1**） | `#ff7a90`（**5.20:1**） |
| `christmas`（圣诞夜，季节） | `#0d1b16` | `#ece7da`（**14.35:1**） | `#a8b39f`（**8.11:1**） | `#d6dcc8`（**12.59:1**） | `#ddb56c`（**9.20:1**） | `#f2d08c`（**11.96:1**） |

> 所有 8 套配色主题、5 类文字语义色共 40 项实测全部 **≥ 4.50:1（AA 全通过）**；亮色主题正文采用 `#1a1d21` 柔和深炭黑替代 `#000000` 纯黑，降低长时间阅读眩光。配色菜单另含 `auto`（自适应，排在最后），沿用 `light`/`dark` 两套变量。

---

## 五、中西文混排、标点与数字规则

1. **中西文与数字自动留白**：在 `.markdown` 长文容器启用 CSS Text Level 4 `text-autospace: normal`，在支持浏览器中自动于汉字与拉丁字母/数字间提供约 1/8–1/4 em 视觉呼吸。
2. **避头尾禁则与断词策略**：
   - `.markdown` 启用 `line-break: strict`，防止中文行首出现句号、逗号、右括号等禁用标点。
   - **严禁使用 `word-break: break-all`**（会粗暴腰斩英文单词与短标识符），统一使用 `overflow-wrap: break-word`（极窄单元格/URL 容器可用 `anywhere`）。
3. **等宽数字（Tabular Figures）**：所有日期、时间戳、字数统计、表格数据、运动配速/距离/时长、书影评分、归档计数统一开启 `font-variant-numeric: tabular-nums`，确保纵列与动态切换时零抖动。
4. **标点与倾斜规范**：
   - 中文正文、引用块（`blockquote`）、卡片摘要、提示文案（如 `.post_like_desc`）一律 `font-style: normal`。
   - 斜体仅限纯英文装饰（如侧栏 `.profile-hello`）及代码高亮注释（`_dracula.min.scss` / `_lightcode.scss`）。
   - 禁止用英文花体（如 `Snell-Bold`）渲染含中文或日期的元信息。
5. **特殊内联与块级排版元素**：
   - **行内代码 `code`**：`display: inline` + `padding: 0.12em 0.35em` + `font-size: 0.875em` + `overflow-wrap: break-word`（移动端长代码可自然折行不撑破正文）。
   - **代码块 `pre code`**：`display: block` + `padding: 0` + `overflow-wrap: normal`，行号计数器 `counter-reset: step` 严格限定在 `pre code` 内。
   - **表格 `table`**：`--fs-sm`（14px）、行高 `1.6`、`tabular-nums`，表头 `th` 使用 `--fw-semibold` 并 `text-align: start`。
   - **键盘按键 `kbd`**：与行内代码同源的等宽字体与轻边框底色（`0.8125em`、`--lh-snug`）。
   - **图注 `figcaption`**：`--fs-xs`（12px）、`--lh-snug`、`--text-muted`、居中对齐。
   - **脚注 `.footnotes` 与上下标 `sup/sub`**：上下标 `line-height: 0` 防止撑开所在行行距；脚注区 `--fs-sm`、`--lh-normal`、`--gray-700`。
   - **折叠块 `details summary`**：行高必须 ≥ `--lh-snug`（1.5），严禁 `line-height: 1` 导致多行标题叠字。

---

## 六、典型页面与组件应用规范

| 页面 / 模块 | 字体角色 | 字号与行高口径 | 关键约束 |
| --- | --- | --- | --- |
| **长文正文**（`[slug].astro` / `.markdown`） | 正文全站默认 `--font-sans`；莫比乌斯（`onojyun`）主题由 `body` 切为 `--font-serif`；代码 `--font-mono` | 正文 `--fs-prose`（0.9375rem / 15px） / `--lh-prose`（1.8）；标题 `--lh-tight`（1.35）、上宽下紧（`1.6em / 0.6em`） | `line-break: strict`、`text-autospace: normal`、`overflow-wrap: break-word`；`h1–h3` 600、`h4–h6` 500 |
| **三栏书页与导航**（`_main.scss` / `_tabbar.scss`） | 导航与元信息 `--font-sans`；站点正文默认 `--font-sans`（`onojyun` 主题 `--font-serif`） | 侧栏导航 `--fs-sm` / `--lh-snug`；TOC 目录 `--fs-xs`（12px） | 三栏固定宽度结构不因字号调优产生横向溢出 |
| **六大时间线与垂类侧栏**（`timeline.scss` / `_timeline-sidebar.scss`） | 卡片摘要 `--font-sans`（`onojyun` 主题 `--font-serif`）；侧栏统计与标签 `--font-sans` + `tabular-nums` | 摘要 `--fs-sm` / `--lh-normal`；侧栏标签/计数/小单位统一 `--fs-xs`（12px） | 16rem 侧栏内零 `<12px` 可读文字、零截断 |
| **高密度数据专题页**（`/activity/`、`/archives/`、`/tags/`、`/links/`） | 标签与筛选 `--font-sans`；数值与日期 `tabular-nums` | 常规可读辅助 ≥ `--fs-xs`（12px）；仅热力图/图表坐标允许 `--fs-2xs`（11px） | 归并所有散落字号（如 `0.72rem`、`0.68rem`），严禁硬编码 `<11px` |
| **动态渲染浮层**（Artalk、Tippy、Garden Canvas） | Artalk 继承正文与 `--lh-normal`（1.65）；Tippy 用 `--font-sans` + `--fs-xs` / `--lh-snug` | Garden Canvas 节点标签最小 `11px`（主节点 `12px`） | 所有 JS 动态拼接的文本同样遵守对比度与字号底线 |

---

## 七、与 `https://yohaku.innei.dev/` 的对照与取舍说明

本规范深度参考了 **Yohaku（余白）Design System**（`https://yohaku.innei.dev/` 及其 `tokens.css`、`demo-post.html`），并结合 `astro-book` 的书卷三栏形态与 8 套配色主题体系作了明确取舍：

| 维度 | Yohaku（余白）规范 | `astro-book` 落地方案 | 取舍依据 |
| --- | --- | --- | --- |
| **三角色字体栈** | Sans / Serif（`Noto Serif CJK SC` 置顶）/ Mono，强制 CJK 回退 | **吸收并调整默认角色**：全站 `body` 默认 `--font-sans`（无衬线），衬线 `--font-serif` 仅保留给莫比乌斯（`onojyun`）主题单独使用；`--font-mono` 承载代码与数字 | 默认正文改用无衬线提升屏幕阅读清晰度；莫比乌斯书页风主题保留衬线阅读体验 |
| **CJK 字重克制** | Rule 09：禁止 CJK 合成粗体，`font-medium`（500）为上限，靠衬线与无衬线对比建立层级 | **适配吸收**：`.markdown` 标题改为 `h1–h3: 600`、`h4–h6: 500`、`strong/dt: 600`，彻底消除标题 `700` 合成粗体与倒挂；`700` 仅留给纯数字 KPI | 无 500 字重的系统字体上 600 能稳定拉开标题与正文对比，同时避免 700 发糊 |
| **色彩与中性灰分层** | 单一梅色（`#C56473`）+ 三档暖灰（`n-1..4` 表面、`n-5` 永不做文字、`n-7` 次要、`n-9` 正文、`n-10` 标题） | **吸收分层理念，保留 8 套主题**：确立 `--gray-500` 仅装饰/边框、可读文字走 `--text-muted` / `--gray-700` / `--body-font-color` 且全主题 AA ≥ 4.5:1 | `astro-book` 拥有 8 套经典书页与季节主题（含莫比乌斯 `onojyun`、雅余黄 `yayu`、圣诞夜 `christmas` 等），不可替换为单色暖灰，但分层原则完全互通 |
| **长文行高与标题行高** | UI `1.55`，长文 `demo-post.html` 为 `15.5px / 1.85`；标题 `1.1–1.3` | 正文 `15px / 1.8`（`--fs-prose` / `--lh-prose`）；标题 `1.35`（`--lh-tight`） | `1.8` 取 Heti/CLREQ `1.65–1.8` 黄金区间上限，长文更透气；`1.35` 防止多行中文标题在窄屏与三栏中行距过紧 |
| **引用块与 `em` 斜体** | `demo-post.html` 中 `.prose em` 禁用斜体，但 `blockquote` 保留了 `italic` | **坚持中文标准**：中文引用块与中文强调均 `font-style: normal` | 遵循 W3C CLREQ 与赫蹏规范，中文宋体/黑体合成倾斜会产生明显笔画锯齿 |
| **阴影与视觉噪声** | 禁止硬投影，提倡 `ring` / 轻柔投影 | **一致并更严格于文字**：全站清零 `-webkit-text-stroke` 与 `text-shadow`；保留既有卡片容器阴影不变（严守零非文字漂移红线） | 聚焦文字清晰度，不越界改动既有布局与卡片视觉 |
| **规范可查阅性** | 提供 Quick Reference 速查表与 Anti-Patterns（DON'T / DO）+ 自动化校验契约 | **完全吸收**：见下方第八、九节 | 让人工开发与 AI 协作都能按契约查表、低成本自检 |

---

## 八、速查表（Quick Reference）

不确定该用哪个令牌时，优先查此表：

| 场景 | 推荐组合 |
| --- | --- |
| 长文正文 | `font-family: var(--font-sans)`（全站默认；`onojyun` 主题由 `body` 自动继承 `--font-serif`）; `font-size: var(--fs-prose); line-height: var(--lh-prose); color: var(--body-font-color);` |
| 页面主标题（`.page-title`，含首页导语 / 文章帖 / 花园笔记） | `font-size: 1.5rem`（桌面）/ `1.35rem`（移动 `≤47.84rem`）；`font-weight: 600; line-height: 1.4; letter-spacing: -0.025em;`（`_custom.scss` 实测值，刻意区别于正文标题的 `--lh-tight 1.35`） |
| 正文 `h1–h3` | `font-weight: var(--fw-semibold); line-height: var(--lh-tight);` |
| 正文 `h4–h6` | `font-weight: var(--fw-medium); line-height: var(--lh-tight);` |
| 侧栏导航 / 卡片摘要 | `font-size: var(--fs-sm); line-height: var(--lh-snug) / var(--lh-normal);` |
| 元信息 / 标签 / 图注 / 辅助说明 | `font-family: var(--font-sans); font-size: var(--fs-xs); line-height: var(--lh-snug); color: var(--text-muted);` |
| 日期 / KPI / 表格数值 | `font-variant-numeric: tabular-nums;`（极紧凑图表坐标才可用 `--fs-2xs`） |
| 行内代码 | `font-family: var(--font-mono); font-size: 0.875em; display: inline; overflow-wrap: break-word;` |
| 引用块（中文） | `font-style: normal; line-height: var(--lh-normal); color: var(--gray-700); overflow-wrap: break-word;` |

---

## 九、反模式清单（DON'T / DO）与维护约束

### 9.1 反模式清单

| DON'T（禁止） | DO（应当） | 原因 |
| --- | --- | --- |
| `color: var(--gray-500)` 用于任何可读文字 | 使用 `var(--text-muted)` 或 `var(--gray-700)` | `--gray-500` 在多套主题下对比度仅 2.0–3.9:1，不满足 WCAG AA |
| 给中文文字加 `font-style: italic` 或 `oblique` | 保持 `font-style: normal`，改用字色、左边框或 `--fw-semibold` 区分 | 中文字体缺少真斜体，浏览器合成倾斜会导致笔画锯齿发虚 |
| 使用 `font-weight: bolder` 或给中文标题写 `700` | `h1–h3` / `strong` 用 `var(--fw-semibold)`（600），`h4–h6` 用 `var(--fw-medium)`（500） | 避免不同字体回退下 `bolder` 跳变与 CJK `700` 合成粗体粘连 |
| 手写 `0.6rem`、`0.72rem`、`10px` 等散落字号 | 统一使用 `var(--fs-xs)`（12px）及以上令牌；图表极小轴才用 `var(--fs-2xs)`（11px） | 防止复杂汉字笔画粘连，避免字号阶梯碎片化 |
| 使用 `line-height: 1.5em` 或 `line-height: 1`（多行文本） | 统一使用无单位令牌 `--lh-tight / snug / normal / prose` | `em` 单位会向子元素继承固定像素导致行距错乱；`1` 会导致多行叠字 |
| 使用 `word-break: break-all` | 使用 `overflow-wrap: break-word`（长 URL 容器可用 `anywhere`） | 避免英文单词在任意字母处被生硬折断 |
| 全局 `text-shadow`、`-webkit-text-stroke` 或 `body { letter-spacing: 0.33px }` | 保持零描边、零文字光晕、正文 `letter-spacing: 0` | 保护系统字体微调（Hinting）与中文方块密排节奏 |
| 批量替换文字色时顺手改掉 `border-color` / `background-color` / 滚动条 | 边框、分割线与非文字控件继续沿用 `--gray-100..500` | 严守「文字规范化不引发页面布局与非文字效果漂移」边界 |

### 9.2 新增页面/组件自检与 CI 约束

任何涉及样式或排版的新增与修改，提交前必须核验：
1. **零违规扫描**：全仓新增 CSS 无 `-webkit-text-stroke`、无全局 `text-shadow`、无中文 `italic/oblique`、无 `< 11px` 字号、无 `em` 单位 `line-height`、无 `color: var(--gray-500)`。
2. **多主题与响应式抽查**：至少在 `light` / `dark` / `onojyun` 三套主题及桌面 `1280px` + 移动端 `390px` 视口下确认无横向溢出与文字截断。
3. **CI 顺序绿灯**：`npx astro check` → `npx vitest run` → `yarn build` → `node scripts/check-public-data.mjs` → `node scripts/check-no-modu-db.mjs` 全部退出码 `0`。
