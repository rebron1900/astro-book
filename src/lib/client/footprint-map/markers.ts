import type { FootprintPlace } from '../../footprint';
import type { FootprintPointFeature, MarkerEntry } from './types';

/** 聚合角标数字（封顶 99） */
export function clusterDisplayCount(count: number): string {
    return String(Math.min(99, count));
}

export function placeAriaLabel(name: string, articleCount: number): string {
    return articleCount > 0 ? `${name}，${articleCount} 篇游记` : `${name}，还没有游记`;
}

export function isPlaceDimmed(place: FootprintPlace | undefined, filterNames: ReadonlySet<string> | null): boolean {
    return Boolean(filterNames && place && !filterNames.has(place.name));
}

/** 筛选集合非空且聚合桶内没有任何命中地名时压暗聚合点 */
export function isClusterDimmed(leaves: readonly string[], placeById: ReadonlyMap<string, FootprintPlace>, filterNames: ReadonlySet<string> | null): boolean {
    if (!filterNames) return false;
    for (const id of leaves) {
        const place = placeById.get(id);
        if (place && filterNames.has(place.name)) return false;
    }
    return true;
}

/** 聚合 feature 的稳定复用 key：`c:<clusterId>` 或 `p:<placeId>` */
export function markerEntryKey(feature: FootprintPointFeature): string | null {
    if (feature.properties.cluster) return `c:${feature.properties.cluster_id ?? 0}`;
    const placeId = feature.properties.placeId;
    return placeId ? `p:${placeId}` : null;
}

export function createNode<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** 激活点的光晕层：独立元素只做 transform/opacity 动画，避免在 box-shadow 上逐帧重绘 */
export function appendFocusHalo(element: HTMLElement): void {
    const halo = document.createElement('span');
    halo.className = 'ex-fp-halo';
    halo.setAttribute('aria-hidden', 'true');
    element.append(halo);
}

export function createPlaceButton(place: FootprintPlace, articleCount: number, dimmed = false): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    // 几何完全复用 /map 页的 `.marker` / `.img-post` / `.no-post`，足迹只挂状态修饰类 `.ex-fp-point`
    element.className = `marker ex-fp-point ${place.cover ? 'img-post' : 'no-post'}`;
    element.classList.toggle('is-dimmed', dimmed);
    element.dataset.placeId = place.id;
    element.setAttribute('aria-label', placeAriaLabel(place.name, articleCount));
    element.setAttribute('aria-haspopup', 'dialog');
    element.setAttribute('aria-expanded', 'false');
    if (place.cover) element.style.setProperty('--photo', `url("${place.cover}")`);
    appendFocusHalo(element);
    return element;
}

export function createClusterButton(): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'marker cluster ex-fp-point';
    element.setAttribute('aria-label', '聚合点，展开查看');
    element.setAttribute('aria-haspopup', 'dialog');
    element.setAttribute('aria-expanded', 'false');
    appendFocusHalo(element);
    return element;
}

export function syncClusterButton(entry: MarkerEntry, count: number, leaves: string[], dimmed: boolean): void {
    entry.count = count;
    entry.leaves = leaves;
    entry.element.dataset.cardinality = clusterDisplayCount(count);
    entry.element.setAttribute('aria-label', `${count} 个地点，展开查看`);
    entry.element.classList.toggle('is-dimmed', dimmed);
}
