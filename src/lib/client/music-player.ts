/**
 * 音乐 mini 播放器（tippy 浮层）的共享 DOM 构建：时间线卡片与 brand 听歌图标共用。
 * 全部用 textContent 构建，不拼 HTML，避免曲名 / 艺人里的特殊字符注入。
 */
import { formatClock, musicCoverColors } from '../music';

export interface MusicTipData {
    title: string;
    artist: string;
    album: string;
    duration: number;
    plays: number;
    time: string;
    src: string;
    cover: string;
    hue: number;
    now?: boolean;
    elapsed?: number;
}

/** 从行 / 封面的 data-* 属性读取曲目信息。 */
export function tipDataFromElement(el: HTMLElement): MusicTipData {
    const d = el.dataset;
    return {
        title: d.musicTitle || '未知曲目',
        artist: d.musicArtist || '未知艺人',
        album: d.musicAlbum || '',
        duration: Number(d.musicDuration) || 0,
        plays: Number(d.musicPlays) || 1,
        time: d.musicTime || '',
        src: d.musicSrc || 'ListenBrainz',
        cover: d.musicCover || '',
        hue: Number(d.musicHue) || 210
    };
}

export function buildMusicCover(data: Pick<MusicTipData, 'title' | 'cover' | 'hue'>, size: string): HTMLElement {
    const { c1, c2 } = musicCoverColors(data.hue);
    const cover = document.createElement('div');
    cover.className = 'mc-cover';
    cover.style.setProperty('--c1', c1);
    cover.style.setProperty('--c2', c2);
    cover.style.setProperty('--mc-size', size);
    cover.dataset.letter = (data.title || '?').trim().slice(0, 1).toUpperCase();
    if (data.cover) {
        const img = document.createElement('img');
        img.src = data.cover;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => img.remove(), { once: true });
        cover.appendChild(img);
    }
    return cover;
}

export function buildEmptyMiniPlayer(): HTMLElement {
    const root = document.createElement('div');
    root.className = 'music-mini music-mini--empty';
    const text = document.createElement('div');
    text.className = 'music-mini-body';
    const title = document.createElement('b');
    title.textContent = '当前没有在听歌';
    const sub = document.createElement('span');
    sub.textContent = 'ListenBrainz playing-now 为空';
    text.append(title, sub);
    root.appendChild(text);
    return root;
}

