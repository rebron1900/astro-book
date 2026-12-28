# 客户端脚本约定

页面脚本按「用途」分三处放：

- `src/lib/client/*.ts`：浏览器专用、带 DOM 副作用的模块（zoom、toc、搜索、无限滚动等），默认导出 `initXxx()`。
- `src/lib/*.ts`：构建期与浏览器都能用的纯函数（`exercise.ts`、`strava-preview.ts`、`metric-icons.ts` 等），不要在这里碰 `document`。
- 组件里的 `<script>`：只做「取 DOM → 调 init」的薄封装；`<script is:inline>` 仅用于必须在首屏同步执行、或需要 `define:vars` 注入数据的情况。

## 挂载

一律用 `onPageLoad()`（`src/lib/client/mount.ts`），不要再手写
`document.addEventListener('astro:page-load', ...)` + `if (document.readyState !== 'loading')` 这种双重初始化：

```ts
import { onPageLoad } from '../../lib/client/mount';
onPageLoad(initSomething); // 首次加载 + 每次导航后各执行一次
```

需要清理的（window 监听、observer、第三方实例）返回清理函数即可，导航前会自动调用：

```ts
onPageLoad(() => {
  const onScroll = () => {};
  window.addEventListener('scroll', onScroll, { passive: true });
  return () => window.removeEventListener('scroll', onScroll);
});
```

`is:inline` 脚本无法 import，仍需自己用「元素 dataset 标记 + `astro:before-swap` 清理」的写法。

## 已有的共享模块

- `mount.ts`：`onPageLoad()` 页面挂载/清理。
- `brand-listen.ts` / `brand-watch.ts` / `brand-status-store.ts` / `brand-status-card.ts` / `brand-status-tooltip.ts`：左上角 brand 5A v5 状态徽标与统一 Hover 单气泡。`brand-listen.ts` 轮询 ListenBrainz `playing-now`（`brand-listening` 根类），`brand-watch.ts` 轮询 Callit 公开只读 `GET /now-watching`（`brand-watching` 与暂停 `brand-watch-paused` 根类），两份快照汇入 `brand-status-store.ts`；徽标外层槽位固定 `24×20`，空闲复用 `20×20` 默认 `BadgeCheck` 蓝勾（无底框/无动画），活动态为 `18×18` S 档方框（听歌音符摇摆 + 3 环中心连续涟漪框内裁切、观影脉动扫光、观影暂停双杠呼吸、双播 `3.6s` 弹性翻牌 + 右侧两点页码）。`brand-status-tooltip.ts` 只在固定槽位 `[data-brand-badge]` 上挂载一个 tippy 浮层（`theme: brand-listen brand-status`），`brand-status-card.ts` 用同一 SVG 箭头裁切磨砂壳内「观影在上、音乐在下」两段展示（封面统一 `48×48` 含失败占位），单边停播原地移除对应段且无多余分隔线，全部停播收起浮层并回落默认蓝勾。防闪烁三处同步：`BaseLayout.astro` 内联预读 `sessionStorage`（TTL 均 120s，含 `brand-watch-paused`）、模块的 `astro:before-swap` 新文档根类同步、`onPageLoad` 初始缓存渲染。状态口径：`200 + active:false` 立即清观影态，非 `200` / 8s 超时 / 非法结构保留上次状态；封面 404 时 `onerror` 移除 `<img>` 回退同尺寸渐变占位。解析/进度/缓存纯函数集中在 `src/lib/brand-now-watching.ts`，动画含 `prefers-reduced-motion: reduce` 静态降级。
- `timeline/`：首页/时间线页的全部交互（`memo-fold.ts` 随记折叠、`photo-stack.ts` 自适应媒体画廊、`infinite-scroll.ts` 滚动渐入与无限滚动、`index.ts` 入口），`List.astro` 只保留挂载代码。
- `tippy.ts`：`createTippy()` / `createScopedTippyPool()` / `createTippyDelegate()` / `hideAllTippy()` / `destroyAllTippy()` 与 `VIEWPORT_POPPER_OPTIONS`，统一管理全局池、独立作用域池与事件委托并在导航前销毁。
- `code.ts` / `search.ts`：代码块复制与折叠控制、站点/花园全文搜索与 `s/` 快捷键挂载（均已从 `src/lib/` 迁至客户端层并通过 `onPageLoad` 管理生命周期）。
- `garden/menu.ts`：花园左栏目录树折叠持久化、滚动位置恢复与边缘渐隐。
- `scroll-reveal.ts`：页面元素滚动渐显（由 `ScrollReveal.astro` 经 `onPageLoad` 挂载并在换页前断开观察器）。
- `mapbox-loader.ts`：`loadMapbox()`，mapbox-gl 的 JS+CSS 动态 import 的唯一入口，运动地图（`exercise-map.ts`）与足迹地图（`footprint-map/`）都从这里拿 `mapboxgl`；不要再静态 `import 'mapbox-gl/dist/mapbox-gl.js'`（只有 `/map/` 页的 `src/lib/map.ts` 例外）。相册地图 `photo-map.ts` **不走 Mapbox/WebGL**，改用 OpenStreetMap 栅格瓦片 + DOM 平移缩放（避开无 GPU/WebGL 环境失败，且不依赖 Mapbox token）。
- `dom.ts`：`escapeHtml()`（re-export 自 `src/lib/utils/format.ts`）/ `prefersReducedMotion()` / `onNextFrame()`。
- `toc-view-transition.ts`：右侧栏（`.book-toc-content`）的 View Transition 命名时机。侧栏带 `transition:name` 后会独立成组，只在前后两页都有侧栏时保留这个名字，否则（进/出相册、友链这类没有侧栏的宽样式页）并回整页快照，避免侧栏在新页面上闪一下再消失。靠 `astro:before-preparation` 里包装 `event.loader`，在 `startViewTransition` 之前拿到目标文档。

## 常用小工具

- `footprint-map.ts`：足迹地图控制器（独立 Mapbox 实例、标点聚合、卡片联动、`destroy()`）；和运动预览地图的 `exercise-map.ts` 互不 import。
- `photo-map.ts`：相册 GPS 地图（OSM 栅格瓦片 + DOM 相机缩放，supercluster 按需动态聚合；无 WebGL 依赖，无 GPS 时仍渲染底图并给空态说明）。
- `lightbox.ts` + `lightbox/`：双灯箱体系——
  - 正文/随记轻灯箱：`lightbox.ts`（兼容 barrel）+ `controller.ts`、`geometry.ts`、`post-dom.ts`、`image-transition.ts`、`gestures.ts` 等（FLIP 展开收回、双轴手势、高清延迟加载）；
  - 相册沉浸灯箱：`photo-lightbox.ts` + `lightbox/`（`stage-dom`、`stage-transform`、`stage-gestures`、`live-state`/`live-player`、`video-source`、`filmstrip`、`slide-swapper`、`panel-sheet`、`info-panel`、`histogram`、`ambient`、`original-cache`、`keyboard`、`share-sheet` 等；Live Photo/视频状态机在 `live-state.ts`）；
  - 分享图：`lightbox/share-card.ts` + `lightbox/share-card/`（`meta`/`types`/`assets`/`canvas`/`v1`–`v4`/`index`），V1–V4 模板绘制与数据口径。
- 格式化/日期/配速等纯函数在 `src/lib/exercise.ts`，不要在组件或 `strava-preview.ts` 里再抄一份。
