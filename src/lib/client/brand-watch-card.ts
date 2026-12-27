/**
 * 「正在看」浮卡 DOM 构建：复用听歌卡的 SVG 箭头裁切壳、模糊封面背景与磨砂遮罩（.brand-listen-card / .bl-*），
 * 仅替换主体为 2:3 竖版海报 + 片名/季集/进度，并在同时在听时补一行「也在听 XXX」。
 * 全程用 textContent 构建，不拼 innerHTML；封面加载失败（onerror）自动移除 <img> 露出渐变兜底。
 */
import { musicCoverColors } from '../music';
import { formatAlsoListening, watchProgressSnapshot, watchSubLine, type NowWatchingData } from '../brand-now-watching';
import { buildMusicCover, createBrandListenShell, updateBrandListenShape, type BrandListenCardOptions } from './music-player';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface BrandWatchCardOptions extends BrandListenCardOptions {
    /** 已格式化的在听曲目（如「绿光 · 孙燕姿」），为空则不展示「也在听」行 */
    alsoListening?: string;
}

function createTvSvg(): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('bl-src-ico');
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', '2');
    rect.setAttribute('y', '6');
    rect.setAttribute('width', '20');
    rect.setAttribute('height', '15');
    rect.setAttribute('rx', '3');
    const antenna = document.createElementNS(SVG_NS, 'path');
    antenna.setAttribute('d', 'M8 2.5 12 6l4-3.5');
    svg.append(rect, antenna);
    return svg;
}

function createNoteSvg(): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('bw-also-ico');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M9 2v8.2a2.6 2.6 0 1 1-1.4-2.3V3.4l5-1.4v1.8L9 4.8V2z');
    svg.appendChild(path);
    return svg;
}

export function buildBrandWatchCard(data: NowWatchingData, opts?: BrandWatchCardOptions, nowMs: number = Date.now()): HTMLElement {
    const { c1, c2 } = musicCoverColors(data.hue);
    const card = document.createElement('div');
    card.className = data.paused ? 'brand-listen-card brand-watch-card brand-watch-card--paused' : 'brand-listen-card brand-watch-card';
    card.style.setProperty('--bl-c1', c1);
    card.style.setProperty('--bl-c2', c2);

    const bg = document.createElement('div');
    bg.className = 'bl-bg';
    bg.setAttribute('aria-hidden', 'true');
    if (data.coverUrl) {
        const bgImg = document.createElement('img');
        bgImg.className = 'bl-bg-img';
        bgImg.src = data.coverUrl;
        bgImg.alt = '';
        bgImg.decoding = 'async';
        bgImg.addEventListener('error', () => bgImg.remove(), { once: true });
        bg.appendChild(bgImg);
    }
    const scrim = document.createElement('div');
    scrim.className = 'bl-scrim';
    scrim.setAttribute('aria-hidden', 'true');
    const backdrop = document.createElement('div');
    backdrop.className = 'bl-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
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
    whoText.textContent = '1900 此刻正在看';
    who.append(avatar, whoText);

    const src = document.createElement('span');
    src.className = 'bl-src';
    src.appendChild(createTvSvg());
    const srcText = document.createElement('span');
    srcText.className = 'bw-src-text';
    srcText.textContent = data.paused ? '已暂停' : 'Emby';
    src.appendChild(srcText);
    head.append(who, src);

    const body = document.createElement('div');
    body.className = 'bl-body';
    const cover = buildMusicCover({ title: data.title, cover: data.coverUrl, hue: data.hue }, '46px');
    cover.classList.add('bl-cover', 'bw-poster');

    const meta = document.createElement('div');
    meta.className = 'bl-meta bw-meta';
    const title = document.createElement('div');
    title.className = 'bl-title';
    title.textContent = data.title;
    const sub = document.createElement('div');
    sub.className = 'bl-sub';
    sub.textContent = watchSubLine(data);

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
    meta.append(title, sub, progress);
    body.append(cover, meta);

    const also = document.createElement('div');
    also.className = 'bw-also';
    also.appendChild(createNoteSvg());
    const alsoText = document.createElement('span');
    alsoText.className = 'bw-also-text';
    const initialAlso = (opts?.alsoListening || '').trim();
    alsoText.textContent = initialAlso ? `也在听 ${initialAlso}` : '';
    also.appendChild(alsoText);
    also.toggleAttribute('hidden', !initialAlso);
    inner.append(head, body, also);

    const clipped = createBrandListenShell(card, opts);
    clipped.append(backdrop, inner);
    updateBrandWatchProgress(card, data, nowMs);
    updateBrandListenShape(card);
    return card;
}

/** 原地更新进度条与时间码，避免每秒重绘 DOM 导致竖版海报闪烁。 */
export function updateBrandWatchProgress(card: HTMLElement, data: NowWatchingData, nowMs: number = Date.now()): void {
    const snap = watchProgressSnapshot(data, nowMs);
    const fill = card.querySelector<HTMLElement>('.bl-bar-fill');
    if (fill) fill.style.width = `${snap.percent ?? 0}%`;
    const bar = card.querySelector<HTMLElement>('.bl-bar');
    if (bar) bar.style.display = snap.percent === null ? 'none' : '';
    const time = card.querySelector<HTMLElement>('.bl-time');
    if (time) time.textContent = snap.timeText;
}

/** 原地更新「也在听 XXX」行（不重建海报与模糊背景）。 */
export function updateBrandWatchAlsoListening(card: HTMLElement, track: { title?: string; artist?: string } | null | undefined): void {
    const label = formatAlsoListening(track);
    const also = card.querySelector<HTMLElement>('.bw-also');
    const text = card.querySelector<HTMLElement>('.bw-also-text');
    if (text) text.textContent = label ? `也在听 ${label}` : '';
    if (also) also.toggleAttribute('hidden', !label);
}
