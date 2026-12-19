import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createTippyMock = vi.hoisted(() => vi.fn(() => []));

const preparePhotoVideoMock = vi.hoisted(() => vi.fn());

type ProgressHandler = (visible: boolean, percent?: number | null, loaded?: number, total?: number) => void;

const loaderCapture = vi.hoisted(() => ({
    options: null as null | { setProgress: ProgressHandler }
}));

vi.mock('../../src/lib/client/tippy', () => ({
    createTippy: createTippyMock
}));

vi.mock('../../src/lib/client/photo-ratings', () => ({
    loadAllRatings: async () => ({}),
    getCachedRating: () => null,
    getCachedMyScore: () => null,
    submitPhotoRating: async () => ({}),
    RATING_CHANGE_EVENT: 'photo-rating-change'
}));

vi.mock('../../src/lib/client/lightbox/image-loader', () => ({
    createImageLoader: (options: { setProgress: ProgressHandler }) => {
        loaderCapture.options = options;
        return {
            load: () => {},
            kick: () => {},
            cancel: () => {},
            state: () => ({ phase: 'idle' })
        };
    }
}));

vi.mock('../../src/lib/client/lightbox/video-source', () => ({
    preparePhotoVideo: preparePhotoVideoMock,
    clearVideoCache: vi.fn()
}));

import { closePhotoLightbox, openPhotoLightbox, resetPhotoLightbox } from '../../src/lib/client/photo-lightbox';
import type { PhotoItem } from '../../src/lib/photos/types';

type Dom = ReturnType<typeof parseHTML>;

type Deferred<T> = {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (err: unknown) => void;
};

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

let dom: Dom;
let reducedMotion = false;
let play: ReturnType<typeof vi.fn>;
let pause: ReturnType<typeof vi.fn>;

const photo = (id: string, video?: PhotoItem['video']): PhotoItem =>
    ({
        id,
        albumIds: [],
        albumSlugs: [],
        width: 1200,
        height: 1600,
        title: '测试照片',
        originalUrl: `https://cdn.test/${id}/orig.jpg`,
        thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
        ...(video ? { video } : {})
    }) as PhotoItem;

const livePhoto = (id: string) =>
    photo(id, { type: 'live-photo', videoUrl: `https://cdn.test/${id}/video.mov` });

const flush = async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

