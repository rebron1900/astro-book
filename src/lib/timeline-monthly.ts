/**
 * 全分类月末统计卡片聚合层（纯函数，不碰 DOM / 文件 / 网络）。
 *
 * 与 `exercise-monthly.ts` 保持同一套时间与展示口径：
 * - 自然月最后一天 23:00（北京时间 +08:00）起生成当月汇总卡；
 * - 未到月末 23:00 的当月不提前生成；0 条记录的空月跳过；
 * - 仅消费现有公开 store 字段，遵守隐私白名单；
 * - 输出统一的 `TimelineMonthSummary` 视图模型，供 `LedgerTimelineMonth.astro` 复用渲染。
 */
import type { Post } from '@ts-ghost/content-api';
import type { Memo, NeoDBMark } from '../api/types';
import type { EmbyEntry } from './emby';
import type { HealthDay } from './health';
import { formatDecimal, formatInt, hasDailyHealth } from './health';
import type { MusicDay } from './music';
import { musicCoverColors } from './music';
import type { ReadingDay } from './reading';
import {
    formatMonthDay,
    formatMonthDuration,
    formatMonthDurationShort,
    monthEndDate,
    monthEndPublishTime
} from './exercise-monthly';
import { cnClockLabel } from './timeline';
import { cnDateKey, normalizeSlug } from './utils/help';

export type TimelineMonthCategory = 'post' | 'memo' | 'media' | 'reading' | 'health' | 'music';
export type TimelineMonthKind = `${TimelineMonthCategory}-month`;

export type MonthIconKey =
    | 'book'
    | 'pen'
    | 'tag'
    | 'image'
    | 'message'
    | 'reply'
    | 'repeat'
    | 'calendar'
    | 'type'
    | 'tv'
    | 'film'
    | 'clapper'
    | 'star'
    | 'bookmark'
    | 'clock'
    | 'moon'
    | 'heart'
    | 'activity'
    | 'footprints'
    | 'trophy'
    | 'scale'
    | 'users'
    | 'music';

export interface MonthTextSegment {
    text: string;
    bold?: boolean;
    nowrap?: boolean;
}

export interface MonthRatioSegment {
    label: string;
    weight: number;
    percent: number;
    color: string;
    title: string;
}

export interface MonthGridCell {
    title: string;
    subtitle: string;
    metric: string;
    tooltip?: string;
    href?: string;
    thumbVariant: 'solid' | 'soft';
    color: string;
    letter?: string;
    icon?: MonthIconKey;
}

export interface MonthDetailItem {
    color: string;
    title: string;
    subtitle: string;
    value: string;
    href?: string;
}

export interface TimelineMonthSummary {
    kind: TimelineMonthKind;
    category: TimelineMonthCategory;
    /** 被汇总的月份 YYYY-MM */
    month: string;
    year: number;
    monthNumber: number;
    /** 2026 年 11 月 */
    label: string;
    /** 汇总卡出现日期：当月最后一天 YYYY-MM-DD */
    publishDate: string;
    /** 汇总卡出现时刻：当月最后一天 23:00（北京时间）epoch ms */
    publishedAt: number;
    /** 卡片专属强调色 */
    accent: string;
    ariaLabel: string;
    footTitle: string;
    leadLines: [MonthTextSegment[], MonthTextSegment[]];
    ratioAriaLabel: string;
    ratioTitle: string;
    ratio: MonthRatioSegment[];
    cells: MonthGridCell[];
    toggleAriaLabel: string;
    togglePrefix: string;
    toggleBold: string;
    toggleSuffix: string;
    detailTitle: string;
    detailMeta: string;
    details: MonthDetailItem[];
    /** 便于单测校验与排查的关键数字 */
    stats: Record<string, number | string | null>;
}

const OTHER_RATIO_COLOR = '#cbd5e1';

function monthMeta(month: string) {
    const [year, monthNumber] = month.split('-').map(Number);
    return {
        year,
        monthNumber,
        label: `${year} 年 ${monthNumber} 月`,
        publishDate: monthEndDate(month),
        publishedAt: monthEndPublishTime(month)
    };
}

function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&#(\d+);/g, (_, code) => {
            const num = Number(code);
            return Number.isFinite(num) && num > 0 ? String.fromCodePoint(num) : '';
        });
}

function stripHtmlPlain(html: string | null | undefined): string {
    if (!html) return '';
    return decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
}

function stripHtmlCharCount(html: string | null | undefined): number {
    if (!html) return 0;
    return decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, '')
        .trim().length;
}

function countHtmlImages(html: string | null | undefined): number {
    if (!html) return 0;
    return (String(html).match(/<img\b/gi) ?? []).length;
}

function formatCharsCompact(chars: number): string {
    if (chars >= 10000) return `${(chars / 10000).toFixed(1)}w 字`;
    if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k 字`;
    return `${chars} 字`;
}

function formatHoursCompactFromMinutes(minutes: number): string {
    const m = Math.max(0, Math.round(minutes));
    if (m < 60) return `${m}m`;
    const hours = m / 60;
    return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)}h`;
}

