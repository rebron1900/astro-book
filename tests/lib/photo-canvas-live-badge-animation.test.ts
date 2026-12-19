import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const preparePhotoVideo = vi.hoisted(() => vi.fn());

vi.mock('../../src/lib/client/lightbox/video-source', () => ({
    preparePhotoVideo,
    clearVideoCache: vi.fn()
}));

import { LIVE_PREVIEW_MIN_SCALE, createLiveBadges } from '../../src/lib/client/photo-canvas/live-badges';
import { HOVER_VIDEO_DELAY_MS, createLiveVideo } from '../../src/lib/client/photo-canvas/live-video';
import type { FrameState } from '../../src/lib/vendor/photo-canvas';
import type { PhotoItem, PhotoVideo } from '../../src/lib/photos/types';

const liveVideo: PhotoVideo = { type: 'live-photo', videoUrl: 'https://cdn.test/live/video.mov' };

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

type InstanceInput = { key: string; id: string; x: number; y: number; w: number; h: number };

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
            alpha: 1
        }))
    }) as unknown as FrameState;

let document: Document;
let window: Window & typeof globalThis;
let badgeLayer: HTMLElement;
let videoLayer: HTMLElement;
let photos: Map<string, PhotoItem>;
let badges: ReturnType<typeof createLiveBadges>;
let video: ReturnType<typeof createLiveVideo>;
let play: ReturnType<typeof vi.fn>;

const badgeOf = (photoId: string) =>
    Array.from(badgeLayer.querySelectorAll<HTMLElement>(`[data-live-badge][data-photo-id="${photoId}"]`));

const classesOf = (photoId: string) => badgeOf(photoId).map((el) => el.className);

beforeEach(() => {
    const dom = parseHTML('<!doctype html><html><body></body></html>');
    document = dom.document as unknown as Document;
    window = dom.window as unknown as Window & typeof globalThis;
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.useFakeTimers();

    play = vi.fn(() => Promise.resolve());
    const proto = (window as unknown as { HTMLElement: { prototype: Record<string, unknown> } })
        .HTMLElement.prototype;
    proto.play = play;
    proto.pause = vi.fn();
    proto.load = vi.fn();
    (window as unknown as { matchMedia: (q: string) => { matches: boolean; media: string } }).matchMedia = (
        q: string
    ) => ({ matches: false, media: q });

    badgeLayer = document.createElement('div');
    badgeLayer.className = 'canvas-live-badges';
    videoLayer = document.createElement('div');
    videoLayer.className = 'canvas-live-videos';
    document.body.append(badgeLayer as unknown as Node, videoLayer as unknown as Node);

    photos = new Map([
        ['live', photo('live', liveVideo)],
        ['motion', photo('motion', { type: 'motion-photo', offset: 1000, size: 2000 })]
    ]);

    badges = createLiveBadges({ layer: badgeLayer });
    video = createLiveVideo({
        layer: videoLayer,
        getPhoto: (id) => photos.get(id),
        onPlaybackState: (photoId, state) => badges.setPlaybackState(photoId, state)
    });
    preparePhotoVideo.mockReset();
});

