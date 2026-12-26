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

function createHeadphonesSvg(): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('bl-src-ico');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute(
        'd',
        'M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3'
    );
    svg.appendChild(path);
    return svg;
}

/** 左上角听歌状态停播态浮卡 */
export function buildBrandListenEmptyCard(): HTMLElement {
    const card = document.createElement('div');
    card.className = 'brand-listen-card brand-listen-card--empty';
    const inner = document.createElement('div');
    inner.className = 'bl-empty';
    const title = document.createElement('strong');
    title.textContent = '1900 此刻没有在听歌';
    const sub = document.createElement('span');
    sub.textContent = '点击查看最近的听歌记录 →';
    inner.append(title, sub);
    card.appendChild(inner);
    return card;
}

/**
 * 左上角博主在听状态浮卡（C1 定稿）：
 * - 专辑封面放大并高斯模糊铺满背景（无封面时退回柔和渐变），叠加自适应磨砂遮罩；
 * - 顶行明确主语「1900 此刻正在听」+ 耳机来源胶囊，不附多余底栏与分割线；
 * - 主体左侧 52px 连续圆角封面，右侧曲名 / 艺人·专辑 / 主题色细进度条与封面等高齐平。
 */
export function buildBrandListenCard(track: MusicTipData): HTMLElement {
    const { c1, c2 } = musicCoverColors(track.hue);
    const card = document.createElement('div');
    card.className = 'brand-listen-card';
    card.style.setProperty('--bl-c1', c1);
    card.style.setProperty('--bl-c2', c2);

    const bg = document.createElement('div');
    bg.className = 'bl-bg';
    bg.setAttribute('aria-hidden', 'true');
    if (track.cover) {
        const bgImg = document.createElement('img');
        bgImg.className = 'bl-bg-img';
        bgImg.src = track.cover;
        bgImg.alt = '';
        bgImg.decoding = 'async';
        bgImg.addEventListener('error', () => bgImg.remove(), { once: true });
        bg.appendChild(bgImg);
    }

    const scrim = document.createElement('div');
    scrim.className = 'bl-scrim';
    scrim.setAttribute('aria-hidden', 'true');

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
    whoText.textContent = '1900 此刻正在听';
    who.append(avatar, whoText);

    const src = document.createElement('span');
    src.className = 'bl-src';
    src.appendChild(createHeadphonesSvg());
    const srcText = document.createElement('span');
    srcText.textContent = track.src || 'ListenBrainz';
    src.appendChild(srcText);

    head.append(who, src);

    const body = document.createElement('div');
    body.className = 'bl-body';

    const cover = buildMusicCover(track, '52px');
    cover.classList.add('bl-cover');

    const meta = document.createElement('div');
    meta.className = 'bl-meta';

    const title = document.createElement('div');
    title.className = 'bl-title';
    title.textContent = track.title;

    const sub = document.createElement('div');
    sub.className = 'bl-sub';
    sub.textContent = track.album ? `${track.artist} · ${track.album}` : track.artist;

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
    inner.append(head, body);
    // 把模糊封面与磨砂遮罩放进同一背景层统一做四边渐隐：
    // 卡片四边（含箭头落点所在的上边缘）永远收敛为纯 --surface-card，
    // 这样实心 --surface-card 的 tippy 箭头与卡边像素级同色，不再被封面染色差异打断。
    const backdrop = document.createElement('div');
    backdrop.className = 'bl-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.append(bg, scrim);
    card.append(backdrop, inner);

    updateBrandListenProgress(card, track.elapsed ?? 0, track.duration || 210);
    return card;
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