export function buildMiniPlayer(track: MusicTipData, options: { progress?: boolean } = {}): HTMLElement {
    const showProgress = options.progress !== false;
    const root = document.createElement('div');
    root.className = 'music-mini';
    if (!showProgress) root.classList.add('music-mini--compact');

    root.appendChild(buildMusicCover(track, '4.75rem'));

    const body = document.createElement('div');
    body.className = 'music-mini-body';

    const head = document.createElement('div');
    head.className = 'music-mini-head';
    const title = document.createElement('b');
    title.textContent = track.title;
    head.appendChild(title);
    if (track.now) {
        const eq = document.createElement('span');
        eq.className = 'music-mini-eq';
        eq.setAttribute('aria-hidden', 'true');
        eq.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
        head.appendChild(eq);
    }
    body.appendChild(head);

    const artist = document.createElement('span');
    artist.className = 'music-mini-artist';
    artist.textContent = track.artist;
    body.appendChild(artist);

    if (track.album) {
        const album = document.createElement('span');
        album.className = 'music-mini-album';
        album.textContent = track.album;
        body.appendChild(album);
    }

    if (showProgress) {
        const duration = Math.max(1, track.duration || 0);
        const elapsed = track.now ? Math.max(0, Math.min(duration, track.elapsed ?? 0)) : duration;
        const pct = track.now ? Math.max(4, Math.min(100, Math.round((elapsed / duration) * 100))) : 100;

        // 进度条与时间合并成一行，右侧信息整体高度与封面齐平
        const progress = document.createElement('div');
        progress.className = 'music-mini-progress';
        const bar = document.createElement('div');
        bar.className = 'music-mini-bar';
        const fill = document.createElement('i');
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        const times = document.createElement('span');
        times.className = 'music-mini-time';
        times.textContent = `${formatClock(track.now ? elapsed : duration)} / ${formatClock(duration)}`;
        progress.append(bar, times);
        body.appendChild(progress);
    }

    const src = document.createElement('div');
    src.className = 'music-mini-src';
    const dot = document.createElement('i');
    src.appendChild(dot);
    let meta = track.src || 'ListenBrainz';
    if (track.now) meta += ' · 正在播放';
    else if (track.time) {
        meta += ` · 今天 ${track.time}`;
        if (track.duration) meta += ` · ${formatClock(Math.max(1, track.duration))}`;
        if (track.plays > 1) meta += ` · ×${track.plays}`;
    }
    src.appendChild(document.createTextNode(meta));
    body.appendChild(src);

    root.appendChild(body);
    return root;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
let brandListenClipSeq = 0;

export interface BrandListenCardOptions {
    /** 指向徽标中心的箭头 X（相对卡片左沿，px）；缺省居中。 */
    arrowX?: number;
}

/** 圆角卡片 + 顶部指向箭头合成一条 SVG 路径（卡面与箭头同属一个形状）。 */
export function brandListenShapePath(width: number, height: number, arrowX: number): string {
    const r = 12;
    const ay = 10;
    const aw = 10;
    const w = Math.max(width, r * 2);
    const h = Math.max(height, ay + r * 2);
    const ax = Math.max(r + aw, Math.min(w - r - aw, arrowX));
    return [
        `M ${r} ${ay}`,
        `L ${ax - aw} ${ay}`,
        `L ${ax} 0`,
        `L ${ax + aw} ${ay}`,
        `L ${w - r} ${ay}`,
        `Q ${w} ${ay} ${w} ${ay + r}`,
        `L ${w} ${h - r}`,
        `Q ${w} ${h} ${w - r} ${h}`,
        `L ${r} ${h}`,
        `Q 0 ${h} 0 ${h - r}`,
        `L 0 ${ay + r}`,
        `Q 0 ${ay} ${r} ${ay}`,
        'Z'
    ].join(' ');
}

/** 按卡片实际尺寸重算 SVG 裁切路径（含箭头），卡片与箭头因此共享同一模糊封面背景。 */
export function updateBrandListenShape(card: HTMLElement): void {
    const clip = card.querySelector<SVGClipPathElement>('.bl-clip-path');
    const path = card.querySelector<SVGPathElement>('.bl-clip-path-d');
    if (!clip || !path) return;
    const w = Math.round(card.offsetWidth) || 286;
    const h = Math.round(card.offsetHeight) || 112;
    const raw = Number(card.dataset.arrowX);
    const ax = Number.isFinite(raw) && raw > 0 ? raw : w / 2;
    path.setAttribute('d', brandListenShapePath(w, h, ax));
    const frame = card.querySelector<SVGSVGElement>('.bl-clip-svg');
    if (frame) {
        frame.setAttribute('width', String(w));
        frame.setAttribute('height', String(h));
    }
}

export function createBrandListenShell(card: HTMLElement, opts?: BrandListenCardOptions): HTMLElement {
    const clipId = `bl-clip-${++brandListenClipSeq}`;
    card.dataset.clipId = clipId;
    if (typeof opts?.arrowX === 'number') card.dataset.arrowX = String(opts.arrowX);

    const frame = document.createElementNS(SVG_NS, 'svg');
    frame.setAttribute('class', 'bl-clip-svg');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('focusable', 'false');
    const defs = document.createElementNS(SVG_NS, 'defs');
    const clipPath = document.createElementNS(SVG_NS, 'clipPath');
    clipPath.setAttribute('id', clipId);
    clipPath.setAttribute('clipPathUnits', 'userSpaceOnUse');
    clipPath.setAttribute('class', 'bl-clip-path');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'bl-clip-path-d');
    clipPath.appendChild(path);
    defs.appendChild(clipPath);
    frame.appendChild(defs);

    const clipped = document.createElement('div');
    clipped.className = 'bl-clipped';
    clipped.style.setProperty('clip-path', `url(#${clipId})`);

    card.append(frame, clipped);
    updateBrandListenShape(card);
    return clipped;
}

/** 原地更新进度条与时间码，避免每秒重绘 DOM 导致模糊封面闪烁 */
export function updateBrandListenProgress(card: HTMLElement, elapsedSec: number, durationSec: number): void {
    const duration = Math.max(1, durationSec || 0);
    const elapsed = Math.max(0, Math.min(duration, elapsedSec || 0));
    const pct = Math.max(4, Math.min(100, Math.round((elapsed / duration) * 100)));
    const fill = card.querySelector<HTMLElement>('.bl-bar-fill');
    if (fill) fill.style.width = `${pct}%`;
    const time = card.querySelector<HTMLElement>('.bl-time');
    if (time) time.textContent = `${formatClock(elapsed)} / ${formatClock(duration)}`;
}
