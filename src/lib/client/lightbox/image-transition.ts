/**
 * 正文图片灯箱的高清图加载、缓存命中、磨砂占位与 160ms 延迟转圈过渡。
 * 通过显式上下文读取当前部件/索引，令牌（token）失效后迟到回调一律丢弃。
 */
import {
    HD_FADE_MS,
    MAX_CACHED_URLS,
    SPINNER_DELAY_MS,
    safePrefersReducedMotion,
    type BoxRect
} from './geometry';
import { applyFrameSize, hdUrlOf, targetBoxOf, type Parts } from './post-dom';

export interface ImageTransitionContext {
    getParts: () => Parts | null;
    isOpen: () => boolean;
    getIndex: () => number;
    getItems: () => HTMLImageElement[];
    getOptions: () => Required<import('./geometry').LightboxOptions>;
    getCurrentBox: () => BoxRect;
    applyBox: (box: BoxRect, animate: boolean) => void;
}

export interface ImageTransitionController {
    loadCurrent: () => void;
    clearLoadingTimers: () => void;
    hideSpinner: () => void;
    invalidate: () => void;
    resetVisuals: () => void;
}

export function createImageTransition(ctx: ImageTransitionContext): ImageTransitionController {
    // 已加载完成的高清图 URL 集合，切回旧图或预加载命中时跳过磨砂和转圈
    const loadedUrls = new Set<string>();
    const preloadingUrls = new Set<string>();

    let hdToken = 0;
    let spinnerTimer = 0;
    let thumbHideTimer = 0;

    function rememberLoadedUrl(url: string) {
        if (!url) return;
        if (loadedUrls.has(url)) {
            loadedUrls.delete(url);
        } else if (loadedUrls.size >= MAX_CACHED_URLS) {
            const oldest = loadedUrls.values().next().value;
            if (oldest) loadedUrls.delete(oldest);
        }
        loadedUrls.add(url);
    }

    function hideSpinner() {
        const parts = ctx.getParts();
        if (!parts) return;
        window.clearTimeout(spinnerTimer);
        spinnerTimer = 0;
        parts.spinner.classList.remove('is-visible');
        parts.spinner.hidden = true;
    }

    function clearLoadingTimers() {
        window.clearTimeout(spinnerTimer);
        window.clearTimeout(thumbHideTimer);
        spinnerTimer = 0;
        thumbHideTimer = 0;
    }

    function scheduleSpinner(token: number) {
        const parts = ctx.getParts();
        if (!parts) return;
        window.clearTimeout(spinnerTimer);
        spinnerTimer = window.setTimeout(() => {
            const current = ctx.getParts();
            if (token !== hdToken || !current || !ctx.isOpen()) return;
            current.spinner.hidden = false;
            requestAnimationFrame(() => {
                const active = ctx.getParts();
                if (token !== hdToken || !active || !ctx.isOpen()) return;
                active.spinner.classList.add('is-visible');
            });
        }, SPINNER_DELAY_MS);
    }

    function preloadIndex(targetIdx: number) {
        const source = ctx.getItems()[targetIdx];
        if (!source) return;
        const url = hdUrlOf(source, ctx.getOptions());
        const thumbSrc = source.currentSrc || source.src;
        if (!url || url === thumbSrc || loadedUrls.has(url) || preloadingUrls.has(url)) return;

        preloadingUrls.add(url);
        const pre = new Image();
        pre.decoding = 'async';
        pre.onload = () => {
            preloadingUrls.delete(url);
            rememberLoadedUrl(url);
        };
        pre.onerror = () => {
            preloadingUrls.delete(url);
        };
        pre.src = url;
    }

    function preloadNeighbors() {
        const items = ctx.getItems();
        if (items.length < 2) return;
        const index = ctx.getIndex();
        preloadIndex((index + 1) % items.length);
        if (items.length > 2) {
            preloadIndex((index - 1 + items.length) % items.length);
        }
    }

    function revealHdImage(token: number, hdSrc: string, naturalWidth: number, naturalHeight: number, instant: boolean) {
        const parts = ctx.getParts();
        const index = ctx.getIndex();
        if (token !== hdToken || !parts || !ctx.isOpen()) return;
        hideSpinner();

        // 若高清图真实宽高比与预估偏差超过 2%，平滑校准框体比例
        if (naturalWidth > 0 && naturalHeight > 0) {
            const currentBox = ctx.getCurrentBox();
            const expectedAspect = currentBox.width / Math.max(currentBox.height, 1);
            const actualAspect = naturalWidth / naturalHeight;
            if (Math.abs(actualAspect - expectedAspect) / expectedAspect > 0.02) {
                const source = ctx.getItems()[index];
                if (source) {
                    const refined = targetBoxOf(source, naturalWidth, naturalHeight);
                    ctx.applyBox(refined, !instant);
                }
            }
        }

        parts.img.alt = ctx.getItems()[index]?.alt || '';
        if (parts.img.getAttribute('src') !== hdSrc) {
            parts.img.src = hdSrc;
        }

        if (instant || safePrefersReducedMotion()) {
            parts.img.classList.add('is-instant', 'is-loaded');
            parts.thumb.hidden = true;
            parts.thumb.classList.remove('is-visible', 'is-clear');
            return;
        }

        parts.img.classList.remove('is-instant');
        requestAnimationFrame(() => {
            const current = ctx.getParts();
            if (token !== hdToken || !current || !ctx.isOpen()) return;
            current.img.classList.add('is-loaded');
            thumbHideTimer = window.setTimeout(() => {
                const active = ctx.getParts();
                if (token !== hdToken || !active) return;
                active.thumb.classList.remove('is-visible', 'is-clear');
                active.thumb.hidden = true;
            }, HD_FADE_MS + 20);
        });
    }

    /**
     * 加载当前项：
     * - 若高清图与缩略图相同或已命中缓存：直接解码呈现，不闪磨砂也不闪转圈；
     * - 否则先铺磨砂缩略图占位，160ms 后仍未完成才淡入转圈；
     * - 高清图下载并 decode() 完成后再淡入替换；失败时去掉缩略图模糊做优雅兜底。
     */
    function loadCurrent() {
        const parts = ctx.getParts();
        const items = ctx.getItems();
        const index = ctx.getIndex();
        if (!parts) return;
        const source = items[index];
        if (!source) return;

        const thumbSrc = source.currentSrc || source.src;
        const hdSrc = hdUrlOf(source, ctx.getOptions());
        const token = ++hdToken;

        clearLoadingTimers();
        hideSpinner();
        parts.img.classList.remove('is-loaded', 'is-instant');
        parts.thumb.classList.remove('is-clear');

        if (!hdSrc || hdSrc === thumbSrc) {
            parts.thumb.hidden = true;
            parts.thumb.classList.remove('is-visible');
            revealHdImage(token, thumbSrc, source.naturalWidth, source.naturalHeight, true);
            preloadNeighbors();
            return;
        }

        const pre = new Image();
        pre.decoding = 'async';

        const finishLoad = () => {
            rememberLoadedUrl(hdSrc);
            const finalize = () => {
                if (token !== hdToken || !ctx.getParts() || !ctx.isOpen()) return;
                const wasInstant = parts.thumb.hidden;
                revealHdImage(token, hdSrc, pre.naturalWidth, pre.naturalHeight, wasInstant);
                preloadNeighbors();
            };
            if (typeof pre.decode === 'function') {
                pre.decode().then(finalize, finalize);
            } else {
                finalize();
            }
        };

        const handleError = () => {
            const current = ctx.getParts();
            if (token !== hdToken || !current || !ctx.isOpen()) return;
            hideSpinner();
            // 大图加载失败：把磨砂层清晰化作为可查看兜底，不让用户一直看糊图
            if (thumbSrc) {
                if (current.thumb.getAttribute('src') !== thumbSrc) current.thumb.src = thumbSrc;
                current.thumb.hidden = false;
                current.thumb.classList.add('is-visible', 'is-clear');
            }
        };

        // 已知在缓存里时，直接走无闪烁快路径
        if (loadedUrls.has(hdSrc)) {
            parts.thumb.hidden = true;
            parts.thumb.classList.remove('is-visible');
            pre.onload = finishLoad;
            pre.onerror = handleError;
            pre.src = hdSrc;
            if (pre.complete && pre.naturalWidth > 0) {
                finishLoad();
            }
            return;
        }

        if (thumbSrc) {
            if (parts.thumb.getAttribute('src') !== thumbSrc) parts.thumb.src = thumbSrc;
            parts.thumb.hidden = false;
            parts.thumb.classList.add('is-visible');
        } else {
            parts.thumb.hidden = true;
            parts.thumb.classList.remove('is-visible');
        }

        pre.onload = finishLoad;
        pre.onerror = handleError;
        pre.src = hdSrc;

        // 浏览器磁盘/内存缓存里瞬间就绪时，跳过转圈并直接快切
        if (pre.complete && pre.naturalWidth > 0) {
            parts.thumb.hidden = true;
            parts.thumb.classList.remove('is-visible');
            finishLoad();
            return;
        }

        scheduleSpinner(token);
    }

    return {
        loadCurrent,
        clearLoadingTimers,
        hideSpinner,
        invalidate: () => {
            hdToken += 1;
        },
        resetVisuals: () => {
            const parts = ctx.getParts();
            if (!parts) return;
            parts.img.classList.remove('is-loaded', 'is-instant');
            parts.img.removeAttribute('src');
            parts.thumb.hidden = true;
            parts.thumb.classList.remove('is-visible', 'is-clear');
            parts.thumb.removeAttribute('src');
            parts.meta.hidden = true;
            parts.meta.classList.remove('is-visible');
            parts.meta.replaceChildren();
        }
    };
}
