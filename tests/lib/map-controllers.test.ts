import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';

const mocks = vi.hoisted(() => {
    class FakeSource {
        setData = (...args: unknown[]) => {
            void args;
        };
        constructor(public spec: Record<string, unknown>) {}
    }
    class FakeMarker {
        element: { append?: unknown; remove?: () => void };
        removed = false;
        constructor(opts: { element: never }) {
            this.element = opts.element as unknown as FakeMarker['element'];
        }
        setLngLat() {
            return this;
        }
        addTo(map: FakeMap) {
            map.canvasContainer.append(this.element as unknown as HTMLElement);
            return this;
        }
        remove() {
            this.removed = true;
            (this.element as unknown as HTMLElement).remove();
        }
    }
    class FakeMap {
        handlers = new Map<string, Set<(...args: unknown[]) => void>>();
        sources = new Map<string, FakeSource>();
        layers = new Map<string, { id: string; layout?: Record<string, unknown> }>();
        canvasContainer: HTMLElement;
        removed = false;
        fitCalls = 0;
        easeCalls = 0;
        jumpCalls = 0;
        fitBounds = () => {
            this.fitCalls += 1;
        };
        easeTo = () => {
            this.easeCalls += 1;
        };
        jumpTo = () => {
            this.jumpCalls += 1;
        };
        panBy = (...args: unknown[]) => {
            void args;
        };
        setBearing = (...args: unknown[]) => {
            void args;
        };
        stop = (...args: unknown[]) => {
            void args;
        };
        resize = (...args: unknown[]) => {
            void args;
        };
        setTerrain = (...args: unknown[]) => {
            void args;
        };
        setFog = (...args: unknown[]) => {
            void args;
        };
        setStyle = (...args: unknown[]) => {
            void args;
        };
        setLayoutProperty = (id: string, prop: string, value: unknown) => {
            const layer = this.layers.get(id);
            if (layer) layer.layout = { ...layer.layout, [prop]: value };
        };
        setPaintProperty = (...args: unknown[]) => {
            void args;
        };
        setFilter = (...args: unknown[]) => {
            void args;
        };
        removeLayer = (id: string) => {
            this.layers.delete(id);
        };
        removeSource = (id: string) => {
            this.sources.delete(id);
        };

        constructor(private opts: Record<string, unknown>) {
            this.canvasContainer = (opts.container as HTMLElement).ownerDocument!.createElement('div');
            (opts.container as HTMLElement).append(this.canvasContainer);
        }
        on(type: string, layerOrFn: string | ((...args: unknown[]) => void), fn?: (...args: unknown[]) => void) {
            const key = typeof layerOrFn === 'string' ? type + ':' + layerOrFn : type;
            const cb = typeof layerOrFn === 'function' ? layerOrFn : fn!;
            if (!this.handlers.has(key)) this.handlers.set(key, new Set());
            this.handlers.get(key)!.add(cb);
        }
        off(type: string, layerOrFn: string | ((...args: unknown[]) => void), fn?: (...args: unknown[]) => void) {
            const key = typeof layerOrFn === 'string' ? type + ':' + layerOrFn : type;
            const cb = typeof layerOrFn === 'function' ? layerOrFn : fn!;
            this.handlers.get(key)?.delete(cb);
        }
        emit(type: string, event: Record<string, unknown> = {}) {
            for (const cb of [...(this.handlers.get(type) ?? [])]) cb(event);
        }
        addControl() {}
        remove() {
            this.removed = true;
            this.handlers.clear();
        }
        getCanvas() {
            return { style: { cursor: '' } };
        }
        getCanvasContainer() {
            return this.canvasContainer;
        }
        getContainer() {
            return this.opts.container;
        }
        getCenter() {
            return { lng: 105, lat: 30 };
        }
        getZoom() {
            return 12;
        }
        getBearing() {
            return 0;
        }
        getPitch() {
            return 0;
        }
        getBounds() {
            return { getWest: () => 100, getSouth: () => 20, getEast: () => 110, getNorth: () => 30 };
        }
        getStyle() {
            return { layers: [] };
        }
        project() {
            return { x: 10, y: 10 };
        }
        addSource(id: string, spec: Record<string, unknown>) {
            this.sources.set(id, new FakeSource(spec));
        }
        getSource(id: string) {
            return this.sources.get(id);
        }
        addLayer(spec: { id: string }) {
            this.layers.set(spec.id, spec);
        }
        getLayer(id: string) {
            return this.layers.get(id);
        }
    }
    return { maps: [] as FakeMap[], markers: [] as FakeMarker[], FakeMap, FakeMarker };
});

