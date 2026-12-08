import { describe, expect, it, vi } from 'vitest';
import { computeFilterChipScrollLeft, scrollActiveFilterChip } from '../../src/lib/client/filter-chips';

function mockContainer(opts: {
    clientWidth: number;
    scrollWidth: number;
    scrollLeft?: number;
    left?: number;
    activeChip?: HTMLElement | null;
}) {
    const calls: Array<{ left?: number; behavior?: ScrollBehavior }> = [];
    const el = {
        clientWidth: opts.clientWidth,
        scrollWidth: opts.scrollWidth,
        scrollLeft: opts.scrollLeft ?? 0,
        getBoundingClientRect: () => ({ left: opts.left ?? 16, width: opts.clientWidth }) as DOMRect,
        querySelector: vi.fn(() => opts.activeChip ?? null),
        scrollTo: vi.fn((arg: ScrollToOptions) => {
            calls.push({ left: arg.left, behavior: arg.behavior });
            if (typeof arg.left === 'number') el.scrollLeft = arg.left;
        })
    };
    return { el: el as unknown as HTMLElement, calls };
}

function mockChip(left: number, width: number): HTMLElement {
    return {
        getBoundingClientRect: () => ({ left, width }) as DOMRect
    } as unknown as HTMLElement;
}

describe('filter-chips 移动端居中聚焦', () => {
    it('容器没有横向溢出时返回 null，不触发滚动', () => {
        const chip = mockChip(120, 60);
        const { el } = mockContainer({ clientWidth: 400, scrollWidth: 400, activeChip: chip });
        expect(computeFilterChipScrollLeft(el, chip)).toBeNull();
        expect(scrollActiveFilterChip(el)).toBe(false);
    });

    it('将右侧溢出的选中筛选器居中滚动到可视区', () => {
        // 容器宽 300、内容宽 620、容器左缘 16、当前 scrollLeft=0
        // chip 在容器内相对位置 = 360 - 16 = 344，宽 80 -> 居中需要 scrollLeft = 344 - (300 - 80)/2 = 234
        const chip = mockChip(360, 80);
        const { el, calls } = mockContainer({ clientWidth: 300, scrollWidth: 620, scrollLeft: 0, left: 16, activeChip: chip });
        expect(computeFilterChipScrollLeft(el, chip)).toBe(234);
        expect(scrollActiveFilterChip(el, { behavior: 'instant' })).toBe(true);
        expect(calls).toEqual([{ left: 234, behavior: 'instant' }]);
    });

    it('选中最左侧或最右侧筛选器时正确钳位在 [0, maxScroll]', () => {
        const first = mockChip(16, 60);
        const leftBox = mockContainer({ clientWidth: 300, scrollWidth: 620, scrollLeft: 120, left: 16, activeChip: first });
        // 即使容器先右滑了 120，选中最左项也会算回 0
        // first 当前屏幕 left=16 对应 scroll 内坐标 120，若其真在最左端则屏幕 left = 16 - 120 = -104
        const trueFirst = mockChip(-104, 60);
        expect(computeFilterChipScrollLeft(leftBox.el, trueFirst)).toBe(0);

        const last = mockChip(560, 76);
        const rightBox = mockContainer({ clientWidth: 300, scrollWidth: 620, scrollLeft: 0, left: 16, activeChip: last });
        expect(computeFilterChipScrollLeft(rightBox.el, last)).toBe(320);
    });

    it('已有水平滚动偏移时仍按绝对滚动坐标计算目标位置', () => {
        // 容器 left=16, clientWidth=300, scrollWidth=620, scrollLeft=100
        // chip 屏幕 left=266 -> 相对容器左缘 250 -> 滚动坐标系中 350，宽 60
        // 居中目标 = 350 - (300 - 60)/2 = 230
        const chip = mockChip(266, 60);
        const { el, calls } = mockContainer({ clientWidth: 300, scrollWidth: 620, scrollLeft: 100, left: 16, activeChip: chip });
        expect(scrollActiveFilterChip(el, { behavior: 'smooth' })).toBe(true);
        expect(calls).toEqual([{ left: 230, behavior: 'smooth' }]);
    });
});
