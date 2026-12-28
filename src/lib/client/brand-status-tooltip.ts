/**
 * 左上角 brand 徽标的唯一 Hover 单气泡控制器：
 * 只绑定在固定尺寸的外层槽位 [data-brand-badge] 上（不随内部 5A 双播翻面切换锚点），
 * 因此双播时鼠标停在徽标上也不会因两个独立 tippy 交替隐藏/弹出而闪烁。
 * 订阅 brand-status-store：任一边停播原地移除对应段、保留另一段 DOM 与封面；全部停播回落蓝勾并收起浮层。
 */
import type { Instance } from 'tippy.js';
import { createScopedTippyPool } from './tippy';
import { applyBrandCardArrow, computeBrandListenAlign } from './brand-listen';
import { buildBrandStatusCard, refreshBrandStatusBackdrop, updateBrandStatusCard, updateBrandStatusCardProgress } from './brand-status-card';
import { getBrandListenState, getBrandWatchState, subscribeBrandStatus, type BrandListenState } from './brand-status-store';
import { updateBrandListenShape } from './music-player';

function resolveListenElapsed(state: BrandListenState | null): number {
    if (!state) return 0;
    if (state.startedAt > 0) return Math.max(0, (Date.now() - state.startedAt) / 1000);
    return Math.max(0, state.track.elapsed ?? 0);
}

export function initBrandStatusTooltip(): (() => void) | void {
    const badge = document.querySelector<HTMLElement>('[data-brand-badge]');
    if (!badge) return;

    const pool = createScopedTippyPool();
    const activeCards = new Map<Instance, HTMLElement>();
    let arrowX = 143;

    const readInput = () => {
        const listen = getBrandListenState();
        const watch = getBrandWatchState();
        return { watch, listen: listen?.track ?? null, listenElapsed: resolveListenElapsed(listen) };
    };

    const alignOffset = (popperWidth?: number): [number, number] => {
        if (
            typeof document.querySelector !== 'function' ||
            typeof badge.getBoundingClientRect !== 'function' ||
            typeof window === 'undefined' ||
            !Number.isFinite(window.innerWidth)
        ) {
            arrowX = 143;
            return [0, 2];
        }
        const brandRect = document.querySelector('.book-brand')?.getBoundingClientRect();
        const refRect = badge.getBoundingClientRect();
        const result = computeBrandListenAlign({
            iconLeft: refRect.left,
            iconWidth: refRect.width,
            brandLeft: brandRect ? brandRect.left : null,
            viewportWidth: window.innerWidth,
            cardWidth: popperWidth
        });
        arrowX = result.arrowX;
        return result.offset;
    };

    const renderInto = (inst: Instance, forceRebuild = false): HTMLElement => {
        const existing = activeCards.get(inst);
        if (existing && !forceRebuild) {
            updateBrandStatusCard(existing, readInput());
            return existing;
        }
        const card = buildBrandStatusCard(readInput(), { arrowX });
        activeCards.set(inst, card);
        inst.setContent(card);
        updateBrandListenShape(card);
        refreshBrandStatusBackdrop(card);
        return card;
    };

    const settlePosition = (inst: Instance, card: HTMLElement) => {
        const settle = () => {
            if (!inst.state.isDestroyed) {
                applyBrandCardArrow(card, badge);
                refreshBrandStatusBackdrop(card);
            }
        };
        const updated = inst.popperInstance?.update();
        if (updated && typeof updated.then === 'function') updated.then(settle).catch(() => {});
        else settle();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(settle);
    };

    const syncVisibleCards = () => {
        const { watch, listen } = readInput();
        pool.instances().forEach((inst) => {
            if (!inst.state.isVisible || inst.state.isDestroyed) return;
            if (!watch && !listen) {
                activeCards.delete(inst);
                inst.hide?.();
                return;
            }
            const card = renderInto(inst);
            settlePosition(inst, card);
        });
    };

    pool.createOne(badge, {
        theme: 'brand-listen brand-status',
        placement: 'bottom-start',
        // 箭头由卡片自身的 SVG 裁切路径绘制，与模糊封面共享同一形状与背景层
        arrow: false,
        maxWidth: 'min(18.5rem, 92vw)',
        interactive: false,
        appendTo: () => document.body,
        offset: ({ popper }) => alignOffset(popper?.width),
        delay: [100, 40],
        content: () => {
            const card = buildBrandStatusCard(readInput(), { arrowX });
            return card;
        },
        onShow: (inst) => {
            const { watch, listen } = readInput();
            // 空闲默认蓝勾不弹浮卡
            if (!watch && !listen) return false;
            const card = renderInto(inst);
            settlePosition(inst, card);
        },
        onHidden: (inst) => {
            activeCards.delete(inst);
        }
    });

    const unsub = subscribeBrandStatus(() => {
        syncVisibleCards();
    });

    const progressTimer = window.setInterval(() => {
        const input = readInput();
        if (!input.watch && !input.listen) return;
        pool.instances().forEach((inst) => {
            if (!inst.state.isVisible || inst.state.isDestroyed) return;
            const card = activeCards.get(inst);
            if (card) updateBrandStatusCardProgress(card, input);
        });
    }, 1000);

    return () => {
        window.clearInterval(progressTimer);
        unsub();
        activeCards.clear();
        pool.destroy();
    };
}
