import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW_WATCHING_CACHE_KEY } from '../../src/lib/brand-now-watching';

interface WatchHarness {
    cleanup: () => void;
    intervals: Map<number, { cb: () => void; ms: number }>;
    docListeners: Map<string, Array<(...args: never[]) => void>>;
    store: Map<string, string>;
    icon: { dataset: Record<string, string>; getAttribute: (k: string) => string | null; setAttribute: (k: string, v: string) => void };
    document: Document;
    getWatch: () => { paused: boolean; title: string } | null;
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

async function setup(opts: { cached?: boolean; cachedPaused?: boolean } = {}): Promise<WatchHarness> {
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
        store.set(
            NOW_WATCHING_CACHE_KEY,
            JSON.stringify({
                data: { ...makeActiveJson({ paused: Boolean(opts.cachedPaused) }), updatedAt: Date.now() },
                savedAt: Date.now()
            })
        );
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

    vi.resetModules();
    const mod = await import('../../src/lib/client/brand-watch');
    const storeMod = await import('../../src/lib/client/brand-status-store');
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
        document,
        getWatch: () => storeMod.getBrandWatchState()
    };
}

function hasClass(doc: Document, cls: string): boolean {
    return doc.documentElement.classList.contains(cls);
}

describe('brand-watch 轮询状态机与 5A 根类（brand-watching / brand-watch-paused）', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(1_700_000_000_000);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('200 active:false → 清空观影根类、暂停根类、缓存与 store 快照', async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ active: false }) }));
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup({ cached: true, cachedPaused: true });
        expect(hasClass(h.document, 'brand-watching')).toBe(true);
        expect(hasClass(h.document, 'brand-watch-paused')).toBe(true);

        await vi.advanceTimersByTimeAsync(0);

        expect(hasClass(h.document, 'brand-watching')).toBe(false);
        expect(hasClass(h.document, 'brand-watch-paused')).toBe(false);
        expect(h.store.has(NOW_WATCHING_CACHE_KEY)).toBe(false);
        expect(h.getWatch()).toBeNull();
        h.cleanup();
    });

    it('active:true 同步观影/暂停根类、aria 与 store；非 200/网络异常/非法类型保留上次状态，随后 200 active:false 才清理', async () => {
        let mode: 'active' | 'paused' | '503' | 'reject' | 'inactive' | 'series' = 'active';
        const fetchMock = vi.fn(async () => {
            if (mode === 'reject') throw new Error('network down');
            if (mode === '503') return { ok: false, status: 503, json: async () => ({}) };
            if (mode === 'inactive') return { ok: true, json: async () => ({ active: false }) };
            if (mode === 'series') return { ok: true, json: async () => makeActiveJson({ type: 'Series', title: '私人剧' }) };
            if (mode === 'paused') return { ok: true, json: async () => makeActiveJson({ paused: true }) };
            return { ok: true, json: async () => makeActiveJson() };
        });
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup();
        await vi.advanceTimersByTimeAsync(0);
        expect(hasClass(h.document, 'brand-watching')).toBe(true);
        expect(hasClass(h.document, 'brand-watch-paused')).toBe(false);
        expect(h.getWatch()?.title).toBe('测试剧集');

        mode = 'paused';
        const poll = [...h.intervals.values()].find((x) => x.ms === 15000)!;
        poll.cb();
        await vi.advanceTimersByTimeAsync(0);
        expect(hasClass(h.document, 'brand-watching')).toBe(true);
        expect(hasClass(h.document, 'brand-watch-paused')).toBe(true);
        expect(h.icon.getAttribute('aria-label')).toContain('已暂停观看');
        expect(h.getWatch()?.paused).toBe(true);

        for (const m of ['503', 'reject', 'series'] as const) {
            mode = m;
            poll.cb();
            await vi.advanceTimersByTimeAsync(0);
            expect(hasClass(h.document, 'brand-watching')).toBe(true);
            expect(hasClass(h.document, 'brand-watch-paused')).toBe(true);
            expect(h.store.has(NOW_WATCHING_CACHE_KEY)).toBe(true);
        }

        mode = 'inactive';
        poll.cb();
        await vi.advanceTimersByTimeAsync(0);
        expect(hasClass(h.document, 'brand-watching')).toBe(false);
        expect(hasClass(h.document, 'brand-watch-paused')).toBe(false);
        expect(h.getWatch()).toBeNull();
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
        expect(hasClass(h.document, 'brand-watching')).toBe(true);

        const poll = [...h.intervals.values()].find((x) => x.ms === 15000)!;
        hanging = true;
        poll.cb();
        poll.cb();
        expect(signals.length).toBe(2);
        await vi.advanceTimersByTimeAsync(8000);
        expect(signals[1].aborted).toBe(true);
        expect(hasClass(h.document, 'brand-watching')).toBe(true);

        Object.defineProperty(h.document, 'visibilityState', { value: 'hidden', configurable: true });
        hanging = false;
        poll.cb();
        expect(signals.length).toBe(2);

        expect(h.intervals.size).toBe(1);
        h.cleanup();
        expect(h.intervals.size).toBe(0);
        expect(h.getWatch()).toBeNull();
    });

    it('astro:before-swap 把缓存中的观影/暂停状态提前带到 newDocument 根节点，过期/无缓存不带', async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ active: false }) }));
        vi.stubGlobal('fetch', fetchMock);
        const h = await setup({ cached: true, cachedPaused: true });
        const listeners = h.docListeners.get('astro:before-swap') || [];
        expect(listeners.length).toBeGreaterThan(0);

        const { document: nextDoc } = parseHTML('<!doctype html><html><body></body></html>');
        listeners.forEach((fn) => fn({ newDocument: nextDoc } as never));
        expect(nextDoc.documentElement.classList.contains('brand-watching')).toBe(true);
        expect(nextDoc.documentElement.classList.contains('brand-watch-paused')).toBe(true);

        const mod = await import('../../src/lib/brand-now-watching');
        mod.writeNowWatchingCache({ setItem: (k, v) => sessionStorage.setItem(k, v), removeItem: (k) => sessionStorage.removeItem(k) }, null);
        const { document: nextDoc2 } = parseHTML('<!doctype html><html><body></body></html>');
        listeners.forEach((fn) => fn({ newDocument: nextDoc2 } as never));
        expect(nextDoc2.documentElement.classList.contains('brand-watching')).toBe(false);
        expect(nextDoc2.documentElement.classList.contains('brand-watch-paused')).toBe(false);
        h.cleanup();
    });
});
