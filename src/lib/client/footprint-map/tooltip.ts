import type { FootprintPlace } from '../../footprint';
import { TIP_HIDE_DELAY, TIP_SHOW_DELAY } from './constants';
import { createNode } from './markers';
import type { FootprintPlaceInfo } from './types';

let tipSeq = 0;

export interface TooltipBoxMetrics {
    hostLeft: number;
    hostTop: number;
    hostWidth: number;
    hostHeight: number;
    ownerLeft: number;
    ownerTop: number;
    ownerWidth: number;
    ownerHeight: number;
    boxWidth: number;
    boxHeight: number;
    margin?: number;
    gap?: number;
}

export interface TooltipPositionResult {
    placement: 'top' | 'bottom' | 'left' | 'right';
    left: number;
    top: number;
    arrow: number;
}

/** 四向择一计算气泡位置与箭头偏移（纯函数，可单测） */
export function computeTooltipPosition(metrics: TooltipBoxMetrics): TooltipPositionResult | null {
    if (metrics.boxWidth === 0 || metrics.boxHeight === 0) return null;
    const margin = metrics.margin ?? 8;
    const gap = metrics.gap ?? 12;
    const spaceAbove = metrics.ownerTop - metrics.hostTop;
    const spaceBelow = metrics.hostTop + metrics.hostHeight - (metrics.ownerTop + metrics.ownerHeight);
    const spaceRight = metrics.hostLeft + metrics.hostWidth - (metrics.ownerLeft + metrics.ownerWidth);
    const spaceLeft = metrics.ownerLeft - metrics.hostLeft;
    const boxWidth = metrics.boxWidth;
    const boxHeight = metrics.boxHeight;

    let placement: TooltipPositionResult['placement'];
    if (spaceAbove >= boxHeight + gap) placement = 'top';
    else if (spaceBelow >= boxHeight + gap) placement = 'bottom';
    else if (spaceRight >= boxWidth + gap) placement = 'right';
    else if (spaceLeft >= boxWidth + gap) placement = 'left';
    else placement = spaceAbove >= spaceBelow ? 'top' : 'bottom';

    let left: number;
    let top: number;
    let arrow: number;
    if (placement === 'top' || placement === 'bottom') {
        const centerX = metrics.ownerLeft - metrics.hostLeft + metrics.ownerWidth / 2;
        left = Math.min(Math.max(centerX - boxWidth / 2, margin), Math.max(margin, metrics.hostWidth - boxWidth - margin));
        top = placement === 'top' ? metrics.ownerTop - metrics.hostTop - boxHeight - gap : metrics.ownerTop - metrics.hostTop + metrics.ownerHeight + gap;
        arrow = Math.min(Math.max(centerX - left, 14), boxWidth - 14);
    } else {
        const centerY = metrics.ownerTop - metrics.hostTop + metrics.ownerHeight / 2;
        top = Math.min(Math.max(centerY - boxHeight / 2, margin), Math.max(margin, metrics.hostHeight - boxHeight - margin));
        left = placement === 'right' ? metrics.ownerLeft - metrics.hostLeft + metrics.ownerWidth + gap : metrics.ownerLeft - metrics.hostLeft - boxWidth - gap;
        arrow = Math.min(Math.max(centerY - top, 14), boxHeight - 14);
    }

    return { placement, left: Math.round(left), top: Math.round(top), arrow: Math.round(arrow) };
}

export interface FootprintTooltipOptions {
    container: HTMLElement;
    placeById: ReadonlyMap<string, FootprintPlace>;
    placeInfo?: (place: FootprintPlace) => FootprintPlaceInfo;
    onFocusPlace: (placeId: string) => void;
    onHoldRotation: () => void;
    onReleaseRotation: () => void;
}

/** 足迹地图标点气泡：DOM 生命周期、延迟显隐、键盘焦点与四向定位集中管理 */
export class FootprintTooltip {
    private tooltip: HTMLDivElement | null = null;
    private tooltipOwner: HTMLElement | null = null;
    private readonly tipHeadId = `ex-fp-tip-head-${++tipSeq}`;
    private suppressOwnerFocus: HTMLElement | null = null;
    private tipShowTimer: ReturnType<typeof setTimeout> | null = null;
    private tipHideTimer: ReturnType<typeof setTimeout> | null = null;
    private pointerType = 'mouse';
    private heldRotation = false;
    private destroyed = false;

