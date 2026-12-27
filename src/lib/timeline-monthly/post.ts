/**
 * 文章月度统计卡片（post-month）。
 */
import { formatMonthDay, monthEndPublishTime } from '../exercise-monthly';
import { formatInt } from '../health';
import { cnDateKey, normalizeSlug } from '../utils/help';
import {
    buildRatioFromItems,
    countHtmlImages,
    formatCharsCompact,
    groupByMonth,
    monthMeta,
    stripHtmlCharCount
} from './shared';
import type { MonthDetailItem, MonthGridCell, MonthTextSegment, PostLike, TimelineMonthSummary } from './types';

const POST_ACCENT = '#2563eb';
const POST_RATIO_PALETTE = ['#2563eb', '#60a5fa', '#93c5fd', '#38bdf8'] as const;
const POST_CELL_PALETTE = ['#2563eb', '#3b82f6', '#60a5fa'] as const;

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
