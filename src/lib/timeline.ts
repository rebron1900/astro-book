import type { TimelineEntry } from '../api/stores/timeline-store';
import { cnDateKey } from './utils/help';

/**
 * 时间线纯函数层（见 docs/specs/2026-11-26-timeline-spec.md）。
 *
 * 为什么单独一层：排序、去重、分页、计数以前散在 store / 页面 / 组件里，各自
 * `sort((a,b) => b.time - a.time)`，同时间条目的顺序取决于数据源顺序；一旦两处
 * 算法不同，「页头总数」和「实际条数」就会对不上。这里只允许页面与组件消费这
 * 一套函数，不再各写一遍。
 *
 * 时间语义（按规范）：
 * - 精确时间一律 epoch 毫秒；日期型（reading）保留 `YYYY-MM-DD`，其排序用
 *   **北京时间 00:00** 的 epoch，不反推成时刻；
 * - 「天」统一用 cnDateKey（北京时间），CI 跑 UTC 也不会错位。
 */

/** 全部 7 类月度统计卡 kind（仅在各自对应频道页展示，首页与热力图均不展示/不计数）。 */
export type MonthlySummaryKind =
    | 'strava-month'
    | 'post-month'
    | 'memo-month'
    | 'media-month'
    | 'reading-month'
    | 'health-month'
    | 'music-month';

export const MONTHLY_SUMMARY_KINDS: readonly MonthlySummaryKind[] = [
    'strava-month',
    'post-month',
    'memo-month',
    'media-month',
    'reading-month',
    'health-month',
    'music-month'
] as const;

const MONTHLY_SUMMARY_KIND_SET = new Set<string>(MONTHLY_SUMMARY_KINDS);

/** 判断是否为月末派生汇总卡（*-month）。 */
export function isMonthlySummaryKind(kind: string): kind is MonthlySummaryKind {
    return MONTHLY_SUMMARY_KIND_SET.has(kind);
}

/** 频道 kind → 对应的月度统计卡 kind。 */
const CHANNEL_TO_MONTHLY_KIND: Record<string, MonthlySummaryKind> = {
    post: 'post-month',
    memo: 'memo-month',
    strava: 'strava-month',
    reading: 'reading-month',
    media: 'media-month',
    health: 'health-month',
    music: 'music-month'
};

/** kind 的固定次序：time 相同时用它保证全序（不依赖数组原始顺序）。 */
export const KIND_ORDER: Record<TimelineEntry['kind'], number> = {
    post: 0,
    memo: 1,
    neodb: 2,
    strava: 3,
    reading: 4,
    media: 5,
    health: 6,
    music: 7,
    'strava-month': 8,
    'post-month': 9,
    'memo-month': 10,
    'media-month': 11,
    'reading-month': 12,
    'health-month': 13,
    'music-month': 14
};

/** kind → 数据来源；去重键用「来源 + 稳定 id」，不用 kind 单独当来源。 */
export const KIND_SOURCE: Record<TimelineEntry['kind'], string> = {
    post: 'ghost.posts',
    memo: 'memos',
    neodb: 'neodb.marks',
    strava: 'intervals.activities',
    reading: 'reading',
    media: 'emby.viewing',
    health: 'intervals.health',
    music: 'listenbrainz.music',
    'strava-month': 'intervals.monthly',
    'post-month': 'ghost.monthly',
    'memo-month': 'memos.monthly',
    'media-month': 'emby.monthly',
    'reading-month': 'reading.monthly',
    'health-month': 'health.monthly',
    'music-month': 'music.monthly'
};

/** 稳定的条目 id：缺 id 时退到该来源天然唯一的字段，绝不用下标/时间戳。
 *
 * 整条都为空的（如缺 id 的 memo）不再退化成空串：空串会让所有无 id 记录共用一个
 * 键 `memos:`，两条不同记录被 `dedupeTimeline` 合成一条（隐性数据丢失）。
 * 这里用「内容 + 时间」的确定性指纹兜底，并加 `~` 前缀与真实 id 区分。
 */
export function timelineEntryId(entry: TimelineEntry): string {
    const id = rawEntryId(entry);
    return id === '' ? timelineFingerprint(entry) : id;
}

/** 指纹前缀：真实 id 不可能以 `~` 开头（Memos/Ghost/Emby 的 id 都是数字或 slug）。 */
export const FINGERPRINT_PREFIX = '~';

/** 该条目是否用指纹当 id（即上游没给 id）。 */
export function isFingerprintId(entry: TimelineEntry): boolean {
    return rawEntryId(entry) === '';
}

