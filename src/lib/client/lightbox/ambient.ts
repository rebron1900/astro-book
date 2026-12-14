/**
 * 灯箱的氛围背景（全屏模糊主色垫底，取自 ThumbHash 微图）。
 *
 * 旧图始终保持不透明垫底，新图在更上层从 0 淡入。旧实现让两层同时交叉
 * 淡化，中途各约 0.5 透明度会漏出黑底，移动端看起来就是闪一下。
 * 过渡进行中再次切图只记下最后一张，等本次淡入结束后再补，
 * 避免回退到半透明中间态——这就是 `busy` 状态里的串行队列。
 */
import type { PhotoItem } from '../../photos/types';
import { thumbDataUrl } from './dom';

export type AmbientState =
    | { phase: 'idle' }
    | { phase: 'ready'; base: number }
    | { phase: 'busy'; token: number; base: number; pending: PhotoItem | null };

export interface AmbientController {
    show: (photo: PhotoItem, instant?: boolean) => void;
    reset: () => void;
    state: () => AmbientState;
}

const FADE_MS = 440;

export function createAmbient(layers: [HTMLImageElement, HTMLImageElement]): AmbientController {
    let state: AmbientState = { phase: 'idle' };
    let token = 0;

    const reset = () => {
        token += 1;
        state = { phase: 'idle' };
        for (const layer of layers) {
            layer.hidden = true;
            layer.removeAttribute('src');
            layer.classList.remove('is-current', 'is-visible');
            layer.style.transition = '';
            layer.style.opacity = '';
        }
    };

    const show = (photo: PhotoItem, instant = false) => {
        if (state.phase === 'busy' && !instant) {
            state = { ...state, pending: photo };
            return;
        }
        // 立即切换（首开/减少动态）可能撞上进行中的淡入：先让旧定时器失效，
        // 否则它会到点后 promote 一层已经不该当值的图，把刚切好的背景又收起来
        if (instant) token += 1;

        const base = state.phase === 'idle' ? -1 : state.base;
        const baseLayer = base >= 0 ? layers[base] : null;
        const incoming = layers[base === 0 ? 1 : 0];
        const hash = thumbDataUrl(photo);

        incoming.hidden = false;
        incoming.classList.remove('is-current', 'is-visible');
        // 先把这一层压回透明且不参与过渡，避免留下上一轮的残影
        incoming.style.transition = 'none';
        incoming.style.opacity = '0';
        incoming.style.backgroundColor = photo.dominantColor || '#101216';
        const source = hash || photo.thumbUrl || '';
        if (source) {
            incoming.src = source;
        } else {
            incoming.removeAttribute('src');
        }
        void incoming.offsetWidth;
        incoming.style.transition = '';
        incoming.style.opacity = '';

        const settle = (nextBase: number) => {
            const pending = state.phase === 'busy' ? state.pending : null;
            state = { phase: 'ready', base: nextBase };
            if (pending) show(pending);
        };

        const promote = () => {
            // 收起底图前把新层补到完全不透明，过渡尾部的 1%–3% 不会在收层瞬间跳一下
            incoming.style.transition = 'none';
            incoming.style.opacity = '1';
            void incoming.offsetWidth;
            incoming.style.transition = '';
            incoming.style.opacity = '';
            incoming.classList.add('is-current');
            incoming.classList.remove('is-visible');
            if (baseLayer) {
                baseLayer.classList.remove('is-current');
                baseLayer.hidden = true;
                baseLayer.removeAttribute('src');
            }
            settle(layers.indexOf(incoming));
        };

        if (instant) {
            promote();
            return;
        }

        if (!source) {
            // 没有可用图源时仅保留底色，旧图继续垫底，不空播一层
            // 新层必须收回（它前面已经被解 hidden 并清过状态，留着会占着一个透明层）
            incoming.hidden = true;
            settle(base);
            return;
        }

        const current = ++token;
        // 淡入期间 state.base 仍指向当前可见的底图层，promote() 完成后再切到新层
        state = { phase: 'busy', token: current, base, pending: null };
        const start = () => {
            if (current !== token) return;
            incoming.classList.add('is-visible');
            window.setTimeout(() => {
                if (current !== token) return;
                promote();
            }, FADE_MS);
        };

        const decoded = incoming.decode?.();
        if (!decoded) {
            start();
            return;
        }
        decoded.then(start).catch(() => {
            if (current !== token) return;
            // 缩略图地址解码失败时退回 ThumbHash 微图；再失败保留旧背景，不卡住后续切图
            const fallback = photo.thumbUrl && incoming.src !== photo.thumbUrl ? photo.thumbUrl : '';
            if (!fallback) {
                settle(base);
                return;
            }
            incoming.src = fallback;
            const retry = incoming.decode?.();
            if (retry) {
                retry.then(start).catch(() => {
                    // 重试期间可能已经切到新照片，旧回调不能再改写 state
                    if (current !== token) return;
                    settle(base);
                });
            } else {
                start();
            }
        });
    };

    return { show, reset, state: () => state };
}
