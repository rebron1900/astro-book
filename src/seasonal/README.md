# 季节主题（Seasonal Themes）

当前启用：无（`ACTIVE_SEASONAL_ID = null`，2026-12-28 节后已下线圣诞夜；`christmas` 的样式、组件、素材与 `SEASONAL_REGISTRY` 条目完整保留，次年改回 `'christmas'` 即可复用）。启用时只在 `<html class="christmas">` 下生效。

**限时默认主题（不覆盖访客原设置）**：`config.ts` 里 `defaultTheme: true` + `defaultThemeUntil: '2026-12-28T00:00:00+08:00'`（北京时间 12 月 28 日 00:00 前）。期间所有访客默认看到「圣诞夜」，但只写 `<html>` 的 `class` / `data-theme` / `data-theme-type` / `data-active-theme-label`，**绝不写 `localStorage.theme / name / themetype`**；到期后自动恢复 `localStorage.theme || 'auto'`。访客手动在配色菜单选主题后，当次标签页会话通过 `sessionStorage.seasonalManualTheme` 记住手动选择、跳页不再弹回圣诞；新开标签页会话仍默认圣诞。

**`defaultThemeUntil` 与 `ACTIVE_SEASONAL_ID` 的区别（重要）**：`defaultThemeUntil` 只管「默认主题有效期」。到期后访客不再被自动切到圣诞配色，但**只要 `ACTIVE_SEASONAL_ID` 仍为 `'christmas'`**，彩灯、飘雪、圣诞树、雪橇、按钮积雪与配色菜单里的「圣诞夜」项都会继续存在（`SeasonalDecor.astro` 只看 `ACTIVE_SEASONAL?.id === 'christmas'`，不判 `defaultThemeUntil`）。节后若要彻底撤掉装饰与菜单项，必须把 `src/seasonal/config.ts` 的 `ACTIVE_SEASONAL_ID` 改为 `null` 并正常构建发布（详见 `docs/architecture/theme-and-seasonal.md`）。

地图类组件明暗判断：`map.ts`（`src/lib/map.ts`）与 `photo-map.ts` 直接优先读 `<html>` 的 `dataset.themeType`；运动地图由 `src/lib/client/exercise-map.ts` 调用 `readTheme()`（定义在 `src/lib/utils/map-shared.ts`，经 `exercise-map/geometry.ts` 转出口，优先读 `dataset.themeType`）并通过监听 `<html>` `class`/`data-theme` 的 `MutationObserver` 跟随主题切换。

## 一键开关 / 剥离

- 改 `src/seasonal/config.ts` 里的 `ACTIVE_SEASONAL_ID`：
  - `'christmas'`：启用圣诞主题；配色菜单里同时出现「圣诞夜」可手动切换。
  - `null`：完全不启用任何季节主题与装饰。
- **手动彻底剥离**：
  1. 删掉 `src/seasonal/`、`src/styles/seasonal/`、`public/seasonal/`。
  2. 还原原文件里仅有的几处挂载点（`git diff` 中 `SeasonalDecor` / `DEFAULT_SEASONAL_THEME` / `seasonalThemes` 相关行）：
     - `src/config/theme.ts`（注入配色菜单项）
     - `src/layouts/BaseLayout.astro`（一行 `<SeasonalDecor />`）
     - `src/components/islands/Head.astro`、`src/lib/client/theme.ts`（默认主题解析）与 `src/lib/client/theme-menu.ts`（`SEASONAL_MANUAL_SESSION_KEY` 会话记忆）
     - `src/components/layout/MenuTheme.astro`（`activeThemeLabel` 首屏标签纠正）与 `src/lib/map.ts`、`src/lib/client/photo-map.ts`、`src/lib/utils/map-shared.ts`（`readTheme()`）中 `dataset.themeType` 优先判断（各 1~3 行，留着也无副作用）
  - **注意**：`src/styles/book.scss` 没有被改动！季节样式通过 `SeasonalDecor.astro` 里的 `import seasonalCss from '../styles/seasonal/_index.scss?inline'` 编译后，以 `<style is:inline>` 内联在 `<body>` 的持久层 `.sx-layer` 里；季节运行时交互逻辑外提为严格类型的 ES 模块 `src/seasonal/runtime/`（`index.ts`、`sleigh.ts`、`snow-caps.ts`、`santa-egg.ts`、`snow-engine.ts`、`shared.ts`），由 `SeasonalDecor.astro` 中的极简入口经 `onPageLoad` 与 `theme-changed` 按需动态 `import()`。这样做的好处：
    1. 非圣诞主题访问时**零下载**季节运行时脚本，且全站每页 HTML 不再重复内联 ~67KB 运行时脚本；圣诞主题下跨页共享浏览器强缓存；
    2. ClientRouter 换页替换 `<head>` 时永远不会丢掉或换成 dev 服务器缓存的旧版 `book.scss`（曾导致「跳页后按钮没雪」）；
    3. 非圣诞主题下 `.sx-layer { display: none }` 且所有规则都在 `html.christmas` 下，切走主题时同步调用 `deactivateChristmasRuntime()` 停止飘雪/雪橇并清理按钮雪盖与监听。

