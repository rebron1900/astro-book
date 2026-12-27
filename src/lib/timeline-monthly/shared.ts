/**
 * 全分类月末统计卡片共享格式化、文本处理与分组占比工具（纯函数）。
 */
import { monthEndDate, monthEndPublishTime } from '../exercise-monthly';
import { formatInt } from '../health';
import { decodeHtmlEntities } from '../utils/format';
import type { MonthRatioSegment } from './types';

export const OTHER_RATIO_COLOR = '#cbd5e1';

export function monthMeta(month: string) {
    const [year, monthNumber] = month.split('-').map(Number);
    return {
        year,
        monthNumber,
        label: `${year} 年 ${monthNumber} 月`,
        publishDate: monthEndDate(month),
        publishedAt: monthEndPublishTime(month)
    };
}

export function stripHtmlPlain(html: string | null | undefined): string {
    if (!html) return '';
    return decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
}

export function stripHtmlCharCount(html: string | null | undefined): number {
    if (!html) return 0;
    return decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, '')
        .trim().length;
}

export function countHtmlImages(html: string | null | undefined): number {
    if (!html) return 0;
    return (String(html).match(/<img\b/gi) ?? []).length;
}

export function formatCharsCompact(chars: number): string {
    if (chars >= 10000) return `${(chars / 10000).toFixed(1)}w 字`;
    if (chars >= 1000) return `${(chars / 1000).toFixed(1)}k 字`;
    return `${chars} 字`;
}

export function formatHoursCompactFromMinutes(minutes: number): string {
    const m = Math.max(0, Math.round(minutes));
    if (m < 60) return `${m}m`;
    const hours = m / 60;
    return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)}h`;
}

export function formatHoursLongFromMinutes(minutes: number): string {
    const m = Math.max(0, Math.round(minutes));
    if (m < 60) return `${m} 分钟`;
    const hours = m / 60;
    return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)} 小时`;
}

export function formatStepsTotal(steps: number): string {
    if (steps >= 10000) return `${(steps / 10000).toFixed(1)} 万步`;
    return `${formatInt(steps)} 步`;
}

export function shortBookTitle(title: string): string {
    const cleaned = title
        .replace(/\s*[（(][^（()）]{1,24}[）)]\s*$/, '')
        .split(/[：:]/)[0]
        .trim();
    return cleaned || title.trim();
}

export function firstBadgeChar(text: string): string {
    const clean = text.replace(/^[《「『【([#\s]+/, '').trim();
    const first = Array.from(clean)[0] ?? '•';
    return /[a-z]/i.test(first) ? first.toUpperCase() : first;
}

export function normalizeWorkTitle(title: string): string {
    return title
        .toLowerCase()
        .replace(/[\s·•:：\-—_《》「」『』【】()（）]/g, '');
}

export function buildPercentages(weights: number[]): number[] {
    const total = weights.reduce((sum, item) => sum + item, 0);
    if (total <= 0) return weights.map(() => 0);
    return weights.map((weight) => Math.round((weight / total) * 100));
}

export function buildRatioFromItems(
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

export function groupByMonth<T>(items: T[], getMonth: (item: T) => string | null): Array<[string, T[]]> {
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
