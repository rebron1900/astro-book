import { parseHTML } from 'linkedom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    LIVE_BADGE_DOT_ONLY_WIDTH,
    LIVE_BADGE_INSET,
    LIVE_BADGE_MIN_SIZE,
    LIVE_PREVIEW_MIN_SCALE,
    createLiveBadges,
    photoHasVideo
} from '../../src/lib/client/photo-canvas/live-badges';
import { createFallbackGrid } from '../../src/lib/client/photo-canvas/fallback-grid';
import type { FrameState } from '../../src/lib/vendor/photo-canvas';
import type { PhotoItem, PhotoVideo } from '../../src/lib/photos/types';

const { document, window } = parseHTML('<!doctype html><html><body></body></html>');
vi.stubGlobal('document', document);
vi.stubGlobal('window', window);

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
    photoIndex?: number;
};

const frame = (
    instances: InstanceInput[],
    camera = { x: 100, y: 200, scale: 1 },
    viewport = { width: 1000, height: 800 }
): FrameState =>
    ({
        camera,
        viewport,
        instances: instances.map((instance, index) => ({
            key: instance.key,
            id: instance.id,
            photoIndex: instance.photoIndex ?? index,
            x: instance.x,
            y: instance.y,
            w: instance.w,
            h: instance.h,
            alpha: instance.alpha ?? 1
        }))
    }) as unknown as FrameState;

const css = (el: HTMLElement, prop: string) =>
    ((el.style as unknown as Record<string, string | undefined>)[prop] ?? '') as string;

let layer: HTMLElement;

const setup = () => {
    layer = document.createElement('div');
    layer.className = 'canvas-live-badges';
    document.body.appendChild(layer);
    const controller = createLiveBadges({ layer });
    const badgeOf = (photoId: string) =>
        layer.querySelector<HTMLElement>(`[data-live-badge][data-photo-id="${photoId}"]`);
    return { controller, badgeOf };
};

beforeEach(() => {
    document.body.replaceChildren();
});

describe('漫游画布实况角标：数据判定', () => {
    it('Live Photo 与 Motion Photo 都算动态照片，普通照片不算', () => {
        expect(photoHasVideo(photo('live', liveVideo))).toBe(true);
        expect(photoHasVideo(photo('motion', motionVideo))).toBe(true);
        expect(photoHasVideo(photo('plain'))).toBe(false);
        expect(photoHasVideo(null)).toBe(false);
        expect(photoHasVideo(undefined)).toBe(false);
    });
});

