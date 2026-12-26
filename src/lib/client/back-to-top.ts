/**
 * 全局竖排圆形悬浮工具栏（回到顶部 + 加入评论）：
 * - 三栏页面（有可见 `.book-toc` 右侧栏且视口右侧有留白）：停靠右侧栏外侧（toc.right + 16px）；
 * - 窄桌面（右侧栏贴边）、全宽 / 无侧栏页或移动端：自动切回视口右边缘留白停靠（移动端避开底部 TabBar）；
 * - 按页面状态显示按钮：仅当页面存在 `#join-comments` 时显示评论钮；向下滚动后显示 TOP 钮并驱动外圈阅读进度环。
 *
 * 事件委托挂在 document 上只绑一次，兼容 ClientRouter 换页。
 */

const RING_RADIUS = 12.6;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;
const SCROLL_SHOW_THRESHOLD = 120;
const RAIL_SIZE = 28;
const RAIL_OUTSIDE_GAP = 16;
const VIEWPORT_EDGE_PAD = 12;
const TREE_CLEARANCE_X = 8;
const TREE_CLEARANCE_Y = 12;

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

    const viewportWidth = document.documentElement?.clientWidth || window.innerWidth || 0;
    const toc = document.querySelector<HTMLElement>('.book-toc');
    const pageEl = document.querySelector<HTMLElement>('.book-page');
    const tocVisible =
        Boolean(toc && pageEl) &&
        !toc!.classList.contains('full-width') &&
        toc!.offsetWidth > 0 &&
        window.getComputedStyle(toc!).display !== 'none';

    let railLeft = Math.max(0, viewportWidth - 16 - RAIL_SIZE);
    let railRight = railLeft + RAIL_SIZE;

    if (tocVisible && toc) {
        const tocRight = Math.round(toc.getBoundingClientRect().right);
        const idealLeft = tocRight + RAIL_OUTSIDE_GAP;
        const maxLeft = viewportWidth - RAIL_SIZE - VIEWPORT_EDGE_PAD;
        if (maxLeft >= idealLeft) {
            rail.dataset.mode = 'outside';
            rail.style.left = `${idealLeft}px`;
            railLeft = idealLeft;
            railRight = idealLeft + RAIL_SIZE;
        } else {
            rail.dataset.mode = 'edge';
            rail.style.left = '';
        }
    } else {
        rail.dataset.mode = 'edge';
        rail.style.left = '';
    }

    // 圣诞夜主题右下角有装饰圣诞树（.sx-tree）：若水平区间与树身重叠，自动抬升到树顶上方，避免被树遮挡
    const tree = document.querySelector<HTMLElement>('.sx-tree');
    if (tree) {
        const treeStyle = window.getComputedStyle(tree);
        if (treeStyle.display !== 'none' && treeStyle.visibility !== 'hidden') {
            const tr = tree.getBoundingClientRect();
            if (tr.width > 0 && tr.height > 0) {
                const overlapsX = railRight > tr.left - TREE_CLEARANCE_X && railLeft < tr.right + TREE_CLEARANCE_X;
                if (overlapsX) {
                    const liftBottom = Math.ceil((window.innerHeight || 0) - tr.top) + TREE_CLEARANCE_Y;
                    rail.style.setProperty('--frail-bottom', `${liftBottom}px`);
                    return;
                }
            }
        }
    }

    rail.style.removeProperty('--frail-bottom');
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
        window.addEventListener('load', () => syncFloatingRailPosition(), { once: true });
        if (typeof MutationObserver !== 'undefined' && document.documentElement) {
            const themeObserver = new MutationObserver(() => {
                requestAnimationFrame(() => syncFloatingRailPosition());
            });
            themeObserver.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['class', 'data-theme']
            });
        }
        installed = true;
    }

    // 圣诞树图片若尚未解码完成，解码后再校准一次避让高度
    const treeImg = document.querySelector<HTMLImageElement>('.sx-tree-img');
    if (treeImg && !treeImg.complete) {
        treeImg.addEventListener('load', () => syncFloatingRailPosition(), { once: true });
    }

    // 首次进入（含 ClientRouter 导航后）同步位置与显隐状态
    syncFloatingRailPosition();
    syncFloatingRailState();
}
