/**
 * 侧栏桌面滚动渐隐：
 * 1. 普通博客左栏中间导航滚动区（`.menu-nav-scroll`）的上下边缘渐隐（溢出的方向才开）；
 * 2. 矮屏展开「配色」时主题选项列表（`ul.book-theme .book-collspan ul`）的紧凑渐隐。
 *
 * 窄屏抽屉整栏一起滚，上述列表自身 `overflow-y` 为 `visible`（或主题列表为 `hidden`）时不加遮罩。
 */
export interface MenuScrollFadeState {
    fadedTop: boolean;
    fadedBottom: boolean;
}

/** 距边缘 1px 以内视为已到顶/到底，避免亚像素舍入导致静止时也挂着渐隐 */
export function menuScrollFadeState(scrollTop: number, clientHeight: number, scrollHeight: number): MenuScrollFadeState {
    return {
        fadedTop: scrollTop > 1,
        fadedBottom: scrollHeight - clientHeight - scrollTop > 1
    };
}

/** 主题选项列表仅在本桌面「配色」展开且列表进入内部滚动（overflowY: auto）时开启渐隐 */
export function themeListFadeState(
    toggleChecked: boolean,
    overflowY: string,
    scrollTop: number,
    clientHeight: number,
    scrollHeight: number
): MenuScrollFadeState {
    if (!toggleChecked || overflowY !== 'auto') return { fadedTop: false, fadedBottom: false };
    return menuScrollFadeState(scrollTop, clientHeight, scrollHeight);
}

export default function initMenuScrollFade(): (() => void) | void {
    const cleanups: Array<() => void> = [];

    const navScroll = document.querySelector<HTMLElement>('[data-menu-nav-scroll]');
    if (navScroll && navScroll.dataset.menuFadeReady !== 'true') {
        navScroll.dataset.menuFadeReady = 'true';
        const update = () => {
            if (window.getComputedStyle(navScroll).overflowY === 'visible') {
                navScroll.classList.remove('is-faded-top', 'is-faded-bottom');
                return;
            }
            const state = menuScrollFadeState(navScroll.scrollTop, navScroll.clientHeight, navScroll.scrollHeight);
            navScroll.classList.toggle('is-faded-top', state.fadedTop);
            navScroll.classList.toggle('is-faded-bottom', state.fadedBottom);
        };

        navScroll.addEventListener('scroll', update, { passive: true });
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(update);
            observer.observe(navScroll);
            if (navScroll.firstElementChild) observer.observe(navScroll.firstElementChild);
        }
        update();

        cleanups.push(() => {
            navScroll.removeEventListener('scroll', update);
            observer?.disconnect();
            delete navScroll.dataset.menuFadeReady;
            navScroll.classList.remove('is-faded-top', 'is-faded-bottom');
        });
    }

    document.querySelectorAll<HTMLElement>('ul.book-theme .book-collspan ul').forEach((list) => {
        if (list.dataset.themeFadeReady === 'true') return;
        list.dataset.themeFadeReady = 'true';
        const input = list.closest('li')?.querySelector<HTMLInputElement>('input.toggle') ?? null;
        const update = () => {
            const state = themeListFadeState(
                Boolean(input?.checked),
                window.getComputedStyle(list).overflowY,
                list.scrollTop,
                list.clientHeight,
                list.scrollHeight
            );
            list.classList.toggle('is-faded-top', state.fadedTop);
            list.classList.toggle('is-faded-bottom', state.fadedBottom);
        };
        const onInputChange = () => {
            update();
            // max-height 过渡结束后兜底同步一次（ResizeObserver 负责过渡中每一帧）
            setTimeout(update, 260);
        };
        const onTransitionEnd = (event: TransitionEvent) => {
            if (event.propertyName === 'max-height') update();
        };

        list.addEventListener('scroll', update, { passive: true });
        list.addEventListener('transitionend', onTransitionEnd);
        input?.addEventListener('change', onInputChange);

        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(update);
            observer.observe(list);
            if (list.firstElementChild) observer.observe(list.firstElementChild);
        }
        update();

        cleanups.push(() => {
            list.removeEventListener('scroll', update);
            list.removeEventListener('transitionend', onTransitionEnd);
            input?.removeEventListener('change', onInputChange);
            observer?.disconnect();
            delete list.dataset.themeFadeReady;
            list.classList.remove('is-faded-top', 'is-faded-bottom');
        });
    });

    if (!cleanups.length) return;
    return () => cleanups.forEach((fn) => fn());
}
