/**
 * 漫游画布的竖向缩放条：位置 ↔ 比例换算的纯函数 + 指针/键盘控制器。
 *
 * 轨道顶部对应最大缩放、底部对应最小缩放（上大下小），拖动/点击轨道直接
 * 定位，上下 +/− 与方向键按画布中心步进——真正的缩放动作由 index.ts
 * 交给引擎（viewportCenter + zoomAt），本模块只管「手指/按键 → 倍率」。
 */
export interface ZoomLimits {
    min: number;
    max: number;
}

/** 单次步进倍率：与键盘 +/−（index.ts）以及引擎 zoomStep 保持同一手感 */
export const ZOOM_STEP_FACTOR = 1.25;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clamp01 = (value: number) => clamp(value, 0, 1);

/** 比例夹到引擎给出的上下限；非法数值退回下限，避免 NaN 传染到 aria。 */
export function clampScale(scale: number, limits: ZoomLimits): number {
    if (!Number.isFinite(scale)) return limits.min;
    return clamp(scale, limits.min, limits.max);
}

/** 比例 → 百分比刻度（滑杆与 aria 用整数百分比）。 */
export function scaleToPercent(scale: number, limits: ZoomLimits): number {
    return Math.round(clampScale(scale, limits) * 100);
}

/** 比例 → 轨道占比：0 = 底部（最小），1 = 顶部（最大）。 */
export function scaleToRatio(scale: number, limits: ZoomLimits): number {
    const span = limits.max - limits.min;
    if (!(span > 0)) return 0;
    return clamp01((clampScale(scale, limits) - limits.min) / span);
}

/** 轨道占比 → 比例：0 = 最小，1 = 最大。 */
export function ratioToScale(ratio: number, limits: ZoomLimits): number {
    const span = Math.max(0, limits.max - limits.min);
    return limits.min + clamp01(ratio) * span;
}

/**
 * 指针 clientY → 轨道占比（顶部 = 1，底部 = 0）。
 * inset 是滑点半径：让圆心不越过轨道两端的圆角，和 CSS 里滑点的
 * `inset-block-end: ratio * (100% - 滑点直径)` 完全对应。
 */
export function pointerRatio(clientY: number, rect: { top: number; height: number }, inset = 0): number {
    const usable = rect.height - inset * 2;
    if (!(usable > 0)) return 0;
    return clamp01((rect.top + inset + usable - clientY) / usable);
}

/**
 * 横向轨道：指针 clientX → 轨道占比（左端 = 0，右端 = 1）。
 * inset 为滑块半径，保证游标圆心不越过轨道两端。
 */
export function pointerRatioX(clientX: number, rect: { left: number; width: number }, inset = 0): number {
    const usable = rect.width - inset * 2;
    if (!(usable > 0)) return 0;
    return clamp01((clientX - (rect.left + inset)) / usable);
}

/** 步进后的比例：direction 1 放大、-1 缩小，结果按上下限夹紧。 */
export function steppedScale(
    scale: number,
    direction: 1 | -1,
    limits: ZoomLimits,
    factor = ZOOM_STEP_FACTOR
): number {
    if (!(factor > 0) || factor === 1) return clampScale(scale, limits);
    const next = direction > 0 ? scale * factor : scale / factor;
    return clampScale(next, limits);
}

export interface ZoomSliderOptions {
    /** 滑杆容器（拖动时整体锁住触摸手势）。 */
    root: HTMLElement | null;
    /** 轨道：承载 role="slider"、--zoom-ratio 与指针事件。 */
    track: HTMLElement | null;
    /** 轨道方向：默认 vertical（上大下小），horizontal 为左小右大。 */
    orientation?: 'vertical' | 'horizontal';
    /** 当前排列是否可缩放（照片墙/降级态为 false）。 */
    zoomable: () => boolean;
    getLimits: () => ZoomLimits | null;
    getScale: () => number;
    /** 相对当前比例的倍率缩放（由调用方锚定画布中心）。 */
    zoomBy: (factor: number) => void;
}

export interface ZoomSliderController {
    attach: (signal: AbortSignal) => void;
    /** 帧同步：把真实比例写回滑杆；拖动/按键操作期间不抢位置。 */
    sync: (scale: number, limits: ZoomLimits) => void;
    /** 是否正在拖动（供外部判断，避免同一帧两边都写样式）。 */
    isActive: () => boolean;
    destroy: () => void;
}