/** FNV-1a 32 位：纯 TS 实现，不把 node:crypto 带进页面包；同一输入必得同一输出。 */
function fnv1a(text: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/** 缺 id 时的确定性指纹：memo 用「正文 + 时间」，其它类型用「整条数据 + 时间」。 */
export function timelineFingerprint(entry: TimelineEntry): string {
    const data = (entry.data ?? {}) as Record<string, unknown>;
    const payload = entry.kind === 'memo' ? String(data.content ?? '') : `${entry.kind}|${JSON.stringify(data)}`;
    return `${FINGERPRINT_PREFIX}${fnv1a(`${payload}|${entry.time}`)}`;
}

/** 各来源的原始 id（可能为空串）。 */
function rawEntryId(entry: TimelineEntry): string {
    switch (entry.kind) {
        case 'post':
            return String(entry.data.id ?? entry.data.slug ?? '');
        case 'memo':
            return String(entry.data.id ?? '');
        case 'neodb': {
            const data = entry.data as { post_id?: string | number; item?: { uuid?: string }; created_time?: string };
            return String(data.post_id ?? `${data.item?.uuid ?? ''}|${data.created_time ?? ''}`);
        }
        case 'strava':
            return String(entry.data.id ?? '');
        case 'reading':
            return String(entry.data.date ?? '');
        case 'media':
            return String(entry.data.id ?? '');
        case 'health':
        case 'music':
            // 健康 / 音乐一天一条，日期就是天然主键
            return String(entry.data.id ?? '');
        case 'strava-month':
        case 'post-month':
        case 'memo-month':
        case 'media-month':
        case 'reading-month':
        case 'health-month':
        case 'music-month':
            // 月度汇总以被汇总的月份为天然主键（如 2026-11）
            return String(entry.data.month ?? '');
    }
}

/** 去重键：source + id。 */
export function timelineKey(entry: TimelineEntry): string {
    return `${KIND_SOURCE[entry.kind]}:${timelineEntryId(entry)}`;
}

/** 只有日期、没有具体时刻的条目（当日健康、当日音乐，以及旧版纯日期的阅读记录）：同一天内排在最后面。 */
export function isDateOnlyEntry(entry: TimelineEntry): boolean {
    if (entry.kind === 'health' || entry.kind === 'music') return true;
    if (entry.kind === 'reading') {
        return typeof entry.data.lastReadAt !== 'number' || !Number.isFinite(entry.data.lastReadAt);
    }
    return false;
}

/** 北京时间 HH:mm（精确时刻条目在时间线图标下方显示用）。 */
export function cnClockLabel(time: number): string {
    const date = new Date(time + 8 * 60 * 60 * 1000);
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
}

/** 时间线图标下的时刻短标签：只有日期的条目显示「全天」，有具体时刻的显示北京时间 HH:mm。 */
export function timelineTimeLabel(entry: TimelineEntry): string {
    return isDateOnlyEntry(entry) ? '全天' : cnClockLabel(entry.time);
}

/**
 * 全序比较器：先按天（北京时间）降序，同一天里「只有日期」的排在有具体时刻的后面，
 * 再按时间降序 → kind 固定序 → id 字典序。
 *
 * 为什么不是单纯的 time 降序：reading 这类条目只有日期，时间取当天 00:00，
 * 纯按 time 排会被当成「当天最早的一条」浮到当天最前；按老板 2026-12-19 的要求，
 * 全天卡片统一放在当天有具体时刻的卡片之后，跨天顺序不变。
 */
export function compareTimelineEntries(a: TimelineEntry, b: TimelineEntry): number {
    const dayA = cnDateKey(a.time);
    const dayB = cnDateKey(b.time);
    if (dayA !== dayB) return dayA < dayB ? 1 : -1;

    const aDateOnly = isDateOnlyEntry(a);
    const bDateOnly = isDateOnlyEntry(b);
    if (aDateOnly !== bDateOnly) return aDateOnly ? 1 : -1;

    if (b.time !== a.time) return b.time - a.time;
    const kindDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kindDiff !== 0) return kindDiff;
    const aId = timelineEntryId(a);
    const bId = timelineEntryId(b);
    if (aId === bId) return 0;
    return aId < bId ? -1 : 1;
}

/**
 * 同一记录在多处出现时（如 Emby 的 Items 与 Resume）保留信息更全的一条：
 * 影视取较新的 lastPlayedAt、进度取较大值；其余类型保留已排序后的第一条（= 最新）。
 */
export function mergeDuplicateEntry(first: TimelineEntry, second: TimelineEntry): TimelineEntry {
    if (first.kind !== 'media' || second.kind !== 'media') return first;
    const newer = (second.data.lastPlayedAt ?? 0) > (first.data.lastPlayedAt ?? 0) ? second : first;
    const older = newer === first ? second : first;
    return {
        ...newer,
        time: newer.time,
        data: {
            ...older.data,
            ...newer.data,
            playedPercent: Math.max(first.data.playedPercent ?? 0, second.data.playedPercent ?? 0)
        }
    };
}

/** 按 source+id 去重（保留第一条，发生重复时按类型合并字段）。 */
export function dedupeTimeline(entries: TimelineEntry[]): TimelineEntry[] {
    const byKey = new Map<string, TimelineEntry>();
    for (const entry of entries) {
        const key = timelineKey(entry);
        const existing = byKey.get(key);
        if (!existing) {
            byKey.set(key, entry);
            continue;
        }
        // 指纹键碰撞 = 「正文 + 时间」完全一致：无法区分是真重复还是指纹不够宽。
        // 一律只保留一条，但必须告警（不静默丢数据），且不打印正文。
        if (isFingerprintId(entry)) {
            console.warn(`[timeline] ${entry.kind} 记录缺少 id 且指纹相同（内容与时间一致），只保留一条：${key}`);
        }
        byKey.set(key, mergeDuplicateEntry(existing, entry));
    }
    return [...byKey.values()];
}