describe('漫游画布实况角标：定位与显示', () => {
    it('为带 video 的实例在缩略图左上角贴角标，普通照片不贴', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('live', liveVideo), photo('motion', motionVideo), photo('plain')]);
        controller.position(
            frame([
                { key: 'w:0:0:0', id: 'live', x: 100, y: 200, w: 120, h: 160 },
                { key: 'w:1:0:0', id: 'motion', x: 300, y: 100, w: 80, h: 120 },
                { key: 'w:2:0:0', id: 'plain', x: 400, y: 300, w: 120, h: 160 }
            ])
        );

        expect(layer.querySelectorAll('[data-live-badge]').length).toBe(2);
        expect(controller.count()).toBe(2);
        const live = badgeOf('live') as HTMLElement;
        expect(live).toBeTruthy();
        expect(live.textContent).toContain('实况');
        const iconSvg = live.querySelector('.canvas-live-icon-wrap > svg.canvas-live-icon');
        expect(iconSvg).toBeTruthy();
        expect(iconSvg!.querySelector('path')?.getAttribute('d')?.startsWith('M12.421 20.019')).toBe(true);
        expect(live.getAttribute('aria-hidden')).toBe('true');
        // 相机 (100,200)、视口 1000x800、scale=1：屏幕左上角 (500,400) + 内边距
        expect(css(live, 'transform')).toBe(
            `translate3d(${500 + LIVE_BADGE_INSET}px, ${400 + LIVE_BADGE_INSET}px, 0) scale(1)`
        );
        const motion = badgeOf('motion') as HTMLElement;
        expect(css(motion, 'transform')).toBe(
            `translate3d(${700 + LIVE_BADGE_INSET}px, ${300 + LIVE_BADGE_INSET}px, 0) scale(1)`
        );
        expect(badgeOf('plain')).toBeNull();
    });

    it('相机平移/缩放后跟随更新，离开视口的角标被移除', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('live', liveVideo)]);
        controller.position(frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));
        const badge = badgeOf('live') as HTMLElement;

        controller.position(
            frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }], { x: 0, y: 0, scale: 1 })
        );
        expect(css(badge, 'transform')).toBe(
            `translate3d(${600 + LIVE_BADGE_INSET}px, ${600 + LIVE_BADGE_INSET}px, 0) scale(1)`
        );

        controller.position(frame([]));
        expect(layer.querySelectorAll('[data-live-badge]').length).toBe(0);
        expect(controller.count()).toBe(0);
    });

    it('同一照片在照片墙里的多个副本各有一枚角标，过渡中的淡出副本不挂角标', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('live', liveVideo)]);
        controller.position(
            frame([
                { key: 'w:0:0:0', id: 'live', x: 100, y: 200, w: 120, h: 160 },
                { key: 'w:0:3:1', id: 'live', x: 300, y: 200, w: 120, h: 160 },
                { key: 'w:0:0:2', id: 'live', x: 600, y: 100, w: 120, h: 160, alpha: 0.1 }
            ])
        );
        const badges = layer.querySelectorAll('[data-live-badge]');
        expect(badges.length).toBe(2);
        expect(controller.count()).toBe(2);
        // 两枚都指向同一张照片，位置不同
        const transforms = Array.from(badges).map((node) => css(node as HTMLElement, 'transform'));
        expect(new Set(transforms).size).toBe(2);
        expect(badgeOf('live')).toBeTruthy();
    });

    it('角标随相机缩放等比缩放，只更新同一个 transform', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('live', liveVideo)]);
        controller.position(frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));
        const badge = badgeOf('live') as HTMLElement;
        expect(css(badge, 'transform')).toContain('scale(1)');

        controller.position(
            frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }], { x: 100, y: 200, scale: 2 })
        );
        expect(css(badge, 'transform')).toBe(
            `translate3d(${500 + LIVE_BADGE_INSET}px, ${400 + LIVE_BADGE_INSET}px, 0) scale(2)`
        );
    });

    it('缩略图过小时只留圆点，再小则隐藏', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('narrow', liveVideo), photo('tiny', liveVideo)]);
        controller.position(
            frame([
                { key: 'n', id: 'narrow', x: 100, y: 200, w: LIVE_BADGE_DOT_ONLY_WIDTH - 1, h: 80 },
                { key: 't', id: 'tiny', x: 300, y: 200, w: LIVE_BADGE_MIN_SIZE - 1, h: 80 }
            ])
        );
        expect((badgeOf('narrow') as HTMLElement).dataset.mode).toBe('dot');
        expect(badgeOf('tiny')).toBeNull();

        controller.position(
            frame([{ key: 'n', id: 'narrow', x: 100, y: 200, w: LIVE_BADGE_DOT_ONLY_WIDTH + 20, h: 80 }])
        );
        expect((badgeOf('narrow') as HTMLElement).dataset.mode).toBe('full');
    });

    it('缩放比例低于阈值时隐藏全部角标，放大回去后恢复', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('live', liveVideo)]);
        const instance = { key: 'k', id: 'live', x: 100, y: 200, w: 300, h: 400 };

        controller.position(frame([instance], { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE }));
        expect(controller.count()).toBe(1);
        expect(badgeOf('live')).toBeTruthy();

        controller.position(
            frame([instance], { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE - 0.01 })
        );
        expect(controller.count()).toBe(0);
        expect(layer.querySelectorAll('[data-live-badge]').length).toBe(0);

        controller.position(frame([instance], { x: 0, y: 0, scale: LIVE_PREVIEW_MIN_SCALE }));
        expect(controller.count()).toBe(1);
        expect(badgeOf('live')).toBeTruthy();
    });

    it('清单切换后旧角标立即清理，非动态照片不残留', () => {
        const { controller } = setup();
        controller.setPhotos([photo('live', liveVideo)]);
        controller.position(frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));
        expect(controller.count()).toBe(1);

        controller.setPhotos([photo('plain')]);
        expect(controller.count()).toBe(0);
        controller.position(frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }]));
        expect(layer.querySelectorAll('[data-live-badge]').length).toBe(0);
    });
});

