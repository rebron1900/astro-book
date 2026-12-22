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
