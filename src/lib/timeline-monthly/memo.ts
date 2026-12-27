/**
 * 随记月度统计卡片（memo-month）。
 */
import type { Memo } from '../../api/types';
import { formatMonthDay, monthEndPublishTime } from '../exercise-monthly';
import { formatInt } from '../health';
import { cnClockLabel } from '../timeline';
import { cnDateKey } from '../utils/help';
import {
    buildPercentages,
    countHtmlImages,
    groupByMonth,
    monthMeta,
    stripHtmlCharCount,
    stripHtmlPlain
} from './shared';
import type { MonthDetailItem, MonthGridCell, MonthRatioSegment, MonthTextSegment, TimelineMonthSummary } from './types';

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
