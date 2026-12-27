/**
 * 沉浸灯箱舞台缩放/平移变换：以布局尺寸 --plb-zoom 承载放大（避免 GPU 栅格拉伸模糊），
 * transform 只负责平移；锚点缩放公式复用 ./geometry 的 computeZoomAnchorOffset。
 */
import { computeZoomAnchorOffset } from './geometry';
import type { ZoomLimits, ZoomSliderController } from '../photo-canvas/zoom-slider';

export const LIGHTBOX_MIN_SCALE = 1;
export const LIGHTBOX_MAX_SCALE = 5;
export const LIGHTBOX_ZOOM_LIMITS: ZoomLimits = { min: LIGHTBOX_MIN_SCALE, max: LIGHTBOX_MAX_SCALE };

export function computeZoomAtPoint(input: {
    scale: number;
    tx: number;
    ty: number;
    value: number;
    anchorX: number;
    anchorY: number;
    rect: { left: number; top: number; width: number; height: number };
}): { scale: number; tx: number; ty: number } {
    const clamped = Math.max(LIGHTBOX_MIN_SCALE, Math.min(LIGHTBOX_MAX_SCALE, input.value));
    return {
        scale: clamped,
        tx: computeZoomAnchorOffset(input.anchorX, input.rect.left + input.rect.width / 2, input.tx, input.scale, clamped),
        ty: computeZoomAnchorOffset(input.anchorY, input.rect.top + input.rect.height / 2, input.ty, input.scale, clamped)
    };
}

/** 计算当前缩放下的平移边界（按未缩放可用格与 natural 尺寸重算）。 */
export function computePanBounds(input: {
    scale: number;
    boxW: number;
    boxH: number;
    stageW: number;
    stageH: number;
    naturalW: number;
    naturalH: number;
}): { limitX: number; limitY: number } {
    if (!input.boxW || !input.boxH || !input.naturalW || !input.naturalH) return { limitX: 0, limitY: 0 };
    const fit = Math.min(input.boxW / input.naturalW, input.boxH / input.naturalH);
    const scaledW = input.naturalW * fit * input.scale;
    const scaledH = input.naturalH * fit * input.scale;
    return {
        limitX: Math.max(0, (scaledW - input.stageW) / 2),
        limitY: Math.max(0, (scaledH - input.stageH) / 2)
    };
}

export interface StageTransformOptions {
    root: HTMLElement;
    frame: HTMLElement;
    stage: HTMLElement;
    getZoomSlider: () => ZoomSliderController | null;
    kickLoader: () => void;
}

export function createStageTransform(options: StageTransformOptions) {
    const state = { scale: 1, tx: 0, ty: 0 };
    let resetTimer = 0;

    const applyTransform = () => {
        options.frame.style.setProperty('--plb-zoom', `${(state.scale * 100).toFixed(2)}%`);
        options.frame.style.transform = `translate3d(${state.tx.toFixed(2)}px, ${state.ty.toFixed(2)}px, 0)`;
        options.getZoomSlider()?.sync(state.scale, LIGHTBOX_ZOOM_LIMITS);
        options.root.classList.toggle('is-scaled', Math.abs(state.scale - 1) > 0.01);
    };

    const clampPan = () => {
        const slide = options.frame.querySelector<HTMLElement>('.plb-slide.is-current');
        const img = slide?.querySelector<HTMLImageElement>('.plb-img');
        if (!slide || !img || !img.naturalWidth || !img.naturalHeight) return;
        const cs = window.getComputedStyle(slide);
        const boxW = slide.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
        const boxH = slide.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
        if (!boxW || !boxH) return;
        const bounds = computePanBounds({
            scale: state.scale,
            boxW,
            boxH,
            stageW: options.stage.clientWidth,
            stageH: options.stage.clientHeight,
            naturalW: img.naturalWidth,
            naturalH: img.naturalHeight
        });
        state.tx = Math.max(-bounds.limitX, Math.min(bounds.limitX, state.tx));
        state.ty = Math.max(-bounds.limitY, Math.min(bounds.limitY, state.ty));
    };

    const setZoom = (value: number, anchorX?: number, anchorY?: number) => {
        const rect = options.stage.getBoundingClientRect();
        const ax = anchorX ?? rect.left + rect.width / 2;
        const ay = anchorY ?? rect.top + rect.height / 2;
        const next = computeZoomAtPoint({
            scale: state.scale,
            tx: state.tx,
            ty: state.ty,
            value,
            anchorX: ax,
            anchorY: ay,
            rect
        });
        state.scale = next.scale;
        state.tx = next.tx;
        state.ty = next.ty;
        clampPan();
        applyTransform();
        if (state.scale > 1.05) options.kickLoader();
    };

    const resetTransform = (animate = false) => {
        window.clearTimeout(resetTimer);
        resetTimer = 0;
        state.scale = 1;
        state.tx = 0;
        state.ty = 0;
        clampPan();
        options.frame.style.transition = animate
            ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), --plb-zoom 240ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'none';
        applyTransform();
        if (animate) {
            resetTimer = window.setTimeout(() => {
                resetTimer = 0;
                options.frame.style.transition = '';
            }, 260);
        }
    };

    return {
        transform: state,
        setZoom,
        resetTransform,
        clampPan,
        applyTransform,
        dispose: () => {
            window.clearTimeout(resetTimer);
            resetTimer = 0;
        }
    };
}

export type StageTransformController = ReturnType<typeof createStageTransform>;
