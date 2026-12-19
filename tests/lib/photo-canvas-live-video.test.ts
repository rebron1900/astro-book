import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preparePhotoVideo = vi.hoisted(() => vi.fn());

vi.mock('../../src/lib/client/lightbox/video-source', () => ({
    preparePhotoVideo,
    clearVideoCache: vi.fn()
}));

import { LIVE_PREVIEW_MIN_SCALE } from '../../src/lib/client/photo-canvas/live-badges';
import {
    HOVER_VIDEO_DELAY_MS,
    createLiveVideo,
    videoCanAutoPlay,
    type LiveVideoController
} from '../../src/lib/client/photo-canvas/live-video';
import type { FrameState } from '../../src/lib/vendor/photo-canvas';
import type { PhotoItem, PhotoVideo } from '../../src/lib/photos/types';

const liveVideo: PhotoVideo = { type: 'live-photo', videoUrl: 'https://cdn.test/a/video.mov' };
const motionVideo: PhotoVideo = { type: 'motion-photo', offset: 1000, size: 2000 };

const photo = (id: string, video?: PhotoVideo): PhotoItem =>
    ({
        id,
        albumIds: [],
        albumSlugs: [],
        width: 1200,
        height: 1600,
        originalUrl: `https://cdn.test/${id}/orig.jpg`,
        thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
        ...(video ? { video } : {})
    }) as PhotoItem;

type InstanceInput = {
    key: string;
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    alpha?: number;
};

const frame = (
    instances: InstanceInput[],
    camera = { x: 0, y: 0, scale: 1 },
    viewport = { width: 1000, height: 800 }
): FrameState =>
    ({
        camera,
        viewport,
        instances: instances.map((instance, index) => ({
            key: instance.key,
            id: instance.id,
            photoIndex: index,
            x: instance.x,
            y: instance.y,
            w: instance.w,
            h: instance.h,
            alpha: instance.alpha ?? 1
        }))
    }) as unknown as FrameState;

let dom: ReturnType<typeof parseHTML>;
let document: Document;
let window: Window & typeof globalThis;
let layer: HTMLElement;
let photos: Map<string, PhotoItem>;
let controller: LiveVideoController;
let play: ReturnType<typeof vi.fn>;
let pause: ReturnType<typeof vi.fn>;
let load: ReturnType<typeof vi.fn>;
let matchMediaImpl: (query: string) => boolean;

const videos = () => Array.from(document.querySelectorAll('video'));

const setup = () => {
    dom = parseHTML('<!doctype html><html><body></body></html>');
    document = dom.document as unknown as Document;
    window = dom.window as unknown as Window & typeof globalThis;
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);

    play = vi.fn(() => Promise.resolve());
    pause = vi.fn();
    load = vi.fn();
    // linkedom 没有独立的 HTMLVideoElement 行为，媒体方法挂在 HTMLElement 原型上
    const proto = (window as unknown as { HTMLElement: { prototype: Record<string, unknown> } })
        .HTMLElement.prototype;
    proto.play = play;
    proto.pause = pause;
    proto.load = load;

    matchMediaImpl = (query: string) => (query.includes('hover') ? true : false);
    (window as unknown as { matchMedia: (query: string) => { matches: boolean; media: string } }).matchMedia = (
        query: string
    ) => ({ matches: matchMediaImpl(query), media: query });

    layer = document.createElement('div');
    layer.className = 'canvas-live-videos';
    document.body.appendChild(layer as unknown as Node);

    photos = new Map([
        ['live', photo('live', liveVideo)],
        ['motion', photo('motion', motionVideo)],
        ['plain', photo('plain')]
    ]);

    preparePhotoVideo.mockReset();
    preparePhotoVideo.mockImplementation(async (item: PhotoItem) =>
        item.video?.type === 'motion-photo'
            ? { url: `blob:motion:${item.id}`, direct: false }
            : { url: `https://cdn.test/${item.id}/video.mov`, direct: true }
    );

    controller = createLiveVideo({
        layer,
        getPhoto: (id) => photos.get(id)
    });
};

beforeEach(() => {
    vi.useFakeTimers();
    setup();
});

