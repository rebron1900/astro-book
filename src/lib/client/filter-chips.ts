/**
 * 移动端横向筛选条（`.filter-chips`）自动聚焦当前选中项。
 *
 * 时间线与书影音筛选器走路由切换，换页后容器 `scrollLeft` 会归零；
 * 运动类型筛选器同页切换，点屏幕边缘半露出的按钮也不会自动居中。
 * 这里直接算容器内的水平偏移并用 `container.scrollTo`，避免 `scrollIntoView`
 * 连带触发外层页面纵向跳动。
 */

const ACTIVE_CHIP_SELECTOR = '.filter-chip.is-active, .filter-chip[aria-current="page"]';

function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export type ChipScrollAlign = 'center' | 'nearest';

export function computeFilterChipScrollLeft(
    container: HTMLElement,
    chip: HTMLElement,
    align: ChipScrollAlign = 'center'
): number | null {
    const maxScroll = container.scrollWidth - container.clientWidth;
    if (maxScroll <= 1) return null;

    const containerRect = container.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    const chipLeftInScroll = chipRect.left - containerRect.left + container.scrollLeft;

    if (align === 'nearest') {
        // 只在「看不见」时移动，且贴到最近的一侧：别把本来就在视野里的第一项推出去。
        const chipRightInScroll = chipLeftInScroll + chipRect.width;
        const viewLeft = container.scrollLeft;
        const viewRight = viewLeft + container.clientWidth;
        let raw: number;
        if (chipRightInScroll > viewRight) raw = chipRightInScroll - container.clientWidth;
        else if (chipLeftInScroll < viewLeft) raw = chipLeftInScroll;
        else return null;
        return Math.max(0, Math.min(maxScroll, Math.round(raw)));
    }

    const rawTarget = chipLeftInScroll - (container.clientWidth - chipRect.width) / 2;

    return Math.max(0, Math.min(maxScroll, Math.round(rawTarget)));
}

export function scrollActiveFilterChip(
    container: HTMLElement | null | undefined,
    options: { behavior?: ScrollBehavior } = {}
): boolean {
    if (!container) return false;
    const active = container.querySelector<HTMLElement>(ACTIVE_CHIP_SELECTOR);
    if (!active) return false;

    const align: ChipScrollAlign = container.dataset?.chipScroll === 'nearest' ? 'nearest' : 'center';
    const targetLeft = computeFilterChipScrollLeft(container, active, align);
    if (targetLeft === null) return false;
    if (Math.abs(container.scrollLeft - targetLeft) <= 1) return false;

    const requested = options.behavior ?? 'instant';
    const behavior: ScrollBehavior = requested === 'smooth' && prefersReducedMotion() ? 'instant' : requested;

    if (typeof container.scrollTo === 'function') {
        container.scrollTo({ left: targetLeft, behavior });
    } else {
        container.scrollLeft = targetLeft;
    }
    return true;
}

export function focusAllFilterChips(behavior: ScrollBehavior = 'instant'): void {
    document.querySelectorAll<HTMLElement>('.filter-chips').forEach((container) => {
        scrollActiveFilterChip(container, { behavior });
    });
}

export function initFilterChipsFocus(): void {
    const run = () => focusAllFilterChips('instant');
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(run);
    } else {
        run();
    }
}
