import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Props } from 'tippy.js';
import type { Instance } from 'tippy.js';
import { NOW_WATCHING_CACHE_KEY } from '../../src/lib/brand-now-watching';

interface CapturedPool {
    options?: Partial<Props>;
    instances: Instance[];
    destroy: ReturnType<typeof vi.fn>;
}

const captured: CapturedPool[] = [];
let mockListenTrack: { title: string; artist: string } | null = null;
const listenSubs = new Set<() => void>();
const hideListenSpy = vi.fn();

vi.mock('../../src/lib/client/tippy', () => ({
    createScopedTippyPool: () => {
        const pool: CapturedPool = {
            options: undefined,
            instances: [],
            destroy: vi.fn(() => {
                pool.instances.forEach((inst) => {
                    inst.state.isDestroyed = true;
                });
                pool.instances = [];
            })
        };
        captured.push(pool);
        return {
            create: () => [makeInstance()],
            createOne: (_target: Element, opts?: Partial<Props>) => {
                pool.options = opts;
                const inst = makeInstance();
                pool.instances.push(inst);
                return inst;
            },
            instances: () => pool.instances.filter((i) => !i.state.isDestroyed),
            destroy: pool.destroy
        };
    }
}));

vi.mock('../../src/lib/client/brand-listen', () => ({
    computeBrandListenAlign: () => ({ offset: [0, 2], arrowX: 143 }),
    applyBrandCardArrow: vi.fn(),
    getBrandListenTrack: () => mockListenTrack,
    subscribeBrandListenTrack: (cb: () => void) => {
        listenSubs.add(cb);
        return () => {
            listenSubs.delete(cb);
        };
    },
    hideBrandListenTooltips: (...args: unknown[]) => hideListenSpy(...args)
}));

function makeInstance(): Instance {
    const inst = {
        state: { isVisible: false, isDestroyed: false, isMounted: false },
        setContent: vi.fn(),
        hide: vi.fn(function (this: void) {
            inst.state.isVisible = false;
        }),
        popperInstance: { update: vi.fn(() => Promise.resolve()) },
        destroy: vi.fn()
    } as unknown as Instance;
    return inst;
}

interface WatchHarness {
    cleanup: () => void;
    intervals: Map<number, { cb: () => void; ms: number }>;
    docListeners: Map<string, Array<(...args: never[]) => void>>;
    store: Map<string, string>;
    icon: { dataset: Record<string, string>; getAttribute: (k: string) => string | null; setAttribute: (k: string, v: string) => void };
    document: Document;
}

function makeActiveJson(overrides: Record<string, unknown> = {}) {
    return {
        active: true,
        type: 'Episode',
        title: '第2集',
        seriesTitle: '测试剧集',
        season: 1,
        episode: 2,
        positionSeconds: 60,
        durationSeconds: 3600,
        paused: false,
        coverUrl: '/emby-cover/123.jpg',
        updatedAt: Date.now(),
        ...overrides
    };
}

async function setup(opts: { cached?: boolean } = {}): Promise<WatchHarness> {
    const { document } = parseHTML('<!doctype html><html><body><h2 class="book-brand"></h2><a class="brand-watch" data-brand-watch></a></body></html>');
    const iconEl = document.querySelector('[data-brand-watch]') as HTMLElement;

    const docListeners = new Map<string, Array<(...args: never[]) => void>>();
    const rawAdd = document.addEventListener.bind(document);
    document.addEventListener = ((type: string, cb: (...args: never[]) => void) => {
        const arr = docListeners.get(type) || [];
        arr.push(cb);
        docListeners.set(type, arr);
        rawAdd(type, cb as EventListener);
    }) as typeof document.addEventListener;

    const store = new Map<string, string>();
    if (opts.cached) {
        store.set(NOW_WATCHING_CACHE_KEY, JSON.stringify({ data: { ...makeActiveJson(), updatedAt: Date.now() }, savedAt: Date.now() }));
    }
    vi.stubGlobal('sessionStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
            store.set(k, v);
        },
        removeItem: (k: string) => {
            store.delete(k);
        }
    });
    vi.stubGlobal('document', document);

    const intervals = new Map<number, { cb: () => void; ms: number }>();
    let seq = 0;
    const win = {
        innerWidth: 1440,
        setInterval: (cb: () => void, ms: number) => {
            seq += 1;
            intervals.set(seq, { cb, ms });
            return seq;
        },
        clearInterval: (id: number) => {
            intervals.delete(id);
        },
        setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms) as unknown as number,
        clearTimeout: (id: number) => clearTimeout(id as unknown as NodeJS.Timeout),
        addEventListener: () => {},
        removeEventListener: () => {}
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
    });

    vi.resetModules();
    const mod = await import('../../src/lib/client/brand-watch');
    const cleanup = mod.initBrandWatch() as () => void;

    const icon = {
        dataset: iconEl.dataset as unknown as Record<string, string>,
        getAttribute: (k: string) => iconEl.getAttribute(k),
        setAttribute: (k: string, v: string) => iconEl.setAttribute(k, v)
    };

    return {
        cleanup: typeof cleanup === 'function' ? cleanup : () => {},
        intervals,
        docListeners,
        store,
        icon,
        document
    };
}

