/**
 * 沉浸灯箱双缓冲 slide 层的入场/退场交换（纯 DOM 变换，返回退场清理计时器 id）。
 * 退场层在 SWAP_CLEANUP_MS 后隐藏并清空图片与内联占位，避免旧图盖在新图上。
 */
import type { PhotoItem } from '../../photos/types';
import { thumbDataUrl } from './dom';
import { planSlideSwap } from './swap';
import { syncSlidePlaceholder } from './slide-placeholder';
import { clearStageLayer, type StageLayer } from './stage-dom';

export const SWAP_CLEANUP_MS = 230;

export function applySlideLayersSwap(input: {
    layers: [StageLayer, StageLayer];
    layerIndex: number;
    changed: boolean;
    animate: boolean;
    direction: number;
    photo: PhotoItem;
    initialSrc: string;
    isThumbPreview: boolean;
    resetTransform: () => void;
}): { nextLayerIndex: number; swapTimer: number } {
    const { layers, photo, initialSrc, isThumbPreview } = input;
    const currentLayer = layers[input.layerIndex];
    const otherLayer = layers[input.layerIndex === 0 ? 1 : 0];
    const plan = planSlideSwap({
        changed: input.changed,
        animate: input.animate,
        direction: input.direction,
        placeholder: thumbDataUrl(photo)
    });

    if (!input.changed) {
        currentLayer.el.hidden = false;
        currentLayer.el.classList.remove('is-leaving');
        currentLayer.el.style.removeProperty('--out-x');
        currentLayer.el.style.setProperty('--in-x', '0px');
        currentLayer.el.style.backgroundImage = '';
        currentLayer.hiImg.hidden = true;
        currentLayer.hiImg.classList.remove('is-ready');
        currentLayer.hiImg.removeAttribute('src');
        currentLayer.img.classList.toggle('is-thumb', isThumbPreview);
        currentLayer.img.src = initialSrc;
        syncSlidePlaceholder(currentLayer);
        currentLayer.el.classList.add('is-current');
        otherLayer.el.hidden = true;
        otherLayer.el.classList.remove('is-current', 'is-leaving');
        otherLayer.el.style.removeProperty('--out-x');
        otherLayer.el.style.removeProperty('--in-x');
        otherLayer.el.style.backgroundImage = '';
        clearStageLayer(otherLayer);
        return { nextLayerIndex: input.layerIndex, swapTimer: 0 };
    }

    const nextLayer = otherLayer;
    input.resetTransform();
    nextLayer.el.classList.remove('is-current', 'is-leaving');
    nextLayer.el.style.removeProperty('--out-x');
    nextLayer.el.hidden = false;
    nextLayer.hiImg.hidden = true;
    nextLayer.hiImg.classList.remove('is-ready');
    nextLayer.hiImg.removeAttribute('src');
    nextLayer.el.style.backgroundImage = plan.placeholder ? `url("${plan.placeholder}")` : '';
    nextLayer.img.classList.toggle('is-thumb', isThumbPreview);
    nextLayer.img.src = initialSrc;
    syncSlidePlaceholder(nextLayer);

    if (plan.animateSwap) {
        currentLayer.el.classList.remove('is-current');
        currentLayer.el.style.setProperty('--out-x', plan.outgoingX);
        currentLayer.el.classList.add('is-leaving');

        nextLayer.el.style.setProperty('--in-x', plan.incomingX);
        void nextLayer.el.offsetWidth;
        nextLayer.el.classList.add('is-current');

        const swapTimer = window.setTimeout(() => {
            currentLayer.el.hidden = true;
            currentLayer.el.classList.remove('is-leaving');
            currentLayer.el.style.removeProperty('--out-x');
            currentLayer.el.style.backgroundImage = '';
            clearStageLayer(currentLayer);
        }, SWAP_CLEANUP_MS);
        return { nextLayerIndex: input.layerIndex === 0 ? 1 : 0, swapTimer };
    }

    currentLayer.el.hidden = true;
    currentLayer.el.classList.remove('is-current', 'is-leaving');
    currentLayer.el.style.removeProperty('--out-x');
    currentLayer.el.style.backgroundImage = '';
    clearStageLayer(currentLayer);
    nextLayer.el.style.setProperty('--in-x', '0px');
    nextLayer.el.classList.add('is-current');
    return { nextLayerIndex: input.layerIndex === 0 ? 1 : 0, swapTimer: 0 };
}
