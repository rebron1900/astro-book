# 主题系统与季节性主题（配色、防 FOUC 与下线流程）

本文说明全站配色主题清单与顺序约束、首屏防 FOUC 与存储分工、季节主题（当前 `christmas` 圣诞夜）的运行时加载模型，以及「限时默认到期」和「彻底撤下装饰」的区别。

- 配置文件：`src/config/theme.ts`、`src/seasonal/config.ts`、`src/components/islands/Head.astro`
- 详细运行效果与素材许可说明：仓库内 `src/seasonal/README.md`（持续维护的使用/剥离说明）

---

## 1. 8 个配色主题 + `auto`：数量、中文名与顺序

`src/config/theme.ts` 的 `themes` 数组顺序即配色菜单展示顺序：

| 顺序 | `name` | 菜单 `desc`（中文名以此为准） | `type` | 变量定义位置 |
| --- | --- | --- | --- | --- |
| 1 | `light` | 月牙白 | `light` | `src/styles/_defaults.scss` 等主题变量块 |
| 2 | `dark` | 极夜黑 | `dark` | 同上 |
| 3 | `yayu` | **雅余黄** | `dark` | 同上（原「雅玉」旧称已弃用） |
| 4 | `yuhang` | **昱行粉** | `dark` | 同上 |
| 5 | `herblue` | 她的蓝 | `dark` | 同上 |
| 6 | `onojyun` | **莫比乌斯**（纸色书页风，正文切衬线 `--font-serif`） | `light` | 同上 |
| 7 | `dbushell` | **香草绿** | `dark` | 同上 |
| 8（季节展开项） | `christmas` | 圣诞夜（**当前已下线**：`ACTIVE_SEASONAL_ID = null`，不由 `...seasonalThemes` 注入；代码与素材保留） | `dark` | `src/styles/seasonal/_christmas.scss` |
| 最后一项 | `auto` | 自适应 | `auto` | 运行时解析到 `light`/`dark` |

**硬约束：`auto` 必须保持在数组最后一项**（`theme.ts` 注释明确「自适应需保持最后一项，作为缺省兜底」）；季节主题 `seasonalThemes` 展开在 `auto` 之前。配色对比度数值见 `../specs/typography-design-system.md` §4（8 套配色共 40 项实测均 ≥4.5:1 AA）。

`type: 'light' | 'dark'` 决定 `<html>` 的 `data-theme-type`（以及 `.dark` 类），地图与代码块高亮等组件据它判断明暗；`auto` 根据系统 `prefers-color-scheme` 落到 `light` 或 `dark`。

## 2. 首屏防 FOUC 与运行时模块分工

为避免 ClientRouter 换页或刷新时「先白后黑 / 先普通配色再跳主题」闪烁，主题在首屏**同步内联脚本**里先行落地：

- **`src/components/islands/Head.astro` 的内联 `<script is:inline>`**：在首次绘制前同步执行，读取存储与季节默认配置，计算最终主题名、明暗类型与显示名，直接写到 `<html>` 的 `class`（如 `dark christmas`）、`data-theme`、`data-theme-type`、`data-active-theme-label`（以及旧版兼容类名）。
- **`src/lib/client/theme.ts` 与 `src/lib/client/theme-menu.ts`**：管理配色菜单切换、主题解析、手动选择写入存储、`theme-changed` 自定义事件派发；`SEASONAL_MANUAL_SESSION_KEY` 常量定义在 `src/seasonal/config.ts`（值为 `'seasonalManualTheme'`）。
- **`src/components/layout/MenuTheme.astro`**：菜单按钮的 `activeThemeLabel` 首屏标签纠正与展开交互。

### 存储分工（`localStorage` vs `sessionStorage`）

| 存储键 | 位置 | 写入时机 | 作用 |
| --- | --- | --- | --- |
| `theme`、`name`、`themetype` | `localStorage` | 访客手动选主题，或脚本在非季节默认分支（含到期后回退）初始化主题时写入 | 跨标签页、跨会话保存主题状态；限时季节默认分支提前 `return`，**绝不写**这三个键（仅可能清理旧的 `seasonalOptOut` 标记） |
| `seasonalManualTheme`（`SEASONAL_MANUAL_SESSION_KEY`） | `sessionStorage` | 限时默认窗口内访客**手动选过一次主题**后写入 | 当前标签页会话内跳页/ClientRouter 换页不再弹回季节默认色；新开标签页会话在限时内仍默认季节色 |