function liveClasses(doc: Document): boolean {
    return doc.documentElement.classList.contains('brand-watching');
}

describe('brand-watch 轮询状态机与清理/降级口径', () => {
    beforeEach(() => {
        captured.length = 0;
        mockListenTrack = null;
        listenSubs.clear();
        hideListenSpy.mockClear();
        vi.useFakeTimers();
        vi.setSystemTime(1_700_000_000_000);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('200 active:false → 清空 brand-watching 与缓存，并隐藏已展开的观影浮卡', async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ active: false }) }));
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup({ cached: true });
        // 缓存使首屏立即有 brand-watching（在首轮 fetch resolve 前断言）
        expect(liveClasses(h.document)).toBe(true);

        const pool = captured[0];
        const inst = pool.instances[0];
        inst.state.isVisible = true;
        await vi.advanceTimersByTimeAsync(0);

        expect(liveClasses(h.document)).toBe(false);
        expect(h.store.has(NOW_WATCHING_CACHE_KEY)).toBe(false);
        expect(inst.hide).toHaveBeenCalled();
        h.cleanup();
    });

    it('active:true 显示观影徽标并收起听歌浮卡；非 200/网络异常/非法类型保留上次状态，随后 200 active:false 才清理', async () => {
        let mode: 'active' | '503' | 'reject' | 'inactive' | 'series' = 'active';
        const fetchMock = vi.fn(async () => {
            if (mode === 'reject') throw new Error('network down');
            if (mode === '503') return { ok: false, status: 503, json: async () => ({}) };
            if (mode === 'inactive') return { ok: true, json: async () => ({ active: false }) };
            if (mode === 'series') return { ok: true, json: async () => makeActiveJson({ type: 'Series', title: '私人剧' }) };
            return { ok: true, json: async () => makeActiveJson() };
        });
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup();
        await vi.advanceTimersByTimeAsync(0);
        expect(liveClasses(h.document)).toBe(true);
        expect(hideListenSpy).toHaveBeenCalled();
        expect(h.icon.getAttribute('aria-label')).toContain('测试剧集');

        const pool = captured[0];
        const inst = pool.instances[0];
        inst.state.isVisible = true;
        (pool.options?.onShow as (i: Instance) => void)(inst);
        const card = (inst.setContent as ReturnType<typeof vi.fn>).mock.lastCall?.[0] as HTMLElement;
        expect(card.textContent).toContain('测试剧集');
        expect(card.textContent).toContain('S01E02');

        for (const m of ['503', 'reject', 'series'] as const) {
            mode = m;
            const poll = [...h.intervals.values()].find((x) => x.ms === 15000)!;
            poll.cb();
            await vi.advanceTimersByTimeAsync(0);
            expect(liveClasses(h.document)).toBe(true);
            expect(h.store.has(NOW_WATCHING_CACHE_KEY)).toBe(true);
            expect(inst.hide).not.toHaveBeenCalled();
        }

        // 正在看停止 → 200 active:false 清理；若 brand-listening 存在（本测试未开）由 CSS 自然回落
        mode = 'inactive';
        const poll = [...h.intervals.values()].find((x) => x.ms === 15000)!;
        poll.cb();
        await vi.advanceTimersByTimeAsync(0);
        expect(liveClasses(h.document)).toBe(false);
        expect(inst.hide).toHaveBeenCalled();
        h.cleanup();
    });

    it('正在看卡每秒原地补秒更新进度（不重绘海报），同时在听曲目变化原地更新「也在听」行', async () => {
        const now = 1_700_000_000_000;
        const fetchMock = vi.fn(async () => ({
            ok: true,
            json: async () => makeActiveJson({ positionSeconds: 60, durationSeconds: 600, updatedAt: now })
        }));
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup();
        await vi.advanceTimersByTimeAsync(0);

        const pool = captured[0];
        const inst = pool.instances[0];
        inst.state.isVisible = true;
        (pool.options?.onShow as (i: Instance) => void)(inst);
        const card = (inst.setContent as ReturnType<typeof vi.fn>).mock.lastCall?.[0] as HTMLElement;
        expect(card.querySelector('.bl-time')?.textContent).toBe('1:00 / 10:00');
        const posterBefore = card.querySelector('.bw-poster');
        const setContentCalls = (inst.setContent as ReturnType<typeof vi.fn>).mock.calls.length;

        // 推进假时钟 30s（期间 15s 轮询会触发 2 次，快照未变不重建 DOM），再手动触发 1s 进度定时器
        await vi.advanceTimersByTimeAsync(30_000);
        h.intervals.forEach((it) => {
            if (it.ms === 1000) it.cb();
        });
        expect(card.querySelector('.bl-time')?.textContent).toBe('1:30 / 10:00');
        expect(card.querySelector('.bw-poster')).toBe(posterBefore);
        // 轮询 positionSeconds 未变（签名相同）→ 不重建海报 DOM
        expect((inst.setContent as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setContentCalls);

        // 同时在听 → 出现「也在听」；停止听歌 → 该行隐藏
        mockListenTrack = { title: '绿光', artist: '孙燕姿' };
        listenSubs.forEach((cb) => cb());
        const also = card.querySelector('.bw-also') as HTMLElement;
        expect(also.hasAttribute('hidden')).toBe(false);
        expect(card.querySelector('.bw-also-text')?.textContent).toBe('也在听 绿光 · 孙燕姿');

        mockListenTrack = null;
        listenSubs.forEach((cb) => cb());
        expect(also.hasAttribute('hidden')).toBe(true);
        h.cleanup();
    });

    it('请求 8s 超时中止并保持上次状态、不叠加请求；页面隐藏暂停轮询；cleanup 完整清理', async () => {
        const signals: AbortSignal[] = [];
        let hanging = false;
        const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
            const signal = init?.signal as AbortSignal;
            signals.push(signal);
            if (hanging) {
                return new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
                });
            }
            return Promise.resolve({ ok: true, json: async () => makeActiveJson() });
        });
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup();
        await vi.advanceTimersByTimeAsync(0);
        expect(liveClasses(h.document)).toBe(true);

        const poll = [...h.intervals.values()].find((x) => x.ms === 15000)!;
        hanging = true;
        poll.cb();
        poll.cb();
        expect(signals.length).toBe(2); // 首次立即拉取 + 第 2 次手动 poll，第 3 次被 refreshing 跳过
        await vi.advanceTimersByTimeAsync(8000);
        expect(signals[1].aborted).toBe(true);
        expect(liveClasses(h.document)).toBe(true);

        // 页面隐藏时不发请求
        Object.defineProperty(h.document, 'visibilityState', { value: 'hidden', configurable: true });
        hanging = false;
        poll.cb();
        expect(signals.length).toBe(2);

        const beforeCleanupIntervals = h.intervals.size;
        expect(beforeCleanupIntervals).toBe(2);
        h.cleanup();
        expect(h.intervals.size).toBe(0);
        expect(captured[0].destroy).toHaveBeenCalled();
        expect(listenSubs.size).toBe(0);
    });

    it('astro:before-swap 把缓存中的观影状态提前带到 newDocument 根节点，过期/无缓存不带', async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ active: false }) }));
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup({ cached: true });
        const listeners = h.docListeners.get('astro:before-swap') || [];
        expect(listeners.length).toBeGreaterThan(0);

        const { document: nextDoc } = parseHTML('<!doctype html><html><body></body></html>');
        listeners.forEach((fn) => fn({ newDocument: nextDoc } as never));
        expect(nextDoc.documentElement.className.split(/\s+/)).toContain('brand-watching');

        // 清空缓存后再次交换 → 不挂 brand-watching
        const mod = await import('../../src/lib/brand-now-watching');
        mod.writeNowWatchingCache({ setItem: (k, v) => sessionStorage.setItem(k, v), removeItem: (k) => sessionStorage.removeItem(k) }, null);
        const { document: nextDoc2 } = parseHTML('<!doctype html><html><body></body></html>');
        listeners.forEach((fn) => fn({ newDocument: nextDoc2 } as never));
        expect(nextDoc2.documentElement.className.split(/\s+/)).not.toContain('brand-watching');
        h.cleanup();
    });
});