vi.mock('@mapbox/mapbox-gl-language', () => ({
    default: class MockMapboxLanguage {
        constructor(public options?: unknown) {}
    }
}));

vi.mock('../../src/lib/client/mapbox-loader', () => ({
    loadMapbox: vi.fn(async () => ({
        accessToken: '',
        Map: class extends mocks.FakeMap {
            constructor(opts: Record<string, unknown>) {
                super(opts);
                mocks.maps.push(this);
            }
        },
        Marker: class extends mocks.FakeMarker {
            constructor(opts: { element: HTMLElement }) {
                super(opts as never);
                mocks.markers.push(this);
            }
        }
    }))
}));

import { createExerciseMap } from '../../src/lib/client/exercise-map';
import { createFootprintMap } from '../../src/lib/client/footprint-map';
import type { FootprintMapController } from '../../src/lib/client/footprint-map';
import type { ExerciseRecord } from '../../src/lib/exercise';
import type { FootprintPlace } from '../../src/lib/footprint';
import { normalizeActivityMode } from '../../src/lib/client/activity';
import { boundsForPlaces, expandedQueryBounds, focusCameraOptions, interpolateCenter } from '../../src/lib/client/footprint-map/camera';
import { clusterDisplayCount, isClusterDimmed, isPlaceDimmed, markerEntryKey, placeAriaLabel } from '../../src/lib/client/footprint-map/markers';
import { computeTooltipPosition } from '../../src/lib/client/footprint-map/tooltip';

/** 标准 Google polyline 编码（测试轨迹输入） */
function encodePolyline(points: Array<[number, number]>): string {
    let lat = 0;
    let lng = 0;
    let output = '';
    for (const [flng, flat] of points) {
        const ilat = Math.round(flat * 1e5);
        const ilng = Math.round(flng * 1e5);
        for (let v of [ilat - lat, ilng - lng]) {
            v = v < 0 ? ~(v << 1) : v << 1;
            while (v >= 0x20) {
                output += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
                v >>= 5;
            }
            output += String.fromCharCode(v + 63);
        }
        lat = ilat;
        lng = ilng;
    }
    return output;
}

let disconnectSpies: Array<ReturnType<typeof vi.fn>>;

function setupDom() {
    const dom = parseHTML('<!doctype html><html class="light"><body></body></html>');
    const win = dom.window as unknown as Window & typeof globalThis;
    const doc = dom.document as unknown as Document;
    doc.documentElement.dataset.themeType = 'light';
    (win as unknown as { matchMedia: (q: string) => unknown }).matchMedia = (q: string) => ({
        matches: false,
        media: q,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false
    });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);

    disconnectSpies = [];
    class FakeObserver {
        disconnect = vi.fn(() => {
            disconnectSpies.push(this.disconnect);
        });
        observe = vi.fn();
        unobserve = vi.fn();
        takeRecords = () => [];
        constructor(public cb?: unknown) {}
    }
    vi.stubGlobal('ResizeObserver', FakeObserver);
    vi.stubGlobal('MutationObserver', FakeObserver);
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => setTimeout(() => cb(Date.now()), 16) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    vi.stubGlobal('performance', { now: () => Date.now() });
}

function makeContainer(): HTMLElement {
    const el = document.createElement('div');
    el.style.width = '600px';
    el.style.height = '400px';
    Object.defineProperty(el, 'clientWidth', { value: 600, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true });
    document.body.append(el);
    return el;
}

const record1: ExerciseRecord = {
    id: 'r1',
    name: '晨跑',
    date: '2026-05-01',
    time: '07:00',
    month: '2026-05',
    year: 2026,
    type: 'Run',
    sport: 'run',
    distance: 5000,
    seconds: 1500,
    elevation: 30,
    speed: 3.3,
    hr: 140,
    hasRoute: true
};