afterEach(() => {
    controller.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const hoverAndPlay = async (photoId: string, key: string) => {
    controller.hover(photoId, key);
    await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
};

describe('漫游画布 hover 延迟自动播放：时机与属性', () => {
    it('hover 延迟满之前不准备不联网；提前移走不发起任何请求', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));

        controller.hover('live', 'k-live');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS - 1);
        expect(preparePhotoVideo).not.toHaveBeenCalled();
        expect(videos().length).toBe(0);

        // 提前移走：定时器取消，之后也不该准备
        controller.hover('plain', 'k-plain');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS * 2);
        expect(preparePhotoVideo).not.toHaveBeenCalled();
        expect(videos().length).toBe(0);
        expect(controller.activePhotoId()).toBeNull();

        // 移到空白处同样保持安静
        controller.hover('live', 'k-live');
        controller.hover(null, null);
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS * 2);
        expect(preparePhotoVideo).not.toHaveBeenCalled();
    });

    it('停留满延迟后才准备并播放，视频静音/不循环/内联/无控件且不拦截点击', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));
        controller.hover('live', 'k-live');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS - 1);
        expect(preparePhotoVideo).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(preparePhotoVideo).toHaveBeenCalledWith(photos.get('live'));

        const list = videos();
        expect(list.length).toBe(1);
        const video = list[0];
        expect(controller.activePhotoId()).toBe('live');
        expect(video.muted).toBe(true);
        expect(video.hasAttribute('muted')).toBe(true);
        expect(video.loop).toBe(false);
        expect(video.hasAttribute('loop')).toBe(false);
        expect(video.playsInline).toBe(true);
        expect(video.hasAttribute('playsinline')).toBe(true);
        expect(video.controls).toBe(false);
        expect(video.getAttribute('preload')).toBe('none');
        expect(video.style.pointerEvents).toBe('none');
        expect(video.dataset.photoId).toBe('live');
        expect(video.getAttribute('src')).toBe('https://cdn.test/live/video.mov');
        expect(video.hidden).toBe(false);
        // 相机 (0,0)、视口 1000x800、scale=1：屏幕左上角 (100+500, 200+400)
        expect(video.style.transform).toBe('translate3d(600px, 600px, 0)');
        expect(video.style.width).toBe('120px');
        expect(video.style.height).toBe('160px');
        expect(play).toHaveBeenCalledTimes(1);
    });

    it('Live Photo 与 Motion Photo 都走同一控制器，普通照片不触发', async () => {
        controller.position(
            frame([
                { key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 },
                { key: 'k-motion', id: 'motion', x: 200, y: 0, w: 100, h: 100 },
                { key: 'k-plain', id: 'plain', x: 400, y: 0, w: 100, h: 100 }
            ])
        );

        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenLastCalledWith(photos.get('live'));
        expect(videos()[0].getAttribute('src')).toBe('https://cdn.test/live/video.mov');

        await hoverAndPlay('motion', 'k-motion');
        expect(preparePhotoVideo).toHaveBeenLastCalledWith(photos.get('motion'));
        expect(videos()[0].getAttribute('src')).toBe('blob:motion:motion');
        expect(controller.activePhotoId()).toBe('motion');

        const callsBefore = preparePhotoVideo.mock.calls.length;
        controller.hover('plain', 'k-plain');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS * 2);
        expect(preparePhotoVideo.mock.calls.length).toBe(callsBefore);
        expect(controller.activePhotoId()).toBeNull();
    });
});

describe('漫游画布 hover 延迟自动播放：单实例与清理', () => {
    it('全局复用一个 video，切换照片时先暂停释放旧视频，同时最多一个在播', async () => {
        controller.position(
            frame([
                { key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 },
                { key: 'k-motion', id: 'motion', x: 200, y: 0, w: 100, h: 100 }
            ])
        );

        await hoverAndPlay('live', 'k-live');
        expect(videos().length).toBe(1);
        const first = videos()[0];
        expect(play).toHaveBeenCalledTimes(1);

        await hoverAndPlay('motion', 'k-motion');
        expect(videos().length).toBe(1);
        expect(videos()[0]).toBe(first);
        expect(pause).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledTimes(1);
        expect(first.dataset.photoId).toBe('motion');
        expect(first.getAttribute('src')).toBe('blob:motion:motion');
        expect(controller.activePhotoId()).toBe('motion');
    });

    it('离开缩略图、暂停、清单替换、实例消失与销毁时都释放视频', async () => {
        const single = () => frame([{ key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 }]);

        // 离开缩略图
        controller.position(single());
        await hoverAndPlay('live', 'k-live');
        controller.hover(null, null);
        expect(pause).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledTimes(1);
        expect(videos()[0].hidden).toBe(true);
        expect(videos()[0].hasAttribute('src')).toBe(false);
        expect(controller.activePhotoId()).toBeNull();

        // pause（进入灯箱 / 画布隐藏 / 降级）
        await hoverAndPlay('live', 'k-live');
        controller.pause();
        expect(pause).toHaveBeenCalledTimes(2);
        expect(load).toHaveBeenCalledTimes(2);
        expect(controller.activePhotoId()).toBeNull();

        // 清单替换
        await hoverAndPlay('live', 'k-live');
        controller.setPhotos();
        expect(pause).toHaveBeenCalledTimes(3);
        expect(controller.activePhotoId()).toBeNull();

        // 实例从帧里消失（视图切换 / 移出）
        await hoverAndPlay('live', 'k-live');
        controller.position(frame([]));
        expect(pause).toHaveBeenCalledTimes(4);
        expect(controller.activePhotoId()).toBeNull();

        // 销毁
        controller.position(single());
        await hoverAndPlay('live', 'k-live');
        expect(videos().length).toBe(1);
        controller.destroy();
        expect(pause).toHaveBeenCalledTimes(5);
        expect(videos().length).toBe(0);

        // 销毁后的 hover 不再触发展示
        controller.hover('live', 'k-live');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS * 2);
        expect(videos().length).toBe(0);
    });

    it('缩放比例低于阈值时不触发 hover 播放，播放中缩放到阈值以下会暂停释放', async () => {
        const instance = { key: 'k-live', id: 'live', x: 0, y: 0, w: 300, h: 400 };
        const small = frame([instance], { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE - 0.05 });
        const normal = frame([instance], { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE });

        controller.position(small);
        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).not.toHaveBeenCalled();
        expect(videos().length).toBe(0);
        expect(controller.activePhotoId()).toBeNull();

        // 放大到阈值后可以正常播放
        controller.position(normal);
        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(controller.activePhotoId()).toBe('live');

        // 缩放到阈值以下：立即释放视频
        controller.position(small);
        expect(pause).toHaveBeenCalled();
        expect(videos()[0].hidden).toBe(true);
        expect(controller.activePhotoId()).toBeNull();
    });

    it('播放期间相机平移与缩放时跟随同一套投影矩形', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));
        await hoverAndPlay('live', 'k-live');
        const video = videos()[0];

        controller.position(
            frame([{ key: 'k-live', id: 'live', x: 100, y: 200, w: 120, h: 160 }], { x: 50, y: 100, scale: 2 })
        );
        // offsetX = 500 - 50*2 = 400, offsetY = 400 - 100*2 = 200
        expect(video.style.transform).toBe('translate3d(600px, 600px, 0)');
        expect(video.style.width).toBe('240px');
        expect(video.style.height).toBe('320px');
    });
});