    constructor(private readonly options: FootprintTooltipOptions) {}

    trackPointerType = (event: PointerEvent): void => {
        this.pointerType = event.pointerType || 'mouse';
    };

    isOwner(element: HTMLElement): boolean {
        return this.tooltipOwner === element;
    }

    get currentPointerType(): string {
        return this.pointerType;
    }

    get isHoldingRotation(): boolean {
        return this.heldRotation;
    }

    /** 统一绑定 hover / focus 行为，单点和聚合点共用（元素销毁时监听器随节点回收） */
    bind(element: HTMLButtonElement, build: () => Node[]): void {
        element.addEventListener('pointerenter', (event) => {
            if (this.destroyed || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return;
            this.holdRotation();
            this.scheduleShow(element, build);
        });
        element.addEventListener('pointerleave', () => this.scheduleHide());
        element.addEventListener('focus', () => {
            if (this.destroyed || this.suppressOwnerFocus === element) return;
            this.holdRotation();
            this.show(element, build);
        });
        element.addEventListener('blur', () => this.scheduleHide());
    }

    scheduleShow(owner: HTMLElement, build: () => Node[]): void {
        this.clearShowTimer();
        this.clearHideTimer();
        if (this.tooltipOwner === owner && this.tooltip && !this.tooltip.hidden) return;
        this.tipShowTimer = setTimeout(() => {
            this.tipShowTimer = null;
            this.show(owner, build);
        }, TIP_SHOW_DELAY);
    }

    scheduleHide = (): void => {
        this.clearShowTimer();
        this.clearHideTimer();
        this.tipHideTimer = setTimeout(() => {
            this.tipHideTimer = null;
            this.hide();
        }, TIP_HIDE_DELAY);
    };

    show(owner: HTMLElement, build: () => Node[]): void {
        if (this.destroyed) return;
        this.holdRotation();
        this.clearShowTimer();
        this.clearHideTimer();
        const tip = this.ensureTooltip();
        const changed = this.tooltipOwner !== owner;
        if (changed) {
            tip.replaceChildren(...build());
            this.tooltipOwner = owner;
            // 放进 DOM 顺序里紧跟在标点之后：从标点按一下 Tab 就能进气泡
            owner.insertAdjacentElement('afterend', tip);
        }
        tip.hidden = false;
        tip.setAttribute('aria-labelledby', this.tipHeadId);
        owner.setAttribute('aria-expanded', 'true');
        this.positionTooltip(owner);
    }

    hide = (): void => {
        this.clearShowTimer();
        this.clearHideTimer();
        if (this.tooltip) {
            this.tooltip.hidden = true;
            this.tooltip.replaceChildren();
            if (!this.destroyed && this.tooltip.parentElement !== this.options.container) this.options.container.append(this.tooltip);
        }
        if (this.tooltipOwner) {
            this.tooltipOwner.setAttribute('aria-expanded', 'false');
            this.tooltipOwner = null;
        }
        this.releaseRotation();
    };

    returnFocusToOwner(): void {
        const owner = this.tooltipOwner;
        if (!owner || !this.tooltip) return;
        const active = document.activeElement;
        if (!active || !this.tooltip.contains(active)) return;
        this.suppressOwnerFocus = owner;
        owner.focus({ preventScroll: true });
        this.suppressOwnerFocus = null;
    }

    buildPlaceTooltip(place: FootprintPlace): Node[] {
        const info = this.options.placeInfo?.(place);
        const head = createNode('p', 'ex-fp-tip-head', place.name);
        head.id = this.tipHeadId;
        const nodes: Node[] = [head];
        const meta = !info || info.count === 0 ? '还没有写游记' : `${info.count} 篇游记${info.latest ? ` · 最近 ${info.latest}` : ''}`;
        nodes.push(createNode('p', 'ex-fp-tip-meta', meta));

        if (info && info.articles.length > 0) {
            const list = createNode('ul', 'ex-fp-tip-list');
            for (const article of info.articles.slice(0, 6)) {
                const item = createNode('li');
                const link = createNode('a', 'ex-fp-tip-article', article.title);
                link.href = article.url;
                link.addEventListener('click', (event) => event.stopPropagation());
                item.append(link);
                list.append(item);
            }
            nodes.push(list);
            if (info.articles.length > 6) nodes.push(createNode('p', 'ex-fp-tip-more', `还有 ${info.articles.length - 6} 篇`));
        }
        return nodes;
    }

    buildClusterTooltip(count: number, leaves: readonly string[]): Node[] {
        const head = createNode('p', 'ex-fp-tip-head', `${count} 个地点`);
        head.id = this.tipHeadId;
        const nodes: Node[] = [head];
        let matched = 0;
        for (const id of leaves) {
            const place = this.options.placeById.get(id);
            if (place && (this.options.placeInfo?.(place)?.count ?? 0) > 0) matched += 1;
        }
        nodes.push(createNode('p', 'ex-fp-tip-meta', matched > 0 ? `${matched} 个写过游记 · 点地名飞过去` : '这些地方还没有游记'));

        const list = createNode('ul', 'ex-fp-tip-list is-scroll');
        for (const id of leaves) {
            const place = this.options.placeById.get(id);
            if (!place) continue;
            const item = createNode('li');
            const button = createNode('button', 'ex-fp-tip-place');
            button.type = 'button';
            button.dataset.placeId = place.id;
            button.setAttribute('aria-label', `飞到 ${place.name}`);
            button.append(createNode('span', 'ex-fp-tip-name', place.name));
            const articleCount = this.options.placeInfo?.(place)?.count ?? 0;
            if (articleCount > 0) button.append(createNode('span', 'ex-fp-tip-count', `${articleCount} 篇`));
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                this.options.onFocusPlace(place.id);
            });
            item.append(button);
            list.append(item);
        }
        nodes.push(list);
        return nodes;
    }

    destroy(): void {
        this.destroyed = true;
        this.clearShowTimer();
        this.clearHideTimer();
        this.heldRotation = false;
        this.tooltipOwner?.setAttribute('aria-expanded', 'false');
        this.tooltipOwner = null;
        this.tooltip?.remove();
        this.tooltip = null;
    }

    private holdRotation(): void {
        if (this.heldRotation) return;
        this.heldRotation = true;
        this.options.onHoldRotation();
    }

    private releaseRotation(): void {
        if (!this.heldRotation) return;
        this.heldRotation = false;
        if (!this.destroyed) this.options.onReleaseRotation();
    }

    private ensureTooltip(): HTMLDivElement {
        if (this.tooltip) return this.tooltip;
        const tip = document.createElement('div');
        tip.className = 'ex-fp-tip';
        tip.id = `ex-fp-tip-${++tipSeq}`;
        tip.setAttribute('role', 'dialog');
        tip.hidden = true;
        tip.addEventListener('pointerenter', () => {
            this.clearShowTimer();
            this.clearHideTimer();
        });
        tip.addEventListener('pointerleave', () => this.scheduleHide());
        tip.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
        tip.addEventListener('focusin', () => this.clearHideTimer());
        tip.addEventListener('focusout', () => this.scheduleHide());
        tip.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            this.returnFocusToOwner();
            this.hide();
        });
        this.options.container.append(tip);
        this.tooltip = tip;
        return tip;
    }

    private positionTooltip(owner: HTMLElement): void {
        const tip = this.tooltip;
        if (!tip || tip.hidden) return;
        const host = this.options.container.getBoundingClientRect();
        const rect = owner.getBoundingClientRect();
        const box = tip.getBoundingClientRect();
        const pos = computeTooltipPosition({
            hostLeft: host.left,
            hostTop: host.top,
            hostWidth: host.width,
            hostHeight: host.height,
            ownerLeft: rect.left,
            ownerTop: rect.top,
            ownerWidth: rect.width,
            ownerHeight: rect.height,
            boxWidth: box.width,
            boxHeight: box.height
        });
        if (!pos) return;
        tip.dataset.placement = pos.placement;
        tip.style.setProperty('--tip-arrow', `${pos.arrow}px`);
        tip.style.left = `${pos.left}px`;
        tip.style.top = `${pos.top}px`;
    }

    private clearShowTimer(): void {
        if (this.tipShowTimer !== null) {
            clearTimeout(this.tipShowTimer);
            this.tipShowTimer = null;
        }
    }

    private clearHideTimer(): void {
        if (this.tipHideTimer !== null) {
            clearTimeout(this.tipHideTimer);
            this.tipHideTimer = null;
        }
    }
}