**地图类组件如何读明暗（为什么季节默认不污染 `localStorage` 也不会出错）**：
- `src/lib/map.ts` 与 `src/lib/client/photo-map.ts` 优先读 `<html>` 的 `dataset.themeType`；
- 运动地图 `src/lib/client/exercise-map.ts` 调 `readTheme()`（定义在 `src/lib/utils/map-shared.ts`，经 `exercise-map/geometry.ts` 转出口，同样优先读 `dataset.themeType`），并用 `MutationObserver` 监听 `<html>` 的 `class` / `data-theme` 属性变化调用 `applyTheme()`。
因此即使 `localStorage.themetype` 还是旧的，只要 `<html data-theme-type>` 正确，地图颜色就是对的。

## 3. 季节主题加载架构（隔离、按需与持久层）

`src/seasonal/config.ts` 通过 `ACTIVE_SEASONAL_ID` 一个开关控制系统状态：

- `ACTIVE_SEASONAL_ID = 'christmas'`：启用季节定义，`seasonalThemes` 返回 `[christmas 主题]`（插入配色菜单 `auto` 之前）；`ACTIVE_SEASONAL` 携带 `id` 与 `SEASONAL_REGISTRY.christmas`。
- `ACTIVE_SEASONAL_ID = null`：`ACTIVE_SEASONAL = null`、`seasonalThemes = []`、`DEFAULT_SEASONAL_THEME = ''`、`DEFAULT_SEASONAL_UNTIL_MS = 0`——完全关闭季节主题、菜单项与装饰。

样式与运行时加载（**不改 `src/styles/book.scss`**）：

1. `src/layouts/BaseLayout.astro` 挂载一次 `<SeasonalDecor />`（仅当 `ACTIVE_SEASONAL` 非空渲染对应结构）。其持久层容器为 `.sx-layer`，带 **`transition:persist="sx-layer-v7"`**：ClientRouter 换页时整个装饰 DOM（含飘雪画布、树冠光晕画布、圣诞树、雪毯）跨页复用，雪花位置和动画连续不重置。
2. **CSS 内联注入**：`SeasonalDecor.astro` 用 `import seasonalCss from '../styles/seasonal/_index.scss?inline'` 把季节 SCSS 编译成字符串，以 `<style is:inline data-sx-seasonal>` 放进持久层（带 `data-sx-seasonal` 去重，避免 dev HMR 残留旧 `book.scss` `<style>` 覆盖跳页后的样式）。非当前季节主题下 `.sx-layer { display: none }`，且所有规则限定在 `html.christmas` 作用域内，切走主题即刻隐藏。
3. **运行时分包与动态加载**：交互逻辑在 `src/seasonal/runtime/`（6 个模块：`index.ts`、`sleigh.ts`、`snow-caps.ts`、`santa-egg.ts`、`snow-engine.ts`、`shared.ts`），是严格类型的 ES 模块，由 `SeasonalDecor.astro` 中的极简入口通过 `onPageLoad` 与 `theme-changed` **按需动态 `import()`**：
   - 非圣诞主题访问时**零下载**季节运行时脚本，且每页 HTML 不再内联 ~67KB 脚本；
   - 切到非圣诞主题时调用 `deactivateChristmasRuntime()` 停止飘雪/雪橇循环、清理按钮雪盖和监听，跨页前 `onPageLoad` 清理函数负责收尾。
4. **性能与无障碍边界**：
   - 飘雪与灯光光晕用 Web Worker 内的 `OffscreenCanvas` 绘制（雪花画布 DPR 上限 1，光晕 `glowDpr = min(devicePixelRatio, 2)`）；不支持 OffscreenCanvas 或 Worker 异步报错时自动退回 CSS `.sx-fallback-lights` 伪元素光晕（并克隆新雪画布避免已 transfer 画布取不到 2d context）。
   - `document.hidden` 或系统开启 `prefers-reduced-motion: reduce` 时停止雪/雪橇动画循环；雪橇飞行仅在 `.is-flying` 期间显示并跑 SMIL 动画，平时暂停 `pauseAnimations()`。