## 圣诞主题包含的效果

1. **配色**：深松柏夜绿 `#0d1b16` 背景 + 暖象牙白正文 + 香槟金链接 + 酒红选中筛选胶囊；热力图绿色格经 CSS `hue-rotate` 变暖金色。
2. **积雪**（搜索框骑线雪 + 按钮直线段雪）：
   - 搜索框：`snow-ridge.svg` 骑线雪盖（框上鼓丘、框下垂雪舌与细冰凌），保持不变。
   - Tab / 筛选器 / 按钮（`.filter-chip`、`.timeline-load-more`、`.tside-vtabs`、`.act-tabs-head`、`.bk-tabs`、`.bk-pill`、`a.book-btn`、`.kg-btn`）：`::after` 叠加**按按钮 border-box 实测宽高与 `border-radius` 现场生成的内联 SVG 雪盖**（不再拉伸 `snow-cap` 固定雪图，旧 6 张雪图已移除）。
   - **性能调度**：所有扫描入口先判 `html.christmas`（非圣诞访客 0 次 `getComputedStyle`、0 次布局读取、0 次雪装饰）；用 `ResizeObserver` 感知尺寸变化、`MutationObserver` 过滤掉装饰层内部粒子/纸屑/toast 增删；扫描在单个 `requestAnimationFrame` 内「先集中读布局，再集中算 SVG 写样式」两阶段执行，`ResizeObserver` 的 `contentRect` 只作脏信号、雪宽仍取 `getBoundingClientRect`；缓存用 `Map`，去掉每次全局点击的双定时器全量重扫（尺寸/类名变化已自动触发局部更新）。
   - **只在直线段积雪、绝不越过圆角**：按 CSS 圆角重叠缩放规则算出顶边圆角实际水平半径 `rL/rR`，雪路径 x 坐标严格落在直线区间 `[rL, w - rR]` 内；直线段不足 14px 的窄钮不积雪。两端沿基线水平平滑收薄到 0，无硬切口。
   - **精确过顶点的 smoothstep 三次贝塞尔**：每段三次贝塞尔精确等价于 `y0+(y1-y0)*(3t²-2t³)`，精确经过每个峰顶与鞍部（不削峰、不填谷），相邻段切线水平衔接、峰顶圆鼓无尖角；端点精确收在 `(xL, 基线)` 与 `(xR, 基线)`（厚度 0、切线水平），零硬切边。
   - **造型与搜索框 `snow-ridge.svg` 完全一致**：顶边用 Catmull-Rom 平滑连接圆润雪丘（峰高按直线段宽度 4.8~9.7px、波谷不低于 36% 峰高，连绵起伏不塌也不裂成小山），下沿为同款「薄雪唇（探入框线下 1px）+ 细尖冰凌（下探 3.4~8px，不遮文字）+ 圆润小雪舌」交替；渐变同为 `#ffffff → #f7fcfe → #d9eaf2`。
   - **每个按钮雪形固定**：种子只取决于按钮稳定身份（链接取 `pathname`、非链接取文本，加角色类）的 FNV-1a 哈希 + 当前宽高圆角，同一按钮跨页、前进后退算出的 SVG 字符串字节级一致；尺寸变化（如字体加载完或窗口缩放）只按原种子重算贴合尺寸，不重新随机风格。
3. **四角不对称装饰（底层大号松枝 + 侧栏零位移）**：
   - 左上/右上放在 `.sx-corners`（`position: fixed; z-index: -1`）：负 z-index 子层画在 `body` 底色之上、所有侧栏、Logo、卡片与热力图之下，所以**顶部松枝不会盖住 Logo 或文字**。
   - 左上 `corner-tl.webp`：`296px` 饱满松枝彩灯金球（`top:-6 / left:-8`）；右上 `corner-tr-v2.webp`：`228px` 雪松针冬青松果金星枝；左下 `corner-bl.webp`：`164px` 松果桂皮簇**独立放在底部雪上层（`z-index: 47`）**；右下由圣诞树承担。
   - **不改左侧导航/右栏/主栏任何 padding 或高度**，实测 Logo `top`、搜索框、菜单高度与非圣诞主题像素级一致。
