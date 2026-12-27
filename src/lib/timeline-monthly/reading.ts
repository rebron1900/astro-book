/**
 * 阅读月度统计卡片（reading-month，青黛 #0d9488 对齐阅读侧栏）。
 */
import {
    formatMonthDay,
    formatMonthDuration,
    formatMonthDurationShort,
    monthEndPublishTime
} from '../exercise-monthly';
import type { ReadingDay } from '../reading';
import { buildRatioFromItems, firstBadgeChar, groupByMonth, monthMeta, shortBookTitle } from './shared';
import type { MonthDetailItem, MonthGridCell, MonthTextSegment, TimelineMonthSummary } from './types';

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
            subtitle: [`${book.days.size} 天`, typeof book.progress === 'number' ? `${book.progress}%` : '']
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
            tooltip:
                highlightBookCount > 0
                    ? `本月在 ${highlightBookCount} 本书中留下 ${totalHighlights} 条划线`
                    : '本月无新增划线摘录',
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
            subtitle: [formatMonthDay(day.date), dayHighlights > 0 ? `${dayHighlights} 条划线` : '']
                .filter(Boolean)
                .join(' · '),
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
