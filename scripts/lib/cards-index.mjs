/**
 * 时间线 8 类记录的构建期索引（cards-index.json）。
 *
 * 目的：文章里的 ```card 短代码与 [slug].astro 的增量缓存键只需要「被引用的那张卡」，
 * 不用 import 整个 timeline-store（否则任何数据源更新都会把所有文章页拖进重渲染）。
 *
 * 8 类：post / memo / neodb / strava / reading / media / health / music
 * - reading：复用 reactions.ts 的稳定 ID `<date>:<hashKey(title \0 author)>`（FNV-1a 32）
 * - neodb：统一用 item.uuid
 * - health：只收 hasDailyHealth 的有效天
 * - 只收公开数据（memo 默认 PUBLIC；neodb 只收 visibility=0）
 */

const REACTION_PREFIX = /[^a-z0-9_-]/g;

function normalizePrefix(prefix) {
    const clean = String(prefix ?? '')
        .toLowerCase()
        .replace(REACTION_PREFIX, '');
    const withLetter = clean && /^[a-z]/.test(clean) ? clean : clean ? `rx${clean}` : 'rx';
    if (withLetter.length >= 2) return withLetter.slice(0, 16);
    return `${withLetter}x`.slice(0, 16);
}

function sanitizeRidToken(value) {
    const clean = String(value ?? '')
        .replace(/[^A-Za-z0-9._:@-]+/g, '-')
        .replace(/^[-:]+|[-:]+$/g, '')
        .slice(0, 160);
    return clean || 'x';
}

export function ridFor(prefix, ...parts) {
    const tokens = parts
        .map((part) => (part === null || part === undefined ? '' : String(part).trim()))
        .filter(Boolean)
        .map(sanitizeRidToken);
    const suffix = (tokens.length ? tokens.join(':') : 'x').slice(0, 160);
    return `${normalizePrefix(prefix)}:${suffix}`;
}

