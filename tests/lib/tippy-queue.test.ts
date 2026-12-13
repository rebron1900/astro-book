import { beforeEach, describe, expect, it, vi } from 'vitest';

const { created } = vi.hoisted(() => ({
    created: [] as Array<{ state: { isDestroyed: boolean } }>
}));

vi.mock('tippy.js', () => ({
    default: vi.fn(() => {
        const instance: { state: { isDestroyed: boolean }; destroy: ReturnType<typeof vi.fn> } = {
            state: { isDestroyed: false },
            destroy: vi.fn()
        };
        instance.destroy.mockImplementation(() => {
            instance.state.isDestroyed = true;
        });
        created.push(instance);
        return instance;
    })
}));

import { createTippy, destroyAllTippy, pruneDestroyedTippy } from '../../src/lib/client/tippy';

describe('tippy 全局实例队列', () => {
    beforeEach(() => {
        destroyAllTippy();
        created.length = 0;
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
});
