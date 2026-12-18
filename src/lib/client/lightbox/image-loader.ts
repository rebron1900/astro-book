/**
 * 灯箱原图加载：先显示缩略图，再流式下载原图并按字节显示进度；
 * 流式读取受限（CORS / 无 body）时无缝退回 Image 预加载。
 *
 * 加载阶段收敛为判别联合 `LoadState`，取消时一次 token 失效 + abort，
 * 迟到的回调不会覆盖新照片。
 */
import type { PhotoItem } from '../../photos/types';
import { convertHeicBlob, isHeicUrl } from '../heic';
import { canApplyLoadedImage } from './swap';

export type LoadState =
    | { phase: 'idle' }
    | { phase: 'streaming'; token: number }
    | { phase: 'preload'; token: number };

export interface ImageLoaderOptions {
    isOpen: () => boolean;
    /** 当前层（双缓冲里正在显示的那一层）的 img。 */
    currentImg: () => HTMLImageElement | null;
    setProgress: (visible: boolean, percent?: number | null, loaded?: number, total?: number) => void;
    /** 原图 blob 地址入缓存（最多 8 条，LRU）。 */
    cache: (id: string, url: string) => void;
}

export interface ImageLoaderController {
    /** 排入原图下载（120ms 防抖，快速连翻不为每张都发请求）。 */
    load: (photo: PhotoItem) => void;
    /** 用户放大时立即开始已排队但未发出的下载。 */
    kick: () => void;
    cancel: () => void;
    state: () => LoadState;
}

export function createImageLoader(options: ImageLoaderOptions): ImageLoaderController {
    let state: LoadState = { phase: 'idle' };
    let token = 0;
    let abort: AbortController | null = null;
    let timer = 0;
    let pending: { photo: PhotoItem; token: number } | null = null;

    const cancel = () => {
        token += 1;
        window.clearTimeout(timer);
        timer = 0;
        pending = null;
        abort?.abort();
        abort = null;
        state = { phase: 'idle' };
    };

    const valid = (current: number) => current === token && options.isOpen();

    let photoId = '';
    // 本次加载绑定的目标层图片：切图后层被复用，旧请求的回调不得往新层写图。
    let activeTarget: HTMLImageElement | null = null;
    const swap = async (current: number, src: string) => {
        if (!valid(current)) return;
        const target = options.currentImg();
        if (
            !canApplyLoadedImage({
                token: current,
                activeToken: token,
                target: activeTarget,
                currentImg: target,
                isOpen: options.isOpen()
            })
        ) {
            return;
        }
        const resolved = activeTarget;
        if (!resolved) return;
        options.cache(photoId, src);
        resolved.classList.remove('is-ready');
        resolved.hidden = false;
        resolved.src = src;
        try {
            await resolved.decode?.();
        } catch {
            // 解码失败仍显示已加载图片
        }
        if (!valid(current) || resolved !== options.currentImg()) return;
        resolved.classList.add('is-ready');
        options.setProgress(false);
    };

    const start = (photo: PhotoItem, current: number) => {
        photoId = photo.id;
        activeTarget = options.currentImg();
        const ac = new AbortController();
        abort = ac;
        state = { phase: 'streaming', token: current };
        options.setProgress(true, 0);

        // HEIC 原图：浏览器不能直接显示，先按需转成 JPEG（结果进原图 LRU 缓存）
        if (isHeicUrl(photo.originalUrl)) {
            state = { phase: 'preload', token: current };
            options.setProgress(true, null);
            fetch(photo.originalUrl, { signal: ac.signal, mode: 'cors' })
                .then(async (res) => {
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    return await res.blob();
                })
                .then((blob) => convertHeicBlob(blob))
                .then(async (jpeg) => {
                    if (!valid(current)) return;
                    const objectUrl = URL.createObjectURL(jpeg);
                    const pre = new Image();
                    pre.decoding = 'async';
                    pre.src = objectUrl;
                    try {
                        await pre.decode();
                    } catch {
                        // 解码失败仍尝试切换
                    }
                    if (!valid(current)) {
                        URL.revokeObjectURL(objectUrl);
                        return;
                    }
                    await swap(current, objectUrl);
                })
                .catch((err) => {
                    if (ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
                    if (!valid(current)) return;
                    // 转换失败时退回直连原图（Safari 原生可解 HEIC 时可用），仍失败就保留缩略图
                    const pre = new Image();
                    pre.decoding = 'async';
                    pre.onload = () => void swap(current, photo.originalUrl);
                    pre.onerror = () => {
                        if (!valid(current)) return;
                        options.setProgress(false);
                    };
                    pre.src = photo.originalUrl;
                });
            return;
        }

        fetch(photo.originalUrl, { signal: ac.signal, mode: 'cors' })
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const total = Number(res.headers.get('content-length') || 0);
                if (!res.body) return res.blob();
                const reader = res.body.getReader();
                const chunks: BlobPart[] = [];
                let loaded = 0;
                if (total <= 0) options.setProgress(true, null);
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (!valid(current)) {
                        reader.cancel().catch(() => {});
                        return null;
                    }
                    chunks.push(value);
                    loaded += value.byteLength;
                    if (total > 0) options.setProgress(true, (loaded / total) * 100, loaded, total);
                }
                return new Blob(chunks, { type: res.headers.get('content-type') || 'image/jpeg' });
            })
            .then(async (blob) => {
                if (!blob || !valid(current)) return;
                const objectUrl = URL.createObjectURL(blob);
                const pre = new Image();
                pre.decoding = 'async';
                pre.src = objectUrl;
                try {
                    await pre.decode();
                } catch {
                    // 解码失败仍尝试直接切换
                }
                if (!valid(current)) {
                    URL.revokeObjectURL(objectUrl);
                    return;
                }
                await swap(current, objectUrl);
            })
            .catch((err) => {
                if (ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
                // CORS 或流读取受限时无缝退回 Image 预加载
                if (!valid(current)) return;
                state = { phase: 'preload', token: current };
                options.setProgress(true, null);
                const pre = new Image();
                pre.decoding = 'async';
                pre.onload = () => void swap(current, photo.originalUrl);
                pre.onerror = () => {
                    if (!valid(current)) return;
                    const target = options.currentImg();
                    if (!target || target !== activeTarget) return;
                    options.setProgress(false);
                };
                pre.src = photo.originalUrl;
            });
    };

    return {
        load: (photo) => {
            cancel();
            if (!photo.originalUrl || !options.isOpen()) return;
            const current = token;
            pending = { photo, token: current };
            // 120ms 防抖，快速连翻时不会为每张都发起原图请求
            timer = window.setTimeout(() => {
                timer = 0;
                pending = null;
                start(photo, current);
            }, 120);
        },
        kick: () => {
            if (!pending) return;
            const next = pending;
            pending = null;
            window.clearTimeout(timer);
            timer = 0;
            start(next.photo, next.token);
        },
        cancel,
        state: () => state
    };
}
