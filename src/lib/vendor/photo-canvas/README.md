# Vendored `@afilmory/photo-canvas` (MIT)

这是 `@afilmory/photo-canvas` 的 WebGL2 引擎源码内聚副本，用于 `/photos/` 漫游画布。
只引入 `packages/photo-canvas/src` 下的 MIT Library Code，未引入 Afilmory `apps/*` 的任何 AGPL 代码。

- 上游：<https://github.com/Afilmory/Afilmory/tree/main/packages/photo-canvas>（`b013458`）
- 许可：MIT，见同目录 `LICENSE`（Afilmory ANL v1.0 Section 3 Library Code）
- 运行时依赖：`thumbhash`（目标仓库已有）

## 与上游的差异（最小侵入）

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `types.ts` | `Arrangement` 增加 `'album'`；`CanvasPhoto` 增加 `album: string \| null` | 站点需要「按相册」模式 |
| `layout-input.ts` | 布局输入比较加入 `album` | 相册标题变化时重新布局 |
| `layouts/grouping.ts` | 新增 `album` 分组；中文月份 / 缺失分组标题；非月份分组补充时间跨度；`availableArrangements` 支持 album | 对齐站点现有中文分组与「未知器材 / 未知日期 / 未分类」文案 |
| `layouts/grouped.ts` | `Island` 透传 `period` | 分组标题第二行显示时间跨度 |
| `renderer.ts` | 着色器链接后立即 `deleteShader` | 避免 SPA 多次进页累积 shader 对象 |
| `core.ts` | `resize()` 在视口宽高比变化时重建布局；`computeLimits()` 把 wall 锁定为 1:1 | 保持站点既有的「照片墙 1:1、滚轮只平移」交互，并让群岛随窗口重排 |
| `engine.ts` | 公开 `panBy()` / `zoomAt()`；`destroy()` 主动 `WEBGL_lose_context` 并清空画布尺寸；渲染异常/上下文丢失 6 秒未恢复时回调 `onUnavailable()` | 键盘、滚轮、缩放 HUD 复用引擎相机；ClientRouter 切页时彻底释放上下文，异常时交给站点静态降级 |
| `index.ts` | 导出 `screenToWorld` 与群岛尺寸常量 | 站点覆盖层（标题 / 小地图）需要同一套坐标换算 |

## 站点侧使用

- `src/lib/client/photo-canvas.ts`：`CanvasController`，负责引擎生命周期、工具条 / Dock / HUD / 小地图 / 分组标题。
- `src/components/photos/PhotoExplorer.astro`：`<canvas data-canvas-gl>` 与 `.canvas-islands` 覆盖层。
- 不修改线上图片 URL；加载失败时引擎保留 ThumbHash 占位图集。