export function createZoomSlider(options: ZoomSliderOptions): ZoomSliderController {
    const { root, track } = options;
    const horizontal = options.orientation === 'horizontal';
    const readout =
        typeof root?.querySelector === 'function'
            ? root.querySelector<HTMLElement>('[data-canvas-zoom-readout], [data-zoom-readout]')
            : null;
    let active = false;
    let pointerId: number | null = null;
    let thumbSize = 10;
    let lastRatio = -1;
    let lastPercent = -1;
    let lastMin = '';
    let lastMax = '';
    /** 拖动期间自己维护的比例：帧回调（latestFrame）可能落后于手指，
     *  用上一帧回写的旧比例算倍率会一下子跳过头。 */
    let dragScale: number | null = null;

    const limitsNow = (): ZoomLimits | null => {
        const limits = options.getLimits();
        return limits && limits.max > limits.min ? limits : null;
    };

    const writeValue = (percent: number) => {
        if (!track || percent === lastPercent) return;
        lastPercent = percent;
        track.setAttribute('aria-valuenow', String(percent));
        track.setAttribute('aria-valuetext', `${percent}%`);
        if (readout) readout.textContent = `${percent}%`;
    };

    const writeLimits = (limits: ZoomLimits) => {
        if (!track) return;
        const min = String(Math.round(limits.min * 100));
        const max = String(Math.round(limits.max * 100));
        if (min !== lastMin) {
            lastMin = min;
            track.setAttribute('aria-valuemin', min);
        }
        if (max !== lastMax) {
            lastMax = max;
            track.setAttribute('aria-valuemax', max);
        }
    };

    /** 只画位置：拖动时拇指跟手，不等引擎下一帧回写。 */
    const paintRatio = (ratio: number, limits: ZoomLimits) => {
        if (!track) return;
        const next = clamp01(ratio);
        if (Math.abs(next - lastRatio) >= 0.0005) {
            lastRatio = next;
            track.style.setProperty('--zoom-ratio', next.toFixed(4));
        }
        writeValue(scaleToPercent(ratioToScale(next, limits), limits));
    };

    const ratioFromPointer = (event: { clientX: number; clientY: number }) => {
        if (!track) return 0;
        const rect = track.getBoundingClientRect();
        return horizontal
            ? pointerRatioX(event.clientX, rect, thumbSize / 2)
            : pointerRatio(event.clientY, rect, thumbSize / 2);
    };

    /** 定位到某个占比：先画、再缩放（引擎会按上下限夹紧真实比例）。 */
    const seek = (ratio: number) => {
        const limits = limitsNow();
        const base = dragScale ?? options.getScale();
        if (!limits || !(base > 0)) return;
        paintRatio(ratio, limits);
        const target = ratioToScale(ratio, limits);
        dragScale = target;
        const factor = target / base;
        if (Math.abs(factor - 1) < 1e-4) return;
        options.zoomBy(factor);
    };

    const release = () => {
        dragScale = null;
        root?.classList?.remove('is-dragging');
        if (pointerId !== null) {
            try {
                track?.releasePointerCapture(pointerId);
            } catch {
                // 指针已经结束（pointercancel）时捕获不存在，忽略
            }
            pointerId = null;
        }
        active = false;
    };

    return {
        attach: (signal) => {
            if (!track) return;
            root?.addEventListener('touchstart', (event) => event.stopPropagation(), { signal, passive: true });
            root?.addEventListener('wheel', (event) => event.stopPropagation(), { signal, passive: true });

            track.addEventListener(
                'pointerdown',
                (event) => {
                    if (event.pointerType === 'mouse' && event.button !== 0) return;
                    if (!options.zoomable() || !limitsNow()) return;
                    const thumb = Number.parseFloat(getComputedStyle(track).getPropertyValue('--zoom-thumb'));
                    thumbSize = Number.isFinite(thumb) && thumb > 0 ? thumb : 10;
                    event.preventDefault();
                    event.stopPropagation();
                    // pointerdown 被 preventDefault 后浏览器不会再给焦点，手动补上
                    track.focus({ preventScroll: true });
                    active = true;
                    root?.classList?.add('is-dragging');
                    pointerId = event.pointerId;
                    try {
                        track.setPointerCapture(event.pointerId);
                    } catch {
                        // 捕获失败仍可继续，只是手指移出轨道后会断
                    }
                    seek(ratioFromPointer(event));
                },
                { signal, passive: false }
            );

            track.addEventListener(
                'pointermove',
                (event) => {
                    if (!active || event.pointerId !== pointerId) return;
                    event.preventDefault();
                    event.stopPropagation();
                    seek(ratioFromPointer(event));
                },
                { signal, passive: false }
            );

            track.addEventListener('pointerup', release, { signal });
            track.addEventListener('pointercancel', release, { signal });
            track.addEventListener('lostpointercapture', release, { signal });

            track.addEventListener(
                'keydown',
                (event) => {
                    if (!options.zoomable()) return;
                    const limits = limitsNow();
                    const scale = options.getScale();
                    if (!limits || !(scale > 0)) return;
                    let next: number | null = null;
                    if (event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === '+' || event.key === '=') {
                        next = steppedScale(scale, 1, limits);
                    } else if (
                        event.key === 'ArrowDown' ||
                        event.key === 'ArrowLeft' ||
                        event.key === '-' ||
                        event.key === '_'
                    ) {
                        next = steppedScale(scale, -1, limits);
                    } else if (event.key === 'Home') {
                        next = limits.min;
                    } else if (event.key === 'End') {
                        next = limits.max;
                    }
                    if (next === null) return;
                    // 方向键在画布上是平移，滑杆上必须只缩放
                    event.preventDefault();
                    event.stopPropagation();
                    const factor = next / scale;
                    if (Math.abs(factor - 1) < 1e-4) return;
                    options.zoomBy(factor);
                },
                { signal }
            );
        },
        sync: (scale, limits) => {
            writeLimits(limits);
            if (active) return;
            paintRatio(scaleToRatio(scale, limits), limits);
        },
        isActive: () => active,
        destroy: () => {
            release();
        }
    };
}