4. **顶部装饰彩灯串与树上彩灯（Worker 光晕画布）**：SVG 电线（`viewBox="0 0 1000 64"`，CSS 固定高 `64px`）+ 按同一贝塞尔公式算好的灯珠位置，位于前景 `z-index: 30`、`pointer-events: none`。灯泡 DOM 在 Worker 正常模式下仅作透明锚点（`opacity:0`，`box-shadow` 关闭），由 Worker 内两层小画布（`.sx-top-glow-canvas` 灯串条、`.sx-tree-glow-canvas` 树冠层）按各灯原有 `--d` / `--delay` 相位和颜色绘制预合成精灵：精灵逐像素按原 `box-shadow: 0 0 (3+5k)px (0.5+1.5k)px` 圆盘高斯模糊轮廓 + 灯泡径向高光背景 + 组 opacity `0.38+0.62k` source-over 合成，光晕画布独立用 `glowDpr = min(devicePixelRatio, 2)`（雪花画布仍 cap 1）保证高分屏灯芯锐利；灯位按容器当前 CSS 尺寸比例定位，树图晚加载或滚动/resize 后不错位。避免 48 个 `box-shadow` CSS 动画导致逐帧主线程重绘和图层合并重算。不支持 OffscreenCanvas 或 Worker 异步报错时自动退回 `.sx-fallback-lights` 伪元素 opacity 光晕（克隆新雪画布避免已 transfer 画布取不到 2d context）。
5. **高效飘雪（Worker OffscreenCanvas 单画布）**：参考 MIT 开源 [`cahilfoley/react-snowfall`](https://github.com/cahilfoley/react-snowfall)（许可证见 `public/seasonal/christmas/LICENSE-react-snowfall.txt`）的方案：雪片绘制通过 `transferControlToOffscreen()` 放到 Web Worker 内，在 Worker `requestAnimationFrame` 中驱动 OffscreenCanvas（DPR 上限 1，尺寸由 `ResizeObserver`/防抖 resize 消息同步）——雪花数量（桌面 54 / 手机 32）、速度/风力 lerp 参数与轨迹、白/金精灵切换（16s 香槟金雪）与原版完全一致，但主线程零逐帧 rAF 与整页帧合成开销；切非圣诞、`document.hidden`、`prefers-reduced-motion: reduce` 时主线程立即停止循环（`__sxSnowStats().running` 同步为 `false`）并通知 Worker 清空三张画布；`__sxSnowStats().frames` 为累计实际绘制帧数（Worker 每 10 帧及启停时回传真实 `workerFramesTotal`，跨主题切换单调递增不归零）。画布与光晕画布常驻 `transition:persist="sx-layer-v7"` 层内，**跨页跳转雪花位置与动画连续不重置**。
6. **视口底部积雪（盖在卡片上方，松果与圣诞树立在雪前）**：层级从下到上为「页面背景/左上右上松枝(`-1`) < 内容卡片(`0~10`) < **底部雪毯(`45`)** < 圣诞树(`46`) < 左下松果(`47`)」，移动端底部导航栏(`55`)与桌面浮动按钮(`94+`)仍在雪上方。`snow-ground.svg` 内嵌 6 段已烘焙的雪丘路径与按钮雪同款垂直渐变（`#ffffff → #f5fafd → #d2e7f3`），8 段不等宽拼接成 `960×22` 连续雪毯，桌面高 `24px`、手机高 `18px`；`.sx-ground` 为 `pointer-events: none`，不拦截任何点击，切到非圣诞主题时随父层 `.sx-layer` 一起 `display: none`。
   - **防跳顶**：`.sx-ground` 明确 `inset: auto 0 0 0` 且 `top: auto !important; bottom: 0 !important`（此前偶发「跳页底部雪跑到顶部」是长开标签页 `<head>` 里残留了旧开发版 `book.scss` 热更新 `<style>` 中的 `inset:0` 规则所致；同时内联样式标签加 `data-sx-seasonal` 去重，保证全页始终只有一份季节样式）。
7. **圣诞树与彩灯**：`tree.webp` 在右下角，树上 19 颗彩灯由树冠光晕画布承载呼吸闪烁；桌面宽 138px，手机端宽 **76px**（`right:20px`，立在底部工具栏右上沿积雪上、z-index:56），树底嵌进雪丘雪唇线内，根部仅留 3px 羽化去生硬底边，不露缝也不悬空。
8. **驯鹿雪橇弧线飞行 + 防闪机制**：
   - 素材 `src/seasonal/assets/santa-sleigh.svg` 来自 [juju35/ha-christmas](https://github.com/juju35/ha-christmas)（MIT License，见 `public/seasonal/christmas/LICENSE-ha-christmas.txt`），通过 Vite `?raw` 打包内联（不要用 `readFileSync` 按路径读取，预渲染 bundle 在 `dist/.prerender/chunks` 下会解析错路径导致构建失败），保留驯鹿 SMIL 奔跑腿与红鼻灯动画。
   - **唯一实例 + 类名门禁 + 按需动画**：全页只有一个 `#sx-sleigh`（内部无任何 `<img>`），默认 CSS `visibility:hidden; opacity:0`，**只有 JS 正在驱动飞行的期间才加 `.is-flying` 显示**（`will-change: transform` 也只在 `.is-flying` 施加）。非飞行态对内部 `<svg>` 调用 `pauseAnimations()` 暂停 12 个 SMIL 驯鹿奔跑/灯闪动画，飞行开始恢复 `unpauseAnimations()`；`.sx-sleigh-bob` 的 `1.6s ease-in-out infinite alternate`（完整往返周期 **3.2s**，上下 -2~3px、本地俯仰 -1.2~1.4deg）通过共享纯函数 `christmas-motion.js` 的 `sleighBobScreen` 直接合成进父层 WAAPI 弧线关键帧（60 关键帧/秒线性插值，`translate3d` + `rotate` + `scale`）：RTL 下屏幕俯仰角增量反号（`scaleX(-1)` 镜像几何）、上下位移相位不变；该工厂由客户端运行时直接导入，并以 `.toString()` 自包含序列化注入 Blob Worker，同时由 vitest 直接做行为断言。`document.hidden` 时暂停 SMIL，切走圣诞或开「减少动态效果」时停止飞行并暂停 SMIL。持久层 `transition:persist` key 为 `sx-layer-v7`，配合 `astro:after-swap` / `pageshow` 空闲复位。
   - **排班**：首次进入约 3.5s 来第一趟；平时每 **18–42s** 随机一趟，约 105–140 px/s 沿抛物线弧线划过；系统开「减少动态效果」时不飞。控制台可敲 `__sxSleighRun()` 立即派出一趟。

## 彩蛋：连点圣诞老人 10 下抽「圣诞夜签」（第 6 下起才给提示）

- **触发**：雪橇飞行时整个雪橇框带透明点击热区（`pointer-events: auto`）。连点 10 次触发（累计不清零）。前 5 下只给轻铃音和小星芒、不弹任何提示也不缩短航班间隔；点满 5 下后（第 6 下起）才弹出「还差几下」提示，且后续航班间隔缩短到 5–9s 方便继续点。
- **过程反馈**：每次点击有轻柔合成风铃音（Web Audio 实时合成，无音频文件）+ 点击处金色星芒迸发；第 6 下起额外显示雪橇上方小胶囊剩余次数提示。
- **集满效果**：
  1. 纸屑礼花（暖金/酒红/松绿/暖白）从点击处绽放，圣诞老人随后绕飞一圈助兴；
  2. 弹出藏书票风「圣诞夜签」贺卡（深绿烫金双框 + 酒红签级章 + `25 DEC` 火漆印落章动效），随机抽 12 支手签之一（一轮内不重复）；
  3. 附「再抽一签」「复制签文」「收下祝福」操作，支持 Esc / 点遮罩 / 右上 × 关闭；收下后保留约 16 秒「香槟金魔法雪」。
- 调试/直接预览彩蛋：浏览器控制台输入 `__sxSantaEgg()` 直接弹签。

## 其他节日怎么复用（例如春节）

1. 在 `src/seasonal/config.ts` 的 `SEASONAL_REGISTRY` 新增 `spring` 主题并切换 `ACTIVE_SEASONAL_ID = 'spring'`。
2. 新增 `src/styles/seasonal/_spring.scss`（`html.spring` 配色与装饰样式）并在 `_index.scss` 引入。
3. 素材放 `public/seasonal/spring/`；装饰结构差异大的话在 `SeasonalDecor.astro` 按 `ACTIVE_SEASONAL.id` 分支渲染，持久层 `<style>` 注入、跨页积雪扫描、雪橇调度器与彩蛋交互模式均可直接复用。
