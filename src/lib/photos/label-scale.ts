/**
 * 分组标题（`.canvas-island-label`）的缩放策略：纯函数，可在 Node 里单测。
 *
 * 设计约束：
 * - 1:1 缩放时保持原字号，缩小画布时标题跟着缩小，而不是反向放大到 4×；
 * - 标题纵向高度 + 与照片的间距，不得超过「标题带 + 行间距」留给它的空间，
 *   否则会盖住上一行分组的照片；
 * - 极小缩放时允许把字号压到很低（由调用方决定是否隐藏），但不得出现负值。
 */

/** 标题在 1:1 时的基准字号（与 .canvas-island-label 的 0.74rem 对应） */
export const LABEL_BASE_FONT = 11.84;
/** 标题自然高度（em）：单行只留分组名，两行含张数 / 时间跨度 */
export const LABEL_HEIGHT_ONE_LINE = 1.2;
export const LABEL_HEIGHT_TWO_LINES = 2.34;
/** 低于该比例只保留分组名，隐藏张数、时间跨度与排序按钮 */
export const LABEL_COMPACT_SCALE = 0.38;
/** 低于该屏幕比例时标题已无阅读价值，调用方应整体隐藏 */
export const LABEL_HIDE_RATIO = 0.18;

export interface LabelCamera {
    /** 是否只显示单行分组名 */
    compact: boolean;
    /** 标题字号相对 1:1 的屏幕比例 */
    ratio: number;
    /** 世界坐标下的字号倍数（屏幕比例 ÷ 相机缩放） */
    world: number;
    /** 标题盒底部与照片顶边的屏幕间距，换算回世界坐标 */
    gap: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * @param scale  相机缩放
 * @param room   标题可用的世界高度（标题带 + 行间距）
 * @param baseFont 1:1 时的标题基准字号（px），默认与 0.74rem / 16px 根字号一致
 */
export function labelCamera(scale: number, room: number, baseFont = LABEL_BASE_FONT): LabelCamera {
    const safeScale = Math.max(scale, 0.0001);
    const safeBase = Math.max(baseFont, 1);
    const compact = safeScale < LABEL_COMPACT_SCALE;
    const gapScreen = clamp(12 * (safeScale / 0.25), 2.5, 12);
    const naturalHeight = (compact ? LABEL_HEIGHT_ONE_LINE : LABEL_HEIGHT_TWO_LINES) * safeBase;
    const roomScreen = Math.max(0, room * safeScale);
    // 纵向只占用行间距的 94%，留出渲染取整的余量
    const verticalCap = (roomScreen * 0.94 - gapScreen) / Math.max(naturalHeight, 1);
    // 1:1 时保持原字号；缩小到 0.18 及以下时降到 68%，再小则跟随纵向余量继续收
    const nominal = clamp(0.68 + (0.32 * (safeScale - 0.18)) / 0.82, 0.68, 1);
    const ratio = clamp(Math.min(nominal, verticalCap), 0, 1);
    return {
        compact,
        ratio,
        world: ratio / safeScale,
        gap: gapScreen / safeScale
    };
}
