/**
 * 漫游画布的排列种类与按钮文案。
 *
 * 几何计算已由 vendor 引擎（`src/lib/vendor/photo-canvas`）承担，
 * 站点侧只需要这层薄的映射。
 */

export type CanvasArrangement = 'wall' | 'color' | 'date' | 'camera' | 'album' | 'tag' | 'rating';

export const ARRANGEMENT_LABELS: Record<CanvasArrangement, string> = {
    wall: '照片墙',
    color: '按颜色',
    date: '按日期',
    camera: '按相机',
    album: '按相册',
    tag: '按标签',
    rating: '按评分'
};
