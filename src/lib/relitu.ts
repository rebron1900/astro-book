/**
 * 内容热力图（右侧栏 9 周日历）的共享数据层，只在构建期使用。
 *
 * 以前每一格都把整段工具提示 HTML 塞进 `data-tippy-content`：
 * 一页 127 个属性、共 346KB，占整页 HTML 的八成，手机上解析和内存都要为它付钱。
 * 现在构建期把条目压成「日期 → [类型, 链接, 标题]」的紧凑结构，
 * 由 /relitu.json 一次性下发（全站共用、浏览器缓存），
 * 悬浮时再在浏览器里拼出提示 HTML（见 lib/client/relitu.ts）。
 */
import { normalizeSlug } from './utils/help';
import { buildGolinkUrl } from './golink';

export type RelituKind = 'post' | 'memo' | 'neodb' | 'reading' | 'strava' | 'media' | 'health' | 'music';

export const RELITU_KINDS: RelituKind[] = ['post', 'memo', 'neodb', 'strava', 'reading', 'media', 'health', 'music'];

/** 与时间线左侧 rail-marker 使用同一套 Lucide 图标和颜色。 */
export const RELITU_KIND_META: Record<RelituKind, { color: string; icon: string }> = {
    post: {
        color: 'var(--color-link)',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M16 12h2"/><path d="M16 8h2"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/><path d="M6 12h2"/><path d="M6 8h2"/></svg>'
    },
    memo: {
        color: 'var(--gray-500)',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/></svg>'
    },
    neodb: {
        color: 'color-mix(in srgb, #b37a00 68%, var(--gray-500))',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>'
    },
    reading: {
        color: 'color-mix(in srgb, #6b4fbb 55%, var(--gray-500))',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg>'
    },
    strava: {
        color: 'color-mix(in srgb, #18794e 55%, var(--gray-500))',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/></svg>'
    },
    health: {
        color: 'color-mix(in srgb, #0d9488 62%, var(--gray-500))',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>'
    },
    music: {
        color: 'color-mix(in srgb, #0f766e 62%, var(--gray-500))',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>'
    },
    media: {
        color: 'color-mix(in srgb, #b3541e 55%, var(--gray-500))',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="M2 8h20"/><path d="m7 4 2 4"/><path d="m12 4 2 4"/><path d="m17 4 2 4"/></svg>'
    }
};

/** 一行时间线条目需要的最小字段（够算日期、类型、标题和链接即可）。 */
export interface RelituEntryLike {
    kind: string;
    time: string | number;
    data: unknown;
}

/** 压进 JSON 的一条：类型、链接、标题。 */
export type RelituTuple = [RelituKind, string, string];

export interface RelituDay {
    date: string;
    weekday: string;
    items: RelituTuple[];
}

/** /relitu.json 的结构：图标颜色只出现一次；`days` 只放有内容的格子给悬浮提示用，
 * `cells` 是完整的 63 格（含空白日），客户端据此渲染骨架——这样页面 HTML 不必
 * 依赖时间线数据，memos/activities 等单一数据源更新时博客页不会重渲染。 */
export interface RelituCell {
    /** 日期 YYYY-MM-DD */
    d: string;
    /** 周几，如「周一」 */
    w: string;
    /** 当天内容条数 */
    n: number;
}

export interface RelituPayload {
    kinds: Record<string, { color: string; icon: string }>;
    days: Record<string, { w: string; i: RelituTuple[] }>;
    /** 时间线总条数（「这里已经留下 N 条内容」） */
    total: number;
    /** 9×7=63 格，按列优先（每列一周，周一到周日） */
    cells: RelituCell[];
}

/** 9 列 × 7 行 */
export const RELITU_DAYS = 63;
/** 每格最多列 8 条 */
export const RELITU_MAX_ITEMS = 8;

function pad(value: number) {
    return String(value).padStart(2, '0');
}