## 4. 限时默认到期 vs 装饰下线（运维必知）

> **当前状态（2026-12-28 起）**：`ACTIVE_SEASONAL_ID = null`，圣诞夜已从配色菜单与默认主题下线、装饰不再渲染，全部代码/素材保留。`Head.astro` 内联脚本与 `src/lib/client/theme.ts` 已加兜底：若 `localStorage.theme` 不在当前可用 `themes` 中（如残留 `christmas`），自动回落 `'auto'` 并同步 `localStorage.name/themetype`、`<html>` 类名与 `data-active-theme-label`。

`src/seasonal/config.ts` 当前设置：

```ts
defaultTheme: true,
defaultThemeUntil: '2026-12-28T00:00:00+08:00'
```

### 到期那一刻会发生什么（`2026-12-28 00:00` 北京时间）——**无需紧急发版**

- 浏览器内联脚本判断 `Date.now() < defaultSeasonalUntilMs` 变为 `false`：访客**不再被默认切到圣诞配色**，自动回退到 **`localStorage.theme || 'auto'`**。回退走非季节默认分支，**不会把圣诞主题写入 `localStorage` 覆盖访客已存偏好**（该分支仍会照常刷新 `localStorage` 的 `themetype`/`name`，并在值不同时更新 `theme`）。
- 在到期前已手动选过主题的当前标签页（有 `sessionStorage.seasonalManualTheme`），始终尊重手动选择。

### 到期后**不会自动消失**的东西（常见误解！）

**装饰不会跟着 `defaultThemeUntil` 自动撤下**。原因：

- `SeasonalDecor.astro` 只判断 `ACTIVE_SEASONAL?.id === 'christmas'` 来决定是否渲染圣诞 DOM 与 `.sx-layer`，**完全不读取 `defaultThemeUntil`**；
- `ACTIVE_SEASONAL_ID` 仍为 `'christmas'` 时，`seasonalThemes` 仍把「圣诞夜」放进配色菜单（任何人仍可手动切回圣诞夜）；
- 限时默认到期后只是「默认配色退回用户原主题」，彩灯、四角松枝、底部雪毯、圣诞树、飘雪引擎（切回 `christmas` 时激活）以及菜单项在 DOM/代码里依然保留。

### 节后彻底撤掉装饰的标准流程（单列小任务，不混纯文档分支）

1. 修改 `src/seasonal/config.ts`：`ACTIVE_SEASONAL_ID = null`（不要顺手改无关配置）。
2. 同步更新 `src/seasonal/README.md` 顶部的「当前启用」说明。
3. 本地跑 `yarn astro check`、`yarn test` 与冷构建 `yarn build`，确认产物无季节残留异常、非圣诞配色正常。
4. 正常走 PR/push `main` 发布（注意先确认 `vars.BLOG_SOURCE` 当前值，避免顺带把博客源切回 `ghost`）。
5. 如需连文件也彻底剥离（非必须，`ACTIVE_SEASONAL_ID = null` 已能完全停用），再按 `src/seasonal/README.md`「手动彻底剥离」清单删除 `src/seasonal/`、`src/styles/seasonal/`、`public/seasonal/` 及 5 处挂载引用。

## 5. 复用到新节日（如春节）

1. 在 `src/seasonal/config.ts` 的 `SEASONAL_REGISTRY` 新增 `'spring'` 定义（`theme: { name: 'spring', desc: '...', type: ... }`、`defaultTheme`、`defaultThemeUntil` 带明确时区的 ISO 串），并把 `ACTIVE_SEASONAL_ID` 改为 `'spring'`。
2. 新建 `src/styles/seasonal/_spring.scss`（`html.spring` 配色与装饰样式）并在 `_index.scss` 引入。
3. 素材放 `public/seasonal/spring/`（第三方素材附 MIT 等许可证文件，沿用圣诞素材的做法）；装饰结构差异大时在 `SeasonalDecor.astro` 按 `ACTIVE_SEASONAL.id` 分支渲染，持久层 `<style>` 注入、`onPageLoad` 按需动态加载 runtime 与 `theme-changed` 开关模式可直接复用。
