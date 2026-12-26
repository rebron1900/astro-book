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
const GENRE_LOOKUP_LIMIT = 40;
const GENRE_LOOKUP_GAP_MS = 3100;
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

/** 曲风原名 → 中文展示名（未收录的保留原名）。 */
const GENRE_LABELS = {
    Mandopop: '华语流行',
    'C-Pop': '华语流行',
    Chinese: '华语流行',
    'Cantopop/HK-Pop': '粤语流行',
    'Hong Kong/Taiwan Pop': '港台流行',
    'Hip-Hop/Rap': '说唱',
    'Hip Hop/Rap': '说唱',
    'Hip-Hop': '说唱',
    Rap: '说唱',
    'Chinese Hip-Hop': '说唱',
    'Alternative Rap': '说唱',
    Trap: '说唱',
    Pop: '流行',
    'K-Pop': '韩流',
    'J-Pop': '日系流行',
    'T-Pop': '流行',
    'Asian Pop': '亚洲流行',
    'Adult Contemporary': '成人抒情',
    Rock: '摇滚',
    'Chinese Rock': '摇滚',
    'Pop/Rock': '流行摇滚',
    'Hard Rock': '硬摇滚',
    'Soft Rock': '轻摇滚',
    'Indie Rock': '独立摇滚',
    'Folk-Rock': '民谣摇滚',
    Britpop: '英伦摇滚',
    'Post-Punk': '后朋克',
    Punk: '朋克',
    Psychedelic: '迷幻摇滚',
    'Prog-Rock/Art Rock': '前卫摇滚',
    Alternative: '另类',
    'Indie Pop': '独立流行',
    'Dream Pop': '梦幻流行',
    Shoegaze: '自赏',
    'Indie Folk': '独立民谣',
    Folk: '民谣',
    'Alternative Folk': '民谣',
    'American Folk': '民谣',
    'Traditional Folk': '民谣',
    'Chinese Folk': '民谣',
    'Taiwanese Folk': '民谣',
    'Chinese Regional Folk': '民谣',
    Acoustic: '原声民谣',
    'Singer/Songwriter': '唱作人',
    Electronic: '电子',
    Electronica: '电子',
    Dance: '电子',
    Techno: '电子',
    House: '电子',
    Trance: '电子',
    Downtempo: '电子',
    Electro: '电子',
    'IDM/Experimental': '实验电子',
    Ambient: '氛围',
    'Lo-Fi': 'Lo-Fi',
    'R&B/Soul': 'R&B',
    'Contemporary R&B': 'R&B',
    'Quiet Storm': 'R&B',
    'R&B': 'R&B',
    Soul: 'R&B',
    Soundtrack: '原声',
    'Original Score': '原声',
    'TV Soundtrack': '原声',
    'Film Scores': '原声',
    'Films/Games': '原声',
    Classical: '古典',
    'Classical Crossover': '跨界古典',
    Orchestral: '管弦乐',
    Jazz: '爵士',
    Country: '乡村',
    Metal: '金属',
    Latino: '拉丁',
    'Urbano latino': '拉丁',
    'French Pop': '法语流行',
    Worldwide: '世界音乐',
    World: '世界音乐',
    Traditional: '传统音乐',
    Reggae: '雷鬼',
    Blues: '蓝调',
    Anime: '动漫',
    Instrumental: '器乐',
    Vocal: '人声',
    'Easy Listening': '轻音乐',
    'New Age': '新世纪',
    "Children's Music": '儿歌',
    'Asian Music': '亚洲音乐',
    Holiday: '节日',
    Christmas: '节日',
    Comedy: '喜剧',
    'Spoken Word': '有声'
};

export function genreLabel(raw) {
    const key = String(raw || '').trim();
    if (!key) return '';
    return GENRE_LABELS[key] || key;
}