function formatHoursLongFromMinutes(minutes: number): string {
    const m = Math.max(0, Math.round(minutes));
    if (m < 60) return `${m} 分钟`;
    const hours = m / 60;
    return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)} 小时`;
}

function formatStepsTotal(steps: number): string {
    if (steps >= 10000) return `${(steps / 10000).toFixed(1)} 万步`;
    return `${formatInt(steps)} 步`;
}

function shortBookTitle(title: string): string {
    const cleaned = title
        .replace(/\s*[（(][^（()）]{1,24}[）)]\s*$/, '')
        .split(/[：:]/)[0]
        .trim();
    return cleaned || title.trim();
}

function firstBadgeChar(text: string): string {
    const clean = text.replace(/^[《「『【([#\s]+/, '').trim();
    const first = Array.from(clean)[0] ?? '•';
    return /[a-z]/i.test(first) ? first.toUpperCase() : first;
}

function normalizeWorkTitle(title: string): string {
    return title
        .toLowerCase()
        .replace(/[\s·•:：\-—_《》「」『』【】()（）]/g, '');
}

function buildPercentages(weights: number[]): number[] {
    const total = weights.reduce((sum, item) => sum + item, 0);
    if (total <= 0) return weights.map(() => 0);
    return weights.map((weight) => Math.round((weight / total) * 100));
}

function buildRatioFromItems(
    items: Array<{ label: string; weight: number }>,
    palette: readonly string[],
    maxHead: number,
    otherLabel: (restCount: number) => string
): { segments: MonthRatioSegment[]; colorByLabel: Map<string, string> } {
    const positive = items.filter((item) => item.weight > 0);
    const colorByLabel = new Map<string, string>();
    if (!positive.length) return { segments: [], colorByLabel };

    const head = positive.slice(0, maxHead);
    const tail = positive.slice(maxHead);
    const rawSegments = head.map((item, index) => {
        const color = palette[index] ?? palette[palette.length - 1];
        colorByLabel.set(item.label, color);
        return { label: item.label, weight: item.weight, color };
    });
    if (tail.length > 0) {
        rawSegments.push({
            label: otherLabel(tail.length),
            weight: tail.reduce((sum, item) => sum + item.weight, 0),
            color: OTHER_RATIO_COLOR
        });
    }
    const percents = buildPercentages(rawSegments.map((seg) => seg.weight));
    const segments: MonthRatioSegment[] = rawSegments.map((seg, index) => ({
        label: seg.label,
        weight: seg.weight,
        percent: percents[index],
        color: seg.color,
        title: `${seg.label} · ${percents[index]}%`
    }));
    return { segments, colorByLabel };
}

function groupByMonth<T>(items: T[], getMonth: (item: T) => string | null): Array<[string, T[]]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const month = getMonth(item);
        if (!month || !/^\d{4}-\d{2}$/.test(month)) continue;
        const list = map.get(month) ?? [];
        list.push(item);
        map.set(month, list);
    }
    return [...map.entries()];
}

/* ==========================================================================
   1. 文章（post-month）
   ========================================================================== */

const POST_ACCENT = '#2563eb';
const POST_RATIO_PALETTE = ['#2563eb', '#60a5fa', '#93c5fd', '#38bdf8'] as const;
const POST_CELL_PALETTE = ['#2563eb', '#3b82f6', '#60a5fa'] as const;

type PostLike = Post & { type?: string };

function postPublishTime(post: PostLike): number {
    return new Date(post.published_at ?? post.created_at).getTime();
}

function postPublicTags(post: PostLike): string[] {
    const tags = Array.isArray(post.tags) ? post.tags : [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const tag of tags) {
        const name = typeof tag?.name === 'string' ? tag.name.trim() : '';
        if (!name || name.startsWith('#') || tag?.visibility === 'internal' || seen.has(name)) continue;
        seen.add(name);
        names.push(name);
    }
    return names;
}

export function summarizePostMonth(month: string, posts: PostLike[]): TimelineMonthSummary | null {
    const inMonth = posts
        .map((post) => {
            const time = postPublishTime(post);
            if (!Number.isFinite(time)) return null;
            const date = cnDateKey(time);
            if (!date.startsWith(`${month}-`)) return null;
            const chars = stripHtmlCharCount(post.html);
            const readingMins = Math.max(1, Number(post.reading_time) || Math.round(chars / 300) || 1);
            const images = countHtmlImages(post.html);
            const tags = postPublicTags(post);
            const title = (post.title ?? '无题').trim() || '无题';
            const href = normalizeSlug(post.slug ?? '');
            return { post, time, date, chars, readingMins, images, tags, title, href };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);
    const byDateDesc = [...inMonth].sort((a, b) => b.time - a.time || a.title.localeCompare(b.title));
    const byCharsDesc = [...inMonth].sort((a, b) => b.chars - a.chars || b.time - a.time);

    const totalChars = inMonth.reduce((sum, item) => sum + item.chars, 0);
    const avgChars = Math.round(totalChars / inMonth.length);
    const totalReadingMins = inMonth.reduce((sum, item) => sum + item.readingMins, 0);
    const totalImages = inMonth.reduce((sum, item) => sum + item.images, 0);

    const tagCounts = new Map<string, number>();
    for (const item of inMonth) {
        for (const tag of item.tags) {
            tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }
    }
    const sortedTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const topTag = sortedTags[0]?.[0] ?? null;
    const uniqueTagCount = sortedTags.length;

    const longest = byCharsDesc[0];
    const { segments: ratio, colorByLabel } = buildRatioFromItems(
        byCharsDesc.map((item) => ({ label: item.title, weight: Math.max(1, item.chars) })),
        POST_RATIO_PALETTE,
        4,
        (rest) => `其余 ${rest} 篇`
    );

    const cells: MonthGridCell[] = [
        ...byCharsDesc.slice(0, 3).map((item, index) => ({
            title: item.title,
            subtitle: `${formatMonthDay(item.date)} · ${item.readingMins} 分钟`,
            metric: formatCharsCompact(item.chars),
            tooltip: `${item.title} · ${formatMonthDay(item.date)} · ${formatInt(item.chars)} 字 · ${item.readingMins} 分钟`,
            href: item.href,
            thumbVariant: 'solid' as const,
            color: POST_CELL_PALETTE[index] ?? POST_CELL_PALETTE[2],
            icon: 'book' as const
        })),
        {
            title: '累计字数',
            subtitle: `篇均 ${formatInt(avgChars)} 字`,
            metric: `${formatInt(totalChars)} 字`,
            tooltip: `本月共写 ${formatInt(totalChars)} 字 · 篇均 ${formatInt(avgChars)} 字`,
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'pen'
        },
        {
            title: '核心标签',
            subtitle: uniqueTagCount > 0 ? `覆盖 ${uniqueTagCount} 个标签` : '本月无公开标签',
            metric: topTag ?? '—',
            tooltip: topTag ? `出现最多：${topTag}（覆盖 ${uniqueTagCount} 个公开标签）` : '本月文章未设置公开标签',
            thumbVariant: 'soft',
            color: '#0891b2',
            icon: 'tag'
        },
        {
            title: '配图数量',
            subtitle: `总阅读 ${totalReadingMins} 分钟`,
            metric: `${totalImages} 张`,
            tooltip: `文章正文配图共 ${totalImages} 张 · 预计阅读总计 ${totalReadingMins} 分钟`,
            thumbVariant: 'soft',
            color: '#d97706',
            icon: 'image'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '发表 ' },
        { text: `${inMonth.length} 篇`, bold: true },
        { text: '文章，' },
        { text: '共 ', nowrap: true },
        { text: `${formatInt(totalChars)} 字`, bold: true, nowrap: true },
        { text: '、' },
        { text: `预计阅读 ${totalReadingMins} 分钟`, bold: true, nowrap: true },
        { text: '；' }
    ];
    const line2: MonthTextSegment[] = [
        { text: '最长一篇是 ', nowrap: true },
        { text: `《${longest.title}》`, bold: true },
        { text: `（${formatInt(longest.chars)} 字）` },
        ...(topTag
            ? [
                  { text: '，' },
                  { text: '最常聊起 ', nowrap: true },
                  { text: topTag, bold: true, nowrap: true },
                  { text: '。' }
              ]
            : [{ text: '。' }])
    ];

    const details: MonthDetailItem[] = byDateDesc.map((item) => {
        const tagPart = item.tags.slice(0, 3).join(' / ');
        return {
            color: colorByLabel.get(item.title) ?? '#94a3b8',
            title: item.title,
            subtitle: [formatMonthDay(item.date), tagPart, `${item.readingMins} 分钟`].filter(Boolean).join(' · '),
            value: `${formatInt(item.chars)} 字`,
            href: item.href
        };
    });

    return {
        kind: 'post-month',
        category: 'post',
        month,
        ...meta,
        accent: POST_ACCENT,
        ariaLabel: `${meta.label}文章月度总结`,
        footTitle: `基于 ${meta.label}文章记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `各篇文章字数占比：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: '各篇文章字数占比',
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}全部 ${inMonth.length} 篇文章明细`,
        togglePrefix: '查看全部 ',
        toggleBold: String(inMonth.length),
        toggleSuffix: ' 篇文章明细',
        detailTitle: `${meta.label}文章清单`,
        detailMeta: `共 ${inMonth.length} 篇 · ${formatInt(totalChars)} 字`,
        details,
        stats: {
            count: inMonth.length,
            totalChars,
            avgChars,
            totalReadingMins,
            totalImages,
            uniqueTagCount,
            topTag
        }
    };
}

