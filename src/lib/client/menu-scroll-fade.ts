/**
 * 普通博客左栏中间导航滚动区（`.menu-nav-scroll`）的上下边缘渐隐。
 *
 * 桌面端三段式布局里只有中间导航区滚动，滚离顶部/未到底时对应一侧渐隐提示还有内容；
 * 窄屏抽屉整栏一起滚，滚动区自身 `overflow-y: visible` 时不加遮罩。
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

export default function initMenuScrollFade(): (() => void) | void {
    const scroll = document.querySelector<HTMLElement>('[data-menu-nav-scroll]');
    if (!scroll || scroll.dataset.menuFadeReady === 'true') return;

    const update = () => {
        if (window.getComputedStyle(scroll).overflowY === 'visible') {
            scroll.classList.remove('is-faded-top', 'is-faded-bottom');
            return;
        }
        const state = menuScrollFadeState(scroll.scrollTop, scroll.clientHeight, scroll.scrollHeight);
        scroll.classList.toggle('is-faded-top', state.fadedTop);
        scroll.classList.toggle('is-faded-bottom', state.fadedBottom);
    };

    scroll.dataset.menuFadeReady = 'true';
    scroll.addEventListener('scroll', update, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(update);
        observer.observe(scroll);
        if (scroll.firstElementChild) observer.observe(scroll.firstElementChild);
    }

    update();

    return () => {
        scroll.removeEventListener('scroll', update);
        observer?.disconnect();
        delete scroll.dataset.menuFadeReady;
        scroll.classList.remove('is-faded-top', 'is-faded-bottom');
    };
}
