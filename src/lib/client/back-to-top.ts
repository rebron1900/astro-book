/**
 * 全局竖排圆形悬浮工具栏（回到顶部 + 加入评论）：
 * - 三栏页面（有可见 `.book-toc` 右侧栏）：自动计算中栏与右栏接缝 X，正骑接缝居中；
 * - 全宽 / 无侧栏页或移动端：自动切回右边缘留白停靠（移动端避开底部 TabBar）；
 * - 按页面状态显示按钮：仅当页面存在 `#join-comments` 时显示评论钮；向下滚动后显示 TOP 钮并驱动外圈阅读进度环。
 *
 * 事件委托挂在 document 上只绑一次，兼容 ClientRouter 换页。
 */

const RING_RADIUS = 12.6;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;
const SCROLL_SHOW_THRESHOLD = 120;

let installed = false;

function triggerFireAnimation(button: HTMLElement) {
    button.classList.remove('is-firing');
    void button.offsetWidth;
    button.classList.add('is-firing');
    window.setTimeout(() => button.classList.remove('is-firing'), 650);
}

function getRailElements() {
    const rail = document.querySelector<HTMLElement>('[data-floating-rail]');
    const topBtn = rail?.querySelector<HTMLElement>('[data-scroll-to-top]') ?? null;
    const commentBtn = rail?.querySelector<HTMLElement>('[data-jump-comments]') ?? null;
    const ringFg = topBtn?.querySelector<SVGCircleElement>('.frail-ring-fg') ?? null;
    return { rail, topBtn, commentBtn, ringFg };
}

export function syncFloatingRailPosition() {
    const { rail } = getRailElements();
    if (!rail) return;

    const toc = document.querySelector<HTMLElement>('.book-toc');
    const pageEl = document.querySelector<HTMLElement>('.book-page');
    const tocVisible =
        Boolean(toc && pageEl) &&
        !toc!.classList.contains('full-width') &&
        toc!.offsetWidth > 0 &&
        window.getComputedStyle(toc!).display !== 'none';

    if (tocVisible && toc) {
        const seamX = Math.round(toc.getBoundingClientRect().left);
        rail.dataset.mode = 'seam';
        rail.style.left = `${seamX}px`;
    } else {
        rail.dataset.mode = 'edge';
        rail.style.left = '';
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
    const progress = Math.min(1, Math.max(0.06, scrollTop / maxScroll));

    if (topBtn) {
        topBtn.dataset.visible = scrolled ? 'true' : 'false';
        topBtn.tabIndex = scrolled ? 0 : -1;
        topBtn.setAttribute('aria-hidden', scrolled ? 'false' : 'true');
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
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        const commentBtn = target?.closest<HTMLElement>('[data-jump-comments]');
        if (commentBtn) {
            event.preventDefault();
            triggerFireAnimation(commentBtn);
            const anchor = document.getElementById('join-comments');
            anchor?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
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
            syncFloatingRailPosition();
            syncFloatingRailState();
        });
    };

    if (!installed) {
        document.addEventListener('click', onClick);
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize, { passive: true });
        installed = true;
    }

    // 首次进入（含 ClientRouter 导航后）同步位置与显隐状态
    syncFloatingRailPosition();
    syncFloatingRailState();
}
