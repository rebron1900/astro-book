import { beforeEach, describe, expect, it, vi } from 'vitest';

const { created, delegateMock, hideAllMock } = vi.hoisted(() => ({
    created: [] as Array<{ state: { isDestroyed: boolean }; destroy: ReturnType<typeof vi.fn> }>,
    delegateMock: vi.fn((target: unknown, options: unknown) => ({ target, options, destroy: vi.fn() })),
    hideAllMock: vi.fn()
}));

const makeMockInstance = () => {
    const instance: { state: { isDestroyed: boolean }; destroy: ReturnType<typeof vi.fn> } = {
        state: { isDestroyed: false },
        destroy: vi.fn()
    };
    instance.destroy.mockImplementation(() => {
        instance.state.isDestroyed = true;
    });
    created.push(instance);
    return instance;
};

vi.mock('tippy.js', () => ({
    default: vi.fn((targets: unknown) => {
        if (Array.isArray(targets)) return targets.map(() => makeMockInstance());
        return makeMockInstance();
    }),
    delegate: delegateMock,
    hideAll: hideAllMock
}));

import {
    createScopedTippyPool,
    createTippy,
    createTippyDelegate,
    destroyAllTippy,
    hideAllTippy,
    pruneDestroyedTippy,
    VIEWPORT_POPPER_OPTIONS
} from '../../src/lib/client/tippy';

describe('tippy 全局实例队列与作用域池', () => {
    beforeEach(() => {
        destroyAllTippy();
        created.length = 0;
        delegateMock.mockClear();
        hideAllMock.mockClear();
    });

    it('剔除已销毁实例，保留存活实例与顺序', () => {
        const aliveA = { state: { isDestroyed: false } };
        const dead = { state: { isDestroyed: true } };
        const aliveB = { state: { isDestroyed: false } };
        const list = [aliveA, dead, aliveB];

        expect(pruneDestroyedTippy(list)).toBe(list);
        expect(list).toEqual([aliveA, aliveB]);
    });

    it('分组标题反复重建不会挤占常驻 tippy', () => {
        const credit = createTippy('credit')[0];
        const persistent = Array.from({ length: 10 }, () => createTippy('persistent')[0]);

        for (let round = 0; round < 3; round += 1) {
            const labels = Array.from({ length: 55 }, () => createTippy('label')[0]);
            // 模拟 destroyLabelTips()：tippy.destroy() 只置 isDestroyed，不自动出队
            labels.forEach((label) => label.destroy());
        }

        expect(credit.state.isDestroyed).toBe(false);
        expect(persistent.every((instance) => !instance.state.isDestroyed)).toBe(true);
    });

    it('createScopedTippyPool 维护独立作用域，不挤占全局 80 条队列，且 destroy() 彻底清理', () => {
        const pool = createScopedTippyPool();
        const scopedA = pool.createOne({} as Element);
        const scopedB = pool.createOne({} as Element);

        expect(scopedA).not.toBeNull();
        expect(scopedB).not.toBeNull();
        expect(pool.instances()).toHaveLength(2);

        // 即使全局池创建超过 80 条并全部 destroyAllTippy()，独立池实例也不受影响
        for (let i = 0; i < 90; i += 1) createTippy(`global-${i}`);
        destroyAllTippy();

        expect(scopedA!.state.isDestroyed).toBe(false);
        expect(scopedB!.state.isDestroyed).toBe(false);
        expect(pool.instances()).toHaveLength(2);

        // 手动销毁单个实例后 instances() 自动剔除
        scopedA!.destroy();
        expect(pool.instances()).toEqual([scopedB]);

        // pool.destroy() 销毁剩余存活实例并清空池，重复调用安全幂等
        pool.destroy();
        expect(scopedB!.state.isDestroyed).toBe(true);
        expect(pool.instances()).toHaveLength(0);
        expect(() => pool.destroy()).not.toThrow();
    });

    it('多个 createScopedTippyPool 彼此隔离，且支持批量数组目标创建', () => {
        const poolA = createScopedTippyPool();
        const poolB = createScopedTippyPool();

        const batchA = poolA.create([{} as Element, {} as Element]);
        const singleB = poolB.createOne({} as Element);

        expect(batchA).toHaveLength(2);
        expect(poolA.instances()).toHaveLength(2);
        expect(poolB.instances()).toHaveLength(1);

        // 销毁 poolA 不影响 poolB
        poolA.destroy();
        expect(batchA.every((inst) => inst.state.isDestroyed)).toBe(true);
        expect(poolA.instances()).toHaveLength(0);
        expect(singleB!.state.isDestroyed).toBe(false);
        expect(poolB.instances()).toHaveLength(1);

        poolB.destroy();
        expect(singleB!.state.isDestroyed).toBe(true);
        expect(poolB.instances()).toHaveLength(0);
    });

    it('createTippyDelegate 与 hideAllTippy 正确透传底层调用', () => {
        const host = {} as Element;
        const opts = { target: '[data-tip]', allowHTML: true };
        createTippyDelegate(host, opts);
        expect(delegateMock).toHaveBeenCalledWith(host, opts);

        hideAllTippy({ duration: 0 });
        expect(hideAllMock).toHaveBeenCalledWith({ duration: 0 });
    });

    it('VIEWPORT_POPPER_OPTIONS 声明视口翻转与防溢出边界', () => {
        expect(VIEWPORT_POPPER_OPTIONS.modifiers).toEqual([
            { name: 'flip', options: { boundary: 'viewport', padding: 8 } },
            { name: 'preventOverflow', options: { boundary: 'viewport', padding: 8 } }
        ]);
    });
});