export function postMonthlySummaries(posts: PostLike[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(posts, (post) => {
        const time = postPublishTime(post);
        return Number.isFinite(time) ? cnDateKey(time).slice(0, 7) : null;
    })
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizePostMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}

/* ==========================================================================
   2. 随记（memo-month）
   ========================================================================== */

const MEMO_ACCENT = '#10b981';

type MemoKindType = 'original' | 'reply' | 'boost';
type MemoSlotKey = 'morning' | 'afternoon' | 'evening' | 'night';

const MEMO_KIND_META: Record<MemoKindType, { label: string; color: string }> = {
    original: { label: '原创', color: '#10b981' },
    reply: { label: '回复', color: '#6366f1' },
    boost: { label: '转嘟', color: '#0ea5e9' }
};

const MEMO_SLOTS: ReadonlyArray<{ key: MemoSlotKey; label: string; range: string; color: string }> = [
    { key: 'morning', label: '早晨', range: '06-12', color: '#10b981' },
    { key: 'afternoon', label: '下午', range: '12-18', color: '#34d399' },
    { key: 'evening', label: '傍晚', range: '18-23', color: '#6366f1' },
    { key: 'night', label: '深夜', range: '23-06', color: '#334155' }
];

function classifyMemo(html: string, plain: string): MemoKindType {
    if (/转嘟/.test(plain.slice(0, 24)) || /^RT\s+@/i.test(plain)) return 'boost';
    if (/^\s*<p>\s*<span class="h-card"/i.test(html) || /^@/.test(plain)) return 'reply';
    return 'original';
}

function memoSlotOf(hour: number): MemoSlotKey {
    if (hour >= 6 && hour < 12) return 'morning';
    if (hour >= 12 && hour < 18) return 'afternoon';
    if (hour >= 18 && hour < 23) return 'evening';
    return 'night';
}

function countMemoImages(memo: Memo): number {
    const resources = Array.isArray(memo.resourceList) ? memo.resourceList : [];
    const resImages = resources.filter(
        (res) => res && (!res.type || res.type === 'image' || res.type.startsWith('image/')) && (res.externalLink || res.filename)
    ).length;
    if (resImages > 0) return resImages;
    return countHtmlImages(memo.content);
}

export function summarizeMemoMonth(month: string, memos: Memo[]): TimelineMonthSummary | null {
    const inMonth = memos
        .map((memo) => {
            const time = Number(memo.createdTs) * 1000;
            if (!Number.isFinite(time)) return null;
            const date = cnDateKey(time);
            if (!date.startsWith(`${month}-`)) return null;
            const html = memo.content ?? '';
            const plain = stripHtmlPlain(html);
            const chars = stripHtmlCharCount(html);
            const kindType = classifyMemo(html, plain);
            const hour = new Date(time + 8 * 3600 * 1000).getUTCHours();
            const slot = memoSlotOf(hour);
            const images = countMemoImages(memo);
            return { memo, time, date, plain, chars, kindType, slot, images };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);
    const sortedDesc = [...inMonth].sort((a, b) => b.time - a.time || String(a.memo.id).localeCompare(String(b.memo.id)));

    const totalCount = inMonth.length;
    let originalCount = 0;
    let replyCount = 0;
    let boostCount = 0;
    let totalChars = 0;
    let imageCount = 0;
    let imageMemoCount = 0;
    const byDay = new Map<string, number>();
    const slotCounts: Record<MemoSlotKey, number> = { morning: 0, afternoon: 0, evening: 0, night: 0 };

    for (const item of inMonth) {
        if (item.kindType === 'original') originalCount += 1;
        else if (item.kindType === 'reply') replyCount += 1;
        else boostCount += 1;
        totalChars += item.chars;
        if (item.images > 0) {
            imageCount += item.images;
            imageMemoCount += 1;
        }
        byDay.set(item.date, (byDay.get(item.date) ?? 0) + 1);
        slotCounts[item.slot] += 1;
    }

    const activeDays = byDay.size;
    const avgChars = Math.round(totalChars / totalCount);

    let busiestDate = sortedDesc[0].date;
    let busiestCount = 0;
    for (const [date, count] of byDay.entries()) {
        if (count > busiestCount || (count === busiestCount && date > busiestDate)) {
            busiestDate = date;
            busiestCount = count;
        }
    }

    const activeSlots = MEMO_SLOTS.filter((slot) => slotCounts[slot.key] > 0);
    const slotPercents = buildPercentages(activeSlots.map((slot) => slotCounts[slot.key]));
    const ratio: MonthRatioSegment[] = activeSlots.map((slot, index) => ({
        label: slot.label,
        weight: slotCounts[slot.key],
        percent: slotPercents[index],
        color: slot.color,
        title: `${slot.label} (${slot.range}) · ${slotCounts[slot.key]} 条 (${slotPercents[index]}%)`
    }));

    const topSlotIndex = activeSlots.reduce(
        (best, slot, index) => (slotCounts[slot.key] > slotCounts[activeSlots[best].key] ? index : best),
        0
    );
    const topSlot = activeSlots[topSlotIndex] ?? MEMO_SLOTS[0];
    const topSlotPct = slotPercents[topSlotIndex] ?? 0;

    const pct = (n: number) => Math.round((n / Math.max(1, totalCount)) * 100);

    const cells: MonthGridCell[] = [
        {
            title: '原创随记',
            subtitle: `占比 ${pct(originalCount)}%`,
            metric: `${originalCount} 条`,
            tooltip: `原创随记 ${originalCount} 条（占比 ${pct(originalCount)}%）`,
            thumbVariant: 'solid',
            color: '#10b981',
            icon: 'message'
        },
        {
            title: '互动回复',
            subtitle: `占比 ${pct(replyCount)}%`,
            metric: `${replyCount} 条`,
            tooltip: `互动回复 ${replyCount} 条（占比 ${pct(replyCount)}%）`,
            thumbVariant: 'solid',
            color: '#6366f1',
            icon: 'reply'
        },
        {
            title: '转嘟分享',
            subtitle: `占比 ${pct(boostCount)}%`,
            metric: `${boostCount} 条`,
            tooltip: `转嘟分享 ${boostCount} 条（占比 ${pct(boostCount)}%）`,
            thumbVariant: 'solid',
            color: '#0ea5e9',
            icon: 'repeat'
        },
        {
            title: '活跃天数',
            subtitle: `最高 ${formatMonthDay(busiestDate)} · ${busiestCount} 条`,
            metric: `${activeDays} 天`,
            tooltip: `本月有 ${activeDays} 天发过随记，最高单日 ${busiestDate}（${busiestCount} 条）`,
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'calendar'
        },
        {
            title: '附带图片',
            subtitle: imageMemoCount > 0 ? `${imageMemoCount} 条含图` : '本月无配图',
            metric: `${imageCount} 张`,
            tooltip: imageMemoCount > 0 ? `${imageMemoCount} 条随记共附带 ${imageCount} 张图片` : '本月随记没有附带图片',
            thumbVariant: 'soft',
            color: '#d97706',
            icon: 'image'
        },
        {
            title: '累计字数',
            subtitle: `条均 ${formatInt(avgChars)} 字`,
            metric: `${formatInt(totalChars)} 字`,
            tooltip: `本月随记累计 ${formatInt(totalChars)} 字，条均 ${formatInt(avgChars)} 字`,
            thumbVariant: 'soft',
            color: '#10b981',
            icon: 'type'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '记下 ' },
        { text: `${totalCount} 条`, bold: true },
        { text: '随记，' },
        { text: '出勤 ', nowrap: true },
        { text: `${activeDays} 天`, bold: true, nowrap: true },
        { text: '、' },
        { text: `共 ${formatInt(totalChars)} 字`, bold: true, nowrap: true },
        { text: '；' }
    ];
    const line2: MonthTextSegment[] = [
        { text: '最话多的一天是 ', nowrap: true },
        { text: `${formatMonthDay(busiestDate)}（${busiestCount} 条）`, bold: true, nowrap: true },
        { text: '，' },
        { text: '最常在 ', nowrap: true },
        { text: topSlot.label, bold: true, nowrap: true },
        { text: `（${topSlotPct}%）冒泡。`, nowrap: true }
    ];

    const details: MonthDetailItem[] = sortedDesc.map((item) => {
        const kindMeta = MEMO_KIND_META[item.kindType];
        const summaryText = item.plain
            ? item.plain.length > 48
                ? `${item.plain.slice(0, 48)}…`
                : item.plain
            : item.images > 0
              ? `[图片随记 · ${item.images} 张]`
              : '一条随记';
        return {
            color: kindMeta.color,
            title: summaryText,
            subtitle: `${formatMonthDay(item.date)} ${cnClockLabel(item.time)} · ${kindMeta.label}`,
            value: item.chars > 0 ? `${item.chars} 字` : item.images > 0 ? `${item.images} 图` : '—'
        };
    });

    return {
        kind: 'memo-month',
        category: 'memo',
        month,
        ...meta,
        accent: MEMO_ACCENT,
        ariaLabel: `${meta.label}随记月度总结`,
        footTitle: `基于 ${meta.label}随记记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `出没时段分布：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: '出没时段分布',
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}全部 ${totalCount} 条随记明细`,
        togglePrefix: '查看全部 ',
        toggleBold: String(totalCount),
        toggleSuffix: ' 条随记明细',
        detailTitle: `${meta.label}随记清单`,
        detailMeta: `共 ${totalCount} 条 · ${activeDays} 天`,
        details,
        stats: {
            count: totalCount,
            activeDays,
            totalChars,
            avgChars,
            originalCount,
            replyCount,
            boostCount,
            imageCount,
            imageMemoCount,
            topSlot: topSlot.key
        }
    };
}

export function memoMonthlySummaries(memos: Memo[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(memos, (memo) => {
        const time = Number(memo.createdTs) * 1000;
        return Number.isFinite(time) ? cnDateKey(time).slice(0, 7) : null;
    })
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeMemoMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}

/* ==========================================================================
   3. 观影（media-month）
   ========================================================================== */

const MEDIA_ACCENT = '#8b5cf6';
const MEDIA_RATIO_PALETTE = ['#8b5cf6', '#a78bfa', '#ec4899', '#06b6d4'] as const;
const MEDIA_CELL_PALETTE = ['#8b5cf6', '#a78bfa', '#ec4899'] as const;

function buildNeodbMediaRatings(marks: NeoDBMark[] = []): Map<string, number> {
    const map = new Map<string, number>();
    for (const mark of marks) {
        const category = mark?.item?.category;
        if (category !== 'movie' && category !== 'tv') continue;
        const grade = Number(mark.rating_grade);
        if (!Number.isFinite(grade) || grade <= 0) continue;
        const titles = [mark.item?.display_title, mark.item?.title_cn, mark.item?.title, mark.title]
            .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
        for (const title of titles) {
            const key = normalizeWorkTitle(title);
            if (key && !map.has(key)) map.set(key, grade);
        }
    }
    return map;
}

export function summarizeMediaMonth(
    month: string,
    entries: EmbyEntry[],
    neodbMarks: NeoDBMark[] = []
): TimelineMonthSummary | null {
    const inMonth = entries.filter(
        (entry) => typeof entry.lastPlayedAt === 'number' && cnDateKey(entry.lastPlayedAt).startsWith(`${month}-`)
    );
    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);
    const neodbRatings = buildNeodbMediaRatings(neodbMarks);

    interface MediaWorkBucket {
        key: string;
        title: string;
        type: 'movie' | 'episode';
        count: number;
        minutes: number;
        rating: number | null;
        latestAt: number;
    }

    const workMap = new Map<string, MediaWorkBucket>();
    const days = new Set<string>();
    let episodeCount = 0;
    let movieCount = 0;
    let totalMinutes = 0;

    for (const entry of inMonth) {
        const playedAt = entry.lastPlayedAt as number;
        days.add(cnDateKey(playedAt));
        const mins = typeof entry.minutes === 'number' && Number.isFinite(entry.minutes) && entry.minutes > 0 ? entry.minutes : 0;
        totalMinutes += mins;
        if (entry.type === 'episode') episodeCount += 1;
        else movieCount += 1;

        const title = entry.title.trim() || '未命名作品';
        const key = `${entry.type}\u0000${title}`;
        const rawRating = entry.type === 'episode' ? entry.seriesRating ?? entry.rating : entry.rating;
        const rating =
            typeof rawRating === 'number' && Number.isFinite(rawRating) && rawRating > 0
                ? rawRating
                : neodbRatings.get(normalizeWorkTitle(title)) ?? null;

        const existing = workMap.get(key);
        if (!existing) {
            workMap.set(key, {
                key,
                title,
                type: entry.type,
                count: 1,
                minutes: mins,
                rating,
                latestAt: playedAt
            });
            continue;
        }
        existing.count += 1;
        existing.minutes += mins;
        if (existing.rating === null && rating !== null) existing.rating = rating;
        if (playedAt > existing.latestAt) existing.latestAt = playedAt;
    }

    const works = [...workMap.values()].sort(
        (a, b) => b.minutes - a.minutes || b.count - a.count || b.latestAt - a.latestAt || a.title.localeCompare(b.title)
    );
    const workCount = works.length;
    const activeDays = days.size;
    const topWork = works[0];

    const ratedWorks = works.filter((work) => work.rating !== null);
    const avgRating =
        ratedWorks.length > 0
            ? Number((ratedWorks.reduce((sum, work) => sum + (work.rating as number), 0) / ratedWorks.length).toFixed(1))
            : null;

    const totalDurationLabel = formatHoursLongFromMinutes(totalMinutes);
    const avgPerDayMinutes = activeDays > 0 ? totalMinutes / activeDays : 0;
    const avgPerDayLabel = formatHoursCompactFromMinutes(avgPerDayMinutes);

    const { segments: ratio, colorByLabel } = buildRatioFromItems(
        works.map((work) => ({ label: work.title, weight: Math.max(1, work.minutes || work.count) })),
        MEDIA_RATIO_PALETTE,
        4,
        (rest) => `其余 ${rest} 部`
    );

    const compositionParts: string[] = [];
    if (episodeCount > 0) compositionParts.push(`${episodeCount} 集`);
    if (movieCount > 0) compositionParts.push(`${movieCount} 电影`);

    const cells: MonthGridCell[] = [
        ...works.slice(0, 3).map((work, index) => {
            const sub =
                work.type === 'episode'
                    ? `剧集 · ${work.count} 集`
                    : work.rating !== null
                      ? `电影 · ${work.rating.toFixed(1)} 分`
                      : '电影';
            const metric = work.minutes > 0 ? formatHoursCompactFromMinutes(work.minutes) : `${work.count} 集`;
            return {
                title: work.title,
                subtitle: sub,
                metric,
                tooltip: [
                    work.title,
                    work.type === 'episode' ? `剧集 · ${work.count} 集` : '电影',
                    work.minutes > 0 ? formatHoursLongFromMinutes(work.minutes) : '',
                    work.rating !== null ? `${work.rating.toFixed(1)} 分` : ''
                ]
                    .filter(Boolean)
                    .join(' · '),
                thumbVariant: 'solid' as const,
                color: MEDIA_CELL_PALETTE[index] ?? MEDIA_CELL_PALETTE[2],
                icon: work.type === 'episode' ? ('tv' as const) : ('film' as const)
            };
        }),
        {
            title: '影剧构成',
            subtitle: compositionParts.join(' · ') || `${workCount} 部作品`,
            metric: `${workCount} 部`,
            tooltip: `本月观看 ${workCount} 部作品（${compositionParts.join(' · ')}）`,
            thumbVariant: 'soft',
            color: '#8b5cf6',
            icon: 'clapper'
        },
        {
            title: '观影天数',
            subtitle: totalMinutes > 0 ? `日均约 ${avgPerDayLabel}` : `${inMonth.length} 条记录`,
            metric: `${activeDays} 天`,
            tooltip: `本月出勤观影 ${activeDays} 天，总计 ${totalDurationLabel}`,
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'calendar'
        },
        {
            title: '作品均分',
            subtitle: ratedWorks.length > 0 ? `${ratedWorks.length} 部有评分` : '暂无评分',
            metric: avgRating !== null ? `${avgRating.toFixed(1)} 分` : '—',
            tooltip: ratedWorks.length > 0 ? `${ratedWorks.length} 部有评分作品均分 ${avgRating?.toFixed(1)} 分` : '本月作品暂无评分数据',
            thumbVariant: 'soft',
            color: '#d97706',
            icon: 'star'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '看过 ' },
        { text: `${workCount} 部`, bold: true },
        { text: '作品' },
        ...(episodeCount > 0 || movieCount > 0
            ? [
                  { text: '（' },
                  ...(episodeCount > 0 ? [{ text: `${episodeCount} 集`, bold: true }, { text: '剧集' }] : []),
                  ...(episodeCount > 0 && movieCount > 0 ? [{ text: ' · ' }] : []),
                  ...(movieCount > 0 ? [{ text: `${movieCount} 部`, bold: true }, { text: '电影' }] : []),
                  { text: '）' }
              ]
            : []),
        { text: '，' },
        { text: `共 ${totalDurationLabel}`, bold: true, nowrap: true },
        { text: '；' }
    ];

    const topWorkDetail = [
        topWork.type === 'episode' ? `${topWork.count} 集` : '电影',
        topWork.minutes > 0 ? formatHoursCompactFromMinutes(topWork.minutes) : ''
    ]
        .filter(Boolean)
        .join(' · ');

    const line2: MonthTextSegment[] = [
        { text: '追得最久的是 ', nowrap: true },
        { text: `《${topWork.title}》`, bold: true },
        { text: `（${topWorkDetail}），` },
        { text: '本月出勤 ', nowrap: true },
        { text: `${activeDays} 天`, bold: true, nowrap: true },
        { text: '。' }
    ];

    const details: MonthDetailItem[] = works.map((work) => ({
        color: colorByLabel.get(work.title) ?? (work.type === 'movie' ? '#f59e0b' : '#8b5cf6'),
        title: work.title,
        subtitle: [
            work.type === 'episode' ? `剧集 · ${work.count} 集` : '电影',
            work.rating !== null ? `${work.rating.toFixed(1)} 分` : ''
        ]
            .filter(Boolean)
            .join(' · '),
        value: work.minutes > 0 ? formatHoursCompactFromMinutes(work.minutes) : `${work.count} 集`
    }));

    return {
        kind: 'media-month',
        category: 'media',
        month,
        ...meta,
        accent: MEDIA_ACCENT,
        ariaLabel: `${meta.label}观影月度总结`,
        footTitle: `基于 ${meta.label}观影记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `主力作品观看时长占比：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: '主力作品观看时长占比',
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}全部 ${workCount} 部观影清单`,
        togglePrefix: '查看全部 ',
        toggleBold: String(workCount),
        toggleSuffix: ' 部观影清单',
        detailTitle: `${meta.label}观影清单`,
        detailMeta: `共 ${workCount} 部 · ${totalDurationLabel}（按时长降序）`,
        details,
        stats: {
            workCount,
            episodeCount,
            movieCount,
            totalMinutes,
            activeDays,
            ratedCount: ratedWorks.length,
            avgRating
        }
    };
}

export function mediaMonthlySummaries(
    entries: EmbyEntry[],
    neodbMarks: NeoDBMark[] = [],
    now: number = Date.now()
): TimelineMonthSummary[] {
    return groupByMonth(
        entries.filter((entry) => typeof entry.lastPlayedAt === 'number'),
        (entry) => cnDateKey(entry.lastPlayedAt as number).slice(0, 7)
    )
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeMediaMonth(month, list, neodbMarks))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}

