/**
 * 漫游画布对外入口（保持旧路径兼容）。
 *
 * 实现已拆分到 `./photo-canvas/`：index 负责生命周期与编排，
 * labels / minimap / zoom-hud / fallback-grid 各自处理一层 DOM。
 */
export {
    createCanvasController,
    type CanvasController,
    type CanvasControllerOptions
} from './photo-canvas/index';
