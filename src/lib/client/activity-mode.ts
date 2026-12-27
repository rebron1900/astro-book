import {
    ACTIVITY_FOCUS_PLACE_EVENT,
    ACTIVITY_MODE_EVENT,
    normalizeActivityMode,
    type ActivityFocusPlaceDetail,
    type ActivityMode,
    type ActivityModeDetail
} from './activity';
import { floatingBarOffset } from './bar-offset';
import { prefersReducedMotion } from './dom';
import { createTippy } from './tippy';
import { escapeHtml } from '../utils/format';

/**
 * `/activity/` 顶部「运动 / 足迹」的切换。
 *
 * 当前模式写在 `.activity-page[data-activity-mode]` 上：
 * - 时间线、右侧栏用 CSS 跟着切
 * - 两个地图岛收听 ACTIVITY_MODE_EVENT，决定自己该不该活着（同一时刻只有一个 Mapbox 实例）
 */
export default function initActivityMode(): () => void {
    const page = document.querySelector<HTMLElement>('.activity-page');
    if (!page) return () => {};

    const buttons = [...page.querySelectorAll<HTMLButtonElement>('.act-switch-btn')];
    if (buttons.length === 0) return () => {};

    /** 当前模式下负责占高度的地图块：运动是 hero（含筛选条），足迹是地图外层窗口 */
    const mapBlock = (mode: ActivityMode) => document.querySelector<HTMLElement>(mode === 'footprint' ? '.ex-fp-map-wrap' : '.ex-map-hero');

    /** 吸顶与否只认哨兵是否已经滚出「视口顶部 + 悬浮顶栏」 */
    const stickyBySentinel = (sentinel: Element | null) => (sentinel ? sentinel.getBoundingClientRect().bottom <= floatingBarOffset() + 0.5 : false);

    /** 切模式时按当前滚动位置确定新地图的吸顶态，避免 display:none → block 时误判 */
    const syncStuckState = (mode: ActivityMode) => {
        if (mode === 'footprint') {
            const map = document.querySelector<HTMLElement>('.ex-fp-map-wrap');
            if (map) map.classList.toggle('is-stuck', stickyBySentinel(document.querySelector('.act-fp-sentinel')));
            return;
        }
        const hero = document.querySelector<HTMLElement>('.ex-map-hero');
        if (hero) hero.classList.toggle('is-stuck', stickyBySentinel(document.querySelector('.ex-map-sentinel')));
    };

    /* ------------------------------ 高度过渡 ------------------------------ */
    let currentMode: ActivityMode = normalizeActivityMode(page.getAttribute('data-activity-mode'));
    let heightAnimTimer: ReturnType<typeof setTimeout> | null = null;
    let heightAnimFrame: number | null = null;
    let heightAnimElement: HTMLElement | null = null;
    let heightAnimToken = 0;

    const clearHeightAnimation = () => {
        heightAnimToken += 1;
        if (heightAnimTimer !== null) {
            clearTimeout(heightAnimTimer);
            heightAnimTimer = null;
        }
        if (heightAnimFrame !== null) {
            cancelAnimationFrame(heightAnimFrame);
            heightAnimFrame = null;
        }
        if (heightAnimElement) {
            heightAnimElement.classList.remove('is-measuring-height');
            heightAnimElement.style.transition = '';
            heightAnimElement.style.removeProperty('block-size');
            heightAnimElement.style.overflow = '';
            heightAnimElement = null;
        }
    };

    /** 清掉切模式临时写入的内联样式与测量类名 */
    const clearInlineHeight = (element: HTMLElement | null) => {
        if (!element) return;
        element.classList.remove('is-measuring-height');
        element.style.removeProperty('block-size');
        element.style.transition = '';
        element.style.overflow = '';
    };

    const animateMapHeight = (mode: ActivityMode, fromHeight: number) => {
        const target = mapBlock(mode);
        if (!target || fromHeight <= 0 || prefersReducedMotion()) return;

        // 目标高度按吸顶态生效后的最终布局测，避免 display:none → block 时读到旧高度
        target.classList.add('is-measuring-height');
        const toHeight = target.getBoundingClientRect().height;
        target.classList.remove('is-measuring-height');
        if (!toHeight || Math.abs(toHeight - fromHeight) < 1) {
            clearInlineHeight(target);
            return;
        }

        clearHeightAnimation();
        const token = ++heightAnimToken;
        heightAnimElement = target;
        target.style.overflow = 'hidden';
        target.style.transition = 'none';
        target.style.setProperty('block-size', `${fromHeight}px`);
        void target.offsetHeight;
        heightAnimFrame = requestAnimationFrame(() => {
            heightAnimFrame = null;
            if (token !== heightAnimToken || !target.isConnected) return;
            target.style.transition = 'block-size 280ms cubic-bezier(0.22, 1, 0.36, 1)';
            target.style.setProperty('block-size', `${toHeight}px`);
            heightAnimTimer = setTimeout(() => {
                heightAnimTimer = null;
                if (token !== heightAnimToken) return;
                clearInlineHeight(target);
                if (heightAnimElement === target) heightAnimElement = null;
            }, 320);
        });
    };

    /** 显式模式切换：只接受 ActivityMode，保留 data-activity-mode 契约与切页事件广播 */
    const transitionTo = (nextModeInput: ActivityMode, initial = false) => {
        const nextMode = normalizeActivityMode(nextModeInput);
        const previousMode = currentMode;
        const fromHeight = mapBlock(previousMode)?.getBoundingClientRect().height ?? 0;
        clearHeightAnimation();
        clearInlineHeight(mapBlock(previousMode));
        clearInlineHeight(mapBlock(nextMode));

        currentMode = nextMode;
        page.setAttribute('data-activity-mode', nextMode);
        syncStuckState(nextMode);
        for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.actMode === nextMode));
        document.dispatchEvent(new CustomEvent<ActivityModeDetail>(ACTIVITY_MODE_EVENT, { detail: { mode: nextMode } }));

        if (previousMode === nextMode && !initial) return;
        if (previousMode !== nextMode) animateMapHeight(nextMode, fromHeight);
    };

    // 右栏分布条的悬浮提示：和地图标点气泡同一套「标题 + 列表」结构
    const bars = [...document.querySelectorAll<HTMLElement>('.act-bar-row[data-tip-places]')];
    let tips: ReturnType<typeof createTippy> = [];
    if (bars.length > 0) {
        tips = createTippy(bars, {
            allowHTML: true,
            placement: 'left',
            maxWidth: 260,
            theme: 'act-glass',
            interactive: true,
            hideOnClick: false,
            trigger: 'mouseenter focus',
            appendTo: () => document.body,
            delay: [140, 220],
            content: (element: Element) => {
                const title = element.getAttribute('data-tip-title') ?? '';
                let refs: { id: string; name: string }[] = [];
                try {
                    const parsed: unknown = JSON.parse(element.getAttribute('data-tip-places') ?? '[]');
                    if (Array.isArray(parsed))
                        refs = parsed.filter(
                            (item): item is { id: string; name: string } => !!item && typeof item.id === 'string' && typeof item.name === 'string'
                        );
                } catch {
                    refs = [];
                }
                const rows = refs
                    .map((ref) => `<li><button class="act-tip-row" type="button" data-place-id="${escapeHtml(ref.id)}">${escapeHtml(ref.name)}</button></li>`)
                    .join('');
                return `<div class="act-tip"><p class="act-tip-head">${escapeHtml(title)} · ${refs.length} 个地方</p><ul class="act-tip-list">${rows}</ul></div>`;
            }
        });
    }

    const onClick = (event: Event) => {
        const target = event.target as HTMLElement | null;

        const tipRow = target?.closest<HTMLElement>('.act-tip-row[data-place-id]');
        if (tipRow?.dataset.placeId) {
            tips.forEach((instance) => instance.hide());
            document.dispatchEvent(new CustomEvent<ActivityFocusPlaceDetail>(ACTIVITY_FOCUS_PLACE_EVENT, { detail: { placeId: tipRow.dataset.placeId } }));
            return;
        }

        const achievement = target?.closest<HTMLElement>('[data-act-place]');
        if (achievement?.dataset.actPlace) {
            document.dispatchEvent(
                new CustomEvent<ActivityFocusPlaceDetail>(ACTIVITY_FOCUS_PLACE_EVENT, { detail: { placeId: achievement.dataset.actPlace } })
            );
            return;
        }

        const button = target?.closest<HTMLButtonElement>('.act-switch-btn');
        if (!button) return;
        transitionTo(normalizeActivityMode(button.dataset.actMode));
    };

    // 用 document 代理：右栏在地图的 toc 插槽里，不是 .activity-page 的子节点
    document.addEventListener('click', onClick);
    // 首次挂载广播一次，让两个岛各自判断要不要建地图
    transitionTo(currentMode, true);

    // 足迹地图吸顶：回调里一律现查节点，避免水合替换后盯着旧哨兵
    const syncFootprintStuck = (): void => {
        if (currentMode !== 'footprint') return;
        const wrap = document.querySelector<HTMLElement>('.ex-fp-map-wrap');
        const sen = document.querySelector('.act-fp-sentinel');
        if (wrap && sen) wrap.classList.toggle('is-stuck', stickyBySentinel(sen));
    };

    let stuckFrame: number | null = null;
    const onScrollSync = (): void => {
        if (stuckFrame !== null) return;
        stuckFrame = requestAnimationFrame(() => {
            stuckFrame = null;
            syncFootprintStuck();
        });
    };

    syncFootprintStuck();
    window.addEventListener('scroll', onScrollSync, { passive: true });
    window.addEventListener('resize', onScrollSync, { passive: true });

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(() => syncFootprintStuck(), { threshold: 0 });
        const liveSentinel = document.querySelector('.act-fp-sentinel');
        if (liveSentinel) observer.observe(liveSentinel);
    }

    return () => {
        document.removeEventListener('click', onClick);
        observer?.disconnect();
        if (stuckFrame !== null) cancelAnimationFrame(stuckFrame);
        window.removeEventListener('scroll', onScrollSync);
        window.removeEventListener('resize', onScrollSync);
        clearHeightAnimation();
        for (const tip of tips) {
            if (!tip.state.isDestroyed) tip.destroy();
        }
        tips = [];
    };
}