function artistTokens(artist) {
    const full = normalizeMatch(artist);
    const tokens = new Set();
    if (full) tokens.add(full);
    // 拆出中文段（>=2 字）和拉丁/数字段（>=3 字符），兼容「GAI周延」「布瑞吉Bridge」「功夫胖KUNGFU-PEN」
    for (const match of String(artist || '').matchAll(/[\u4e00-\u9fff]{2,}|[A-Za-z0-9]{3,}/g)) {
        const tok = normalizeMatch(match[0]);
        if (tok.length >= 2) tokens.add(tok);
    }
    return [...tokens];
}

function pickTopGenre(items) {
    const counts = new Map();
    for (const item of items) {
        const genre = String(item?.primaryGenreName || '').trim();
        if (!genre) continue;
        counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
    if (!counts.size) return '';
    // 有具体曲风时忽略泛化的 Music
    if (counts.size > 1) counts.delete('Music');
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

/**
 * 在 iTunes 歌曲搜索结果里筛出同一艺人的条目，按出现最多的曲风作为该艺人曲风。
 * 1) 优先按艺人名（含中英双语分段）或已知曲名精确匹配；
 * 2) 兼容 iTunes US 将中文艺人译作英文/繁体（如 李宗盛 → Jonathan Lee、痛仰乐队 → Miserable Faith）：
 *    若返回结果由同一个 artistId 主导（>=2 首且占结果 >=40%，或总结果 <=3 且同属一人），则取该艺人的主曲风。
 */
export function pickITunesGenre(artist, results, trackTitles = []) {
    if (!Array.isArray(results) || !results.length) return '';
    const tokens = artistTokens(artist);
    const wantedTitles = (Array.isArray(trackTitles) ? trackTitles : [])
        .map(normalizeMatch)
        .filter((t) => t.length >= 2);
    if (!tokens.length && !wantedTitles.length) return '';

    const matched = [];
    for (const item of results) {
        const name = normalizeMatch(item?.artistName);
        const artistHit = name && tokens.some((tok) => name.includes(tok) || tok.includes(name));
        const tName = normalizeMatch(item?.trackName);
        const titleHit = tName && wantedTitles.some((wt) => tName === wt || tName.includes(wt) || wt.includes(tName));
        if (artistHit || titleHit) matched.push(item);
    }
    if (matched.length) return pickTopGenre(matched);

    // 兜底：同 artistId 聚合占比足够高时，说明 iTunes 已将搜索词解析为对应外文/繁体艺人
    const byArtistId = new Map();
    for (const item of results) {
        const id = item?.artistId;
        if (!id) continue;
        const list = byArtistId.get(id) ?? [];
        list.push(item);
        byArtistId.set(id, list);
    }
    const groups = [...byArtistId.values()].sort((a, b) => b.length - a.length);
    const dominant = groups[0];
    if (dominant && ((dominant.length >= 2 && dominant.length / results.length >= 0.4) || (results.length <= 3 && dominant.length === results.length))) {
        return pickTopGenre(dominant);
    }
    return '';
}

async function lookupITunesGenre(artist, trackTitles, ctx) {
    const term = encodeURIComponent(artist);
    const url = `https://itunes.apple.com/search?term=${term}&entity=song&limit=25&country=US`;
    const json = await ctx.fetchJson(url, { headers: { Accept: 'application/json' } }, 12000);
    return pickITunesGenre(artist, json?.results, trackTitles);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 读取上一次 music.json 里解析好的曲风缓存：单艺人 → 曲风，以及曲目键 → 曲风。 */
function loadKnownGenres() {
    const byArtist = new Map();
    const byTrack = new Map();
    try {
        const file = path.join(process.cwd(), 'src', 'data', 'music.json');
        if (!existsSync(file)) return { byArtist, byTrack };
        const days = JSON.parse(readFileSync(file, 'utf8'));
        if (!Array.isArray(days)) return { byArtist, byTrack };
        for (const day of days) {
            for (const track of day?.tracks || []) {
                if (!track?.genre) continue;
                byTrack.set(`${track.title}\u0000${track.artist}`, track.genre);
                const artists = splitArtistNames(track.artist);
                if (artists.length === 1) byArtist.set(artists[0], track.genre);
            }
        }
    } catch {
        // 旧数据读不到就当空缓存
    }
    return { byArtist, byTrack };
}

function splitArtistNames(artist) {
    return String(artist || '')
        .split(/\s*\/\s*/)
        .map((name) => name.trim())
        .filter(Boolean);
}

/** 给缺曲风的曲目按艺人补曲风（iTunes Search API，复用旧数据缓存，单条失败静默跳过，连续限流提前收手）。 */
export async function enrichGenres(days, ctx) {
    const { byArtist: known, byTrack } = loadKnownGenres();
    const artistPlays = new Map();
    const artistTitles = new Map();
    for (const day of days) {
        for (const track of day.tracks || []) {
            for (const artist of splitArtistNames(track.artist)) {
                artistPlays.set(artist, (artistPlays.get(artist) ?? 0) + (track.plays || 1));
                const titles = artistTitles.get(artist) ?? new Set();
                if (track.title) titles.add(track.title);
                artistTitles.set(artist, titles);
            }
        }
    }
    const pending = [...artistPlays.entries()]
        .filter(([artist]) => !known.has(artist))
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([artist]) => artist);
    const limit = Math.max(1, Number(ctx.env?.LISTENBRAINZ_GENRE_LIMIT) || GENRE_LOOKUP_LIMIT);
    const gapMs = Math.max(0, Number(ctx.env?.LISTENBRAINZ_GENRE_GAP_MS ?? GENRE_LOOKUP_GAP_MS));
    const jobs = pending.slice(0, limit);
    let resolved = 0;
    let failed = 0;
    let consecutiveErrors = 0;
    for (let i = 0; i < jobs.length; i += 1) {
        const artist = jobs[i];
        try {
            const raw = await lookupITunesGenre(artist, [...(artistTitles.get(artist) ?? [])], ctx);
            consecutiveErrors = 0;
            if (raw) {
                known.set(artist, genreLabel(raw));
                resolved += 1;
            } else {
                failed += 1;
            }
        } catch {
            failed += 1;
            consecutiveErrors += 1;
            if (consecutiveErrors >= 3) {
                ctx.log(`[listenbrainz] 曲风查询连续报错 ${consecutiveErrors} 次（可能触发限流），提前结束本轮`);
                break;
            }
        }
        if ((i + 1) % 20 === 0) {
            ctx.log(`[listenbrainz] 曲风进度 ${i + 1}/${jobs.length}（命中 ${resolved}，未命中/失败 ${failed}）`);
        }
        if (i < jobs.length - 1 && gapMs > 0) await sleep(gapMs);
    }
    let tagged = 0;
    for (const day of days) {
        for (const track of day.tracks || []) {
            const artists = splitArtistNames(track.artist);
            const trackKey = `${track.title}\u0000${track.artist}`;
            const label = artists.map((artist) => known.get(artist)).find(Boolean) || byTrack.get(trackKey) || track.genre || '';
            track.genre = label || null;
            if (label) tagged += 1;
        }
    }
    ctx.log(
        `[listenbrainz] 曲风：命中 ${resolved}，未命中/失败 ${failed}${pending.length > limit ? `，剩余 ${pending.length - limit} 位艺人下次补` : ''}，曲目已标注 ${tagged}`
    );
    return { resolved, failed, total: pending.length, tagged };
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
                genre: null,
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
    if (ctx.env.LISTENBRAINZ_RESOLVE_GENRES !== '0' && process.env.NODE_ENV !== 'test') {
        await enrichGenres(days, ctx);
    }
    return { outputs: [{ dataset: 'listenbrainz.music', data: days, complete: true }] };
}
