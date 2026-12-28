import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Props } from 'tippy.js';
import type { Instance } from 'tippy.js';
import { initBrandStatusTooltip } from '../../src/lib/client/brand-status-tooltip';
import { setBrandListenState, setBrandWatchState } from '../../src/lib/client/brand-status-store';
import type { MusicTipData } from '../../src/lib/client/music-player';
import type { NowWatchingData } from '../../src/lib/brand-now-watching';

const pools: Array<{
    options?: Partial<Props>;
    instances: Instance[];
    destroy: ReturnType<typeof vi.fn>;
}> = [];

vi.mock('../../src/lib/client/tippy', () => ({
    createScopedTippyPool: () => {
        const pool = {
            options: undefined as Partial<Props> | undefined,
            instances: [] as Instance[],
            destroy: vi.fn(() => {
                pool.instances.forEach((i) => {
                    i.state.isDestroyed = true;
                });
            })
        };
        pools.push(pool);
        return {
            createOne: (_target: Element, opts?: Partial<Props>) => {
                pool.options = opts;
                const inst = {
                    state: { isVisible: false, isDestroyed: false },
                    setContent: vi.fn(),
                    hide: vi.fn(() => {
                        inst.state.isVisible = false;
                    }),
                    popperInstance: { update: vi.fn(() => Promise.resolve()) },
                    destroy: vi.fn()
                } as unknown as Instance;
                pool.instances.push(inst);
                return inst;
            },
            instances: () => pool.instances.filter((i) => !i.state.isDestroyed),
            destroy: pool.destroy
        };
    }
}));

function makeWatch(overrides: Partial<NowWatchingData> = {}): NowWatchingData {
    return {
        type: 'Movie',
        title: '沙丘 2',
        episodeTitle: '',
        seriesTitle: '',
        positionSeconds: 100,
        durationSeconds: 1000,
        paused: false,
        coverUrl: '',
        updatedAt: Date.now(),
        hue: 20,
        ...overrides
    };
}

function makeTrack(overrides: Partial<MusicTipData> = {}): MusicTipData {
    return {
        title: '绿光',
        artist: '孙燕姿',
        album: '风筝',
        duration: 191,
        plays: 1,
        time: '',
        src: 'Navidrome',
        cover: '',
        hue: 150,
        now: true,
        ...overrides
    };
}

let intervalCb: (() => void) | null = null;

describe('统一单气泡控制器原地更新与生命周期', () => {
    beforeEach(() => {
        pools.length = 0;
        intervalCb = null;
        setBrandListenState(null, 0);
        setBrandWatchState(null);
        const { document } = parseHTML('<!doctype html><html><body><span class="brand-badge" data-brand-badge></span></body></html>');
        vi.stubGlobal('document', document);
        vi.stubGlobal('window', {
            innerWidth: 1440,
            setInterval: (cb: () => void) => {
                intervalCb = cb;
                return 7;
            },
            clearInterval: vi.fn(),
            requestAnimationFrame: undefined
        });
    });

    afterEach(() => {
        setBrandListenState(null, 0);
        setBrandWatchState(null);
        vi.unstubAllGlobals();
    });

    it('空闲蓝勾不弹浮卡；双播开启单卡双段，单边停播原地移除对应段且不重建存活段或重复 setContent，全部停播收起', () => {
        const cleanup = initBrandStatusTooltip() as () => void;
        const pool = pools[0];
        expect(pools).toHaveLength(1);
        expect(pool.instances).toHaveLength(1);
        const inst = pool.instances[0];
        const onShow = pool.options?.onShow as (i: Instance) => unknown;

        // 空闲
        expect(onShow(inst)).toBe(false);
        inst.state.isVisible = false;

        // 双播
        setBrandListenState(makeTrack(), Date.now() - 10_000);
        setBrandWatchState(makeWatch());
        inst.state.isVisible = true;
        onShow(inst);
        const card = (inst.setContent as ReturnType<typeof vi.fn>).mock.lastCall![0] as HTMLElement;
        expect(card.querySelectorAll('.bs-sec')).toHaveLength(2);
        const watchSecBefore = card.querySelector('[data-bs-section="watch"]')!;
        const setCallsBefore = (inst.setContent as ReturnType<typeof vi.fn>).mock.calls.length;

        // 听歌停播：原地移除音乐段，不重新 setContent
        setBrandListenState(null, 0);
        expect((inst.setContent as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setCallsBefore);
        expect(card.querySelector('[data-bs-section="listen"]')).toBeNull();
        expect(card.querySelector('[data-bs-section="watch"]')).toBe(watchSecBefore);
        expect(inst.hide).not.toHaveBeenCalled();

        // 音乐恢复再切观影暂停：双段保留，观影段标已暂停
        setBrandListenState(makeTrack(), Date.now() - 10_000);
        setBrandWatchState(makeWatch({ paused: true }));
        expect(card.querySelectorAll('.bs-sec')).toHaveLength(2);
        expect(card.querySelector('[data-bs-section="watch"] .bs-kind-text')?.textContent).toBe('观影已暂停');

        // 观影停播：只剩音乐段，卡片仍可见
        setBrandWatchState(null);
        expect(card.querySelector('[data-bs-section="watch"]')).toBeNull();
        expect(card.querySelectorAll('.bs-sec')).toHaveLength(1);
        expect(inst.hide).not.toHaveBeenCalled();

        // 音乐也停播：收起浮层
        setBrandListenState(null, 0);
        expect(inst.hide).toHaveBeenCalledTimes(1);
        expect(inst.state.isVisible).toBe(false);

        cleanup();
        expect(pool.destroy).toHaveBeenCalled();
    });

    it('每秒进度定时器原地刷新存活段进度；cleanup 退订后状态变化不再触发更新', () => {
        const now = Date.now();
        vi.useFakeTimers();
        vi.setSystemTime(now);
        try {
            const cleanup = initBrandStatusTooltip() as () => void;
            const inst = pools[0].instances[0];
            setBrandWatchState(makeWatch({ positionSeconds: 60, updatedAt: now, durationSeconds: 600 }));
            inst.state.isVisible = true;
            (pools[0].options?.onShow as (i: Instance) => void)(inst);
            const card = (inst.setContent as ReturnType<typeof vi.fn>).mock.lastCall![0] as HTMLElement;
            expect(card.querySelector('.bl-time')?.textContent).toBe('1:00 / 10:00');

            vi.setSystemTime(now + 30_000);
            intervalCb?.();
            expect(card.querySelector('.bl-time')?.textContent).toBe('1:30 / 10:00');
            expect(inst.popperInstance?.update).toHaveBeenCalledTimes(1); // 仅 onShow 定位一次，进度 tick 不抖浮层

            cleanup();
            expect(pools[0].destroy).toHaveBeenCalled();
            setBrandWatchState(null);
            expect(inst.hide).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
});