describe('运动地图控制器：重播接线与 destroy 清理（mock Mapbox）', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mocks.maps.length = 0;
        mocks.markers.length = 0;
        setupDom();
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => ({
                ok: true,
                json: async () => ({
                    r1: encodePolyline([
                        [104, 30],
                        [104.01, 30.01],
                        [104.02, 30.02]
                    ])
                })
            }))
        );
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('完整创建、触发 style.load、重播播放/暂停/继续/seek/停止与 destroy 清理', async () => {
        const onReplayAvailable = vi.fn();
        const onReplayChange = vi.fn();
        const onReplayPlayback = vi.fn();
        const onReplayProgress = vi.fn();
        const controller = createExerciseMap({
            container: makeContainer(),
            token: 'pk.test',
            routesUrl: '/routes-replay-test.json',
            records: [record1],
            onSelectRoute: vi.fn(),
            onStatus: vi.fn(),
            onReplayAvailable,
            onReplayChange,
            onReplayPlayback,
            onReplayProgress
        });

        await controller.start();
        await vi.advanceTimersByTimeAsync(0);
        const map = mocks.maps[0];
        expect(map).toBeTruthy();
        controller.setScope({ kind: 'record', id: 'r1' });
        map.emit('style.load');
        expect(map.layers.has('ex-routes-base')).toBe(true);
        expect(onReplayAvailable).toHaveBeenLastCalledWith(true);
        controller.replay();
        expect(onReplayChange).toHaveBeenLastCalledWith(true);
        expect(onReplayPlayback).toHaveBeenLastCalledWith(true);
        expect(map.layers.has('ex-replay')).toBe(true);
        expect(map.layers.has('ex-replay-head')).toBe(true);
        expect(map.layers.get('ex-routes-base')?.layout?.visibility).toBe('none');

        controller.pauseReplay();
        expect(onReplayPlayback).toHaveBeenLastCalledWith(false);
        controller.resumeReplay();
        expect(onReplayPlayback).toHaveBeenLastCalledWith(true);
        controller.seekReplay(0.4);
        expect(onReplayPlayback).toHaveBeenLastCalledWith(false);
        expect(onReplayProgress).toHaveBeenLastCalledWith(0.4);

        // 播放中再点 replay() = 停止并恢复图层
        controller.resumeReplay();
        controller.replay();
        expect(onReplayChange).toHaveBeenLastCalledWith(false);
        expect(map.layers.has('ex-replay')).toBe(false);
        expect(map.layers.get('ex-routes-base')?.layout?.visibility).toBe('visible');

        // 再次重播后 destroy：必须停掉所有 RAF / 计时器、销毁地图与 observer
        controller.replay();
        expect(onReplayChange).toHaveBeenLastCalledWith(true);
        controller.destroy();
        expect(map.removed).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        expect(disconnectSpies.length).toBeGreaterThanOrEqual(3);

        // destroy 后所有方法变为安全空操作
        controller.replay();
        controller.pauseReplay();
        controller.resumeReplay();
        controller.seekReplay(0.2);
        controller.setScope({ kind: 'all' });
        expect(map.removed).toBe(true);
    });

    it('重播图层挂载抛错时回滚已加图层并恢复基础路线可见性', async () => {
        const onReplayChange = vi.fn();
        const controller = createExerciseMap({
            container: makeContainer(),
            token: 'pk.test',
            routesUrl: '/routes-layer-fail-test.json',
            records: [record1],
            onSelectRoute: vi.fn(),
            onStatus: vi.fn(),
            onReplayChange
        });
        await controller.start();
        await vi.advanceTimersByTimeAsync(0);
        const map = mocks.maps[0];
        controller.setScope({ kind: 'record', id: 'r1' });
        map.emit('style.load');

        const origAddLayer = map.addLayer.bind(map);
        let failOnce = true;
        map.addLayer = (spec) => {
            if (failOnce && spec.id === 'ex-replay') {
                failOnce = false;
                throw new Error('boom adding replay layer');
            }
            origAddLayer(spec);
        };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        controller.replay();
        expect(map.layers.has('ex-replay-glow')).toBe(false);
        expect(map.layers.has('ex-replay')).toBe(false);
        expect(map.layers.get('ex-routes-base')?.layout?.visibility).toBe('visible');
        expect(onReplayChange).not.toHaveBeenCalledWith(true);
        expect(warn).toHaveBeenCalledTimes(1);
        controller.destroy();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('无 token 时降级提示 unavailable，destroy 安全无副作用', async () => {
        const onStatus = vi.fn();
        const controller = createExerciseMap({
            container: makeContainer(),
            token: '',
            routesUrl: '/routes-no-token.json',
            records: [record1],
            onSelectRoute: vi.fn(),
            onStatus
        });
        await controller.start();
        expect(onStatus).toHaveBeenLastCalledWith({ message: '地图暂时不可用', unavailable: true });
        expect(mocks.maps.length).toBe(0);
        expect(() => controller.destroy()).not.toThrow();
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('足迹地图控制器与拆分模块（mock Mapbox）', () => {
    const places: FootprintPlace[] = [
        { id: 'p1', name: '成都', lng: 104.06, lat: 30.67, articleSlugs: ['a1'], cover: null, normalized: '成都', province: '四川省' },
        { id: 'p2', name: '绵阳', lng: 104.68, lat: 31.47, articleSlugs: [], cover: null, normalized: '绵阳', province: '四川省' }
    ];

    beforeEach(() => {
        vi.useFakeTimers();
        mocks.maps.length = 0;
        mocks.markers.length = 0;
        setupDom();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('标点 DOM 挂载、聚焦/3D/筛选/tooltip 触发与 destroy 完整清理', async () => {
        const onError = vi.fn();
        const onReady = vi.fn();
        const onSelect = vi.fn();
        const onStateChange = vi.fn();
        const container = makeContainer();
        const controller = createFootprintMap({
            container,
            token: 'pk.test',
            places,
            placeInfo: (p) => ({ count: p.id === 'p1' ? 2 : 0, latest: p.id === 'p1' ? '2026.11.02' : null, articles: [] }),
            onError,
            onReady,
            onSelect,
            onStateChange
        });

        expect(controller.isUsable()).toBe(true);
        await controller.start();
        const map = mocks.maps[0];
        expect(map).toBeTruthy();
        expect(mocks.markers.length).toBeGreaterThan(0); // 普通 DOM 标点在样式就绪前就挂上
        map.emit('style.load');
        expect(onReady).toHaveBeenCalled();
        expect(map.fitCalls).toBeGreaterThan(0);

        controller.focusPlace('p1');
        expect(onSelect).toHaveBeenLastCalledWith('p1');
        expect(container.dataset.pitch).toBe('tilt');
        expect(onStateChange).toHaveBeenLastCalledWith({ pitchMode: 'tilt', activePlaceId: 'p1' });

        controller.setFilter(new Set(['绵阳']));
        const dimmedCount = container.querySelectorAll('.ex-fp-point.is-dimmed').length;
        expect(dimmedCount).toBeGreaterThan(0);
        controller.setFilter(new Set());

        // 触发一个标点的键盘 focus 显示 tooltip（无延迟 timer 路径）
        const markerButton = container.querySelector<HTMLButtonElement>('.ex-fp-point[data-place-id]');
        if (markerButton) markerButton.dispatchEvent(new (window.Event as typeof Event)('focus'));

        controller.clearActive();
        expect(onSelect).toHaveBeenLastCalledWith(null);
        expect(container.dataset.pitch).toBe('flat');

        controller.destroy();
        expect(controller.isUsable()).toBe(false);
        expect(map.removed).toBe(true);
        expect(container.dataset.pitch).toBeUndefined();
        expect(container.querySelector('.ex-fp-tip')).toBeNull();
        expect(mocks.markers.every((m) => m.removed)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
        controller.destroy();
    });

    it('无 token 时 onError 且 isUsable=false，可安全销毁', async () => {
        const onError = vi.fn();
        const controller: FootprintMapController = createFootprintMap({
            container: makeContainer(),
            token: '',
            places,
            onError
        });
        await controller.start();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(controller.isUsable()).toBe(false);
        controller.destroy();
        expect(controller.isUsable()).toBe(false);
    });

    it('两套控制器互不 import（AGENTS §9）且根 barrel 导出兼容', () => {
        const fpDir = path.resolve(process.cwd(), 'src/lib/client/footprint-map');
        for (const file of readdirSync(fpDir).filter((f) => f.endsWith('.ts'))) {
            const src = readFileSync(path.join(fpDir, file), 'utf8');
            expect(src).not.toMatch(/from\s+['"][^'"]*exercise-map/);
        }
        const fpRoot = readFileSync(path.resolve(process.cwd(), 'src/lib/client/footprint-map.ts'), 'utf8');
        expect(fpRoot).not.toMatch(/from\s+['"][^'"]*exercise-map/);
        expect(typeof createFootprintMap).toBe('function');
        expect(typeof createExerciseMap).toBe('function');
    });

    it('足迹 camera / markers / tooltip 定位纯函数与模式归一化', () => {
        expect(boundsForPlaces([])).toBeNull();
        expect(boundsForPlaces(places)).toEqual([
            [104.06, 30.67],
            [104.68, 31.47]
        ]);
        expect(expandedQueryBounds({ clientWidth: 0, clientHeight: 100 }, { west: 100, south: 20, east: 110, north: 30 })).toEqual([-180, -85, 180, 85]);
        expect(expandedQueryBounds({ clientWidth: 500, clientHeight: 300 }, { west: -170, south: 20, east: -150, north: 30 })[0]).toBe(-180);

        const cam = focusCameraOptions(places[0], 20);
        expect(cam).toMatchObject({ center: [104.06, 30.67], zoom: 11.4, pitch: 20 });
        expect(interpolateCenter({ lng: 0, lat: 0 }, { lng: 10, lat: 10 }, 1)).toEqual([10, 10]);

        expect(clusterDisplayCount(5)).toBe('5');
        expect(clusterDisplayCount(120)).toBe('99');
        expect(placeAriaLabel('成都', 0)).toContain('还没有游记');
        expect(placeAriaLabel('成都', 3)).toBe('成都，3 篇游记');
        const byId = new Map(places.map((p) => [p.id, p]));
        expect(isPlaceDimmed(places[0], new Set(['绵阳']))).toBe(true);
        expect(isClusterDimmed(['p1'], byId, new Set(['绵阳']))).toBe(true);
        expect(isClusterDimmed(['p1', 'p2'], byId, new Set(['绵阳']))).toBe(false);
        expect(markerEntryKey({ type: 'Feature', properties: { cluster: true, cluster_id: 7 }, geometry: { type: 'Point', coordinates: [0, 0] } })).toBe('c:7');
        expect(markerEntryKey({ type: 'Feature', properties: { placeId: 'p1' }, geometry: { type: 'Point', coordinates: [0, 0] } })).toBe('p:p1');

        const topPos = computeTooltipPosition({
            hostLeft: 0,
            hostTop: 0,
            hostWidth: 400,
            hostHeight: 400,
            ownerLeft: 180,
            ownerTop: 250,
            ownerWidth: 20,
            ownerHeight: 20,
            boxWidth: 100,
            boxHeight: 60
        })!;
        expect(topPos.placement).toBe('top');
        const bottomPos = computeTooltipPosition({
            hostLeft: 0,
            hostTop: 0,
            hostWidth: 400,
            hostHeight: 400,
            ownerLeft: 180,
            ownerTop: 10,
            ownerWidth: 20,
            ownerHeight: 20,
            boxWidth: 100,
            boxHeight: 60
        })!;
        expect(bottomPos.placement).toBe('bottom');
        expect(
            computeTooltipPosition({
                hostLeft: 0,
                hostTop: 0,
                hostWidth: 400,
                hostHeight: 400,
                ownerLeft: 180,
                ownerTop: 10,
                ownerWidth: 20,
                ownerHeight: 20,
                boxWidth: 0,
                boxHeight: 60
            })
        ).toBeNull();

        expect(normalizeActivityMode('footprint')).toBe('footprint');
        expect(normalizeActivityMode('unknown')).toBe('exercise');
        expect(normalizeActivityMode(undefined)).toBe('exercise');
    });
});