describe('漫游画布 hover 延迟自动播放：失败回退与设备能力', () => {
    it('prepare 失败时静默回退封面且不反复重试', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 }]));
        preparePhotoVideo.mockRejectedValueOnce(new Error('range_invalid'));

        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(controller.activePhotoId()).toBeNull();
        expect(videos().length).toBe(0);

        controller.hover(null, null);
        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(videos().length).toBe(0);
    });

    it('播放/解码失败时暂停释放并记住失败，之后不再重试', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 }]));
        play.mockRejectedValueOnce(new Error('NotSupportedError'));

        await hoverAndPlay('live', 'k-live');
        expect(controller.activePhotoId()).toBeNull();
        expect(videos()[0].hidden).toBe(true);
        expect(pause).toHaveBeenCalled();
        expect(load).toHaveBeenCalled();

        controller.hover(null, null);
        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(controller.activePhotoId()).toBeNull();

        // video error 事件同样静默清理（使用另一张照片验证）
        photos.set('live2', photo('live2', liveVideo));
        controller.position(
            frame([
                { key: 'k-live2', id: 'live2', x: 0, y: 0, w: 100, h: 100 }
            ])
        );
        await hoverAndPlay('live2', 'k-live2');
        expect(controller.activePhotoId()).toBe('live2');
        videos()[0].dispatchEvent(new (window as unknown as { Event: typeof Event }).Event('error'));
        expect(controller.activePhotoId()).toBeNull();
        expect(videos()[0].hidden).toBe(true);
        expect(videos()[0].hasAttribute('src')).toBe(false);
    });

    it('播放结束后释放视频并回退封面，不循环重播', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 }]));
        await hoverAndPlay('live', 'k-live');
        const video = videos()[0];
        expect(controller.activePhotoId()).toBe('live');

        video.dispatchEvent(new (window as unknown as { Event: typeof Event }).Event('ended'));
        expect(controller.activePhotoId()).toBeNull();
        expect(video.hidden).toBe(true);
        expect(video.hasAttribute('src')).toBe(false);
        // 指针仍停在原照片上：不会再次自动播放
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS * 2);
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledTimes(1);
    });

    it('hover 媒体查询不拦截鼠标悬停，只有 prefers-reduced-motion 才禁用自动播放', async () => {
        controller.position(frame([{ key: 'k-live', id: 'live', x: 0, y: 0, w: 100, h: 100 }]));

        // 带触摸屏的笔记本 / 部分浏览器会把主指针报成 hover:none、pointer:coarse；
        // 输入层只在 pointerType === 'mouse' 时才回调 hover，因此这里仍应允许播放。
        matchMediaImpl = (query) => (query.includes('hover') ? false : false);
        expect(videoCanAutoPlay()).toBe(true);
        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(controller.activePhotoId()).toBe('live');

        controller.hover(null, null);
        matchMediaImpl = (query) => (query.includes('prefers-reduced-motion') ? true : true);
        expect(videoCanAutoPlay()).toBe(false);
        await hoverAndPlay('live', 'k-live');
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(controller.activePhotoId()).toBeNull();
    });
});