export function hashKey(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `b${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function readingBookKey(book) {
    const title = typeof book?.title === 'string' ? book.title.trim() : '';
    if (title) {
        const author = typeof book?.author === 'string' ? book.author.trim() : '';
        return hashKey(`${title}\u0000${author}`);
    }
    const cover = typeof book?.cover === 'string' ? book.cover.trim() : '';
    return cover || hashKey('reading:\u0000untitled');
}

export function readingCardId(date, book) {
    return `${date}:${readingBookKey(book)}`;
}

export function isPublicMemo(memo) {
    return Boolean(memo) && typeof memo.visibility === 'string' && memo.visibility.trim().toUpperCase() === 'PUBLIC';
}

export function isPublicNeodbMark(mark) {
    if (!mark) return false;
    const raw = mark.visibility;
    if (typeof raw === 'number') return raw === 0;
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    return trimmed !== '' && Number(trimmed) === 0;
}

export function hasDailyHealth(day) {
    return (
        Boolean(day) &&
        (day.restingHR !== null || day.sleepSecs !== null || day.steps !== null || day.weight !== null)
    );
}

function slimPost(post) {
    return {
        id: post.id,
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt ?? '',
        feature_image: post.feature_image ?? null,
        feature_image_alt: post.feature_image_alt ?? null,
        feature_image_caption: post.feature_image_caption ?? null,
        published_at: post.published_at ?? post.created_at ?? null,
        updated_at: post.updated_at ?? null,
        created_at: post.created_at ?? null,
        reading_time: post.reading_time ?? 0,
        tags: post.tags ?? [],
        authors: post.authors ?? [],
        type: post.type ?? 'post'
    };
}

/**
 * 由原始数据构建索引对象。
 * @param {object} raw { posts, memos, neodb, activities, reading, emby, health, music }
 */
export function buildCardsIndex(raw) {
    const cards = {
        post: {},
        memo: {},
        neodb: {},
        strava: {},
        reading: {},
        media: {},
        health: {},
        music: {}
    };
    const counts = { post: 0, memo: 0, neodb: 0, strava: 0, reading: 0, media: 0, health: 0, music: 0 };

    for (const post of raw.posts || []) {
        if (!post?.slug) continue;
        const data = slimPost(post);
        cards.post[post.slug] = { rid: ridFor('post', post.slug), data };
    }
    for (const memo of raw.memos || []) {
        if (!isPublicMemo(memo) || !memo?.id) continue;
        cards.memo[memo.id] = { rid: ridFor('memo', memo.id), data: memo };
    }
    for (const mark of raw.neodb?.data || raw.neodb || []) {
        if (!isPublicNeodbMark(mark)) continue;
        const uuid = mark?.item?.uuid;
        if (!uuid) throw new Error(`NeoDB 公开标记缺少 item.uuid（${mark?.id ?? mark?.title ?? 'unknown'}）`);
        cards.neodb[uuid] = { rid: ridFor('neodb', uuid), data: mark };
    }
    for (const activity of raw.activities || []) {
        if (!activity?.id) continue;
        cards.strava[activity.id] = { rid: ridFor('strava', activity.id), data: activity };
    }
    for (const day of raw.reading?.days || []) {
        for (const book of day.books || []) {
            const key = readingCardId(day.date, book);
            cards.reading[key] = {
                rid: ridFor('reading', day.date, readingBookKey(book)),
                data: { date: day.date, book }
            };
        }
    }
    for (const entry of raw.emby || []) {
        if (!entry?.id) continue;
        cards.media[entry.id] = { rid: ridFor('media', entry.id), data: entry };
    }
    for (const day of raw.health || []) {
        if (!day?.id || !hasDailyHealth(day)) continue;
        cards.health[day.id] = { rid: ridFor('health', day.id), data: day };
    }
    for (const day of raw.music || []) {
        if (!day?.id) continue;
        cards.music[day.id] = { rid: ridFor('music', day.id), data: day };
    }

    for (const kind of Object.keys(cards)) counts[kind] = Object.keys(cards[kind]).length;
    return { version: 1, count: Object.values(counts).reduce((sum, n) => sum + n, 0), counts, cards };
}

/* ------------------------------------------------------------------
 * 轻量插件索引（cards-picker-index.json）
 *
 * 二期 PC 端 Obsidian 插件只需要「能搜到、能预览轮廓」的字段；上面的 cards-index.json
 * 还要给构建期渲染用（完整对象），两者混在一起会让 5.8 MB / 1.7 MB gz 的索引拖着插件跑。
 * 这里按类型裁成 kind/id/rid/title/snippet/date/thumb/url/tags/visibility，
 * 去掉 strava.polyline、music.tracks、neodb 完整 item 与长 brief。
 * ------------------------------------------------------------------ */

const PICKER_SNIPPET_MAX = 160;
const PICKER_TAG_MAX = 6;

function plainText(value) {
    return String(value ?? '')
        .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function pickerSnippet(value, max = PICKER_SNIPPET_MAX) {
    const text = plainText(value);
    return text.length <= max ? text : `${text.slice(0, max)}…`;
}

function pickerTags(tags, extra = []) {
    const names = [];
    for (const tag of Array.isArray(tags) ? tags : []) {
        const name = typeof tag === 'string' ? tag : tag?.name;
        if (name && !names.includes(name)) names.push(String(name));
    }
    for (const name of extra) if (name && !names.includes(String(name))) names.push(String(name));
    return names.slice(0, PICKER_TAG_MAX);
}

function isoOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value).toISOString();
    // 纯日期（health / music / reading 的 day id）原样保留，避免本地时区把日期推前/后一天
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
    const time = Date.parse(String(value));
    if (!Number.isNaN(time)) return new Date(time).toISOString();
    return String(value).slice(0, 10);
}

/** 从完整卡片索引派生插件用的轻量索引（保持 8 类与 id 一致）。 */
export function buildCardsPickerIndex(index) {
    const picker = {
        post: [],
        memo: [],
        neodb: [],
        strava: [],
        reading: [],
        media: [],
        health: [],
        music: []
    };
    const cards = index?.cards || {};

    for (const [id, entry] of Object.entries(cards.post || {})) {
        const data = entry.data || {};
        picker.post.push({
            kind: 'post',
            id,
            rid: entry.rid,
            title: data.title || id,
            snippet: pickerSnippet(data.excerpt),
            date: isoOrNull(data.published_at || data.created_at),
            thumb: data.feature_image || null,
            url: `/${data.slug || id}/`,
            tags: pickerTags(data.tags),
            visibility: 'PUBLIC'
        });
    }

    for (const [id, entry] of Object.entries(cards.memo || {})) {
        const data = entry.data || {};
        const image = (data.resourceList || []).find((resource) => resource?.type === 'image');
        const thumb = image?.externalLink || image?.link || image?.filename || null;
        picker.memo.push({
            kind: 'memo',
            id,
            rid: entry.rid,
            title: pickerSnippet(data.content, 40),
            snippet: pickerSnippet(data.content),
            date: isoOrNull(data.createdTs),
            thumb: thumb ? String(thumb).replace('https://social.1900.live/fileserver/', 'https://s3.996288.xyz/') : null,
            url: null,
            tags: [],
            visibility: String(data.visibility || 'PUBLIC').toUpperCase()
        });
    }

    for (const [id, entry] of Object.entries(cards.neodb || {})) {
        const data = entry.data || {};
        const item = data.item || {};
        const zh = (Array.isArray(item.localized_title) ? item.localized_title : []).find((title) => title?.lang === 'zh-cn');
        picker.neodb.push({
            kind: 'neodb',
            id,
            rid: entry.rid,
            title: item.title_cn || item.title || zh?.text || id,
            snippet: pickerSnippet(data.comment_text || item.brief_zh || item.brief),
            date: isoOrNull(data.created_time),
            thumb: item.cover_image_url || null,
            url: item.url ? `https://neodb.social${item.url}` : null,
            tags: pickerTags(item.genre, [item.category, data.shelf]),
            visibility: 'PUBLIC'
        });
    }

    for (const [id, entry] of Object.entries(cards.strava || {})) {
        const data = entry.data || {};
        const km = typeof data.distance === 'number' ? `${(data.distance / 1000).toFixed(2)} km` : '';
        const minutes = typeof data.moving_time === 'number' ? `${Math.round(data.moving_time / 60)} 分钟` : '';
        picker.strava.push({
            kind: 'strava',
            id,
            rid: entry.rid,
            title: data.name || id,
            snippet: pickerSnippet([data.type, km, minutes].filter(Boolean).join(' · ')),
            date: isoOrNull(data.start_date_local || data.start_date),
            thumb: null,
            url: data.url || null,
            tags: pickerTags([], [data.type]),
            visibility: 'PUBLIC'
        });
    }

    for (const [id, entry] of Object.entries(cards.reading || {})) {
        const data = entry.data || {};
        const book = data.book || {};
        const highlight = (book.highlights || [])[0]?.content;
        picker.reading.push({
            kind: 'reading',
            id,
            rid: entry.rid,
            title: book.title || id,
            snippet: pickerSnippet(highlight || book.author),
            date: isoOrNull(data.date),
            thumb: book.cover || null,
            url: null,
            tags: pickerTags([], [book.author]),
            visibility: 'PUBLIC'
        });
    }

    for (const [id, entry] of Object.entries(cards.media || {})) {
        const data = entry.data || {};
        const title = [data.title, data.episodeCode].filter(Boolean).join(' ');
        picker.media.push({
            kind: 'media',
            id,
            rid: entry.rid,
            title: title || id,
            snippet: pickerSnippet(data.episodeTitle ? `${data.episodeTitle} — ${data.overview || ''}` : data.overview),
            date: isoOrNull(data.lastPlayedAt),
            thumb: data.cover || null,
            url: null,
            tags: pickerTags([], [data.type]),
            visibility: 'PUBLIC'
        });
    }

    for (const [id, entry] of Object.entries(cards.health || {})) {
        const data = entry.data || {};
        const parts = [];
        if (data.steps !== null && data.steps !== undefined) parts.push(`${data.steps} 步`);
        if (data.restingHR !== null && data.restingHR !== undefined) parts.push(`静息心率 ${data.restingHR}`);
        if (data.sleepSecs !== null && data.sleepSecs !== undefined) parts.push(`睡眠 ${(data.sleepSecs / 3600).toFixed(1)} h`);
        if (data.weight !== null && data.weight !== undefined) parts.push(`体重 ${data.weight} kg`);
        picker.health.push({
            kind: 'health',
            id,
            rid: entry.rid,
            title: id,
            snippet: pickerSnippet(parts.join(' · ')),
            date: isoOrNull(id),
            thumb: null,
            url: null,
            tags: [],
            visibility: 'PUBLIC'
        });
    }

    for (const [id, entry] of Object.entries(cards.music || {})) {
        const data = entry.data || {};
        const first = (data.tracks || [])[0];
        picker.music.push({
            kind: 'music',
            id,
            rid: entry.rid,
            title: id,
            snippet: pickerSnippet(
                [data.trackCount ? `${data.trackCount} 首` : '', data.artists ? `${data.artists} 位音乐人` : '', first ? `${first.title} - ${first.artist}` : '']
                    .filter(Boolean)
                    .join(' · ')
            ),
            date: isoOrNull(id),
            thumb: first?.cover || null,
            url: null,
            tags: [],
            visibility: 'PUBLIC'
        });
    }

    for (const kind of Object.keys(picker)) {
        picker[kind].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || String(a.id).localeCompare(String(b.id)));
    }

    return {
        version: 1,
        source: index?.source ?? null,
        generatedAt: index?.generatedAt ?? null,
        counts: Object.fromEntries(Object.entries(picker).map(([kind, items]) => [kind, items.length])),
        total: Object.values(picker).reduce((sum, items) => sum + items.length, 0),
        items: picker
    };
}
