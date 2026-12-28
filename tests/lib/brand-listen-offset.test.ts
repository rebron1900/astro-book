import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Props } from 'tippy.js';
import type { Instance } from 'tippy.js';
import { computeBrandListenAlign } from '../../src/lib/client/brand-listen';
import { initBrandStatusTooltip } from '../../src/lib/client/brand-status-tooltip';
import { setBrandListenState, setBrandWatchState } from '../../src/lib/client/brand-status-store';

interface CapturedPool {
    target?: Element;
    options?: Partial<Props>;
    instances: Instance[];
    destroy: ReturnType<typeof vi.fn>;
}

const captured: CapturedPool[] = [];
let lastCreatedCard: HTMLElement | null = null;
let simulatedCardLeft = 0;

function makeInstance(): Instance {
    const inst = {
        state: { isVisible: false, isDestroyed: false, isMounted: false },
        setContent: vi.fn((content: unknown) => {
            if (content && typeof (content as HTMLElement).getBoundingClientRect === 'function') {
                const card = content as HTMLElement;
                lastCreatedCard = card;
                card.getBoundingClientRect = () =>
                    ({
                        left: simulatedCardLeft,
                        top: 80,
                        width: 286,
                        height: 120,
                        right: simulatedCardLeft + 286,
                        bottom: 200
                    }) as DOMRect;
            }
        }),
        popperInstance: { update: vi.fn(() => Promise.resolve()) },
        destroy: vi.fn(),
        hide: vi.fn(),
        show: vi.fn()
    } as unknown as Instance;
    return inst;
}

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
            createOne: (target: Element, opts?: Partial<Props>) => {
                pool.target = target;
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

afterEach(() => {
    setBrandListenState(null, 0);
    setBrandWatchState(null);
    captured.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('brand-listen 浮卡动态对齐纯函数', () => {
    it('图标隐藏（width=0）时安全返回 [0, 2]，不泄露 brandLeft 偏移', () => {
        const r = computeBrandListenAlign({ iconLeft: 0, iconWidth: 0, brandLeft: 320, viewportWidth: 1440 });
        expect(r.offset).toEqual([0, 2]);
        expect(r.arrowX).toBe(143);
    });

    it('图标显现后动态返回负偏移使卡片左沿对齐 brand 左沿，且箭头指向徽标中心', () => {
        const r = computeBrandListenAlign({ iconLeft: 246, iconWidth: 24, brandLeft: 48, viewportWidth: 1440, cardWidth: 286 });
        expect(r.offset).toEqual([-198, 2]);
        expect(r.arrowX).toBe(210);
    });

    it('小屏与贴边场景钳制在视口 12px 内且箭头不溢出圆角区', () => {
        const narrow = computeBrandListenAlign({ iconLeft: 270, iconWidth: 20, brandLeft: 100, viewportWidth: 320, cardWidth: 286 });
        expect(narrow.offset[0]).toBeCloseTo(22 - 270, 6);
        expect(narrow.arrowX).toBeGreaterThanOrEqual(22);
        expect(narrow.arrowX).toBeLessThanOrEqual(286 - 22);

        const leftClamped = computeBrandListenAlign({ iconLeft: 30, iconWidth: 20, brandLeft: -30, viewportWidth: 1280 });
        expect(leftClamped.offset).toEqual([12 - 30, 2]);
    });

    it('无 brand 元素或视口宽度异常时走安全兜底', () => {
        expect(computeBrandListenAlign({ iconLeft: 80, iconWidth: 20, brandLeft: null, viewportWidth: 1280 }).offset).toEqual([0, 2]);
        expect(computeBrandListenAlign({ iconLeft: 80, iconWidth: 20, brandLeft: 20, viewportWidth: 0 }).offset).toEqual([0, 2]);
    });
});

describe('统一单气泡动态 offset 与生命周期', () => {
    beforeEach(() => {
        captured.length = 0;
        lastCreatedCard = null;
        simulatedCardLeft = 0;
        setBrandListenState(null, 0);
        setBrandWatchState(null);
    });

    it('只绑定固定槽位 [data-brand-badge] 一次，offset 动态读取徽标实时 rect 并对齐箭头', async () => {
        const { document } = parseHTML(
            `<!doctype html><html><body><h2 class="book-brand"></h2><span class="brand-badge" data-brand-badge><a data-brand-listen></a><a data-brand-watch></a></span></body></html>`
        );
        const brand = document.querySelector('.book-brand') as HTMLElement;
        const badge = document.querySelector('[data-brand-badge]') as HTMLElement;

        let rect = { left: 0, width: 0 };
        brand.getBoundingClientRect = () => ({ left: 64, width: 280, top: 10, height: 50, right: 344, bottom: 60 }) as DOMRect;
        badge.getBoundingClientRect = () => ({ left: rect.left, width: rect.width, top: 20, height: 20, right: rect.left + rect.width, bottom: 40 }) as DOMRect;

        const rafCallbacks: FrameRequestCallback[] = [];
        vi.stubGlobal('window', {
            innerWidth: 1440,
            innerHeight: 900,
            setInterval: vi.fn(() => 1),
            clearInterval: vi.fn(),
            setTimeout: (cb: () => void) => setTimeout(cb, 0),
            clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
            addEventListener: () => {},
            removeEventListener: () => {}
        });
        vi.stubGlobal('document', document);
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            rafCallbacks.push(cb);
            return rafCallbacks.length;
        });

        const cleanup = initBrandStatusTooltip() as () => void;
        const pool = captured[0];
        expect(pool).toBeDefined();
        expect(pool.target).toBe(badge);
        expect(captured).toHaveLength(1);
        const offsetFn = pool.options?.offset as (arg: { popper: { width: number; height: number } }) => [number, number];
        const ctx = { placement: 'bottom-start' as const, reference: { width: 24, height: 24 }, popper: { width: 286, height: 120 } };

        expect(offsetFn(ctx)).toEqual([0, 2]);

        setBrandListenState(
            { title: '歌', artist: '人', album: '', duration: 200, plays: 1, time: '', src: 'ListenBrainz', cover: '', hue: 10, elapsed: 0 },
            Date.now()
        );
        rect = { left: 270, width: 24 };
        const liveOffset = offsetFn(ctx);
        expect(liveOffset).toEqual([64 - 270, 2]);
        simulatedCardLeft = rect.left + liveOffset[0];
        expect(simulatedCardLeft).toBe(64);

        const inst = pool.instances[0];
        inst.state.isVisible = true;
        (pool.options?.onShow as (instance: Instance) => unknown)(inst);
        expect(inst.popperInstance?.update).toHaveBeenCalled();
        for (const cb of rafCallbacks.splice(0)) cb(0);
        await Promise.resolve();
        await Promise.resolve();

        const card = lastCreatedCard as HTMLElement;
        expect(card).not.toBeNull();
        // 徽标中心 = 270 + 12 = 282；卡片左沿 = 64 -> arrowX = 218
        expect(Number(card.dataset.arrowX)).toBeCloseTo(218, 5);

        winResize(1280);
        rect = { left: 150, width: 24 };
        expect(offsetFn(ctx)).toEqual([20 - 150, 2]);

        cleanup();
        expect(pool.destroy).toHaveBeenCalled();

        function winResize(w: number) {
            (globalThis.window as unknown as { innerWidth: number }).innerWidth = w;
            brand.getBoundingClientRect = () => ({ left: 20, width: 200, top: 10, height: 50, right: 220, bottom: 60 }) as DOMRect;
        }
    });
});
