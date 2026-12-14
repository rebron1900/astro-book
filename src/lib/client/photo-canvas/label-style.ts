/**
 * 分组标题的逐帧样式决策：把相机缩放换算成标题层需要的三个值
 * （显示档位 / 字号 / 与照片顶边的间距），并做量化。
 *
 * 量化是为了脏检查：字号每变 0.25px、间距每变 0.5px 才写一次 CSS 变量，
 * 否则平滑缩放时每帧都会在 `.canvas-islands` 上写自定义属性，
 * 让 50+ 个群岛标题整层重算样式（日期分组模式下最明显）。
 */
import { LABEL_BASE_FONT, LABEL_HIDE_RATIO, labelCamera } from '../../photos/label-scale';

export type LabelDetail = 'off' | 'compact' | 'full';

export interface LabelStyle {
    /** off = 整体隐藏，compact = 只留分组名，full = 完整两行 */
    detail: LabelDetail;
    /** 标题字号（屏幕 px，已按 0.25px 量化） */
    fontSize: number;
    /** 标题底边与照片顶边的间距（屏幕 px，已按 0.5px 量化） */
    gap: number;
}

/** 字号量化步长（px）：0.25px 在视觉上不可分辨，但能把写样式次数压到个位数 */
export const LABEL_FONT_STEP = 0.25;
/** 间距量化步长（px） */
export const LABEL_GAP_STEP = 0.5;

const quantize = (value: number, step: number) => Math.round(value / step) * step;

export function labelStyleFor(scale: number, room: number, baseFont = LABEL_BASE_FONT): LabelStyle {
    const metrics = labelCamera(scale, room, baseFont);
    const detail: LabelDetail =
        metrics.ratio < LABEL_HIDE_RATIO ? 'off' : metrics.compact ? 'compact' : 'full';
    return {
        detail,
        fontSize: quantize(Math.max(0, baseFont * metrics.ratio), LABEL_FONT_STEP),
        gap: quantize(Math.max(0, metrics.gap * Math.max(scale, 0.0001)), LABEL_GAP_STEP)
    };
}

export interface LabelDomDiff {
    /** 显示档位变了：要写 data-label-detail（会影响子元素 display） */
    detail: boolean;
    /** 字号变了：才写标题层的 --canvas-label-size */
    fontSize: boolean;
    /** 间距变了：只影响每帧定位时的 transform，不需要写任何自定义属性 */
    gap: boolean;
}

/**
 * 逐帧样式变化拆分：`detail` / `fontSize` 各自独立脏检查。
 * 之前把三者混在一个「变了就全写」的判断里，缩放时只要 gap 动一下，
 * 就会把 `--canvas-label-size` 也重写一遍，导致整层标题失效。
 */
export function labelDomDiff(prev: LabelStyle | null, next: LabelStyle): LabelDomDiff {
    return {
        detail: !prev || prev.detail !== next.detail,
        fontSize: !prev || prev.fontSize !== next.fontSize,
        gap: !prev || prev.gap !== next.gap
    };
}
