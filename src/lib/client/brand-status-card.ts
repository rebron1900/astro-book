/**
 * 左上角 brand「单气泡双段式」浮卡 DOM：
 * 复用 .brand-listen-card 磨砂模糊壳 + 统一 SVG 顶部箭头裁切路径，壳内按「观影在上、音乐在下」
 * 排列两个独立小节；任一边停播只原地移除对应小节 DOM（另一节封面与 DOM 引用保持不变），
 * 单节之间仅靠相邻选择器 .bs-sec + .bs-sec 画细分隔线，因此只剩一段时天然没有多余分隔线且高度自适应。
 * 全程 textContent 构建；封面统一 48×48px，缺失或加载失败露出同尺寸圆角渐变首字占位。
 */
import { musicCoverColors } from '../music';
import { watchProgressSnapshot, watchSubLine, type NowWatchingData } from '../brand-now-watching';
import {
    buildMusicCover,
    createBrandListenShell,
    updateBrandListenProgress,
    updateBrandListenShape,
    type BrandListenCardOptions,
    type MusicTipData
} from './music-player';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface BrandStatusCardInput {
    watch?: NowWatchingData | null;
    listen?: MusicTipData | null;
    /** 听歌已播放秒数；缺省取 track.elapsed 或 0 */
    listenElapsed?: number;
    /** 分段顺序，默认观影在上 */
    order?: 'watch-first' | 'listen-first';
}

export interface BrandStatusCardOptions extends BrandListenCardOptions {
    order?: 'watch-first' | 'listen-first';
}

function createChipIcon(kind: 'watch' | 'listen'): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('bl-src-ico');
    if (kind === 'watch') {
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2.2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', '2');
        rect.setAttribute('y', '6');
        rect.setAttribute('width', '20');
        rect.setAttribute('height', '15');
        rect.setAttribute('rx', '3');
        const antenna = document.createElementNS(SVG_NS, 'path');
        antenna.setAttribute('d', 'M8 2.5 12 6l4-3.5');
        svg.append(rect, antenna);
    } else {
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2.2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', 'M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3');
        svg.appendChild(path);
    }
    return svg;
}

function createCover(item: { title: string; cover: string; hue: number }, watch: boolean): HTMLElement {
    const cover = buildMusicCover(item, '48px');
    cover.classList.add('bl-cover', 'bs-cover');
    if (watch) cover.classList.add('bw-poster');
    const img = cover.querySelector<HTMLImageElement>('img');
    if (img) img.loading = 'eager';
    return cover;
}

function createProgressElements(): { progress: HTMLElement; bar: HTMLElement; fill: HTMLElement; time: HTMLElement } {
    const progress = document.createElement('div');
    progress.className = 'bl-progress';
    const bar = document.createElement('div');
    bar.className = 'bl-bar';
    const fill = document.createElement('i');
    fill.className = 'bl-bar-fill';
    bar.appendChild(fill);
    const time = document.createElement('span');
    time.className = 'bl-time';
    progress.append(bar, time);
    return { progress, bar, fill, time };
}

function updateWatchSectionProgress(section: HTMLElement, data: NowWatchingData, nowMs: number): void {
    const snap = watchProgressSnapshot(data, nowMs);
    const fill = section.querySelector<HTMLElement>('.bl-bar-fill');
    if (fill) fill.style.width = `${snap.percent ?? 0}%`;
    const bar = section.querySelector<HTMLElement>('.bl-bar');
    if (bar) bar.style.display = snap.percent === null ? 'none' : '';
    const time = section.querySelector<HTMLElement>('.bl-time');
    if (time) time.textContent = snap.timeText;
}

function updateListenSectionProgress(section: HTMLElement, track: MusicTipData, elapsedSec: number): void {
    updateBrandListenProgress(section, elapsedSec, track.duration || 210);
}

