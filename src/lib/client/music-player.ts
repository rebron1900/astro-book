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

export function buildMiniPlayer(track: MusicTipData): HTMLElement {
    const root = document.createElement('div');
    root.className = 'music-mini';

    root.appendChild(buildMusicCover(track, '4.25rem'));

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

    const duration = Math.max(1, track.duration || 0);
    const elapsed = track.now ? Math.max(0, Math.min(duration, track.elapsed ?? 0)) : duration;
    const pct = track.now ? Math.max(4, Math.min(100, Math.round((elapsed / duration) * 100))) : 100;

    const bar = document.createElement('div');
    bar.className = 'music-mini-bar';
    const fill = document.createElement('i');
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);
    body.appendChild(bar);

    const times = document.createElement('div');
    times.className = 'music-mini-times';
    const left = document.createElement('span');
    left.textContent = formatClock(track.now ? elapsed : duration);
    const right = document.createElement('span');
    right.textContent = formatClock(duration);
    times.append(left, right);
    body.appendChild(times);

    const src = document.createElement('div');
    src.className = 'music-mini-src';
    const dot = document.createElement('i');
    src.appendChild(dot);
    let meta = track.src || 'ListenBrainz';
    if (track.now) meta += ' · 正在播放';
    else if (track.time) meta += ` · 今天 ${track.time}${track.plays > 1 ? ` · 今日第 ${track.plays} 次` : ''}`;
    src.appendChild(document.createTextNode(meta));
    body.appendChild(src);

    root.appendChild(body);
    return root;
}
