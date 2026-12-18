import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const engineState = vi.hoisted(() => ({
    supported: true,
    instances: [] as Array<{
        parts: Array<{ method: string; args: unknown[] }>;
        calls: (method: string, ...args: unknown[]) => void;
        callbacks: { onFrame?: (frame: unknown) => void } | null;
    }>
}));

vi.mock('../../src/lib/vendor/photo-canvas', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/lib/vendor/photo-canvas')>();
    class FakePhotoCanvasEngine {
        parts: Array<{ method: string; args: unknown[] }> = [];
        callbacks: { onFrame?: (frame: unknown) => void } | null = null;
        arrangement = '';
        photos: unknown[] = [];
        paused = false;

        constructor(_canvas: unknown, callbacks: { onFrame?: (frame: unknown) => void }) {
            this.callbacks = callbacks;
            engineState.instances.push(this as never);
        }

        calls(method: string, ...args: unknown[]) {
            this.parts.push({ method, args });
        }

        setArrangement(arrangement: string) {
            this.arrangement = arrangement;
        }

        setPhotos(photos: unknown[]) {
            this.photos = photos;
        }

        pause() {
            this.paused = true;
        }

        resume() {
            this.paused = false;
        }

        reset() {
            this.calls('reset');
        }

        zoomAt(point: unknown, factor: unknown) {
            this.calls('zoomAt', point, factor);
        }

        panBy(dx: unknown, dy: unknown) {
            this.calls('panBy', dx, dy);
        }

        flyToIsland() {}
        flyToWorld() {}
        groupScopeForInstance() {
            return null;
        }
        destroy() {}
    }
    return {
        ...actual,
        PhotoCanvasEngine: FakePhotoCanvasEngine,
        isPhotoCanvasSupported: () => engineState.supported
    };
});

import { createCanvasController, type CanvasController } from '../../src/lib/client/photo-canvas/index';

const CANVAS_HTML = `
<div data-canvas>
    <canvas data-canvas-gl></canvas>
    <div data-canvas-badges></div>
    <div data-canvas-islands></div>
    <span data-canvas-zoom>100%</span>
    <input data-canvas-zoom-input hidden />
    <div class="canvas-hud">
        <button data-canvas-zoom-out>−</button>
        <span data-canvas-zoom role="button" tabindex="0">100%</span>
        <button data-canvas-zoom-in>+</button>
    </div>
    <div data-canvas-zoom-slider>
        <button data-canvas-zoom-in>+</button>
        <div data-canvas-zoom-track role="slider" tabindex="0"></div>
        <button data-canvas-zoom-out>−</button>
    </div>
    <canvas data-canvas-minimap></canvas>
    <div data-canvas-caption hidden></div>
    <div data-canvas-dock>
        <button data-arrange="wall" role="radio">照片墙</button>
        <button data-arrange="album" role="radio">按相册</button>
    </div>
    <span data-dock-indicator></span>
    <span data-canvas-status></span>
</div>`;

let dom: ReturnType<typeof parseHTML>;
let controller: CanvasController | null = null;

const setup = (supported = true) => {
    engineState.supported = supported;
    engineState.instances = [];
    dom = parseHTML(`<!doctype html><html><body>${CANVAS_HTML}</body></html>`);
    const { document, window } = dom;
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('getComputedStyle', () => ({
        fontSize: '16px',
        getPropertyValue: (name: string) => (name === '--zoom-thumb' ? '13px' : '')
    }));
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
        callback(0);
        return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});

    const canvas = document.querySelector('[data-canvas]') as unknown as HTMLElement;
    canvas.getBoundingClientRect = () =>
        ({ left: 10, top: 20, right: 1210, bottom: 820, width: 1200, height: 800, x: 10, y: 20 }) as DOMRect;
    const controller = createCanvasController(canvas, {
        onOpen: vi.fn(),
        onExit: vi.fn(),
        albumTitles: {},
        getSortOrder: () => 'newest',
        onSortToggle: vi.fn()
    });
    controller.activate();
    return { canvas, controller, window, document };
};

const fireWheel = (canvas: HTMLElement, init: { deltaY: number; clientX?: number; clientY?: number }) => {
    const event = new dom.window.Event('wheel', { bubbles: true, cancelable: true }) as unknown as WheelEvent;
    Object.defineProperties(event, {
        deltaY: { value: init.deltaY },
        deltaX: { value: 0 },
        deltaMode: { value: 0 },
        clientX: { value: init.clientX ?? 110 },
        clientY: { value: init.clientY ?? 220 }
    });
    canvas.dispatchEvent(event);
};

const fireKey = (window: Window, key: string) => {
    const event = new dom.window.Event('keydown', { cancelable: true }) as unknown as KeyboardEvent;
    Object.defineProperty(event, 'key', { value: key });
    window.dispatchEvent(event);
};

beforeEach(() => {
    controller?.destroy();
    controller = null;
});

afterEach(() => {
    controller?.destroy();
    controller = null;
    vi.unstubAllGlobals();
});

