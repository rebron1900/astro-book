/**
 * ListenBrainz 公开收听记录 → src/data/music.json（时间线「音乐」每日歌单）。
 *
 * 口径：
 * - 只读公开接口 /1/user/{username}/listens，不需要 API Key；用户名可用 LISTENBRAINZ_USER 覆盖，默认 rebron1900；
 * - 按北京时间自然日聚合，每天一条；同一天按「曲名 + 艺人」合并播次，按播次降序、最近播放降序排列；
 * - 只保留页面用得到的字段（歌名/艺人/专辑/时长/播次/最近播放时刻/来源/封面），原始 listens 不进仓库；
 * - 封面来自 Cover Art Archive（经 wsrv.nl 代理），没有 release MBID 时留空，页面按首字母渐变兜底；
 * - 拉取失败或 0 条时抛错，执行器按可选源告警并保留旧文件，不覆盖已有数据。
 */
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const MBID_RE = /^[0-9a-fA-F-]{36}$/;
const DEFAULT_USER = 'rebron1900';

const CLIENT_NAMES = {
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

export const meta = {
    id: 'listenbrainz',
    optional: true,
    credentials: [],
    optionalCredentials: ['LISTENBRAINZ_USER'],
    datasets: ['listenbrainz.music'],
    datasetVersions: { 'listenbrainz.music': 1 },
    description: 'ListenBrainz 公开收听记录（按天聚合的曲目歌单），可选源'
};

function hashHue(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(hash) % 360;
}

export function sourceName(client) {
    if (!client) return 'ListenBrainz';
    const key = String(client).toLowerCase();
    return CLIENT_NAMES[key] || String(client);
}

function beijingDate(ts) {
    return new Date((ts + 8 * 60 * 60) * 1000).toISOString().slice(0, 10);
}

function beijingClock(ts) {
    return new Date((ts + 8 * 60 * 60) * 1000).toISOString().slice(11, 16);
}

/** 单条 listen → 页面需要的精简结构。 */
export function mapListen(listen) {
    const tm = listen?.track_metadata || {};
    const info = tm.additional_info || {};
    const mapping = listen?.mbid_mapping || info.mbid_mapping || {};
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
    const cover = mbid ? `https://wsrv.nl/?url=coverartarchive.org/release/${mbid}/front-250&w=200&h=200&fit=cover` : null;
    const ts = Number(listen?.listened_at);
    return {
        key: `${title.toLowerCase()}\u0000${artist.toLowerCase()}`,
        title,
        artist,
        album,
        duration,
        ts,
        date: beijingDate(ts),
        time: beijingClock(ts),
        src: sourceName(info.submission_client),
        cover,
        hue: hashHue(`${artist}\u0000${title}`)
    };
}

/** 把 listens 按北京时间自然日聚合成时间线可直接消费的每日歌单（日期降序）。 */
export function aggregateDays(listens) {
    const days = new Map();
    for (const raw of listens) {
        const m = mapListen(raw);
        if (!Number.isFinite(m.ts) || m.ts <= 0) continue;
        let day = days.get(m.date);
        if (!day) {
            day = { id: m.date, plays: 0, trackCount: 0, artists: 0, durationSecs: 0, tracks: [], _byKey: new Map(), _artists: new Set() };
            days.set(m.date, day);
        }
        day.plays += 1;
        day.durationSecs += m.duration;
        day._artists.add(m.artist);
        let track = day._byKey.get(m.key);
        if (!track) {
            track = {
                title: m.title,
                artist: m.artist,
                album: m.album,
                plays: 0,
                duration: m.duration,
                lastPlayedAt: m.ts,
                time: m.time,
                src: m.src,
                cover: m.cover,
                hue: m.hue
            };
            day._byKey.set(m.key, track);
            day.tracks.push(track);
        }
        track.plays += 1;
        if (m.ts >= track.lastPlayedAt) {
            track.lastPlayedAt = m.ts;
            track.time = m.time;
            track.album = m.album || track.album;
            track.cover = m.cover || track.cover;
            track.src = m.src || track.src;
        }
    }
    const out = [];
    for (const day of days.values()) {
        day.tracks.sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt);
        day.trackCount = day.tracks.length;
        day.artists = day._artists.size;
        delete day._byKey;
        delete day._artists;
        out.push(day);
    }
    out.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    return out;
}

/** 分页拉取全部 listens：按最老的 listened_at 往前翻，最多 MAX_PAGES 页。 */
export async function fetchListens(ctx, user) {
    const all = [];
    const seen = new Set();
    let maxTs = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
        const params = new URLSearchParams({ count: String(PAGE_SIZE) });
        if (maxTs !== null) params.set('max_ts', String(maxTs));
        const url = `https://api.listenbrainz.org/1/user/${encodeURIComponent(user)}/listens?${params}`;
        const json = await ctx.fetchJson(url, { headers: { Accept: 'application/json' } }, 30000);
        const listens = json?.payload?.listens;
        if (!Array.isArray(listens)) throw new Error('[listenbrainz] listens 返回了非数组数据');
        if (!listens.length) break;
        let oldest = Infinity;
        let added = 0;
        for (const item of listens) {
            const ts = Number(item?.listened_at);
            if (Number.isFinite(ts) && ts < oldest) oldest = ts;
            const id = `${item?.recording_msid || item?.track_metadata?.track_name || ''}|${item?.listened_at}`;
            if (seen.has(id)) continue;
            seen.add(id);
            all.push(item);
            added += 1;
        }
        if (listens.length < PAGE_SIZE || added === 0 || !Number.isFinite(oldest)) break;
        maxTs = oldest - 1;
    }
    return all;
}

export async function collect(ctx) {
    const user = String(ctx.env.LISTENBRAINZ_USER || DEFAULT_USER).trim();
    if (!/^[A-Za-z0-9_.\-]{1,64}$/.test(user)) throw new Error('[listenbrainz] 用户名格式不对');
    const listens = await fetchListens(ctx, user);
    if (!listens.length) throw new Error(`[listenbrainz] @${user} 返回 0 条收听记录，拒绝覆盖已有数据`);
    const days = aggregateDays(listens);
    ctx.log(`[listenbrainz] @${user} ${listens.length} 条收听 → ${days.length} 天（${days[days.length - 1].id} → ${days[0].id}）`);
    return { outputs: [{ dataset: 'listenbrainz.music', data: days, complete: true }] };
}