const setup = () => {
    dom = parseHTML('<!doctype html><html><body></body></html>');
    const { document, window } = dom;
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    vi.stubGlobal('Image', (window as unknown as { Image: unknown }).Image);
    vi.stubGlobal('CustomEvent', (window as unknown as { CustomEvent: unknown }).CustomEvent);
    vi.stubGlobal('Event', (window as unknown as { Event: unknown }).Event);
    vi.stubGlobal('navigator', { clipboard: undefined });
    (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => {};

    play = vi.fn(() => Promise.resolve());
    pause = vi.fn();
    const mediaProto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
    mediaProto.play = play;
    mediaProto.pause = pause;
    mediaProto.load = vi.fn();
    for (const proto of [mediaProto]) {
        Object.defineProperty(proto, 'videoWidth', { configurable: true, get: () => 1200 });
        Object.defineProperty(proto, 'videoHeight', { configurable: true, get: () => 1600 });
    }
    (window as unknown as { matchMedia: (query: string) => Record<string, unknown> }).matchMedia = (query: string) => ({
        matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {}
    });
};

beforeEach(() => {
    reducedMotion = false;
    loaderCapture.options = null;
    createTippyMock.mockClear();
    preparePhotoVideoMock.mockReset();
    setup();
});

afterEach(() => {
    resetPhotoLightbox();
    vi.unstubAllGlobals();
});

const progressEls = () => ({
    card: document.querySelector('.plb-progress') as HTMLElement,
    title: document.querySelector('.plb-progress-title') as HTMLElement,
    pct: document.querySelector('.plb-progress-pct') as HTMLElement,
    bytes: document.querySelector('.plb-progress-bytes') as HTMLElement
});

const currentVideo = () => document.querySelector('.plb-slide.is-current video') as HTMLVideoElement | null;

const liveBadge = () => document.querySelector('.plb-live-btn') as HTMLButtonElement;

describe('灯箱动态照片：视频加载进度', () => {
    it('视频加载时复用进度卡显示百分比与字节，完成后清理并自动播放一次', async () => {
        const gate = deferred<{ url: string; direct: boolean }>();
        let onProgress: ((loaded: number, total: number | null) => void) | undefined;
        preparePhotoVideoMock.mockImplementation(
            (_photo: PhotoItem, options?: { onProgress?: (loaded: number, total: number | null) => void }) => {
                onProgress = options?.onProgress;
                return gate.promise;
            }
        );

        openPhotoLightbox([livePhoto('live-progress')], 0);
        await flush();

        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
        expect(liveBadge().classList.contains('is-loading')).toBe(true);
        let { card, title, pct, bytes } = progressEls();
        expect(card.hidden).toBe(false);
        expect(title.textContent).toBe('加载中');
        // 尚无字节信息：只显示不确定态
        expect(pct.hidden).toBe(true);
        expect(bytes.hidden).toBe(true);

        onProgress?.(512 * 1024, 1024 * 1024);
        ({ card, title, pct, bytes } = progressEls());
        expect(card.hidden).toBe(false);
        expect(pct.hidden).toBe(false);
        expect(pct.textContent).toBe('50%');
        expect(bytes.hidden).toBe(false);
        expect(bytes.textContent).toBe('0.5MB / 1.0MB');

        onProgress?.(1024 * 1024, 1024 * 1024);
        expect(progressEls().pct.textContent).toBe('100%');

        gate.resolve({ url: 'blob:live-progress', direct: false });
        await flush();

        // 播放入口就绪后进度卡清理
        expect(progressEls().card.hidden).toBe(true);
        expect(play).toHaveBeenCalledTimes(1);
        expect(liveBadge().classList.contains('is-playing')).toBe(true);
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
    });

    it('加载中重复点击不会重复发起请求，加载完成后照常播放一次', async () => {
        const gate = deferred<{ url: string; direct: boolean }>();
        preparePhotoVideoMock.mockReturnValueOnce(gate.promise);

        openPhotoLightbox([livePhoto('live-dup')], 0);
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
        expect(liveBadge().classList.contains('is-loading')).toBe(true);

        liveBadge().click();
        liveBadge().click();
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
        expect(liveBadge().classList.contains('is-loading')).toBe(true);

        gate.resolve({ url: 'blob:live-dup', direct: false });
        await flush();
        expect(play).toHaveBeenCalledTimes(1);
        expect(liveBadge().classList.contains('is-playing')).toBe(true);
    });

    it('视频失败时静默降级并清理视频进度，若原图仍在加载则恢复原图进度', async () => {
        const gate = deferred<{ url: string; direct: boolean }>();
        let onProgress: ((loaded: number, total: number | null) => void) | undefined;
        preparePhotoVideoMock.mockImplementation(
            (_photo: PhotoItem, options?: { onProgress?: (loaded: number, total: number | null) => void }) => {
                onProgress = options?.onProgress;
                return gate.promise;
            }
        );

        openPhotoLightbox([livePhoto('live-fail')], 0);
        await flush();

        // 原图加载进度进入（视频加载中时由视频进度优先显示）
        loaderCapture.options?.setProgress(true, 20, 20 * 1024 * 1024 / 100, 1024 * 1024);
        expect(progressEls().pct.hidden).toBe(true);
        // 视频进度优先
        onProgress?.(512 * 1024, 1024 * 1024);
        expect(progressEls().pct.textContent).toBe('50%');

        gate.reject(new Error('decode_failed'));
        await flush();

        // 视频进度清掉，回到原图进度；失败不抛错，入口隐藏
        const { card, pct } = progressEls();
        expect(card.hidden).toBe(false);
        expect(pct.textContent).toBe('20%');
        expect(liveBadge().hidden).toBe(true);
        expect(play).not.toHaveBeenCalled();
    });
});

describe('灯箱动态照片：进入自动播放一次', () => {
    it('打开动态照片时自动播放一次，ended 后不循环重启', async () => {
        preparePhotoVideoMock.mockResolvedValue({ url: 'blob:auto-open', direct: false });

        openPhotoLightbox([livePhoto('live-auto')], 0);
        await flush();

        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledTimes(1);
        const video = currentVideo();
        expect(video).toBeTruthy();

        video!.dispatchEvent(new (dom.window as unknown as { Event: typeof Event }).Event('ended'));
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledTimes(1);
    });

    it('切到下一张动态照片会再次自动播放一次', async () => {
        preparePhotoVideoMock.mockImplementation(async (item: PhotoItem) => ({
            url: `blob:${item.id}`,
            direct: false
        }));

        openPhotoLightbox([livePhoto('live-a'), livePhoto('live-b')], 0);
        await flush();
        expect(play).toHaveBeenCalledTimes(1);

        (document.querySelector('.plb-nav.is-next') as HTMLButtonElement).click();
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(2);
        expect(play).toHaveBeenCalledTimes(2);
    });

    it('切走或关闭会取消迟到的自动播放，不播上一张视频', async () => {
        const gateA = deferred<{ url: string; direct: boolean }>();
        const gateB = deferred<{ url: string; direct: boolean }>();
        const gates = [gateA, gateB];
        preparePhotoVideoMock.mockImplementation((item: PhotoItem) =>
            item.id === 'live-a' ? gateA.promise : gateB.promise
        );

        openPhotoLightbox([livePhoto('live-a'), livePhoto('live-b')], 0);
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);

        // 切到下一张前 A 还没准备好
        (document.querySelector('.plb-nav.is-next') as HTMLButtonElement).click();
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(2);

        gateA.resolve({ url: 'blob:stale-a', direct: false });
        await flush();
        expect(play).not.toHaveBeenCalled();

        // 关闭灯箱后 B 的迟到结果也不能播放
        closePhotoLightbox();
        await flush();
        gateB.resolve({ url: 'blob:stale-b', direct: false });
        await flush();
        expect(play).not.toHaveBeenCalled();
        expect(progressEls().card.hidden).toBe(true);
        expect(gates.length).toBe(2);
    });

    it('prefers-reduced-motion 时不自动播放，但仍可手动点击播放并显示进度', async () => {
        reducedMotion = true;
        const gate = deferred<{ url: string; direct: boolean }>();
        preparePhotoVideoMock.mockReturnValueOnce(gate.promise);

        openPhotoLightbox([livePhoto('live-reduce')], 0);
        await flush();

        expect(preparePhotoVideoMock).not.toHaveBeenCalled();
        expect(play).not.toHaveBeenCalled();
        expect(liveBadge().hidden).toBe(false);

        // 手动点击仍可播放，并同样走进度卡
        liveBadge().click();
        await flush();
        expect(preparePhotoVideoMock).toHaveBeenCalledTimes(1);
        expect(progressEls().card.hidden).toBe(false);

        gate.resolve({ url: 'blob:manual', direct: false });
        await flush();
        expect(play).toHaveBeenCalledTimes(1);
        expect(progressEls().card.hidden).toBe(true);
    });
});