afterEach(() => {
    video.destroy();
    badges.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const setupFrame = (camera = { x: 0, y: 0, scale: 1 }) => {
    const f = frame(
        [
            { key: 'k-live-1', id: 'live', x: 0, y: 0, w: 120, h: 160 },
            { key: 'k-live-2', id: 'live', x: 240, y: 0, w: 120, h: 160 },
            { key: 'k-motion', id: 'motion', x: 480, y: 0, w: 120, h: 160 }
        ],
        camera
    );
    badges.setPhotos([...photos.values()]);
    badges.position(f);
    video.position(f);
    return f;
};

describe('漫游实况角标 hover 预览动画状态', () => {
    it('hover 开始加载→全部同名角标 is-loading；出画播放→is-playing；新出现的副本同步状态', async () => {
        const f = setupFrame();
        let resolvePrepare!: (value: { url: string; direct: boolean }) => void;
        preparePhotoVideo.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolvePrepare = resolve;
                })
        );

        video.hover('live', 'k-live-1');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
        expect(preparePhotoVideo).toHaveBeenCalledTimes(1);
        expect(badgeOf('live').length).toBe(2);
        for (const el of badgeOf('live')) {
            expect(el.classList.contains('is-loading')).toBe(true);
            expect(el.classList.contains('is-playing')).toBe(false);
        }
        // 其它动态照片角标不受影响
        expect(badgeOf('motion')[0].classList.contains('is-loading')).toBe(false);

        resolvePrepare({ url: 'blob:live', direct: false });
        await vi.advanceTimersByTimeAsync(0);
        for (const el of badgeOf('live')) {
            expect(el.classList.contains('is-loading')).toBe(false);
            expect(el.classList.contains('is-playing')).toBe(true);
        }

        // 播放期间新出现同名副本（如排布变化新增实例）也立即带上状态
        const next = frame([
            ...f.instances.map((instance) => ({
                key: instance.key,
                id: instance.id,
                x: instance.x,
                y: instance.y,
                w: instance.w,
                h: instance.h
            })),
            { key: 'k-live-3', id: 'live', x: -240, y: 0, w: 120, h: 160 }
        ]);
        badges.position(next);
        video.position(next);
        expect(badgeOf('live').length).toBe(3);
        for (const el of badgeOf('live')) {
            expect(el.classList.contains('is-playing')).toBe(true);
            expect(el.classList.contains('is-loading')).toBe(false);
        }
    });

    it('加载中离开、prepare 失败后立即清理状态', async () => {
        setupFrame();
        let rejectPrepare!: (error: Error) => void;
        preparePhotoVideo.mockImplementationOnce(
            () =>
                new Promise((_resolve, reject) => {
                    rejectPrepare = reject;
                })
        );

        video.hover('live', 'k-live-1');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
        expect(classesOf('live').every((c) => c.includes('is-loading'))).toBe(true);

        // hover 离开：立即清掉动画态
        video.hover(null, null);
        expect(classesOf('live').every((c) => !c.includes('is-loading') && !c.includes('is-playing'))).toBe(true);

        // 再次 hover 后 prepare 失败：同样清理，不残留动画
        preparePhotoVideo.mockImplementationOnce(
            () =>
                new Promise((_resolve, reject) => {
                    rejectPrepare = reject;
                })
        );
        video.hover('live', 'k-live-1');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
        expect(classesOf('live').every((c) => c.includes('is-loading'))).toBe(true);
        rejectPrepare(new Error('range_invalid'));
        await vi.advanceTimersByTimeAsync(0);
        expect(video.activePhotoId()).toBeNull();
        expect(classesOf('live').every((c) => !c.includes('is-loading') && !c.includes('is-playing'))).toBe(true);
    });

    it('播放中 pause、缩放到阈值以下与 destroy 都清理角标状态', async () => {
        setupFrame();
        preparePhotoVideo.mockResolvedValue({ url: 'blob:live', direct: false });

        video.hover('live', 'k-live-1');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
        expect(classesOf('live').every((c) => c.includes('is-playing'))).toBe(true);

        // pause（进入灯箱 / 画布隐藏 / 降级）
        video.pause();
        expect(classesOf('live').every((c) => !c.includes('is-loading') && !c.includes('is-playing'))).toBe(true);

        // 重新播放后缩放到 LIVE_PREVIEW_MIN_SCALE 以下
        video.hover('live', 'k-live-1');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
        expect(classesOf('live').every((c) => c.includes('is-playing'))).toBe(true);
        badges.position(
            frame(
                [
                    { key: 'k-live-1', id: 'live', x: 0, y: 0, w: 120, h: 160 },
                    { key: 'k-live-2', id: 'live', x: 240, y: 0, w: 120, h: 160 },
                    { key: 'k-motion', id: 'motion', x: 480, y: 0, w: 120, h: 160 }
                ],
                { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE - 0.05 }
            )
        );
        // 低于阈值时角标本身已被隐藏清除；放大回正常比例重新出现时不应带旧状态
        video.position(
            frame(
                [
                    { key: 'k-live-1', id: 'live', x: 0, y: 0, w: 120, h: 160 },
                    { key: 'k-live-2', id: 'live', x: 240, y: 0, w: 120, h: 160 },
                    { key: 'k-motion', id: 'motion', x: 480, y: 0, w: 120, h: 160 }
                ],
                { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE - 0.05 }
            )
        );
        expect(video.activePhotoId()).toBeNull();
        setupFrame();
        expect(badgeOf('live').length).toBe(2);
        expect(classesOf('live').every((c) => !c.includes('is-loading') && !c.includes('is-playing'))).toBe(true);

        // 播放中 destroy 清理
        video.hover('live', 'k-live-1');
        await vi.advanceTimersByTimeAsync(HOVER_VIDEO_DELAY_MS);
        expect(classesOf('live').every((c) => c.includes('is-playing'))).toBe(true);
        const nodes = badgeOf('live');
        video.destroy();
        expect(
            nodes.every((el) => !el.classList.contains('is-playing') && !el.classList.contains('is-loading'))
        ).toBe(true);
        badges.destroy();
        expect(badgeOf('live').length).toBe(0);
    });
});
