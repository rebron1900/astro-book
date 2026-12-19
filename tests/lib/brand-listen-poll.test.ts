import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('tippy.js', () => ({
    default: () => ({ state: { isVisible: false }, destroy: vi.fn(), setContent: vi.fn() })
}));

interface Harness {
    intervalCb: () => void;
    cleanup: () => void;
    classListToggles: Array<[string, boolean]>;
}

async function setup() {
    const classListToggles: Array<[string, boolean]> = [];
    const icon = {
        dataset: { lbUser: 'tester' } as Record<string, string>,
        setAttribute: vi.fn()
    };
    const winListeners: Record<string, Array<() => void>> = {};
    let intervalSeq = 0;
    const intervals = new Map<number, { cb: () => void; ms: number }>();
    const doc = {
        visibilityState: 'visible',
        documentElement: {
            classList: {
                toggle: (name: string, on: boolean) => {
                    classListToggles.push([name, on]);
                }
            }
        },
        querySelectorAll: () => [icon],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
    };
    const store = new Map<string, string>();
    const sessionStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
            store.set(k, v);
        },
        removeItem: (k: string) => {
            store.delete(k);
        }
    };
    const win = {
        setInterval: (cb: () => void, ms: number) => {
            intervalSeq += 1;
            intervals.set(intervalSeq, { cb, ms });
            return intervalSeq;
        },
        clearInterval: (id: number) => {
            intervals.delete(id);
        },
        setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms) as unknown as number,
        clearTimeout: (id: number) => clearTimeout(id as unknown as NodeJS.Timeout),
        addEventListener: (name: string, cb: () => void) => {
            (winListeners[name] ||= []).push(cb);
        },
        removeEventListener: (name: string, cb: () => void) => {
            winListeners[name] = (winListeners[name] || []).filter((x) => x !== cb);
        }
    };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('sessionStorage', sessionStorage);

    const mod = await import('../../src/lib/client/brand-listen');
    const cleanup = mod.initBrandListen();
    const poll = [...intervals.values()].find((x) => x.ms === 15000);
    if (!poll) throw new Error('poll interval not registered');
    return { intervalCb: poll.cb, cleanup: typeof cleanup === 'function' ? cleanup : () => {}, classListToggles };
}

const signals: AbortSignal[] = [];

function hangingFetch(): ReturnType<typeof vi.fn> {
    return vi.fn((_url: string, init?: RequestInit) => {
        const signal = init?.signal as AbortSignal;
        signals.push(signal);
        return new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
    });
}

describe('brand-listen 轮询加固', () => {
    beforeEach(() => {
        signals.length = 0;
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('上一轮未结束时跳过新轮询，不叠加请求', async () => {
        const fetchMock = hangingFetch();
        vi.stubGlobal('fetch', fetchMock);
        const h: Harness = await setup();
        expect(fetchMock).toHaveBeenCalledTimes(1);

        h.intervalCb();
        h.intervalCb();
        expect(fetchMock).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(8000);
        expect(signals[0].aborted).toBe(true);

        h.intervalCb();
        expect(fetchMock).toHaveBeenCalledTimes(2);
        h.cleanup();
    });

    it('单次请求 8 秒超时后中止并保持上一首状态，随后可继续轮询', async () => {
        const okFetch = vi.fn((_url: string, init?: RequestInit) => {
            const signal = init?.signal as AbortSignal;
            signals.push(signal);
            return Promise.resolve({
                ok: true,
                json: async () => ({
                    payload: {
                        listens: [{ track_metadata: { track_name: 'Song', artist_name: 'Artist' }, mbid_mapping: {} }]
                    }
                })
            });
        });
        vi.stubGlobal('fetch', okFetch);
        const h: Harness = await setup();
        await vi.advanceTimersByTimeAsync(0);
        expect(h.classListToggles.some(([name, on]) => name === 'brand-listening' && on)).toBe(true);
        const togglesAfterSuccess = h.classListToggles.length;

        const hanging = hangingFetch();
        vi.stubGlobal('fetch', hanging);
        h.intervalCb();
        expect(hanging).toHaveBeenCalledTimes(1);
        const pendingSignal = signals[signals.length - 1];
        expect(pendingSignal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(8000);
        expect(pendingSignal.aborted).toBe(true);
        // 失败/超时不改状态，沿用上一首
        expect(h.classListToggles.length).toBe(togglesAfterSuccess);

        // 超时结束后 refreshing 已复位，下一轮可继续请求
        h.intervalCb();
        expect(hanging).toHaveBeenCalledTimes(2);
        h.cleanup();
    });
});