function buildWatchSection(data: NowWatchingData, nowMs: number): HTMLElement {
    const section = document.createElement('div');
    section.className = data.paused ? 'bs-sec bs-sec-watch bs-sec-watch--paused' : 'bs-sec bs-sec-watch';
    section.setAttribute('data-bs-section', 'watch');
    section.dataset.watchKey = watchSectionKey(data);

    const top = document.createElement('div');
    top.className = 'bs-sec-top';
    const kind = document.createElement('span');
    kind.className = data.paused ? 'bs-kind bs-kind-pause' : 'bs-kind bs-kind-watch';
    kind.appendChild(document.createElement('i'));
    const kindText = document.createElement('span');
    kindText.className = 'bs-kind-text';
    kindText.textContent = data.paused ? '观影已暂停' : '观影';
    kind.appendChild(kindText);
    const chip = document.createElement('span');
    chip.className = 'bl-src bs-chip';
    chip.appendChild(createChipIcon('watch'));
    const chipText = document.createElement('span');
    chipText.className = 'bs-chip-text';
    chipText.textContent = data.paused ? '已暂停' : 'Emby';
    chip.appendChild(chipText);
    top.append(kind, chip);

    const body = document.createElement('div');
    body.className = 'bl-body';
    const cover = createCover({ title: data.title, cover: data.coverUrl, hue: data.hue }, true);
    const meta = document.createElement('div');
    meta.className = 'bl-meta bs-meta';
    const title = document.createElement('div');
    title.className = 'bl-title';
    title.textContent = data.title;
    const sub = document.createElement('div');
    sub.className = 'bl-sub';
    sub.textContent = watchSubLine(data);
    const { progress } = createProgressElements();
    meta.append(title, sub, progress);
    body.append(cover, meta);

    section.append(top, body);
    updateWatchSectionProgress(section, data, nowMs);
    return section;
}

function buildListenSection(track: MusicTipData, elapsedSec: number): HTMLElement {
    const section = document.createElement('div');
    section.className = 'bs-sec bs-sec-listen';
    section.setAttribute('data-bs-section', 'listen');
    section.dataset.listenKey = listenSectionKey(track);

    const top = document.createElement('div');
    top.className = 'bs-sec-top';
    const kind = document.createElement('span');
    kind.className = 'bs-kind bs-kind-listen';
    kind.appendChild(document.createElement('i'));
    const kindText = document.createElement('span');
    kindText.className = 'bs-kind-text';
    kindText.textContent = '音乐';
    kind.appendChild(kindText);
    const chip = document.createElement('span');
    chip.className = 'bl-src bs-chip';
    chip.appendChild(createChipIcon('listen'));
    const chipText = document.createElement('span');
    chipText.className = 'bs-chip-text';
    chipText.textContent = track.src || 'ListenBrainz';
    chip.appendChild(chipText);
    top.append(kind, chip);

    const body = document.createElement('div');
    body.className = 'bl-body';
    const cover = createCover({ title: track.title, cover: track.cover, hue: track.hue }, false);
    const meta = document.createElement('div');
    meta.className = 'bl-meta bs-meta';
    const title = document.createElement('div');
    title.className = 'bl-title';
    title.textContent = track.title;
    const sub = document.createElement('div');
    sub.className = 'bl-sub';
    sub.textContent = track.album ? `${track.artist} · ${track.album}` : track.artist;
    const { progress } = createProgressElements();
    meta.append(title, sub, progress);
    body.append(cover, meta);

    section.append(top, body);
    updateListenSectionProgress(section, track, elapsedSec);
    return section;
}

function watchSectionKey(data: NowWatchingData): string {
    return [data.title, watchSubLine(data), data.coverUrl, data.durationSeconds ?? '', data.paused ? 1 : 0].join('\u0000');
}

function listenSectionKey(track: MusicTipData): string {
    return [track.title, track.artist, track.album, track.src, track.cover, track.duration].join('\u0000');
}

