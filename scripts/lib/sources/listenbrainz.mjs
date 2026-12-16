/**
 * ListenBrainz 公开收听记录 → src/data/music.json（时间线「音乐」每日歌单）。
 *
 * 口径：
 * - 只读公开接口 /1/user/{username}/listens，不需要 API Key；用户名可用 LISTENBRAINZ_USER 覆盖，默认 rebron1900；
 * - 按北京时间自然日聚合，每天一条；同一天按「曲名 + 艺人」合并播次，按播次降序、最近播放降序排列；
 * - 只保留页面用得到的字段（歌名/艺人/专辑/时长/播次/最近播放时刻/来源/封面），原始 listens 不进仓库；
 * - 封面优先用 listen 自带的 release MBID（Cover Art Archive）；BitChord 等来源没有 MBID，
 *   再按「艺人 + 曲名 + 专辑」查网易云音乐公开搜索补专辑封面（只读公开接口，不需凭据），失败则留空走渐变兜底；
 * - 已有 music.json 里的封面会直接复用，只对缺封面的新曲目发查询；
 * - 拉取失败或 0 条时抛错，执行器按可选源告警并保留旧文件，不覆盖已有数据。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const MBID_RE = /^[0-9a-fA-F-]{36}$/;
const DEFAULT_USER = 'rebron1900';
const COVER_LOOKUP_LIMIT = 150;
const COVER_LOOKUP_CONCURRENCY = 3;
const NETEASE_UA = 'Mozilla/5.0 (compatible; astro-book/1.0; +https://1900.live)';
const NETEASE_REFERER = 'https://music.163.com/';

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

function normalizeMatch(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFKC')
        .replace(/[\s\-_/·.,!?'"()（）\[\]【】「」《》:：;；|│]/g, '')
        .replace(/live|典藏|正式版|完整版/g, '');
}

function textSimilarity(a, b) {
    const left = normalizeMatch(a);
    const right = normalizeMatch(b);
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (left.includes(right) || right.includes(left)) return 0.8;
    const setA = new Set(left);
    const setB = new Set(right);
    let shared = 0;
    for (const ch of setA) if (setB.has(ch)) shared += 1;
    return (2 * shared) / (setA.size + setB.size);
}

/** 在网易云搜索结果里挑与「曲名 + 专辑 + 艺人」最贴近的一条，避免同名现场版/录音室版串封面。 */
export function pickNeteaseCover(track, songs) {
    if (!Array.isArray(songs) || !songs.length) return null;
    const artistParts = String(track.artist || '').split(/\s*\/\s*/).map(normalizeMatch).filter(Boolean);
    let best = null;
    let bestScore = 0;
    for (const song of songs) {
        const titleScore = textSimilarity(track.title, song?.name);
        const albumScore = textSimilarity(track.album, song?.al?.name);
        const artists = (song?.ar || []).map((item) => normalizeMatch(item?.name)).filter(Boolean);
        const artistScore = artistParts.length
            ? artistParts.filter((part) => artists.some((name) => name.includes(part) || part.includes(name))).length / artistParts.length
            : 0;
        const score = titleScore * 3 + albumScore * 2 + artistScore * 2;
        if (score > bestScore) {
            bestScore = score;
            best = song;
        }
    }
    // 曲名接近且专辑/艺人至少对上一项，才采用；宁可留空渐变也不放错封面。
    if (!best || bestScore < 5) return null;
    let url = String(best?.al?.picUrl || '').trim();
    if (!url) return null;
    url = url.replace(/^http:\/\//, 'https://');
    if (!/^https:\/\//.test(url)) return null;
    return url.includes('?') ? `${url}&param=240y240` : `${url}?param=240y240`;
}

/** 网易云不可用 / 没有结果时的兜底：iTunes 公开搜索（全球可用，不需要凭据）。 */
export function pickITunesCover(track, results) {
    if (!Array.isArray(results) || !results.length) return null;
    const wantedTitle = normalizeMatch(track.title);
    const wantedArtist = normalizeMatch(String(track.artist || '').split(/\s*\/\s*/)[0]);
    for (const item of results) {
        const name = normalizeMatch(item?.trackName);
        if (!name || !wantedTitle) continue;
        if (name !== wantedTitle && !name.includes(wantedTitle) && !wantedTitle.includes(name)) continue;
        const artist = normalizeMatch(item?.artistName);
        if (wantedArtist && artist && !artist.includes(wantedArtist) && !wantedArtist.includes(artist)) continue;
        const artwork = String(item?.artworkUrl100 || '');
        if (!artwork) continue;
        return artwork.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, '/400x400bb.$1');
    }
    return null;
}

async function lookupITunesCover(track, ctx) {
    const artist = String(track.artist || '').split(/\s*\/\s*/)[0].trim();
    const term = encodeURIComponent(`${artist} ${track.title}`.trim());
    const url = `https://itunes.apple.com/search?term=${term}&entity=song&limit=8&country=US`;
    const json = await ctx.fetchJson(url, { headers: { Accept: 'application/json' } }, 12000);
    return pickITunesCover(track, json?.results);
}

/** 读取上一次 music.json 里已经解析好的封面，按「曲名|艺人|专辑」复用。 */
function loadKnownCovers() {
    const known = new Map();
    try {
        const file = path.join(process.cwd(), 'src', 'data', 'music.json');
        if (!existsSync(file)) return known;
        const days = JSON.parse(readFileSync(file, 'utf8'));
        if (!Array.isArray(days)) return known;
        for (const day of days) {
            for (const track of day?.tracks || []) {
                if (track?.cover) known.set(`${track.title}\u0000${track.artist}\u0000${track.album}`, track.cover);
            }
        }
    } catch {
        // 旧数据读不到就当空缓存，不影响同步
    }
    return known;
}

/** 给缺封面的曲目补专辑封面：并发受限、单条失败静默跳过，缓存命中不发请求。 */
export async function enrichCovers(days, ctx) {
    const known = loadKnownCovers();
    const pending = new Map();
    let reused = 0;
    for (const day of days) {
        for (const track of day.tracks || []) {
            const key = `${track.title}\u0000${track.artist}\u0000${track.album}`;
            if (track.cover) continue;
            if (known.has(key)) {
                track.cover = known.get(key);
                reused += 1;
                continue;
            }
            if (!pending.has(key)) pending.set(key, { key, track, targets: [] });
            pending.get(key).targets.push(track);
        }
    }
    const jobs = Array.from(pending.values()).sort((a, b) => (b.track.lastPlayedAt || 0) - (a.track.lastPlayedAt || 0));
    const limited = jobs.slice(0, COVER_LOOKUP_LIMIT);
    let resolved = 0;
    let failed = 0;
    let cursor = 0;
    const worker = async () => {
        while (cursor < limited.length) {
            const job = limited[cursor];
            cursor += 1;
            const query = encodeURIComponent(`${job.track.artist} ${job.track.title} ${job.track.album}`.trim());
            const url = `https://music.163.com/api/cloudsearch/pc?s=${query}&type=1&limit=5`;
            let cover = null;
            try {
                const json = await ctx.fetchJson(
                    url,
                    { headers: { Accept: 'application/json', 'User-Agent': NETEASE_UA, Referer: NETEASE_REFERER } },
                    15000
                );
                cover = pickNeteaseCover(job.track, json?.result?.songs);
            } catch {
                // 网易云在部分机房 IP 会限流/验手机，继续走 iTunes 兜底
            }
            if (!cover) {
                try {
                    cover = await lookupITunesCover(job.track, ctx);
                } catch {
                    cover = null;
                }
            }
            if (cover) {
                for (const target of job.targets) target.cover = cover;
                known.set(job.key, cover);
                resolved += 1;
            } else {
                failed += 1;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(COVER_LOOKUP_CONCURRENCY, limited.length) }, () => worker()));
    ctx.log(`[listenbrainz] 封面：复用 ${reused}，新查 ${limited.length} 首，命中 ${resolved}，未命中/失败 ${failed}${jobs.length > limited.length ? `，剩余 ${jobs.length - limited.length} 首下次补` : ''}`);
    return { resolved, failed, total: jobs.length };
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
    if (ctx.env.LISTENBRAINZ_RESOLVE_COVERS !== '0' && process.env.NODE_ENV !== 'test') {
        await enrichCovers(days, ctx);
    }
    return { outputs: [{ dataset: 'listenbrainz.music', data: days, complete: true }] };
}
