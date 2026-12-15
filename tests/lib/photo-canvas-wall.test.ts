import { describe, expect, it } from 'vitest';

import { CanvasCore } from '../../src/lib/vendor/photo-canvas/core';
import { FILM_START_SCALE, filmProgress } from '../../src/lib/vendor/photo-canvas/layouts/film';
import {
    WALL_MAX_SCALE,
    WALL_MIN_SCALE,
    sceneLimits,
    wallScaleLimits
} from '../../src/lib/vendor/photo-canvas/scene';
import type { CanvasPhoto } from '../../src/lib/vendor/photo-canvas/types';

const photo = (id: string): CanvasPhoto => ({
    id,
    aspectRatio: 1.5,
    thumbnailUrl: `https://example.com/${id}.webp`,
    thumbHash: null,
    dateTaken: '2026-12-01T00:00:00.000Z',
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
