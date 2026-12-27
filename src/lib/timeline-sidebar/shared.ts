import type { TimelineEntry } from '../../api/stores/timeline-store';
import { buildRelituDays, localDateKey } from '../relitu';
import { decodeHtmlEntities, pad2 } from '../utils/format';
import { cnDateParts } from '../utils/help';
import type { RelituCell } from '../timeline-sidebar-types';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const CN_OFFSET_MS = 8 * 60 * 60 * 1000;

export function formatYearSpan(entries: TimelineEntry[]): string {
    if (!entries.length) return '';
    let minYear = Infinity;
    let maxYear = -Infinity;
    for (const entry of entries) {
        const year = cnDateParts(entry.time).year;
        if (year < minYear) minYear = year;
        if (year > maxYear) maxYear = year;
    }
    if (!Number.isFinite(minYear)) return '';
    return minYear === maxYear ? `${minYear}` : `${minYear}–${maxYear}`;
}

export function stripHtmlLength(html: string | null | undefined): number {
    if (!html) return 0;
    return html
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, '')
        .trim().length;
}

export function avgOf(values: number[]): number | null {
    if (!values.length) return null;
    return values.reduce((sum, n) => sum + n, 0) / values.length;
}

export function formatSleepHours(secs: number): string {
    const totalMins = Math.round(secs / 60);
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return m > 0 ? `${h}h${pad2(m)}m` : `${h}h`;
}

export function formatHoursShort(seconds: number): string {
    if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
    const hours = seconds / 3600;
    return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)}h`;
}

export function buildRecentMonthKeys(now: Date, count = 12): string[] {
    const curParts = cnDateParts(now.getTime());
    const keys: string[] = [];
    for (let offset = count - 1; offset >= 0; offset -= 1) {
        const d = new Date(Date.UTC(curParts.year, curParts.month - 1 - offset, 1));
        keys.push(`${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`);
    }
    return keys;
}

export function buildRelituColumns(entries: TimelineEntry[], now: Date, unit: string): RelituCell[][] {
    const todayKey = localDateKey(now);
    const relituDays = buildRelituDays(entries as never, now);
    return Array.from({ length: 9 }, (_, col) =>
        relituDays.slice(col * 7, (col + 1) * 7).map((day) => {
            const count = day.items.length;
            const alpha = count > 0 ? 0.18 + Math.min(1, count / 4) * 0.62 : 0;
            return {
                date: day.date,
                count,
                isToday: day.date === todayKey,
                style: count > 0 ? `background-color: rgba(77, 208, 90, ${alpha});` : undefined,
                title: count > 0 ? `${day.date}，共 ${count} ${unit}` : day.date
            };
        })
    );
}

export function stripMemoHtml(html: string | null | undefined): string {
    if (!html) return '';
    return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}
