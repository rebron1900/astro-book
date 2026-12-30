/**
 * 时间线 Reaction：表情白名单、rid 生成与纯状态迁移。
 *
 * 这一层不碰 DOM，服务端渲染（Astro 组件算 rid）和浏览器脚本（乐观更新）共用，
 * 也便于单测。后端契约见 reaction-integration-brief：
 * - rid 必须匹配 /^[a-z][a-z0-9_-]{1,15}:[A-Za-z0-9._:@-]{1,160}$/；
 * - 同一条目多次构建 rid 不变（日期 / ULID / uuid 等稳定字段做后缀）；
 * - POST 的 emoji 字段传 id（heart/thumbs/…），不传 emoji 字符。
 */

export interface ReactionEmoji {
    id: string;
    emoji: string;
    label: string;
    tint: string;
}

/** UI 默认展示的 6 个表情，顺序即面板顺序。服务端另认 mind/coffee，前端默认不展示。 */
export const REACTION_EMOJIS: readonly ReactionEmoji[] = [
    { id: 'heart', emoji: '❤️', label: '喜欢', tint: '#f43f5e' },
    { id: 'thumbs', emoji: '👍', label: '赞', tint: '#3b82f6' },
    { id: 'joy', emoji: '😂', label: '笑死', tint: '#f59e0b' },
    { id: 'tada', emoji: '🎉', label: '恭喜', tint: '#a855f7' },
    { id: 'eyes', emoji: '👀', label: '围观', tint: '#06b6d4' },
    { id: 'fire', emoji: '🔥', label: '燃', tint: '#f97316' }
] as const;

export const REACTION_EMOJI_IDS: readonly string[] = REACTION_EMOJIS.map((item) => item.id);

/** 后端强校验的 rid 格式；生成后必须能通过。 */
export const REACTION_RID_RE = /^[a-z][a-z0-9_-]{1,15}:[A-Za-z0-9._:@-]{1,160}$/;

/** Callit Worker（冻结契约）。可以用 PUBLIC_REACTIONS_API_BASE 覆盖，便于本地联调。 */
export const REACTION_API_BASE = 'https://less.190102.xyz:4433';

/** 单个 GET 批量查询上限（后端约束）。 */
export const REACTION_BATCH_SIZE = 40;

/** localStorage 里只记「本浏览器点过哪些表情」，key 固定 rx:v1。 */
export const REACTION_STORE_KEY = 'rx:v1';

