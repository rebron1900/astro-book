import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Props } from 'tippy.js';
import type { Instance } from 'tippy.js';

interface CapturedPool {
    options?: Partial<Props>;
    instances: Instance[];
    destroy: ReturnType<typeof vi.fn>;
}

const captured: CapturedPool[] = [];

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
            create: (target: Element, opts?: Partial<Props>) => {
                pool.options = opts;
                return [makeInstance()];
            },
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

let lastCreatedCard: HTMLElement | null = null;
let simulatedCardLeft = 0;

function makeInstance(): Instance {
    const listeners = new Map<string, Event>();
    void listeners;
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

import { computeBrandListenAlign } from '../../src/lib/client/brand-listen';

afterEach(() => {
    captured.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('brand-listen 浮卡动态对齐纯函数', () => {
    it('图标隐藏（width=0，冷首屏无缓存 display:none）时安全返回 [0, 2]，不泄露 brandLeft 偏移', () => {
        const r = computeBrandListenAlign({
            iconLeft: 0,
            iconWidth: 0,
            brandLeft: 320,
            viewportWidth: 1440
        });
        expect(r.offset).toEqual([0, 2]);
        expect(r.arrowX).toBe(143);
    });

    it('图标显现后动态返回负偏移使卡片左沿对齐 brand 左沿，且箭头指向徽标中心', () => {
        const r = computeBrandListenAlign({
            iconLeft: 246,
            iconWidth: 24,
            brandLeft: 48,
            viewportWidth: 1440,
            cardWidth: 286
        });
        // 卡片目标左沿 = 48；相对 iconLeft=246 的 skidding = -198
        expect(r.offset).toEqual([-198, 2]);
        // 箭头相对卡片左沿 = (246 + 12) - 48 = 210
        expect(r.arrowX).toBe(210);
    });

    it('小屏与贴边场景钳制在视口 12px 内且箭头不溢出圆角区', () => {
        const narrow = computeBrandListenAlign({
            iconLeft: 270,
            iconWidth: 20,
            brandLeft: 100,
            viewportWidth: 320,
            cardWidth: 286
        });
        // maxLeft = 320 - 286 - 12 = 22；目标左沿钳制到 22
        expect(narrow.offset[0]).toBeCloseTo(22 - 270, 6);
        expect(narrow.arrowX).toBeGreaterThanOrEqual(22);
        expect(narrow.arrowX).toBeLessThanOrEqual(286 - 22);

        const leftClamped = computeBrandListenAlign({
            iconLeft: 30,
            iconWidth: 20,
            brandLeft: -30,
            viewportWidth: 1280
        });
        expect(leftClamped.offset).toEqual([12 - 30, 2]);
    });

    it('无 brand 元素或视口宽度异常时走安全兜底', () => {
        expect(computeBrandListenAlign({ iconLeft: 80, iconWidth: 20, brandLeft: null, viewportWidth: 1280 }).offset).toEqual([
            0, 2
        ]);
        expect(computeBrandListenAlign({ iconLeft: 80, iconWidth: 20, brandLeft: 20, viewportWidth: 0 }).offset).toEqual([
            0, 2
        ]);
    });
});

describe('brand-listen initBrandListen 动态 offset 与生命周期回归', () => {
    beforeEach(() => {
        captured.length = 0;
        lastCreatedCard = null;
        simulatedCardLeft = 0;
    });

    it('options.offset 是函数而非静态元组；从隐藏态切到在播显现后每次调用重算实时偏移与箭头', async () => {
        const { document, window } = parseHTML(
            `<!doctype html><html><body><h2 class="book-brand"></h2><a data-brand-listen data-lb-user="tester"></a></body></html>`
        ) as unknown as { document: Document; window: Window & typeof globalThis };
        const brand = document.querySelector('.book-brand') as HTMLElement;
        const icon = document.querySelector('[data-brand-listen]') as HTMLElement;

        let iconRect = { left: 0, width: 0 }; // 初始 display:none
        brand.getBoundingClientRect = () => ({ left: 64, width: 280, top: 10, height: 50, right: 344, bottom: 60 }) as DOMRect;
        icon.getBoundingClientRect = () =>
            ({
                left: iconRect.left,
                width: iconRect.width,
                top: 20,
                height: 24,
                right: iconRect.left + iconRect.width,
                bottom: 44
            }) as DOMRect;

        const rafCallbacks: FrameRequestCallback[] = [];
        const win = {
            innerWidth: 1440,
            innerHeight: 900,
            setInterval: vi.fn(() => 1),
            clearInterval: vi.fn(),
            setTimeout: (cb: () => void) => setTimeout(cb, 0),
            clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
            addEventListener: () => {},
            removeEventListener: () => {},
            requestAnimationFrame: (cb: FrameRequestCallback) => {
                rafCallbacks.push(cb);
                return rafCallbacks.length;
            }
        };

        const classes = new Set<string>();
        document.documentElement.classList.toggle = ((name: string, force?: boolean) => {
            const on = force ?? !classes.has(name);
            if (on) classes.add(name);
            else classes.delete(name);
            return on;
        }) as typeof document.documentElement.classList.toggle;

        const store = new Map<string, string>();
        vi.stubGlobal('sessionStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => store.set(k, v),
            removeItem: (k: string) => store.delete(k)
        });
        vi.stubGlobal('document', document);
        vi.stubGlobal('window', win);
        vi.stubGlobal('requestAnimationFrame', win.requestAnimationFrame);

        const fetchMock = vi.fn(async () => ({
            ok: true,
            json: async () => ({
                payload: {
                    listens: [
                        {
                            track_metadata: { track_name: '你走以后1.0', artist_name: '王恩信Est' },
                            mbid_mapping: {}
                        }
                    ]
                }
            })
        }));
        vi.stubGlobal('fetch', fetchMock);

        const mod = await import('../../src/lib/client/brand-listen');
        const cleanup = mod.initBrandListen() as () => void;
        const pool = captured[0];
        expect(pool).toBeDefined();
        const offsetOpt = pool.options?.offset;
        expect(typeof offsetOpt).toBe('function');
        const offsetFn = offsetOpt as (arg: { popper: { width: number; height: number } }) => [number, number];
        const ctx = {
            placement: 'bottom-start' as const,
            reference: { width: 24, height: 24 },
            popper: { width: 286, height: 120 }
        };

        // 1. 初始化时图标仍隐藏：offset 动态计算必须兜底 [0, 2]
        expect(offsetFn(ctx)).toEqual([0, 2]);

        // 2. ListenBrainz 返回在播曲目 → brand-listening 加上、图标显现
        await vi.waitFor(() => expect(classes.has('brand-listening')).toBe(true));
        iconRect = { left: 270, width: 24 }; // 徽标中心 = 282
        const liveOffset = offsetFn(ctx);
        expect(liveOffset).toEqual([64 - 270, 2]); // 卡片目标左沿 64 - iconLeft 270 = -206
        // Popper bottom-start 基准点 x = iconLeft(270)，加 skidding 后 popper/card left = 64
        simulatedCardLeft = iconRect.left + liveOffset[0];
        expect(simulatedCardLeft).toBe(64);

        // 3. onShow 调用 popperInstance.update() 并按卡片实际左沿重算 arrowX
        const inst = pool.instances[0];
        (pool.options?.onShow as (instance: Instance) => void)(inst);
        expect(inst.popperInstance?.update).toHaveBeenCalled();
        for (const cb of rafCallbacks.splice(0)) cb(0);
        await Promise.resolve();
        await Promise.resolve();

        const card = lastCreatedCard as HTMLElement;
        expect(card).not.toBeNull();
        // 箭头相对卡片左沿 = 徽标中心(282) - 卡片左沿(64) = 218
        expect(Number(card.dataset.arrowX)).toBeCloseTo(218, 5);

        // 4. 模拟窗口 resize 后徽标与 brand 左沿移动，再次计算立即反映新位置
        win.innerWidth = 1280;
        iconRect = { left: 150, width: 24 };
        brand.getBoundingClientRect = () => ({ left: 20, width: 200, top: 10, height: 50, right: 220, bottom: 60 }) as DOMRect;
        const resizedOffset = offsetFn(ctx);
        expect(resizedOffset).toEqual([20 - 150, 2]);

        cleanup();
        expect(pool.destroy).toHaveBeenCalled();
    });
});
