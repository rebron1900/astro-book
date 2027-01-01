/**
 * 全局竖排圆形悬浮工具栏（回到顶部 + 加入评论）：
 * - 桌面端统一停靠视口右下角（右、下边距由 CSS 统一为 1.5rem / 24px），不再按右侧栏位置改 left；
 * - 移动端停靠右下角并避开底部 TabBar（由 CSS 断点控制）；
 * - 按页面状态显示按钮：仅当页面存在 `#join-comments` 时显示评论钮；向下滚动后显示 TOP 钮并驱动外圈阅读进度环；
 * - TOP 隐藏（回到顶部阈值内）时清理临时状态：移除 is-firing 与计时器、清除残留焦点、进度环归零并抑制悬停残留，
 *   直到鼠标指针坐标真实移动后再恢复 hover，避免重新下拉瞬间挂着提示气泡/位移/动画。
 *
 * 事件委托挂在 document 上只绑一次，兼容 ClientRouter 换页。
 */

import { cancelSmoothScroll } from './smooth-scroll';

const RING_RADIUS = 12.6;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;
const SCROLL_SHOW_THRESHOLD = 120;

let installed = false;
let lastPointerX: number | null = null;
let lastPointerY: number | null = null;
const fireTimers = new WeakMap<HTMLElement, number>();

function triggerFireAnimation(button: HTMLElement) {
    const prevTimer = fireTimers.get(button);
    if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
    }
    button.classList.remove('is-firing');
    void button.offsetWidth;
    button.classList.add('is-firing');
    fireTimers.set(
        button,
        window.setTimeout(() => {
            button.classList.remove('is-firing');
            fireTimers.delete(button);
        }, 650)
    );
}

function clearFireAnimation(button: HTMLElement) {
    const timer = fireTimers.get(button);
    if (timer !== undefined) {
        window.clearTimeout(timer);
        fireTimers.delete(button);
    }
    button.classList.remove('is-firing');
}

function getRailElements() {
    const rail = document.querySelector<HTMLElement>('[data-floating-rail]');
    const topBtn = rail?.querySelector<HTMLElement>('[data-scroll-to-top]') ?? null;
    const commentBtn = rail?.querySelector<HTMLElement>('[data-jump-comments]') ?? null;
    const ringFg = topBtn?.querySelector<SVGCircleElement>('.frail-ring-fg') ?? null;
    return { rail, topBtn, commentBtn, ringFg };
}

/**
 * 恢复 TOP 按钮的 hover 反馈。仅在指针坐标相对上次记录发生变化时解除抑制：
 * Chrome 滚轮滚动后会派发坐标不变的合成 mouseover，但不会派发新的 pointermove，按坐标判断可防误解除。
 */
export function clearFloatingRailHoverSuppression(clientX: number, clientY: number) {
    if (lastPointerX !== null && clientX === lastPointerX && clientY === lastPointerY) {
        return;
    }
    lastPointerX = clientX;
    lastPointerY = clientY;

    const { topBtn } = getRailElements();
    if (topBtn && topBtn.dataset.suppressHover === 'true') {
        delete topBtn.dataset.suppressHover;
    }
}

export function syncFloatingRailState() {
    const { rail, topBtn, commentBtn, ringFg } = getRailElements();
    if (!rail) return;

    const hasComments = Boolean(document.getElementById('join-comments'));
    if (commentBtn) {
        commentBtn.hidden = !hasComments;
    }

    const scrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const scrolled = scrollTop > SCROLL_SHOW_THRESHOLD;
    const progress = scrolled ? Math.min(1, Math.max(0.06, scrollTop / maxScroll)) : 0;

    if (topBtn) {
        topBtn.dataset.visible = scrolled ? 'true' : 'false';
        topBtn.tabIndex = scrolled ? 0 : -1;
        topBtn.setAttribute('aria-hidden', scrolled ? 'false' : 'true');

        if (!scrolled) {
            clearFireAnimation(topBtn);
            topBtn.dataset.suppressHover = 'true';
            // 隐藏后不把键盘/点击焦点留在 aria-hidden="true" 的按钮上
            if (document.activeElement === topBtn) {
                topBtn.blur();
            }
        }
    }
    if (ringFg) {
        ringFg.style.strokeDashoffset = (RING_CIRC * (1 - progress)).toFixed(2);
    }

    rail.dataset.empty = !scrolled && !hasComments ? 'true' : 'false';
}

export default function initBackToTop() {
    const onClick = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        const topBtn = target?.closest<HTMLElement>('[data-scroll-to-top]');
        if (topBtn) {
            event.preventDefault();
            triggerFireAnimation(topBtn);
            cancelSmoothScroll(true);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        const commentBtn = target?.closest<HTMLElement>('[data-jump-comments]');
        if (commentBtn) {
            event.preventDefault();
            triggerFireAnimation(commentBtn);
            const anchor = document.getElementById('join-comments');
            if (anchor) {
                cancelSmoothScroll(true);
                anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }
    };

    const onPointerMove = (event: PointerEvent) => {
        clearFloatingRailHoverSuppression(event.clientX, event.clientY);
    };

    let scrollTicking = false;
    const onScroll = () => {
        if (scrollTicking) return;
        scrollTicking = true;
        requestAnimationFrame(() => {
            scrollTicking = false;
            syncFloatingRailState();
        });
    };

    let resizeTicking = false;
    const onResize = () => {
        if (resizeTicking) return;
        resizeTicking = true;
        requestAnimationFrame(() => {
            resizeTicking = false;
            syncFloatingRailState();
        });
    };

    if (!installed) {
        document.addEventListener('click', onClick);
        document.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize, { passive: true });
        installed = true;
    }

    // 首次进入（含 ClientRouter 导航后）同步显隐状态
    syncFloatingRailState();
}