function findSection(sections: HTMLElement | null, key: string): HTMLElement | null {
    if (!sections) return null;
    const children = Array.from(sections.children);
    return (children.find((el) => el.getAttribute('data-bs-section') === key) as HTMLElement | undefined) ?? null;
}

/** 双播过渡带半宽（px）：围绕两段分隔细线 ±32px 羽化融合，柔和无硬边 */
const BG_BLEND_HALF_PX = 32;
const BG_FADE_MS = 340;

interface BgMaskFrame {
    /** 三个内部色标位置（%，相对 .bl-bg 高度），满足 0 <= p0 <= pMid <= p1 <= 100 */
    p: [number, number, number];
    /** watch 层三个色标 alpha；listen 层取 1-w 严格互补，保证任意时刻两层覆盖 alpha 之和恒为 1 */
    wa: [number, number, number];
}

interface BgAnimState {
    frame: BgMaskFrame;
    raf: number | null;
}

const bgAnimMap = new WeakMap<HTMLElement, BgAnimState>();
const lastCardInputMap = new WeakMap<HTMLElement, BrandStatusCardInput>();

function cloneFrame(f: BgMaskFrame): BgMaskFrame {
    return { p: [...f.p] as [number, number, number], wa: [...f.wa] as [number, number, number] };
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function setStyleIfChanged(el: HTMLElement, prop: string, value: string): void {
    if (el.style.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
}

function applyLayerMaskStyle(el: HTMLElement, mask: string): void {
    setStyleIfChanged(el, '-webkit-mask-image', mask);
    setStyleIfChanged(el, 'mask-image', mask);
}

function renderLayerMask(wLayer: HTMLElement, lLayer: HTMLElement, f: BgMaskFrame): void {
    const [p0, p1, p2] = f.p.map((v) => Math.max(0, Math.min(100, v)).toFixed(2));
    const w0 = Number(f.wa[0].toFixed(3)),
        wm = Number(f.wa[1].toFixed(3)),
        w1 = Number(f.wa[2].toFixed(3));
    const l0 = Number((1 - w0).toFixed(3)),
        lm = Number((1 - wm).toFixed(3)),
        l1 = Number((1 - w1).toFixed(3));
    const wMask = `linear-gradient(180deg, rgba(0,0,0,${w0}) 0%, rgba(0,0,0,${w0}) ${p0}%, rgba(0,0,0,${wm}) ${p1}%, rgba(0,0,0,${w1}) ${p2}%, rgba(0,0,0,${w1}) 100%)`;
    const lMask = `linear-gradient(180deg, rgba(0,0,0,${l0}) 0%, rgba(0,0,0,${l0}) ${p0}%, rgba(0,0,0,${lm}) ${p1}%, rgba(0,0,0,${l1}) ${p2}%, rgba(0,0,0,${l1}) 100%)`;
    applyLayerMaskStyle(wLayer, wMask);
    applyLayerMaskStyle(lLayer, lMask);
}

function prefersReducedMotion(): boolean {
    try {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}

function syncLayerSource(layer: HTMLElement, src: string, hue: number): void {
    const { c1, c2 } = musicCoverColors(hue);
    const bgImage = src ? `url(${JSON.stringify(src)}), linear-gradient(135deg, ${c1}, ${c2})` : `linear-gradient(135deg, ${c1}, ${c2})`;
    const key = `${hue}|${bgImage}`;
    if (layer.dataset.bgKey !== key) {
        layer.dataset.bgKey = key;
        layer.style.setProperty('background-image', bgImage);
    }
}

function computeBackdropTarget(card: HTMLElement, watch: NowWatchingData | null, listen: MusicTipData | null, order: 'watch-first' | 'listen-first'): BgMaskFrame {
    const both = Boolean(watch && listen);
    const watchFirst = order !== 'listen-first';
    // 双播时按视觉分段顺序决定哪一层在上半幅羽化、哪一层在下半幅淡入；单播时存活层全幅不透明。
    let wa: [number, number, number] = [1, 1, 1];
    if (both) {
        wa = watchFirst ? [1, 0.5, 0] : [0, 0.5, 1];
    } else if (listen && !watch) {
        wa = [0, 0, 0];
    }

    // 中缝位置：取视觉下段 border-top 细线的中心；未挂载/无布局环境回退 55%（贴近双段分隔线经验位置）
    let pMid = 55;
    let halfPct = 12;
    const bg = card.querySelector<HTMLElement>('.bl-bg');
    const bottomKind = watch && listen ? (watchFirst ? 'listen' : 'watch') : null;
    const bottomSec = bottomKind ? findSection(card.querySelector<HTMLElement>('.bs-sections'), bottomKind) : null;
    if (bg && bottomSec) {
        const bgRect = bg.getBoundingClientRect();
        const secRect = bottomSec.getBoundingClientRect();
        if (bgRect.height > 0 && secRect.height > 0) {
            pMid = ((secRect.top + 0.5 - bgRect.top) / bgRect.height) * 100;
            halfPct = (BG_BLEND_HALF_PX / bgRect.height) * 100;
        }
    }
    pMid = Math.max(10, Math.min(90, pMid));
    return { p: [Math.max(0, pMid - halfPct), pMid, Math.min(100, pMid + halfPct)], wa };
}

function updateBackdrop(card: HTMLElement, input: BrandStatusCardInput): void {
    const watch = input.watch ?? null;
    const listen = input.listen ?? null;
    lastCardInputMap.set(card, { watch, listen, order: input.order });
    const order = input.order === 'listen-first' ? 'listen-first' : 'watch-first';
    const hue = watch ? watch.hue : listen?.hue ?? 210;
    const { c1, c2 } = musicCoverColors(hue);
    card.style.setProperty('--bl-c1', c1);
    card.style.setProperty('--bl-c2', c2);

    const wLayer = card.querySelector<HTMLElement>('[data-bg-layer="watch"]');
    const lLayer = card.querySelector<HTMLElement>('[data-bg-layer="listen"]');
    if (!wLayer || !lLayer) return;

    // 无在播来源时保留默认色相兜底；层节点与图片不因单边停播重建
    syncLayerSource(wLayer, watch?.coverUrl || '', watch ? watch.hue : hue);
    syncLayerSource(lLayer, listen?.cover || '', listen ? listen.hue : hue);

    const target = computeBackdropTarget(card, watch, listen, order);
    let state = bgAnimMap.get(card);
    if (!state) {
        state = { frame: cloneFrame(target), raf: null };
        bgAnimMap.set(card, state);
        renderLayerMask(wLayer, lLayer, state.frame);
        return;
    }

    if (state.raf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(state.raf);
        state.raf = null;
    }

    const from = cloneFrame(state.frame);
    const alphasSame = from.wa.every((a, i) => Math.abs(a - target.wa[i]) < 0.001);
    const posDiff = Math.max(...from.p.map((p, i) => Math.abs(p - target.p[i])));
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function' || (alphasSame && posDiff < 0.05)) {
        state.frame = cloneFrame(target);
        renderLayerMask(wLayer, lLayer, state.frame);
        return;
    }
    // 模式未变仅中缝几何微调（如首次挂载拿到真实位置）时直接对齐，避免无意义色带滑动
    if (alphasSame) {
        state.frame = cloneFrame(target);
        renderLayerMask(wLayer, lLayer, state.frame);
        return;
    }

    const start = performance.now();
    const step = (now: number) => {
        const raw = Math.min(1, Math.max(0, (now - start) / BG_FADE_MS));
        const t = 0.5 - 0.5 * Math.cos(Math.PI * raw);
        state!.frame = {
            p: [lerp(from.p[0], target.p[0], t), lerp(from.p[1], target.p[1], t), lerp(from.p[2], target.p[2], t)],
            wa: [lerp(from.wa[0], target.wa[0], t), lerp(from.wa[1], target.wa[1], t), lerp(from.wa[2], target.wa[2], t)]
        };
        renderLayerMask(wLayer, lLayer, state!.frame);
        if (raw < 1) {
            state!.raf = requestAnimationFrame(step);
        } else {
            state!.raf = null;
        }
    };
    state.raf = requestAnimationFrame(step);
}

/** 卡片挂载或 popper 完成定位后，按最新 DOM 几何对齐中缝（幂等，不重建层节点）。 */
export function refreshBrandStatusBackdrop(card: HTMLElement): void {
    if (!card.querySelector<HTMLElement>('.bs-sections')) return;
    updateBackdrop(card, lastCardInputMap.get(card) ?? { watch: null, listen: null });
}

/** 构建统一双段气泡卡片（初次挂载时调用一次，后续变化走 updateBrandStatusCard 原地更新）。 */
export function buildBrandStatusCard(input: BrandStatusCardInput, opts?: BrandStatusCardOptions, nowMs: number = Date.now()): HTMLElement {
    const card = document.createElement('div');
    card.className = 'brand-listen-card brand-status-card';

    const backdrop = document.createElement('div');
    backdrop.className = 'bl-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    const bg = document.createElement('div');
    bg.className = 'bl-bg';
    const wLayer = document.createElement('div');
    wLayer.className = 'bl-bg-layer bl-bg-layer-watch';
    wLayer.dataset.bgLayer = 'watch';
    const lLayer = document.createElement('div');
    lLayer.className = 'bl-bg-layer bl-bg-layer-listen';
    lLayer.dataset.bgLayer = 'listen';
    bg.append(wLayer, lLayer);
    const scrim = document.createElement('div');
    scrim.className = 'bl-scrim';
    backdrop.append(bg, scrim);

    const inner = document.createElement('div');
    inner.className = 'bl-inner';
    const head = document.createElement('div');
    head.className = 'bl-head';
    const who = document.createElement('span');
    who.className = 'bl-who';
    const avatar = document.createElement('span');
    avatar.className = 'bl-avatar';
    const avatarImg = document.createElement('img');
    avatarImg.src = '/logo.svg';
    avatarImg.alt = '';
    avatarImg.decoding = 'async';
    avatar.appendChild(avatarImg);
    const whoText = document.createElement('span');
    whoText.className = 'bs-head-text';
    who.append(avatar, whoText);
    const count = document.createElement('span');
    count.className = 'bs-count';
    head.append(who, count);

    const sections = document.createElement('div');
    sections.className = 'bs-sections';
    inner.append(head, sections);

    const clipped = createBrandListenShell(card, opts);
    clipped.append(backdrop, inner);

    updateBrandStatusCard(card, { ...input, order: input.order ?? opts?.order }, nowMs);
    return card;
}

/**
 * 原地同步卡片内容与分段：单边停播仅 remove 对应小节，存活小节的 DOM 节点与封面不被重建；
 * 双播且观影暂停时保留两节并把观影段标为「观影已暂停 / 已暂停」；两段皆无时给出静态空态（外层控制器同时收起浮层）。
 */
export function updateBrandStatusCard(card: HTMLElement, input: BrandStatusCardInput, nowMs: number = Date.now()): void {
    const watch = input.watch ?? null;
    const listen = input.listen ?? null;
    const order = input.order ?? 'watch-first';
    const listenElapsed = input.listenElapsed ?? (listen ? (typeof listen.elapsed === 'number' ? listen.elapsed : 0) : 0);

    const sections = card.querySelector<HTMLElement>('.bs-sections');
    if (!sections) return;

    // 1. 观影段
    let watchSec = findSection(sections, 'watch');
    if (!watch) {
        if (watchSec) watchSec.remove();
        watchSec = null;
    } else if (watchSec && watchSec.dataset.watchKey === watchSectionKey(watch)) {
        updateWatchSectionProgress(watchSec, watch, nowMs);
    } else {
        const fresh = buildWatchSection(watch, nowMs);
        if (watchSec) {
            sections.insertBefore(fresh, watchSec);
            watchSec.remove();
        } else {
            sections.appendChild(fresh);
        }
        watchSec = fresh;
    }

    // 2. 音乐段
    let listenSec = findSection(sections, 'listen');
    if (!listen) {
        if (listenSec) listenSec.remove();
        listenSec = null;
    } else if (listenSec && listenSec.dataset.listenKey === listenSectionKey(listen)) {
        updateListenSectionProgress(listenSec, listen, listenElapsed);
    } else {
        const fresh = buildListenSection(listen, listenElapsed);
        if (listenSec) {
            sections.insertBefore(fresh, listenSec);
            listenSec.remove();
        } else {
            sections.appendChild(fresh);
        }
        listenSec = fresh;
    }

    // 3. 按定稿顺序放置（只在顺序不一致时移动节点，避免封面无意义重排）
    const desiredKeys = (order === 'watch-first' ? ['watch', 'listen'] : ['listen', 'watch']).filter((k) =>
        k === 'watch' ? Boolean(watchSec) : Boolean(listenSec)
    );
    const currentKeys = Array.from(sections.children).map((el) => el.getAttribute('data-bs-section'));
    if (currentKeys.join(',') !== desiredKeys.join(',')) {
        desiredKeys.forEach((key) => {
            const el = key === 'watch' ? watchSec : listenSec;
            if (el) sections.appendChild(el);
        });
    }

    // 4. 空态占位与计数/标题/分段样式
    const count = (watchSec ? 1 : 0) + (listenSec ? 1 : 0);
    let empty = sections.querySelector<HTMLElement>('.bs-empty');
    if (count === 0) {
        if (!empty) {
            empty = document.createElement('div');
            empty.className = 'bs-empty';
            const strong = document.createElement('strong');
            strong.textContent = '当前没有正在听或看的内容';
            const sub = document.createElement('span');
            sub.textContent = '两路接口均无在播，徽标已回到默认认证对勾。';
            empty.append(strong, sub);
            sections.appendChild(empty);
        }
    } else if (empty) {
        empty.remove();
    }

    card.classList.toggle('brand-status-card--both', count === 2);
    card.classList.toggle('brand-status-card--single', count === 1);
    card.dataset.watchPaused = watch?.paused ? 'true' : 'false';

    const headText = card.querySelector<HTMLElement>('.bs-head-text');
    if (headText) {
        headText.textContent = count === 2 ? '1900 此刻正在看 & 听' : watch ? (watch.paused ? '1900 此刻观影已暂停' : '1900 此刻正在看') : '1900 此刻正在听';
    }
    const countText = card.querySelector<HTMLElement>('.bs-count');
    if (countText) countText.textContent = count > 0 ? `${count} 项进行中` : '已空闲';

    updateBackdrop(card, { watch, listen, order });
    updateBrandListenShape(card);
}

/** 每秒原地刷新两节进度（不重建 DOM 与封面），并同步 SVG 裁切高度。 */
export function updateBrandStatusCardProgress(
    card: HTMLElement,
    input: Pick<BrandStatusCardInput, 'watch' | 'listen' | 'listenElapsed'>,
    nowMs: number = Date.now()
): void {
    const sections = card.querySelector<HTMLElement>('.bs-sections');
    if (!sections) return;
    if (input.watch) {
        const watchSec = findSection(sections, 'watch');
        if (watchSec) updateWatchSectionProgress(watchSec, input.watch, nowMs);
    }
    if (input.listen) {
        const listenSec = findSection(sections, 'listen');
        if (listenSec) {
            const elapsed = input.listenElapsed ?? (typeof input.listen.elapsed === 'number' ? input.listen.elapsed : 0);
            updateListenSectionProgress(listenSec, input.listen, elapsed);
        }
    }
}
