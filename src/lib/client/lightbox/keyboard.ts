/**
 * 沉浸灯箱键盘导航判定（纯函数）、Tab 焦点锁定与切图箭头闲置淡出。
 */

export type LightboxKeyAction =
    | 'close-share'
    | 'close'
    | 'prev'
    | 'next'
    | 'zoom-in'
    | 'zoom-out'
    | 'zoom-reset'
    | 'focus-cycle'
    | null;

export function resolveLightboxKeyAction(
    key: string,
    targetTag: string | undefined,
    isContentEditable: boolean,
    shareOpen: boolean
): LightboxKeyAction {
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || isContentEditable) return null;
    if (shareOpen) return key === 'Escape' ? 'close-share' : null;
    if (key === 'Escape') return 'close';
    if (key === 'ArrowLeft') return 'prev';
    if (key === 'ArrowRight') return 'next';
    if (key === '+' || key === '=') return 'zoom-in';
    if (key === '-') return 'zoom-out';
    if (key === '0') return 'zoom-reset';
    if (key === 'Tab') return 'focus-cycle';
    return null;
}

const FOCUSABLE_SELECTOR = 'button:not([hidden]):not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab / Shift+Tab 焦点锁在灯箱可见控件内循环；无可见控件时锁住根节点。 */
export function cycleFocusInside(root: HTMLElement, event: KeyboardEvent): void {
    const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((node) => {
        if (node.tabIndex < 0) return false;
        let cursor: HTMLElement | null = node;
        while (cursor && cursor !== root) {
            if (cursor.hidden) return false;
            cursor = cursor.parentElement;
        }
        return true;
    });
    if (!focusables.length) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
    }
    const active = document.activeElement as HTMLElement | null;
    const currentIndex = active ? focusables.indexOf(active) : -1;
    const nextIndex = event.shiftKey
        ? currentIndex <= 0
            ? focusables.length - 1
            : currentIndex - 1
        : currentIndex < 0 || currentIndex === focusables.length - 1
          ? 0
          : currentIndex + 1;
    event.preventDefault();
    focusables[nextIndex]?.focus({ preventScroll: true });
}

/** 切图箭头闲置约 1.9s 自动淡出，指针移动/触控/键盘/悬停唤醒。 */
export function attachNavIdleBehavior(input: {
    root: HTMLElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    isOpen: () => boolean;
}): { wake: () => void; stop: () => void } {
    const { root, prev, next, isOpen } = input;
    let navIdleTimer = 0;
    const stop = () => {
        window.clearTimeout(navIdleTimer);
        navIdleTimer = 0;
    };
    const wake = () => {
        if (!isOpen()) return;
        root.classList.add('is-nav-active');
        stop();
        navIdleTimer = window.setTimeout(() => {
            navIdleTimer = 0;
            if (!isOpen()) return;
            if (prev.matches(':hover') || next.matches(':hover')) return;
            if (document.activeElement === prev || document.activeElement === next) return;
            root.classList.remove('is-nav-active');
        }, 1900);
    };
    root.addEventListener('pointermove', wake, { passive: true });
    root.addEventListener('pointerdown', wake, { passive: true });
    for (const nav of [prev, next]) {
        nav.addEventListener('mouseenter', () => {
            stop();
            root.classList.add('is-nav-active');
        });
        nav.addEventListener('mouseleave', wake);
        nav.addEventListener('focus', wake);
        nav.addEventListener('click', wake);
    }
    return { wake, stop };
}