function normalizePrefix(prefix: string): string {
    const clean = String(prefix ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
    const withLetter = clean && /^[a-z]/.test(clean) ? clean : clean ? `rx${clean}` : 'rx';
    if (withLetter.length >= 2) return withLetter.slice(0, 16);
    return `${withLetter}x`.slice(0, 16);
}

/** 把任意字段压成 rid 后缀允许的字符：不安全字符一律换成 '-'，限长 160。 */
export function sanitizeRidToken(value: unknown): string {
    const clean = String(value ?? '')
        .replace(/[^A-Za-z0-9._:@-]+/g, '-')
        .replace(/^[-:]+|[-:]+$/g, '')
        .slice(0, 160);
    return clean || 'x';
}

/**
 * 生成稳定 rid：`prefix:token[:token…]`。
 * 多段用 ':' 连接（正则允许），空段丢弃；最终仍不合法时回退到 'x'。
 */
export function ridFor(prefix: string, ...parts: Array<string | number | null | undefined>): string {
    const tokens = parts
        .map((part) => (part === null || part === undefined ? '' : String(part).trim()))
        .filter(Boolean)
        .map(sanitizeRidToken);
    const suffix = (tokens.length ? tokens.join(':') : 'x').slice(0, 160);
    return `${normalizePrefix(prefix)}:${suffix}`;
}

/** FNV-1a 32 位，输出 8 位十六进制；给没有稳定 id 的书籍做后备键。 */
export function hashKey(text: string): string {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return `b${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export interface ReadingBookKeySource {
    title?: string;
    author?: string;
    cover?: string;
}

/**
 * 书籍稳定键：语义键优先——`标题 + 作者` 的哈希，封面重新生成/重新导入都不影响。
 * 只有标题缺失时才退回封面键（再缺就退回固定 hash，避免空后缀）。
 */
export function readingBookKey(book: ReadingBookKeySource): string {
    const title = typeof book.title === 'string' ? book.title.trim() : '';
    if (title) {
        const author = typeof book.author === 'string' ? book.author.trim() : '';
        return hashKey(`${title}\u0000${author}`);
    }
    const cover = typeof book.cover === 'string' ? book.cover.trim() : '';
    return cover || hashKey('reading:\u0000untitled');
}

/** 随记：memo:<memo.id>（ULID）。 */
export function memoRid(id: string): string {
    return ridFor('memo', id);
}

/** 阅读：reading:<date>:<书籍稳定键>，同一天可有多本书，各自一张卡。 */
export function readingRid(date: string, book: ReadingBookKeySource): string {
    return ridFor('reading', date, readingBookKey(book));
}

/** 单条观影：media:<emby entry.id>。 */
export function mediaRid(entryId: string): string {
    return ridFor('media', entryId);
}

/**
 * 多集聚合：media:group:<date>:<剧名哈希>:<leadEntryId>。
 * lead 取该组最早一集（不是最新一集）：正常追加到末尾不换键；跨页也不依赖页内序号。
 * 序号方案已废弃——它按页重置，同一天同剧分到多页时会重复。
 * 与单条 media:<entry.id> 也不会撞键（聚合键是多段带冒号，Emby 条目 id 不含冒号）。
 */
export function mediaGroupRid(date: string, seriesTitle: string, leadEntryId?: string | null): string {
    const title = typeof seriesTitle === 'string' ? seriesTitle.trim() : '';
    const key = title ? hashKey(`series\u0000${title}`) : hashKey(`series\u0000${date}`);
    const lead = typeof leadEntryId === 'string' ? leadEntryId.trim() : '';
    const tail = lead ? sanitizeRidToken(lead) : hashKey(`${date}\u0000${title}`);
    return ridFor('media', 'group', date, key, tail);
}

/** 文章：post:<slug>。 */
export function postRid(slug: string): string {
    return ridFor('post', slug);
}

/** 运动：strava:<activity.id>。 */
export function stravaRid(activityId: string): string {
    return ridFor('strava', activityId);
}

/** 月度运动汇总：strava-month:<YYYY-MM>。 */
export function stravaMonthRid(month: string): string {
    return ridFor('strava-month', month);
}

/** 通用月度统计汇总：<kind>:<YYYY-MM>（如 post-month:2026-11、reading-month:2026-11）。 */
export function monthSummaryRid(kind: string, month: string): string {
    return ridFor(kind, month);
}

/** 健康：health:<day.id>（北京日期）。 */
export function healthRid(dayId: string): string {
    return ridFor('health', dayId);
}

/** 音乐：music:<day.id>（北京日期）。 */
export function musicRid(dayId: string): string {
    return ridFor('music', dayId);
}

export interface NeodbRidSource {
    id?: unknown;
    item?: { id?: unknown; uuid?: unknown };
}

/** 书影音：neodb:<item.uuid 或 item.id>；URL 会被压成合法后缀。 */
export function neodbRid(mark: NeodbRidSource): string {
    const item = mark?.item ?? {};
    return ridFor('neodb', (item.uuid ?? item.id ?? mark?.id) as string | undefined);
}

/* ------------------------------------------------------------------------- */
/* 纯状态迁移：浏览器脚本用乐观更新，失败用调用方保存的快照回滚。            */
/* ------------------------------------------------------------------------- */

export interface ReactionEntry {
    /** emoji id → 本地计数；0 计数不保留。 */
    counts: Record<string, number>;
    /** emoji id → 本浏览器是否点过。 */
    mine: Record<string, boolean>;
    /** 联邦点赞数（仅用于 heart 展示合并，不写 localStorage，不计入本地 counts）。 */
    fediLikes?: number;
}

/** 一次点击需要发给后端的单表情原子操作；切换表情时由 remove(旧) + add(新) 组成。 */
export interface ReactionMutation {
    emoji: string;
    op: 'add' | 'remove';
    delta: 1 | -1;
}

export interface ToggleResult {
    entry: ReactionEntry;
    /** 被点击表情自身的动作，供 UI 滚动/粒子动效使用。 */
    op: 'add' | 'remove';
    delta: 1 | -1;
    /** 发给后端的完整操作序列（每人每种表情限选一种，切换时含旧表情的 remove）。 */
    ops: ReactionMutation[];
}

export function emptyReactionEntry(): ReactionEntry {
    return { counts: {}, mine: {} };
}

export function cloneReactionEntry(entry: ReactionEntry): ReactionEntry {
    return withFediLikes({ ...entry.counts }, { ...entry.mine }, entry.fediLikes);
}

function withFediLikes(
    counts: Record<string, number>,
    mine: Record<string, boolean>,
    fediSource: unknown
): ReactionEntry {
    const fediLikes = sanitizeFediLikes(fediSource);
    return fediLikes > 0 ? { counts, mine, fediLikes } : { counts, mine };
}

/** 联邦点赞清洗：只接受非负整数，负数/小数/字符串/NaN 等一律降级为 0。 */
export function sanitizeFediLikes(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return 0;
    return Math.min(Number.MAX_SAFE_INTEGER, value);
}

/** 展示计数：heart = 本地计数 + 联邦点赞；其它表情只取本地计数。 */
export function displayReactionCount(entry: ReactionEntry, emojiId: string): number {
    const local = sanitizeCount(entry.counts[emojiId]);
    if (emojiId !== 'heart') return local;
    return Math.min(Number.MAX_SAFE_INTEGER, local + sanitizeFediLikes(entry.fediLikes));
}

/** 只合并联邦点赞数，不动本地 counts 与 mine。 */
export function mergeServerFediLikes(entry: ReactionEntry, fediLikes: unknown): ReactionEntry {
    return withFediLikes({ ...entry.counts }, { ...entry.mine }, fediLikes);
}

function sanitizeCount(value: unknown): number {
    const count = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(count) || count <= 0) return 0;
    return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(count));
}

function removeOne(counts: Record<string, number>, mine: Record<string, boolean>, emojiId: string): void {
    const next = Math.max(0, sanitizeCount(counts[emojiId]) - 1);
    if (next === 0) delete counts[emojiId];
    else counts[emojiId] = next;
    delete mine[emojiId];
}

/**
 * 本地切换一次（每人每条 rid 限选一种表情）：
 * - 点已选中的表情：取消，只减它自己；
 * - 点其它表情：自动撤掉其它已选表情（兼容旧 localStorage 多选残留），再加新表情；
 *   返回给后端的 ops 包含全部旧表情的 remove 与新表情的 add，保证服务端计数与本地一致。
 */
export function toggleReaction(entry: ReactionEntry, emojiId: string): ToggleResult {
    const wasMine = Boolean(entry.mine[emojiId]);
    const counts = { ...entry.counts };
    const mine = { ...entry.mine };
    if (wasMine) {
        removeOne(counts, mine, emojiId);
        return {
            entry: withFediLikes(counts, mine, entry.fediLikes),
            op: 'remove',
            delta: -1,
            ops: [{ emoji: emojiId, op: 'remove', delta: -1 }]
        };
    }
    const ops: ReactionMutation[] = [];
    for (const otherId of Object.keys(mine)) {
        if (!mine[otherId] || otherId === emojiId) continue;
        removeOne(counts, mine, otherId);
        ops.push({ emoji: otherId, op: 'remove', delta: -1 });
    }
    counts[emojiId] = sanitizeCount(counts[emojiId]) + 1;
    mine[emojiId] = true;
    ops.push({ emoji: emojiId, op: 'add', delta: 1 });
    return { entry: withFediLikes(counts, mine, entry.fediLikes), op: 'add', delta: 1, ops };
}

/** 用服务端返回的准确计数覆盖某个表情；0 计数移除。 */
export function setReactionCount(entry: ReactionEntry, emojiId: string, count: unknown): ReactionEntry {
    const safe = sanitizeCount(count);
    const counts = { ...entry.counts };
    if (safe === 0) delete counts[emojiId];
    else counts[emojiId] = safe;
    return withFediLikes(counts, { ...entry.mine }, entry.fediLikes);
}

/**
 * 批量 GET 的结果合并：服务端计数是权威值，但保留本地点过的状态；
 * 本地点过而服务端还是 0（POST 没落库）时至少显示 1，避免「点过却没有」。
 */
export function mergeServerCounts(
    entry: ReactionEntry,
    serverCounts: Record<string, unknown> | null | undefined
): ReactionEntry {
    const counts: Record<string, number> = {};
    for (const id of REACTION_EMOJI_IDS) {
        const safe = sanitizeCount(serverCounts?.[id]);
        if (safe > 0) counts[id] = safe;
    }
    for (const [id, value] of Object.entries(serverCounts ?? {})) {
        if (id in counts) continue;
        const safe = sanitizeCount(value);
        if (safe > 0) counts[id] = safe;
    }
    for (const id of Object.keys(entry.mine)) {
        if (!entry.mine[id]) continue;
        if (!counts[id]) counts[id] = 1;
    }
    return withFediLikes(counts, { ...entry.mine }, entry.fediLikes);
}

/** 角标展示顺序：默认表情顺序在前，其余有计数的在后；只留下展示计数 >0 的（heart 含 fediLikes）。 */
export function visibleReactionIds(entry: ReactionEntry): string[] {
    const ordered = [
        ...REACTION_EMOJI_IDS,
        ...Object.keys(entry.counts).filter((id) => !REACTION_EMOJI_IDS.includes(id))
    ];
    return ordered.filter((id) => displayReactionCount(entry, id) > 0);
}

/**
 * 一个 dock 要渲染的表情：
 * - 平铺变体（文章内页）：固定展示全部 6 个，0 计数只显示图标；
 * - 角标变体（时间线卡片）：保持原样，只显示有计数的表情。
 */
export function dockReactionIds(entry: ReactionEntry, flat = false): string[] {
    return flat ? [...REACTION_EMOJI_IDS] : visibleReactionIds(entry);
}

export function reactionEmojiMeta(id: string): ReactionEmoji {
    return REACTION_EMOJIS.find((item) => item.id === id) ?? { id, emoji: '✨', label: id, tint: '#6366f1' };
}

export interface ReactionStatItem extends ReactionEmoji {
    count: number;
    mine: boolean;
}

/**
 * 手机端「点按钮看统计」小窗的数据模型：
 * 固定列出 6 个默认表情的计数（0 也显示，方便点开直接选），再附上其它有计数的额外表情；
 * total 只累加非负整数计数，不把 0 或脏数据算进去。
 */
export function reactionStatsModel(entry: ReactionEntry): { total: number; items: ReactionStatItem[] } {
    const ids = [
        ...REACTION_EMOJI_IDS,
        ...Object.keys(entry.counts).filter((id) => !REACTION_EMOJI_IDS.includes(id) && displayReactionCount(entry, id) > 0)
    ];
    const items = ids.map((id) => ({
        ...reactionEmojiMeta(id),
        count: displayReactionCount(entry, id),
        mine: Boolean(entry.mine[id])
    }));
    const total = items.reduce((sum, item) => sum + item.count, 0);
    return { total, items };
}

/**
 * 手机端卡片汇总胶囊数据模型：总数与 reactionStatsModel 一致（含联邦点赞），
 * icons 按展示顺序取前 maxIcons 个 count > 0 的表情字符（用于微缩图标紧排）。
 */
export function reactionSummaryModel(
    entry: ReactionEntry,
    maxIcons = 3
): { total: number; icons: string[] } {
    const stats = reactionStatsModel(entry);
    const limit = typeof maxIcons === 'number' && Number.isFinite(maxIcons) ? Math.max(0, Math.floor(maxIcons)) : 3;
    const icons = stats.items
        .filter((item) => item.count > 0)
        .slice(0, limit)
        .map((item) => item.emoji);
    return { total: stats.total, icons };
}

/**
 * 窄气泡由骑线元素撑开所需的最小宽度（px）。
 * - 桌面端：胶囊右缘距卡片右边 10px，预留悬停「☺+」（22px + 4px 间距）与左余量 12px；0 胶囊不撑宽。
 * - 手机端：0 互动（mobileSummaryWidth ≤ 0）只预留「☺+」所需 40px；有汇总胶囊时预留
 *   「汇总胶囊宽 + 4px 间距 + 22px ☺+ + 10px 右内缩 + 12px 左余量」，避免激活后短气泡被撑出左界。
 */
export function reactionMinCardWidth(
    pillsWidth: number,
    isMobile: boolean,
    mobileSummaryWidth = 0
): number {
    if (isMobile) {
        const summaryWidth = Number.isFinite(mobileSummaryWidth) ? Math.ceil(mobileSummaryWidth) : 0;
        return summaryWidth > 0 ? summaryWidth + 48 : 40;
    }
    const width = Number.isFinite(pillsWidth) ? Math.ceil(pillsWidth) : 0;
    if (width <= 0) return 0;
    return width + 26 + 10 + 12;
}

/** 批量查询切块（默认 40 个 rid 一组）。 */
export function chunkRids(rids: readonly string[], size = REACTION_BATCH_SIZE): string[][] {
    const limit = Math.max(1, Math.floor(size));
    const chunks: string[][] = [];
    for (let index = 0; index < rids.length; index += limit) {
        chunks.push(rids.slice(index, index + limit));
    }
    return chunks;
}

/**
 * 读取 localStorage 的 rx:v1：只接受 { rid: { emojiId: true } }，其它形状一律丢弃。
 * 历史数据可能同一 rid 存了多个 true：只保留最后写入（最接近最后点击）的那个，收敛到「每人限一种」。
 */
export function parseMineStore(raw: string | null | undefined): Record<string, Record<string, boolean>> {
    if (!raw) return {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {};
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, Record<string, boolean>> = {};
    for (const [rid, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!REACTION_RID_RE.test(rid)) continue;
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const flags: string[] = [];
        for (const [emojiId, flag] of Object.entries(value as Record<string, unknown>)) {
            if (flag === true && (REACTION_EMOJI_IDS.includes(emojiId) || /^[a-z][a-z0-9_-]{0,31}$/.test(emojiId))) {
                flags.push(emojiId);
            }
        }
        const last = flags[flags.length - 1];
        if (last) result[rid] = { [last]: true };
    }
    return result;
}

/** 序列化当前点过状态（只存 true 且每个 rid 至多一个，空条目省略）。 */
export function serializeMineStore(entries: Record<string, ReactionEntry>): string {
    const payload: Record<string, Record<string, boolean>> = {};
    for (const [rid, entry] of Object.entries(entries)) {
        const flags = Object.keys(entry.mine).filter((emojiId) => Boolean(entry.mine[emojiId]));
        const last = flags[flags.length - 1];
        if (last) payload[rid] = { [last]: true };
    }
    return JSON.stringify(payload);
}
