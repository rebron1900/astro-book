import { describe, expect, it } from 'vitest';

import { CanvasCore } from '../../src/lib/vendor/photo-canvas/core';
import { FILM_START_SCALE, filmProgress } from '../../src/lib/vendor/photo-canvas/layouts/film';
import {
    WALL_MAX_SCALE,
    WALL_MIN_SCALE,
    newestPhotoIndex,
    sceneLimits,
    wallScaleLimits
} from '../../src/lib/vendor/photo-canvas/scene';
import type { CanvasPhoto } from '../../src/lib/vendor/photo-canvas/types';

const photo = (id: string, dateTaken = '2026-12-01T00:00:00.000Z', aspectRatio = 1.5): CanvasPhoto => ({
    id,
    aspectRatio,
    thumbnailUrl: `https://example.com/${id}.webp`,
    thumbHash: null,
    dateTaken,
    camera: null,
    tags: [],
    place: null,
    album: null
});

const VIEWPORT = { width: 1200, height: 800 };
const CENTER = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };

const createWallCore = (dpr = 1) => {
    const core = new CanvasCore({ viewport: VIEWPORT, dpr, reducedMotion: true });
    core.setPhotos([photo('a'), photo('b'), photo('c')]);
    return core;
};

describe('照片墙（wall）缩放区间', () => {
    it('下限 0.4 高于胶片折叠阈值 0.2，不进入胶片段', () => {
        expect(WALL_MIN_SCALE).toBe(0.4);
        expect(WALL_MIN_SCALE).toBeGreaterThan(FILM_START_SCALE);
        expect(filmProgress(WALL_MIN_SCALE)).toBe(0);
    });

    it('上限有保护：1x DPR 夹在 2x，2x DPR 仍不超过 2x 且保留清晰度余量', () => {
        expect(wallScaleLimits(1)).toEqual({ min: 0.4, max: 2 });
        expect(WALL_MAX_SCALE).toBe(2);

        const retina = wallScaleLimits(2);
        expect(retina.min).toBe(0.4);
        expect(retina.max).toBeLessThanOrEqual(WALL_MAX_SCALE);
        expect(retina.max).toBeGreaterThan(1.7);
        expect(retina.max).toBeGreaterThan(retina.min);
    });

    it('sceneLimits 对照片墙（grouped=null）返回同一套区间', () => {
        expect(sceneLimits(null, VIEWPORT, 1)).toEqual(wallScaleLimits(1));
        expect(sceneLimits(null, VIEWPORT, 2)).toEqual(wallScaleLimits(2));
    });

    it('初始相机比例保持 100%（scale = 1）', () => {
        const core = createWallCore();
        const frame = core.frame();
        expect(frame.arrangement).toBe('wall');
        expect(frame.camera.scale).toBe(1);
        expect(frame.limits).toEqual({ min: 0.4, max: 2 });
    });

    it('缩放被夹在 0.4~2 之间，触底不触发胶片折叠', () => {
        const core = createWallCore();
        core.zoomAt(CENTER, 0.001);
        const zoomedOut = core.frame();
        expect(zoomedOut.camera.scale).toBeCloseTo(0.4, 10);
        expect(zoomedOut.camera.scale).toBeGreaterThan(FILM_START_SCALE);
        expect(filmProgress(zoomedOut.camera.scale)).toBe(0);

        core.zoomAt(CENTER, 1000);
        const zoomedIn = core.frame();
        expect(zoomedIn.camera.scale).toBeCloseTo(2, 10);
        expect(zoomedIn.camera.scale).toBeLessThanOrEqual(WALL_MAX_SCALE);
    });

    it('reset 回到 100%（scale = 1）', () => {
        const core = createWallCore();
        core.zoomAt(CENTER, 1.5);
        expect(core.frame().camera.scale).toBeCloseTo(1.5, 10);
        core.reset();
        expect(core.frame().camera.scale).toBe(1);
    });

    it('照片墙仍保留平移，缩放不改变平移能力', () => {
        const core = createWallCore();
        const before = core.frame().camera;
        core.panBy(120, 0);
        const after = core.frame().camera;
        expect(after.x).toBeCloseTo(before.x - 120 / before.scale, 10);
        expect(after.scale).toBe(before.scale);
        expect(core.frame().film).toBeNull();
    });
});