/** 未来时间超过 5 分钟视为脏数据（时区算错会把内容顶到最前）。 */
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export interface BuildTimelineOptions {
    /** 注入当前时间，便于测试；默认 Date.now()。 */
    now?: number;
}

/** 排序 → 去重 → 丢弃未来脏数据。这是时间线的唯一构造入口。 */
export function buildTimeline(entries: TimelineEntry[], options: BuildTimelineOptions = {}): TimelineEntry[] {
    const now = options.now ?? Date.now();
    const sorted = [...entries].sort(compareTimelineEntries);
    const deduped = dedupeTimeline(sorted);
    return deduped.filter((entry) => entry.time <= now + FUTURE_TOLERANCE_MS);
}

/** 首页「全部」时间线条目：剔除所有 *-month 派生月度卡，避免月末连续堆卡刷屏。 */
export function timelineForHome(entries: TimelineEntry[]): TimelineEntry[] {
    return entries.filter((entry) => !isMonthlySummaryKind(entry.kind));
}

/** 栏目 → 事件集合；各频道页包含对应 *-month 月度卡，首页「all」不含任何月度卡。 */
export function timelineForKind(entries: TimelineEntry[], kind: string): TimelineEntry[] {
    if (kind === 'all') return timelineForHome(entries);
    const monthlyKind = CHANNEL_TO_MONTHLY_KIND[kind];
    if (monthlyKind) {
        return entries.filter((entry) => entry.kind === kind || entry.kind === monthlyKind);
    }
    return entries.filter((entry) => entry.kind === kind);
}

export interface TimelineCounts {
    all: number;
    post: number;
    memo: number;
    neodb: number;
    strava: number;
    reading: number;
    media: number;
    health: number;
    music: number;
    /** 阅读 + 观影（两个栏目合计，仅用于「全部」页头这类总览文案） */
    readingAndMedia: number;
}

/** 计数口径：事件数（不含任何 *-month 派生月度卡），使 counts.all 与首页总条数一致。 */
export function countTimeline(entries: TimelineEntry[]): TimelineCounts {
    const counts: TimelineCounts = { all: 0, post: 0, memo: 0, neodb: 0, strava: 0, reading: 0, media: 0, health: 0, music: 0, readingAndMedia: 0 };
    for (const entry of entries) {
        if (isMonthlySummaryKind(entry.kind)) continue;
        counts.all += 1;
        counts[entry.kind] += 1;
    }
    counts.readingAndMedia = counts.reading + counts.media;
    return counts;
}

/** List.astro 中同一天相邻条目会合成同一行（.ledger-row）的类型。 */
const SAME_DAY_GROUPED_KINDS = new Set<TimelineEntry['kind']>(['media', 'strava', 'neodb']);

/**
 * 按「展示行数 + 天」切页：
 * - 同日相邻的 media / strava / neodb 在页面上会合并成 1 行，只计 1 个行额度，
 *   避免一天连看十几集剧把整页吃光、导致大屏首屏只剩两三行；
 * - 页内累计到 pageSize 行且下一条换了天，才开新页，确保同一天永远不被拆到两页。
 */
export function paginateTimeline(entries: TimelineEntry[], pageSize: number): TimelineEntry[][] {
    if (pageSize <= 0) throw new Error('pageSize 必须为正数');
    const pages: TimelineEntry[][] = [];
    let current: TimelineEntry[] = [];
    let rowCount = 0;
    let lastDay: string | null = null;
    let lastKind: TimelineEntry['kind'] | null = null;
    for (const entry of entries) {
        const day = cnDateKey(entry.time);
        if (rowCount >= pageSize && day !== lastDay) {
            pages.push(current);
            current = [];
            rowCount = 0;
            lastDay = null;
            lastKind = null;
        }
        const mergesWithPrev =
            current.length > 0 &&
            day === lastDay &&
            entry.kind === lastKind &&
            SAME_DAY_GROUPED_KINDS.has(entry.kind);
        if (!mergesWithPrev) rowCount += 1;
        current.push(entry);
        lastDay = day;
        lastKind = entry.kind;
    }
    if (current.length) pages.push(current);
    return pages;
}

/** 阅读的日期型时间：北京时间当天 00:00 的 epoch（旧版纯日期数据兜底，不展示成时刻）。 */
export function readingDayTime(date: string): number {
    return new Date(`${date}T00:00:00+08:00`).getTime();
}

/** 阅读条目入时间线的排序时刻：有 `lastReadAt`（modureader ≥1.3.13）用真实结束时刻，旧数据回退当天 00:00。 */
export function readingEntryTime(day: { date: string; lastReadAt?: number }): number {
    if (typeof day.lastReadAt === 'number' && Number.isFinite(day.lastReadAt)) {
        return day.lastReadAt;
    }
    return readingDayTime(day.date);
}