describe('照片墙（wall）交互与控件', () => {
    it('初始与重置比例保持 100%，HUD / 缩放条可见，小地图保持隐藏', () => {
        const { canvas, controller: c } = setup();
        controller = c;
        expect(engineState.instances.length).toBe(1);
        const hud = canvas.querySelector('.canvas-hud') as HTMLElement;
        const slider = canvas.querySelector('[data-canvas-zoom-slider]') as HTMLElement;
        const minimap = canvas.querySelector('[data-canvas-minimap]') as HTMLElement;
        expect(hud.hidden).toBe(false);
        expect(slider.hidden).toBe(false);
        expect(minimap.hidden).toBe(true);
        expect(canvas.dataset.canvasEngine).toBe('webgl');
    });

    it('滚轮在照片墙模式下调用 zoomAt 缩放，不再转为平移', () => {
        const { canvas } = setup();
        const engine = engineState.instances[0];
        fireWheel(canvas, { deltaY: -100, clientX: 110, clientY: 220 });
        const zoomAt = engine.parts.find((part) => part.method === 'zoomAt');
        expect(zoomAt).toBeTruthy();
        expect(zoomAt!.args[0]).toEqual({ x: 100, y: 200 });
        expect(zoomAt!.args[1] as number).toBeCloseTo(Math.exp(0.15), 10);
        expect(engine.parts.some((part) => part.method === 'panBy')).toBe(false);
    });

    it('键盘 + / = / - 与 HUD 按钮在照片墙模式下均放开缩放', () => {
        const { canvas, window } = setup();
        const engine = engineState.instances[0];
        fireKey(window as unknown as Window, '+');
        fireKey(window as unknown as Window, '=');
        fireKey(window as unknown as Window, '-');
        const keys = engine.parts.filter((part) => part.method === 'zoomAt').map((part) => part.args[1] as number);
        expect(keys[0]).toBeCloseTo(1.2, 10);
        expect(keys[1]).toBeCloseTo(1.2, 10);
        expect(keys[2]).toBeCloseTo(1 / 1.2, 10);

        engine.parts.length = 0;
        const hud = canvas.querySelector('.canvas-hud') as HTMLElement;
        (hud.querySelector('[data-canvas-zoom-in]') as HTMLElement).dispatchEvent(new dom.window.Event('click'));
        (hud.querySelector('[data-canvas-zoom-out]') as HTMLElement).dispatchEvent(new dom.window.Event('click'));
        const buttons = engine.parts.filter((part) => part.method === 'zoomAt').map((part) => part.args[1] as number);
        expect(buttons[0]).toBeCloseTo(1.25, 10);
        expect(buttons[1]).toBeCloseTo(1 / 1.25, 10);
    });

    it('降级视图仍不可缩放，且 HUD / 缩放条 / 小地图全部隐藏', () => {
        const { canvas } = setup(false);
        const hud = canvas.querySelector('.canvas-hud') as HTMLElement;
        const slider = canvas.querySelector('[data-canvas-zoom-slider]') as HTMLElement;
        const minimap = canvas.querySelector('[data-canvas-minimap]') as HTMLElement;
        expect(canvas.dataset.canvasEngine).toBe('fallback');
        expect(hud.hidden).toBe(true);
        expect(slider.hidden).toBe(true);
        expect(minimap.hidden).toBe(true);

        fireWheel(canvas, { deltaY: -100 });
        fireKey(window as unknown as Window, '+');
        expect(engineState.instances.length).toBe(0);
    });
});

describe('漫游画布实况角标（控制器集成）', () => {
    const videoPhoto = (id: string, video: boolean) =>
        ({
            id,
            albumIds: [],
            albumSlugs: [],
            width: 1200,
            height: 1600,
            originalUrl: `https://cdn.test/${id}/orig.jpg`,
            thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
            ...(video ? { video: { type: 'motion-photo', offset: 100, size: 200 } } : {})
        }) as never;

    it('WebGL 画布收到帧后在角标层渲染实况标记', () => {
        const { canvas, controller: c } = setup();
        controller = c;
        c.setPhotos([videoPhoto('motion', true), videoPhoto('plain', false)]);
        const engine = engineState.instances[0];
        engine.callbacks?.onFrame?.({
            camera: { x: 0, y: 0, scale: 1 },
            viewport: { width: 1000, height: 800 },
            instances: [
                { key: 'w:0:0:0', id: 'motion', photoIndex: 0, x: 0, y: 0, w: 200, h: 260, alpha: 1 },
                { key: 'w:1:0:0', id: 'plain', photoIndex: 1, x: 300, y: 0, w: 200, h: 260, alpha: 1 }
            ],
            cameraVersion: 1,
            islands: [],
            limits: { min: 0.1, max: 2 },
            moving: false,
            transitioning: false
        });
        const badges = canvas.querySelectorAll('[data-canvas-badges] [data-live-badge]');
        expect(badges.length).toBe(1);
        expect((badges[0] as HTMLElement).dataset.photoId).toBe('motion');
        expect((badges[0] as HTMLElement).textContent).toContain('实况');
    });

    it('WebGL 不可用时降级网格卡片带实况角标，覆盖层角标清空', () => {
        const { canvas, controller: c } = setup(false);
        controller = c;
        c.setPhotos([videoPhoto('motion', true), videoPhoto('plain', false)]);
        expect(canvas.querySelectorAll('[data-canvas-badges] [data-live-badge]').length).toBe(0);
        const items = canvas.querySelectorAll('.canvas-fallback-item');
        expect(items.length).toBe(2);
        expect(items[0].querySelector('.canvas-fallback-live')?.textContent).toContain('实况');
        expect(items[1].querySelector('.canvas-fallback-live')).toBeNull();
    });
});
