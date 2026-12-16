/**
 * 站点 brand 的听歌图标：轮询 ListenBrainz playing-now，
 * 在播时给图标加 is-playing（触发音符上飘动画），悬停弹出 tippy mini 播放器。
 * 只读公开接口，不需要 API Key；页面切换时停止轮询并中止请求。
 */
import type { Instance } from 'tippy.js';
import { createTippy } from './tippy';
import { buildEmptyMiniPlayer, buildMiniPlayer, type MusicTipData } from './music-player';

const POLL_MS = 30000;
const MBID_RE = /^[0-9a-fA-F-]{36}$/;

const CLIENT_NAMES: Record<string, string> = {
    spotify: 'Spotify',
    navidrome: 'Navidrome',
    listenbrainz: 'ListenBrainz',
    youtube: 'YouTube Music',
    ytmusic: 'YouTube Music',
    apple_music: 'Apple Music',
    applemusic: 'Apple Music',
    deezer: 'Deezer',
    plexamp: 'Plexamp',
    jellyfin: 'Jellyfin',
    feishin: 'Feishin',
    subsonic: 'Subsonic',
    musicbee: 'MusicBee',
    foobar2000: 'foobar2000',
    web_player: 'Web Player',
    webplayer: 'Web Player',
    mpd: 'MPD'
};

function hashHue(text: string): number {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(hash) % 360;
}

function mapPlaying(payload: any): MusicTipData | null {
    const listen = payload?.payload?.listens?.[0] ?? payload?.listens?.[0];
    if (!listen) return null;
    const tm = listen.track_metadata || {};
    const info = tm.additional_info || {};
    const mapping = listen.mbid_mapping || info.mbid_mapping || {};
    const title = String(tm.track_name || mapping.recording_name || '未知曲目').trim();
    const artist = String(
        tm.artist_name ||
            (Array.isArray(tm.artist_names) && tm.artist_names[0]) ||
            mapping.artist_credit_name ||
            (Array.isArray(mapping.artists) && mapping.artists[0]?.artist_credit_name) ||
            '未知艺人'
    ).trim();
    const album = String(tm.release_name || '').trim();
    let duration = Math.round((info.duration_ms || mapping.duration_ms || 0) / 1000);
    if (!duration || duration > 3600 || duration < 1) duration = 210;
    let mbid = String(mapping.caa_release_mbid || info.release_mbid || mapping.release_mbid || '');
    if (!MBID_RE.test(mbid)) mbid = '';
    const cover = mbid ? `https://wsrv.nl/?url=coverartarchive.org/release/${mbid}/front-250&w=200&h=200&fit=cover` : '';
    const client = info.submission_client ? String(info.submission_client) : 'ListenBrainz';
    return {
        title,
        artist,
        album,
        duration,
        plays: 1,
        time: '',
        src: CLIENT_NAMES[client.toLowerCase()] || client,
        cover,
        hue: hashHue(`${artist}\u0000${title}`),
        now: true,
        elapsed: 0
    };
}

export function initBrandListen(): (() => void) | void {
    const icons = Array.from(document.querySelectorAll<HTMLElement>('[data-brand-listen]'));
    if (!icons.length) return;

    const state: { track: MusicTipData | null; startedAt: number } = { track: null, startedAt: 0 };
    const instances: Instance[] = [];

    icons.forEach((icon) => {
        if (icon.dataset.brandListenBound === '1') return;
        icon.dataset.brandListenBound = '1';
        const contentFor = () => {
            if (!state.track) return buildEmptyMiniPlayer();
            const elapsed = Math.max(0, (Date.now() - state.startedAt) / 1000);
            return buildMiniPlayer({ ...state.track, elapsed });
        };
        const created = createTippy(icon, {
            theme: 'auto',
            placement: 'bottom-start',
            maxWidth: 'min(19rem, 92vw)',
            interactive: false,
            appendTo: () => document.body,
            offset: [0, 8],
            delay: [100, 40],
            content: contentFor,
            onShow: (inst) => inst.setContent(buildCurrent())
        });
        if (created[0]) instances.push(created[0]);
    });

    const buildCurrent = () => {
        if (!state.track) return buildEmptyMiniPlayer();
        const elapsed = Math.max(0, (Date.now() - state.startedAt) / 1000);
        return buildMiniPlayer({ ...state.track, elapsed });
    };

    const sync = () => {
        icons.forEach((icon) => {
            icon.classList.toggle('is-playing', Boolean(state.track));
            icon.setAttribute('aria-label', state.track ? `正在听 ${state.track.artist} - ${state.track.title}` : '听歌状态');
        });
    };

    let currentKey = '';
    const refresh = async (controller: AbortController) => {
        const icon = icons[0];
        const user = icon.dataset.lbUser || 'rebron1900';
        try {
            const res = await fetch(`https://api.listenbrainz.org/1/user/${encodeURIComponent(user)}/playing-now`, {
                headers: { Accept: 'application/json' },
                signal: controller.signal
            });
            if (!res.ok) return;
            const json = await res.json();
            const track = mapPlaying(json);
            const key = track ? `${track.title}\u0000${track.artist}` : '';
            if (key !== currentKey) {
                currentKey = key;
                state.startedAt = Date.now();
            }
            state.track = track;
            sync();
            instances.forEach((inst) => {
                if (inst.state.isVisible) inst.setContent(buildCurrent());
            });
        } catch {
            // 网络失败保持上一次状态，不打断页面
        }
    };

    const controller = new AbortController();
    const tick = () => {
        if (document.visibilityState === 'hidden') return;
        void refresh(controller);
    };
    void refresh(controller);
    const timer = window.setInterval(tick, POLL_MS);
    const progressTimer = window.setInterval(() => {
        instances.forEach((inst) => {
            if (!inst.state.isVisible || !state.track) return;
            inst.setContent(buildCurrent());
        });
    }, 1000);
    document.addEventListener('visibilitychange', tick);

    return () => {
        controller.abort();
        window.clearInterval(timer);
        window.clearInterval(progressTimer);
        document.removeEventListener('visibilitychange', tick);
    };
}
