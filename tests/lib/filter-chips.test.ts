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

describe('filter-chips 就近对齐（data-chip-scroll="nearest"）', () => {
    it('当前项已完整可见时不滚动，不会把第一项推出视野', () => {
        // 容器 364 宽、内容 413、scrollLeft=0；选中项在容器内 104–204，完全可见
        const chip = mockChip(120, 100);
        const { el } = mockContainer({ clientWidth: 364, scrollWidth: 413, scrollLeft: 0, left: 16, activeChip: chip });
        expect(computeFilterChipScrollLeft(el, chip, 'nearest')).toBeNull();
    });

    it('右侧被截断时只滚到刚好露出整块', () => {
        // chip 容器内 324–424，可视右界 364 -> 需要 scrollLeft 60，但最大只能滚 49
        const chip = mockChip(340, 100);
        const { el } = mockContainer({ clientWidth: 364, scrollWidth: 413, scrollLeft: 0, left: 16, activeChip: chip });
        expect(computeFilterChipScrollLeft(el, chip, 'nearest')).toBe(49);
    });

    it('左侧被截断时贴左对齐', () => {
        // scrollLeft=80，chip 屏幕 left=0 -> 滚动坐标 64 < 80
        const chip = mockChip(0, 60);
        const { el } = mockContainer({ clientWidth: 364, scrollWidth: 900, scrollLeft: 80, left: 16, activeChip: chip });
        expect(computeFilterChipScrollLeft(el, chip, 'nearest')).toBe(64);
    });

    it('容器声明 nearest 时 scrollActiveFilterChip 才会按就近对齐', () => {
        const chip = mockChip(120, 100);
        const { el, calls } = mockContainer({ clientWidth: 364, scrollWidth: 413, scrollLeft: 0, left: 16, activeChip: chip });
        (el as unknown as { dataset: Record<string, string> }).dataset = { chipScroll: 'nearest' };
        expect(scrollActiveFilterChip(el)).toBe(false);
        expect(calls).toEqual([]);
    });
});