describe('降级网格实况角标', () => {
    it('带 video 的卡片左上角渲染角标，点击仍能打开灯箱', () => {
        const canvas = document.createElement('div') as unknown as HTMLElement;
        document.body.appendChild(canvas as unknown as Node);
        const onOpen = vi.fn();
        const grid = createFallbackGrid({ canvas, onOpen });
        grid.show();
        grid.render([photo('live', liveVideo), photo('plain')]);

        const buttons = canvas.querySelectorAll<HTMLElement>('.canvas-fallback-item');
        expect(buttons.length).toBe(2);
        const liveBadge = buttons[0].querySelector<HTMLElement>('.canvas-fallback-live');
        expect(liveBadge).toBeTruthy();
        expect(liveBadge!.textContent).toContain('实况');
        expect(liveBadge!.querySelector('svg.canvas-live-icon')).toBeTruthy();
        expect(liveBadge!.getAttribute('aria-hidden')).toBe('true');
        expect(buttons[1].querySelector('.canvas-fallback-live')).toBeNull();

        buttons[0].dispatchEvent(new window.Event('click', { bubbles: true }));
        expect(onOpen).toHaveBeenCalledWith('live');
        grid.destroy();
    });
});

describe('漫游画布实况角标：性能约束', () => {
    it('相机与实例版本号都没变化时跳过重算（相机对象变了也不重写）', () => {
        const { controller, badgeOf } = setup();
        controller.setPhotos([photo('live', liveVideo)]);
        const versioned = (cameraVersion: number, version: number, camera = { x: 100, y: 200, scale: 1 }) =>
            ({
                ...frame([{ key: 'k', id: 'live', x: 100, y: 200, w: 120, h: 160 }], camera),
                cameraVersion,
                version
            }) as unknown as FrameState;

        controller.position(versioned(1, 1));
        const badge = badgeOf('live') as HTMLElement;
        const first = css(badge, 'transform');
        expect(first).toContain('translate3d');

        // 版本号没变：即使帧里相机变了也直接跳过
        controller.position(versioned(1, 1, { x: 0, y: 0, scale: 1 }));
        expect(css(badge, 'transform')).toBe(first);

        controller.position(versioned(2, 1, { x: 0, y: 0, scale: 1 }));
        expect(css(badge, 'transform')).not.toBe(first);
    });

    it('清单更新后重置版本跳过状态，下一帧仍会重建角标', () => {
        const { controller } = setup();
        const versioned = (id: string) =>
            ({
                ...frame([{ key: 'k', id, x: 100, y: 200, w: 120, h: 160 }]),
                cameraVersion: 1,
                version: 1
            }) as unknown as FrameState;
        controller.setPhotos([photo('live', liveVideo)]);
        controller.position(versioned('live'));
        expect(controller.count()).toBe(1);

        controller.setPhotos([photo('live2', liveVideo)]);
        controller.position(versioned('live2'));
        expect(controller.count()).toBe(1);
        expect(layer.querySelectorAll('[data-live-badge][data-photo-id="live2"]').length).toBe(1);
    });
});