/* ==========================================================================
   4. 阅读（reading-month，青黛 #0d9488 对齐阅读侧栏）
   ========================================================================== */

const READING_ACCENT = '#0d9488';
const READING_RATIO_PALETTE = ['#0d9488', '#14b8a6', '#5eead4', '#0284c7'] as const;
const READING_CELL_PALETTE = ['#0d9488', '#14b8a6', '#0284c7'] as const;

function formatReadingDayDuration(seconds: number): string {
    const mins = Math.max(1, Math.round(seconds / 60));
    if (mins < 120) return `${mins} min`;
    return formatMonthDurationShort(seconds);
}

export function summarizeReadingMonth(month: string, days: ReadingDay[]): TimelineMonthSummary | null {
    const inMonth = days
        .filter((day) => day.date.startsWith(`${month}-`) && day.books.length > 0)
        .sort((a, b) => b.date.localeCompare(a.date));
    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);

    interface ReadingBookBucket {
        title: string;
        shortTitle: string;
        author?: string;
        seconds: number;
        days: Set<string>;
        highlights: number;
        progress?: number;
        latestDate: string;
    }

    const bookMap = new Map<string, ReadingBookBucket>();
    let totalSeconds = 0;
    let totalHighlights = 0;
    let longestDay = inMonth[0];

    for (const day of inMonth) {
        const daySeconds = day.seconds || day.books.reduce((sum, b) => sum + b.seconds, 0);
        totalSeconds += daySeconds;
        if (daySeconds > (longestDay.seconds || 0)) longestDay = day;

        for (const book of day.books) {
            const hl = Array.isArray(book.highlights) ? book.highlights.length : 0;
            totalHighlights += hl;
            const prog = typeof book.progress === 'number' ? book.progress : book.progressEst;
            const existing = bookMap.get(book.title);
            if (!existing) {
                bookMap.set(book.title, {
                    title: book.title,
                    shortTitle: shortBookTitle(book.title),
                    author: book.author,
                    seconds: book.seconds,
                    days: new Set([day.date]),
                    highlights: hl,
                    progress: prog,
                    latestDate: day.date
                });
                continue;
            }
            existing.seconds += book.seconds;
            existing.days.add(day.date);
            existing.highlights += hl;
            if (!existing.author && book.author) existing.author = book.author;
            if (day.date >= existing.latestDate && prog !== undefined) {
                existing.progress = prog;
                existing.latestDate = day.date;
            }
        }
    }

    const books = [...bookMap.values()].sort(
        (a, b) => b.seconds - a.seconds || b.days.size - a.days.size || a.title.localeCompare(b.title)
    );
    const activeDays = inMonth.length;
    const bookCount = books.length;
    const highlightBookCount = books.filter((book) => book.highlights > 0).length;
    const avgDayMins = Math.max(1, Math.round(totalSeconds / Math.max(1, activeDays) / 60));
    const topBook = books[0];
    const longestDaySecs = longestDay.seconds || longestDay.books.reduce((sum, b) => sum + b.seconds, 0);
    const longestDayLabel = formatReadingDayDuration(longestDaySecs);

    const { segments: ratio, colorByLabel } = buildRatioFromItems(
        books.map((book) => ({ label: book.shortTitle, weight: Math.max(1, book.seconds) })),
        READING_RATIO_PALETTE,
        4,
        (rest) => `其余 ${rest} 本`
    );

    const bookColor = (title: string): string => {
        const idx = books.findIndex((book) => book.title === title);
        if (idx >= 0 && idx < READING_CELL_PALETTE.length) return READING_CELL_PALETTE[idx];
        return colorByLabel.get(shortBookTitle(title)) ?? READING_ACCENT;
    };

    const cells: MonthGridCell[] = [
        ...books.slice(0, 3).map((book, index) => ({
            title: book.shortTitle,
            subtitle: [
                `${book.days.size} 天`,
                typeof book.progress === 'number' ? `${book.progress}%` : ''
            ]
                .filter(Boolean)
                .join(' · '),
            metric: formatMonthDurationShort(book.seconds),
            tooltip: [
                book.title,
                book.author ?? '',
                `${book.days.size} 天`,
                book.highlights > 0 ? `${book.highlights} 条划线` : '',
                typeof book.progress === 'number' ? `进度 ${book.progress}%` : ''
            ]
                .filter(Boolean)
                .join(' · '),
            thumbVariant: 'solid' as const,
            color: READING_CELL_PALETTE[index] ?? READING_CELL_PALETTE[2],
            letter: firstBadgeChar(book.shortTitle)
        })),
        {
            title: '阅读天数',
            subtitle: `日均 ${avgDayMins} min`,
            metric: `${activeDays} 天`,
            tooltip: `本月有 ${activeDays} 天阅读记录，日均约 ${avgDayMins} 分钟`,
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'calendar'
        },
        {
            title: '本月划线',
            subtitle: highlightBookCount > 0 ? `${highlightBookCount} 本有摘录` : '本月无划线',
            metric: `${totalHighlights} 条`,
            tooltip: highlightBookCount > 0 ? `本月在 ${highlightBookCount} 本书中留下 ${totalHighlights} 条划线` : '本月无新增划线摘录',
            thumbVariant: 'soft',
            color: '#d97706',
            icon: 'bookmark'
        },
        {
            title: '单日最长',
            subtitle: formatMonthDay(longestDay.date),
            metric: longestDayLabel,
            tooltip: `${longestDay.date} 当天累计阅读 ${formatMonthDuration(longestDaySecs)}`,
            thumbVariant: 'soft',
            color: READING_ACCENT,
            icon: 'clock'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '阅读 ' },
        { text: `${activeDays} 天`, bold: true },
        { text: '、翻开 ' },
        { text: `${bookCount} 本书`, bold: true },
        { text: '，' },
        { text: `共 ${formatMonthDuration(totalSeconds)}`, bold: true, nowrap: true },
        ...(totalHighlights > 0
            ? [{ text: '、' }, { text: `${totalHighlights} 条划线`, bold: true, nowrap: true }]
            : []),
        { text: '；' }
    ];
    const line2: MonthTextSegment[] = [
        { text: '投入最久的是 ', nowrap: true },
        { text: `《${topBook.shortTitle}》`, bold: true },
        { text: `（${formatMonthDurationShort(topBook.seconds)}），` },
        { text: '单日最长 ', nowrap: true },
        { text: `${formatMonthDay(longestDay.date)} ${longestDayLabel}`, bold: true, nowrap: true },
        { text: '。' }
    ];

    const details: MonthDetailItem[] = inMonth.map((day) => {
        const daySeconds = day.seconds || day.books.reduce((sum, b) => sum + b.seconds, 0);
        const dayHighlights = day.books.reduce((sum, b) => sum + (b.highlights?.length ?? 0), 0);
        const leadBook = [...day.books].sort((a, b) => b.seconds - a.seconds)[0];
        const title =
            day.books.length === 1
                ? day.books[0].title
                : day.books.map((book) => shortBookTitle(book.title)).join('、');
        return {
            color: leadBook ? bookColor(leadBook.title) : READING_ACCENT,
            title,
            subtitle: [formatMonthDay(day.date), dayHighlights > 0 ? `${dayHighlights} 条划线` : ''].filter(Boolean).join(' · '),
            value: formatReadingDayDuration(daySeconds)
        };
    });

    return {
        kind: 'reading-month',
        category: 'reading',
        month,
        ...meta,
        accent: READING_ACCENT,
        ariaLabel: `${meta.label}阅读月度总结`,
        footTitle: `基于 ${meta.label}阅读记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `本月各书阅读时长占比：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: '本月各书阅读时长占比',
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}全部 ${activeDays} 天阅读记录`,
        togglePrefix: '查看全部 ',
        toggleBold: String(activeDays),
        toggleSuffix: ' 天阅读记录',
        detailTitle: `${meta.label}阅读清单`,
        detailMeta: [
            `共 ${activeDays} 天`,
            formatMonthDuration(totalSeconds),
            totalHighlights > 0 ? `${totalHighlights} 条划线` : ''
        ]
            .filter(Boolean)
            .join(' · '),
        details,
        stats: {
            activeDays,
            bookCount,
            totalSeconds,
            totalHighlights,
            highlightBookCount,
            longestDaySecs
        }
    };
}

export function readingMonthlySummaries(days: ReadingDay[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(
        days.filter((day) => day.books.length > 0),
        (day) => day.date.slice(0, 7)
    )
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeReadingMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}

/* ==========================================================================
   5. 健康（health-month）
   ========================================================================== */

const HEALTH_ACCENT = '#ec4899';
const SLEEP_GOOD_COLOR = '#10b981';
const SLEEP_FAIR_COLOR = '#f59e0b';
const SLEEP_POOR_COLOR = '#ec4899';

function sleepTierColor(sleepSecs: number | null): string {
    if (sleepSecs === null || sleepSecs <= 0) return '#94a3b8';
    if (sleepSecs >= 7 * 3600) return SLEEP_GOOD_COLOR;
    if (sleepSecs >= 6 * 3600) return SLEEP_FAIR_COLOR;
    return SLEEP_POOR_COLOR;
}

export function summarizeHealthMonth(month: string, days: HealthDay[]): TimelineMonthSummary | null {
    const inMonth = days
        .filter((day) => day.id.startsWith(`${month}-`) && hasDailyHealth(day))
        .sort((a, b) => b.id.localeCompare(a.id));
    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);
    const activeDays = inMonth.length;

    const sleepDays = inMonth.filter((day) => typeof day.sleepSecs === 'number' && day.sleepSecs > 0);
    const sleepScoreDays = inMonth.filter((day) => typeof day.sleepScore === 'number' && day.sleepScore > 0);
    const rhrDays = inMonth.filter((day) => typeof day.restingHR === 'number' && day.restingHR > 0);
    const hrvDays = inMonth.filter((day) => typeof day.hrv === 'number' && day.hrv > 0);
    const stepDays = inMonth.filter((day) => typeof day.steps === 'number' && day.steps > 0);
    const weightDays = inMonth.filter((day) => typeof day.weight === 'number' && day.weight > 0);

    const avgSleepHours =
        sleepDays.length > 0
            ? Number((sleepDays.reduce((sum, d) => sum + (d.sleepSecs as number), 0) / sleepDays.length / 3600).toFixed(1))
            : null;
    const avgSleepScore =
        sleepScoreDays.length > 0
            ? Math.round(sleepScoreDays.reduce((sum, d) => sum + (d.sleepScore as number), 0) / sleepScoreDays.length)
            : null;

    let goodSleep = 0;
    let fairSleep = 0;
    let poorSleep = 0;
    let bestSleepDay: HealthDay | null = null;
    for (const day of sleepDays) {
        const secs = day.sleepSecs as number;
        if (secs >= 7 * 3600) goodSleep += 1;
        else if (secs >= 6 * 3600) fairSleep += 1;
        else poorSleep += 1;
        if (!bestSleepDay || secs > (bestSleepDay.sleepSecs as number)) bestSleepDay = day;
    }

    const avgRhr =
        rhrDays.length > 0
            ? Math.round(rhrDays.reduce((sum, d) => sum + (d.restingHR as number), 0) / rhrDays.length)
            : null;
    const minRhr = rhrDays.length > 0 ? Math.round(Math.min(...rhrDays.map((d) => d.restingHR as number))) : null;

    const avgHrv =
        hrvDays.length > 0 ? Math.round(hrvDays.reduce((sum, d) => sum + (d.hrv as number), 0) / hrvDays.length) : null;
    const maxHrv = hrvDays.length > 0 ? Math.round(Math.max(...hrvDays.map((d) => d.hrv as number))) : null;

    const totalSteps = stepDays.reduce((sum, d) => sum + (d.steps as number), 0);
    const avgSteps = stepDays.length > 0 ? Math.round(totalSteps / stepDays.length) : null;
    let bestStepsDay: HealthDay | null = null;
    for (const day of stepDays) {
        if (!bestStepsDay || (day.steps as number) > (bestStepsDay.steps as number)) bestStepsDay = day;
    }

    const latestWeightDay = weightDays[0] ?? null;
    const latestWeight = latestWeightDay ? (latestWeightDay.weight as number) : null;
    const totalStepsLabel = totalSteps > 0 ? formatStepsTotal(totalSteps) : null;

    const sleepBuckets = [
        { label: '睡眠 ≥7h', count: goodSleep, color: SLEEP_GOOD_COLOR },
        { label: '睡眠 6–7h', count: fairSleep, color: SLEEP_FAIR_COLOR },
        { label: '睡眠 <6h', count: poorSleep, color: SLEEP_POOR_COLOR }
    ].filter((bucket) => bucket.count > 0);

    let ratio: MonthRatioSegment[];
    let ratioTitle: string;
    let ratioAriaLabel: string;
    if (sleepBuckets.length > 0) {
        const percents = buildPercentages(sleepBuckets.map((bucket) => bucket.count));
        ratio = sleepBuckets.map((bucket, index) => ({
            label: bucket.label,
            weight: bucket.count,
            percent: percents[index],
            color: bucket.color,
            title: `${bucket.label} · ${bucket.count} 天`
        }));
        ratioTitle = `睡眠达标结构：${ratio.map((seg) => `${seg.label.replace(/^睡眠 /, '')} ${seg.weight} 天（${seg.percent}%）`).join(' · ')}`;
        ratioAriaLabel = ratioTitle;
    } else {
        ratio = [
            {
                label: '已记录天数',
                weight: activeDays,
                percent: 100,
                color: HEALTH_ACCENT,
                title: `本月健康记录 · ${activeDays} 天`
            }
        ];
        ratioTitle = `本月健康记录 · ${activeDays} 天`;
        ratioAriaLabel = ratioTitle;
    }

    const sleepSubParts: string[] = [];
    if (avgSleepScore !== null) sleepSubParts.push(`均分${avgSleepScore}`);
    if (sleepDays.length > 0) sleepSubParts.push(`≥7h ${goodSleep}天`);

    const cells: MonthGridCell[] = [
        {
            title: '日均睡眠',
            subtitle: sleepSubParts.join('·') || '无记录',
            metric: avgSleepHours !== null ? `${avgSleepHours.toFixed(1)}h` : '—',
            tooltip:
                avgSleepHours !== null
                    ? `日均睡眠 ${avgSleepHours.toFixed(1)} 小时（${sleepDays.length} 天有睡眠记录，≥7h 共 ${goodSleep} 天）`
                    : '本月没有睡眠记录',
            thumbVariant: 'solid',
            color: '#6366f1',
            icon: 'moon'
        },
        {
            title: '静息心率',
            subtitle: minRhr !== null ? `最低 ${minRhr} bpm` : '无记录',
            metric: avgRhr !== null ? `${avgRhr} bpm` : '—',
            tooltip: avgRhr !== null ? `静息心率均值 ${avgRhr} bpm，最低 ${minRhr} bpm（${rhrDays.length} 天）` : '本月没有静息心率记录',
            thumbVariant: 'solid',
            color: '#e11d48',
            icon: 'heart'
        },
        {
            title: 'HRV 均值',
            subtitle: maxHrv !== null ? `最高 ${maxHrv} ms` : '无记录',
            metric: avgHrv !== null ? `${avgHrv} ms` : '—',
            tooltip: avgHrv !== null ? `HRV 均值 ${avgHrv} ms，最高 ${maxHrv} ms（${hrvDays.length} 天）` : '本月没有 HRV 记录',
            thumbVariant: 'solid',
            color: '#0d9488',
            icon: 'activity'
        },
        {
            title: '日均步数',
            subtitle: totalStepsLabel ? `总计 ${totalStepsLabel}` : '无记录',
            metric: avgSteps !== null ? formatInt(avgSteps) : '—',
            tooltip: avgSteps !== null ? `日均 ${formatInt(avgSteps)} 步，累计 ${formatInt(totalSteps)} 步（${stepDays.length} 天）` : '本月没有步数记录',
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'footprints'
        },
        {
            title: '单日最高',
            subtitle: bestStepsDay ? formatMonthDay(bestStepsDay.id) : '无记录',
            metric: bestStepsDay ? `${formatInt(bestStepsDay.steps as number)} 步` : '—',
            tooltip: bestStepsDay ? `${bestStepsDay.id} 走了 ${formatInt(bestStepsDay.steps as number)} 步` : '本月没有步数记录',
            thumbVariant: 'soft',
            color: '#d97706',
            icon: 'trophy'
        },
        {
            title: '月末体重',
            subtitle: weightDays.length > 0 ? `记录 ${weightDays.length} 次` : '无记录',
            metric: latestWeight !== null ? `${formatDecimal(latestWeight)} kg` : '—',
            tooltip: latestWeightDay ? `${latestWeightDay.id} 体重 ${formatDecimal(latestWeight as number)} kg（本月共记录 ${weightDays.length} 次）` : '本月没有体重记录',
            thumbVariant: 'soft',
            color: '#ec4899',
            icon: 'scale'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '记录健康 ' },
        { text: `${activeDays} 天`, bold: true }
    ];
    if (avgSleepHours !== null) {
        line1.push({ text: '，' }, { text: '日均睡眠 ', nowrap: true }, { text: `${avgSleepHours.toFixed(1)}h`, bold: true, nowrap: true });
        if (avgSleepScore !== null) line1.push({ text: `（均分 ${avgSleepScore}）` });
    }
    if (totalStepsLabel) {
        line1.push({ text: avgSleepHours !== null ? '、' : '，' }, { text: `总计 ${totalStepsLabel}`, bold: true, nowrap: true });
    }
    line1.push({ text: '；' });

    const line2Parts: MonthTextSegment[][] = [];
    if (avgRhr !== null) {
        line2Parts.push([
            { text: '静息心率均值 ', nowrap: true },
            { text: `${avgRhr} bpm`, bold: true, nowrap: true }
        ]);
    }
    if (bestSleepDay && bestSleepDay.sleepSecs) {
        line2Parts.push([
            { text: '睡得最饱 ', nowrap: true },
            { text: `${formatMonthDay(bestSleepDay.id)}（${(bestSleepDay.sleepSecs / 3600).toFixed(1)}h）`, bold: true, nowrap: true }
        ]);
    }
    if (bestStepsDay && bestStepsDay.steps) {
        line2Parts.push([
            { text: '走得最多 ', nowrap: true },
            { text: `${formatMonthDay(bestStepsDay.id)}（${formatInt(bestStepsDay.steps)} 步）`, bold: true, nowrap: true }
        ]);
    }
    if (line2Parts.length === 0 && latestWeight !== null && latestWeightDay) {
        line2Parts.push([
            { text: '月末体重 ', nowrap: true },
            { text: `${formatMonthDay(latestWeightDay.id)}（${formatDecimal(latestWeight)} kg）`, bold: true, nowrap: true }
        ]);
    }

    const line2: MonthTextSegment[] = [];
    line2Parts.forEach((part, index) => {
        if (index > 0) line2.push({ text: '，' });
        line2.push(...part);
    });
    line2.push({ text: '。' });

    const details: MonthDetailItem[] = inMonth.map((day) => {
        const sleepText =
            day.sleepSecs && day.sleepSecs > 0
                ? `睡眠 ${(day.sleepSecs / 3600).toFixed(1)}h${day.sleepScore ? `（${Math.round(day.sleepScore)} 分）` : ''}`
                : day.restingHR
                  ? `静息心率 ${Math.round(day.restingHR)} bpm`
                  : day.weight
                    ? `体重 ${formatDecimal(day.weight)} kg`
                    : '日常记录';
        const subParts: string[] = [];
        if (day.sleepSecs && day.restingHR) subParts.push(`静息 ${Math.round(day.restingHR)} bpm`);
        if (day.hrv) subParts.push(`HRV ${Math.round(day.hrv)} ms`);
        if (day.weight) subParts.push(`体重 ${formatDecimal(day.weight)} kg`);
        return {
            color: sleepTierColor(day.sleepSecs),
            title: `${formatMonthDay(day.id)} · ${sleepText}`,
            subtitle: subParts.join(' · ') || '体征快照',
            value: day.steps !== null ? `${formatInt(day.steps)} 步` : '—'
        };
    });

    return {
        kind: 'health-month',
        category: 'health',
        month,
        ...meta,
        accent: HEALTH_ACCENT,
        ariaLabel: `${meta.label}健康月度总结`,
        footTitle: `基于 ${meta.label}健康记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel,
        ratioTitle,
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}全部 ${activeDays} 天健康记录`,
        togglePrefix: '查看全部 ',
        toggleBold: String(activeDays),
        toggleSuffix: ' 天健康记录',
        detailTitle: `${meta.label}健康记录`,
        detailMeta: [
            `共 ${activeDays} 天`,
            avgSleepHours !== null ? `均睡 ${avgSleepHours.toFixed(1)}h` : '',
            totalStepsLabel ?? ''
        ]
            .filter(Boolean)
            .join(' · '),
        details,
        stats: {
            activeDays,
            avgSleepHours,
            avgSleepScore,
            goodSleep,
            fairSleep,
            poorSleep,
            avgRhr,
            minRhr,
            avgHrv,
            maxHrv,
            totalSteps,
            avgSteps,
            latestWeight
        }
    };
}

export function healthMonthlySummaries(days: HealthDay[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(
        days.filter(hasDailyHealth),
        (day) => day.id.slice(0, 7)
    )
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeHealthMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}

/* ==========================================================================
   6. 音乐（music-month）
   ========================================================================== */

const MUSIC_ACCENT = '#e11d48';
const MUSIC_RATIO_PALETTE = ['#e11d48', '#f43f5e', '#f59e0b', '#8b5cf6'] as const;
const MUSIC_CELL_PALETTE = ['#e11d48', '#f43f5e', '#f59e0b'] as const;

export function summarizeMusicMonth(month: string, days: MusicDay[]): TimelineMonthSummary | null {
    const inMonth = days
        .filter((day) => day.id.startsWith(`${month}-`) && (day.tracks.length > 0 || day.plays > 0))
        .sort((a, b) => b.id.localeCompare(a.id));
    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);

    interface ArtistBucket {
        artist: string;
        plays: number;
        seconds: number;
        tracks: Set<string>;
        hue: number;
        bestWeight: number;
    }

    interface TrackBucket {
        key: string;
        title: string;
        artist: string;
        plays: number;
        seconds: number;
        hue: number;
    }

    const artistMap = new Map<string, ArtistBucket>();
    const trackMap = new Map<string, TrackBucket>();
    let totalPlays = 0;
    let totalSeconds = 0;

    for (const day of inMonth) {
        const dayTrackPlays = day.tracks.reduce((sum, t) => sum + Math.max(0, Number(t.plays) || 0), 0);
        const dayTrackSecs = day.tracks.reduce(
            (sum, t) => sum + Math.max(0, Number(t.duration) || 0) * Math.max(0, Number(t.plays) || 0),
            0
        );
        totalPlays += dayTrackPlays || Math.max(0, Number(day.plays) || 0);
        totalSeconds += dayTrackSecs || Math.max(0, Number(day.durationSecs) || 0);

        for (const track of day.tracks) {
            const title = track.title.trim() || '未知曲目';
            const artist = track.artist.trim() || '未知艺人';
            const plays = Math.max(1, Number(track.plays) || 0);
            const secs = Math.max(0, Number(track.duration) || 0) * plays;
            const trackKey = `${title}\u0000${artist}`;

            const existingTrack = trackMap.get(trackKey);
            if (!existingTrack) {
                trackMap.set(trackKey, { key: trackKey, title, artist, plays, seconds: secs, hue: track.hue });
            } else {
                existingTrack.plays += plays;
                existingTrack.seconds += secs;
            }

            const existingArtist = artistMap.get(artist);
            const weight = secs > 0 ? secs : plays;
            if (!existingArtist) {
                artistMap.set(artist, {
                    artist,
                    plays,
                    seconds: secs,
                    tracks: new Set([title]),
                    hue: track.hue,
                    bestWeight: weight
                });
            } else {
                existingArtist.plays += plays;
                existingArtist.seconds += secs;
                existingArtist.tracks.add(title);
                if (weight > existingArtist.bestWeight) {
                    existingArtist.bestWeight = weight;
                    existingArtist.hue = track.hue;
                }
            }
        }
    }

    const activeDays = inMonth.length;
    const artists = [...artistMap.values()].sort(
        (a, b) => b.seconds - a.seconds || b.plays - a.plays || a.artist.localeCompare(b.artist)
    );
    const tracks = [...trackMap.values()].sort(
        (a, b) => b.plays - a.plays || b.seconds - a.seconds || a.title.localeCompare(b.title)
    );

    const uniqueArtists = artists.length;
    const uniqueTracks = tracks.length;
    const topArtist = artists[0] ?? null;
    const topTrack = tracks[0] ?? null;
    const totalDurationLabel = formatHoursLongFromMinutes(totalSeconds / 60);
    const avgPlaysPerDay = Math.max(1, Math.round(totalPlays / activeDays));

    const { segments: ratio } = buildRatioFromItems(
        artists.map((item) => ({ label: item.artist, weight: item.seconds > 0 ? item.seconds : item.plays })),
        MUSIC_RATIO_PALETTE,
        4,
        (rest) => `其余 ${rest} 位歌手`
    );

    const cells: MonthGridCell[] = [
        ...artists.slice(0, 3).map((artist, index) => ({
            title: artist.artist,
            subtitle: `${artist.tracks.size} 首 · ${formatMonthDurationShort(artist.seconds)}`,
            metric: `${artist.plays} 次`,
            tooltip: `${artist.artist} · ${artist.plays} 次播放 · ${artist.tracks.size} 首曲目 · ${formatMonthDurationShort(artist.seconds)}`,
            thumbVariant: 'solid' as const,
            color: MUSIC_CELL_PALETTE[index] ?? MUSIC_CELL_PALETTE[2],
            letter: firstBadgeChar(artist.artist)
        })),
        {
            title: '活跃歌手',
            subtitle: `${uniqueTracks} 首不重复`,
            metric: `${uniqueArtists} 位`,
            tooltip: `本月收听 ${uniqueArtists} 位歌手的 ${uniqueTracks} 首不重复曲目`,
            thumbVariant: 'soft',
            color: '#8b5cf6',
            icon: 'users'
        },
        {
            title: '最爱单曲',
            subtitle: topTrack ? topTrack.artist : '—',
            metric: topTrack ? `×${topTrack.plays}` : '—',
            tooltip: topTrack ? `《${topTrack.title}》· ${topTrack.artist} · 播放 ${topTrack.plays} 次` : '暂无单曲数据',
            thumbVariant: 'soft',
            color: '#e11d48',
            icon: 'music'
        },
        {
            title: '听歌天数',
            subtitle: `日均 ${avgPlaysPerDay} 次`,
            metric: `${activeDays} 天`,
            tooltip: `本月有 ${activeDays} 天听歌记录，日均约 ${avgPlaysPerDay} 次`,
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'calendar'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '听歌 ' },
        { text: `${activeDays} 天`, bold: true },
        { text: '，' },
        { text: '共播放 ', nowrap: true },
        { text: `${totalPlays} 次`, bold: true, nowrap: true },
        { text: '、' },
        { text: `${uniqueTracks} 首`, bold: true },
        { text: '曲目、' },
        { text: totalDurationLabel, bold: true, nowrap: true },
        { text: '；' }
    ];
    const line2: MonthTextSegment[] = [];
    if (topArtist) {
        line2.push(
            { text: '最常听的歌手是 ', nowrap: true },
            { text: topArtist.artist, bold: true, nowrap: true },
            { text: `（${topArtist.plays} 次）` }
        );
    }
    if (topTrack) {
        if (line2.length > 0) line2.push({ text: '，' });
        line2.push(
            { text: '循环最多 ', nowrap: true },
            { text: `《${topTrack.title}》×${topTrack.plays}`, bold: true, nowrap: true }
        );
    }
    line2.push({ text: '。' });

    const top20 = tracks.slice(0, 20);
    const details: MonthDetailItem[] = top20.map((track) => ({
        color: musicCoverColors(track.hue).c1,
        title: track.title,
        subtitle: [track.artist, track.seconds > 0 ? `累计 ${formatMonthDurationShort(track.seconds)}` : '']
            .filter(Boolean)
            .join(' · '),
        value: `×${track.plays}`
    }));

    return {
        kind: 'music-month',
        category: 'music',
        month,
        ...meta,
        accent: MUSIC_ACCENT,
        ariaLabel: `${meta.label}音乐月度总结`,
        footTitle: `基于 ${meta.label}收听记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `Top 歌手收听时长占比：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: 'Top 歌手时长占比',
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}热播 Top ${top20.length} 曲目明细`,
        togglePrefix: '查看本月热播 ',
        toggleBold: `Top ${top20.length}`,
        toggleSuffix: ' 曲目明细',
        detailTitle: `${meta.label}热播曲目`,
        detailMeta: `共 ${totalPlays} 次播放 · ${totalDurationLabel}`,
        details,
        stats: {
            activeDays,
            totalPlays,
            uniqueTracks,
            uniqueArtists,
            totalSeconds,
            topArtist: topArtist?.artist ?? null,
            topTrack: topTrack?.title ?? null
        }
    };
}

export function musicMonthlySummaries(days: MusicDay[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(
        days.filter((day) => day.tracks.length > 0 || day.plays > 0),
        (day) => day.id.slice(0, 7)
    )
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeMusicMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}