describe('照片墙（wall）居中最新照片', () => {
    const expectCentered = (core: CanvasCore, expectedId: string) => {
        const hit = core.hitTest(CENTER);
        expect(hit).not.toBeNull();
        expect(hit!.id).toBe(expectedId);
        const rect = core.screenRectOfInstance(hit!);
        expect(rect.x + rect.w / 2).toBeCloseTo(CENTER.x, 6);
        expect(rect.y + rect.h / 2).toBeCloseTo(CENTER.y, 6);
        expect(core.frame().camera.scale).toBe(1);
    };

    it('newestPhotoIndex 按 dateTaken 最大值取下标，同时间/缺日期/非法日期稳定取靠前者', () => {
        expect(newestPhotoIndex([])).toBe(-1);
        expect(newestPhotoIndex([photo('only', '')])).toBe(0);
        expect(
            newestPhotoIndex([
                photo('old', '2024-01-01T00:00:00.000Z'),
                photo('mid', '2025-06-15T08:00:00.000Z'),
                photo('newest', '2026-12-20T12:00:00.000Z'),
                photo('older', '2025-01-01T00:00:00.000Z')
            ])
        ).toBe(2);
        expect(
            newestPhotoIndex([
                photo('tie-a', '2026-12-20T12:00:00.000Z'),
                photo('tie-b', '2026-12-20T12:00:00.000Z'),
                photo('old', '2026-12-01T00:00:00.000Z')
            ])
        ).toBe(0);
        expect(
            newestPhotoIndex([
                photo('missing-a', ''),
                photo('invalid', 'not-a-date'),
                photo('missing-b', '')
            ])
        ).toBe(0);
        expect(
            newestPhotoIndex([
                photo('invalid', 'not-a-date'),
                photo('valid', '2026-01-02T00:00:00.000Z')
            ])
        ).toBe(1);
    });

    it('乱序及最老在前多张照片初始化时命中最新照片且中心对齐视口中心', () => {
        const photos = [
            photo('oldest', '2024-03-01T00:00:00.000Z', 1.2),
            photo('old', '2025-05-01T00:00:00.000Z', 0.8),
            photo('mid', '2026-01-10T00:00:00.000Z', 1.6),
            photo('latest-b', '2026-12-20T09:30:00.000Z', 1.33),
            photo('latest-a', '2026-12-20T09:30:00.000Z', 0.75),
            photo('early', '2024-11-11T00:00:00.000Z', 1.5)
        ];
        const core = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        core.setPhotos(photos);
        expectCentered(core, 'latest-b');
    });

    it('平移和缩放后 reset 回到最新照片居中且 scale = 1', () => {
        const core = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        core.setPhotos([
            photo('p1', '2025-01-01T00:00:00.000Z'),
            photo('p2', '2025-06-01T00:00:00.000Z'),
            photo('p3', '2026-12-21T00:00:00.000Z')
        ]);
        core.panBy(360, -220);
        core.zoomAt(CENTER, 1.6);
        expect(core.frame().camera.scale).toBeCloseTo(1.6, 10);

        core.reset();
        expectCentered(core, 'p3');
    });

    it('从分组视图切回照片墙后仍居中最新照片且 scale = 1', () => {
        const core = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        core.setPhotos([
            photo('old', '2024-01-01T00:00:00.000Z'),
            photo('mid', '2025-08-01T00:00:00.000Z'),
            photo('new', '2026-12-20T18:00:00.000Z')
        ]);
        core.setArrangement('month');
        core.tick(1000);
        expect(core.frame().arrangement).toBe('month');

        core.setArrangement('wall');
        core.tick(1000);
        expect(core.frame().arrangement).toBe('wall');
        expectCentered(core, 'new');
    });

    it('单张照片与全部缺日期/非法日期均正常居中且不抛错', () => {
        const single = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        single.setPhotos([photo('solo', '2026-12-19T00:00:00.000Z')]);
        expectCentered(single, 'solo');

        const missing = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        missing.setPhotos([
            photo('first-missing', ''),
            photo('bad-date', 'invalid-date'),
            photo('second-missing', '')
        ]);
        expectCentered(missing, 'first-missing');
    });

    it('空列表不抛错且回退默认中心坐标', () => {
        const core = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        expect(() => core.setPhotos([])).not.toThrow();
        expect(() => core.reset()).not.toThrow();
        expect(core.frame().camera).toEqual({ x: CENTER.x, y: CENTER.y, scale: 1 });

        core.setPhotos([photo('only', '2026-12-20T00:00:00.000Z')]);
        expect(() => core.setPhotos([])).not.toThrow();
        expect(core.frame().camera).toEqual({ x: CENTER.x, y: CENTER.y, scale: 1 });
    });

    it('视口宽高比变化触发重排后仍居中最新照片', () => {
        const core = new CanvasCore({ viewport: VIEWPORT, dpr: 1, reducedMotion: true });
        core.setPhotos([
            photo('a', '2024-01-01T00:00:00.000Z'),
            photo('b', '2026-12-21T01:00:00.000Z'),
            photo('c', '2025-05-01T00:00:00.000Z')
        ]);
        const portrait = { width: 400, height: 800 };
        const portraitCenter = { x: portrait.width / 2, y: portrait.height / 2 };
        core.resize(portrait, 2);
        const hit = core.hitTest(portraitCenter);
        expect(hit).not.toBeNull();
        expect(hit!.id).toBe('b');
        const rect = core.screenRectOfInstance(hit!);
        expect(rect.x + rect.w / 2).toBeCloseTo(portraitCenter.x, 6);
        expect(rect.y + rect.h / 2).toBeCloseTo(portraitCenter.y, 6);
        expect(core.frame().camera.scale).toBe(1);
    });
});