export function localDateKey(date: Date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function weekdayOf(dateKey: string) {
    const [year, month, day] = dateKey.split('-').map(Number);
    return WEEKDAYS[new Date(year, (month ?? 1) - 1, day ?? 1).getDay()] ?? '';
}

function getThisSunday(date: Date) {
    const dayOfWeek = date.getDay();
    const daysToSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    const thisSunday = new Date(date);
    thisSunday.setDate(thisSunday.getDate() + daysToSunday);
    return thisSunday;
}

function stripHtml(value: unknown) {
    return String(value ?? '')
        .replace(/<[^>]*>/g, '')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function entryTitle(entry: RelituEntryLike) {
    const data = asRecord(entry.data);
    if (entry.kind === 'post') return String(data.title ?? '');
    if (entry.kind === 'memo') return stripHtml(data.content).slice(0, 38) || '一条随记';
    if (entry.kind === 'neodb') {
        const item = asRecord(data.item);
        return String(item.title_cn || item.title || data.title || '一条书影音记录');
    }
    if (entry.kind === 'reading') {
        const books = Array.isArray(data.books) ? data.books : [];
        return `阅读 ${books.map((b) => String(asRecord(b).title ?? '')).join('、')}`;
    }
    if (entry.kind === 'media') return `${String(data.title ?? '')}${data.episodeCode ? ` ${String(data.episodeCode)}` : ''}`;
    if (entry.kind === 'music') {
        const tracks = Array.isArray(data.tracks) ? data.tracks : [];
        const firstTrack = asRecord(tracks[0]);
        return `音乐 ${Number(data.plays ?? 0)} 次 · ${String(firstTrack.title ?? '今日歌单')}`;
    }
    if (entry.kind === 'health') {
        const bits: string[] = [];
        if (typeof data.sleepSecs === 'number' && data.sleepSecs) bits.push(`睡眠 ${Math.round(data.sleepSecs / 3600)} 小时`);
        if (data.steps !== null && data.steps !== undefined) bits.push(`${data.steps} 步`);
        return `健康 ${bits.join(' · ')}`;
    }
    return String(data.name || '一次运动');
}

function goLink(value: unknown) {
    const href = String(value ?? '#');
    if (!/^https?:\/\//i.test(href)) return href;
    return buildGolinkUrl(href);
}

function entryHref(entry: RelituEntryLike) {
    const data = asRecord(entry.data);
    if (entry.kind === 'post') return normalizeSlug(String(data.slug ?? ''));
    if (entry.kind === 'memo') return '/now/';
    if (entry.kind === 'neodb') return goLink(asRecord(data.item).id);
    if (entry.kind === 'reading') return '/timeline/reading/';
    if (entry.kind === 'media') return '/timeline/media/';
    if (entry.kind === 'health') return '/timeline/health/';
    if (entry.kind === 'music') return '/timeline/music/';
    // 运动条目跳到 intervals.icu 的活动页；同步结果里已带 url，缺省时退回时间线页
    return goLink(data.url ?? '/activity/');
}

function kindOf(kind: string): RelituKind {
    return (RELITU_KINDS as string[]).includes(kind) ? (kind as RelituKind) : 'memo';
}

/** 把条目压成「日期 → 3 元组」，只保留最近 9 周。 */
export function buildRelituDays(entries: RelituEntryLike[], today = new Date()): RelituDay[] {
    const sunday = getThisSunday(today);
    const start = new Date(sunday);
    start.setDate(start.getDate() - (RELITU_DAYS - 1));

    const byDate = new Map<string, RelituTuple[]>();
    const inWindow = new Set<string>();
    for (let cursor = new Date(start); cursor <= sunday; cursor.setDate(cursor.getDate() + 1)) {
        inWindow.add(localDateKey(cursor));
    }

    entries.forEach((entry) => {
        const time = new Date(entry.time);
        if (Number.isNaN(time.getTime())) return;
        const key = localDateKey(time);
        if (!inWindow.has(key)) return;
        const list = byDate.get(key) ?? [];
        if (list.length >= RELITU_MAX_ITEMS) return;
        list.push([kindOf(entry.kind), entryHref(entry), entryTitle(entry)]);
        byDate.set(key, list);
    });

    const days: RelituDay[] = [];
    for (let cursor = new Date(start); cursor <= sunday; cursor.setDate(cursor.getDate() + 1)) {
        const date = localDateKey(cursor);
        days.push({ date, weekday: weekdayOf(date), items: byDate.get(date) ?? [] });
    }
    return days;
}

export function buildRelituPayload(entries: RelituEntryLike[], today = new Date()): RelituPayload {
    const kinds: Record<string, { color: string; icon: string }> = {};
    for (const kind of RELITU_KINDS) kinds[kind] = RELITU_KIND_META[kind];

    const days: Record<string, { w: string; i: RelituTuple[] }> = {};
    const cells: RelituCell[] = [];
    for (const day of buildRelituDays(entries, today)) {
        cells.push({ d: day.date, w: day.weekday, n: day.items.length });
        if (!day.items.length) continue;
        days[day.date] = { w: day.weekday, i: day.items };
    }
    return { kinds, days, total: entries.length, cells };
}