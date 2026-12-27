# Vendored `@afilmory/photo-canvas` (MIT)

这是 `@afilmory/photo-canvas` 的 WebGL2 引擎源码内聚副本，用于 `/photos/` 漫游画布。
只引入 `packages/photo-canvas/src` 下的 MIT Library Code，未引入 Afilmory `apps/*` 的任何 AGPL 代码。

- 上游：<https://github.com/Afilmory/Afilmory/tree/main/packages/photo-canvas>（`b013458`）
- 许可：MIT，见同目录 `LICENSE`（Afilmory ANL v1.0 Section 3 Library Code）
- 运行时依赖：`thumbhash`（目标仓库已有）

## 与上游的差异（最小侵入）

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `types.ts` | `Arrangement` 扩展为 **8 种**：`'wall' \| 'month' \| 'camera' \| 'album' \| 'tag' \| 'rating' \| 'location' \| 'color'`；`CanvasPhoto` 增加 `album: string \| null` 与可选 `rating?: number`（`tags`/`place`/`camera` 字段配合分组） | 站点需要按相册、标签、评分、地点、颜色分类 |
| `layout-input.ts` | 布局输入比较加入 `album` 等分组相关字段 | 分组元数据变化时重新布局 |
| `layouts/grouping.ts` | `GroupDimension = Exclude<Arrangement, 'wall' \| 'color'>` 分组维度；中文月份 / 缺失分组标题；非月份分组补充时间跨度；`availableArrangements` 按数据可用性给出排列（`MAX_ISLANDS = 60`） | 对齐站点中文分组与「未知器材 / 未知日期 / 未分类 / 未评分」文案 |
| `layouts/grouped.ts` | `Island` 透传 `period` | 分组标题第二行显示时间跨度 |
| `layouts/film.ts`（站点扩展布局） | 胶片横向长卷布局（`FILM_FRAME` 294×196、`filmOrder` 排序、`filmFrameRect`/`filmPhotoRect` 等几何纯函数） | 站点胶片浏览模式 |
| `layouts/spectrum.ts`（站点扩展布局） | 色谱布局：按照片 ThumbHash 提取色相/饱和度，非中性色按色相排布、中性色单独成列 | 「按颜色」漫游模式 |
| `color.ts`（扩展辅助模块） | `rgbToHsl`、从 `thumbHashToRGBA` 提取主色 `colorOfThumbHash`、色相距离 `hueDistance`、中性色判定 `isNeutral` 与颜色缓存 | 色谱布局与按色相「吸引聚拢」交互共用 |
| `attraction.ts`（扩展辅助模块） | 关联照片吸引聚拢规划与插值（`planAttraction`/`applyAttraction`/`stepAttraction`，支持 color/month/camera/tag 基准，无关照片压暗至 `DIMMED_ALPHA = 0.14`） | 悬停/聚焦时突出同类照片的空间关系 |
| `arrange-transition.ts` + `group-scope.ts` | 分组/排列切换时的实例过渡插值（`stepArrangeTransition`/`arrangeTransitionInstances`）；`group-scope.ts` 由点击的 `g:`/`s:` 实例 key 反查灯箱照片下标集合 | 切排列时不硬跳，且点开分组岛能正确打开整组照片 |
| `film-stage.ts` + `input-actions.ts` | 胶片舞台合成（`composeFilmStage` 计算胶片框可见窗口与相机映射）；输入动作类型集中声明 | 胶片模式与滚轮/键盘步进共用相机模型 |
| `renderer.ts` | 着色器链接后立即 `deleteShader` | 避免 SPA 多次进页累积 shader 对象 |
| `core.ts` | `resize()` 在视口宽高比变化时重建布局；`computeLimits()` 把 wall 锁定为 1:1 | 保持站点既有的「照片墙 1:1、滚轮只平移」交互，并让群岛随窗口重排 |
| `engine.ts` | 公开 `panBy()` / `zoomAt()`；`destroy()` 主动 `WEBGL_lose_context` 并清空画布尺寸；渲染异常/上下文丢失 6 秒未恢复时回调 `onUnavailable()` | 键盘、滚轮、缩放 HUD 复用引擎相机；ClientRouter 切页时彻底释放上下文，异常时交给站点静态降级 |
| `index.ts` | 导出 `screenToWorld` 与群岛尺寸常量 | 站点覆盖层（标题 / 小地图）需要同一套坐标换算 |

> 其余辅助拆分文件（如 `atlas-geometry.ts`、`placeholder-atlas.ts`、`textures/` 等）升级上游时一并 `diff -r` 核对。升级上游前务必先对照本表逐个文件 diff，不要直接整目录覆盖。

## 站点侧使用

- `src/lib/client/photo-canvas.ts`：`CanvasController`，负责引擎生命周期、工具条 / Dock / HUD / 小地图 / 分组标题。
- `src/components/photos/PhotoExplorer.astro`：`<canvas data-canvas-gl>` 与 `.canvas-islands` 覆盖层。
- 不修改线上图片 URL；加载失败时引擎保留 ThumbHash 占位图集。
