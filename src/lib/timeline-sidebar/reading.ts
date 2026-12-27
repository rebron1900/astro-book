import type { TimelineEntry } from '../../api/stores/timeline-store';
import { clamp } from '../utils/format';
import { cnDateKey, cnDateParts } from '../utils/help';
import type {
    ReadingExtreme,
    ReadingMonthBar,
    ReadingRingStatus,
    ReadingShelfItem,
    ReadingSidebarModel,
    ReadingTopBook,
    SidebarBuildOptions
} from '../timeline-sidebar-types';
import { buildRecentMonthKeys, CN_OFFSET_MS, formatHoursShort } from './shared';

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function buildReadingSidebarModel(
    entries: TimelineEntry[],
    options: SidebarBuildOptions,
    now: Date
): ReadingSidebarModel {
    const readingEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'reading' }> => e.kind === 'reading');
    const dateOf = (entry: Extract<TimelineEntry, { kind: 'reading' }>): string =>
        entry.data.date || cnDateKey(entry.time);

    // 若未传入 options.reading.books，从 entries 兜底汇总每本书的累计时长、天数与进度
    const fallbackBookMap = new Map<
        string,
        { title: string; author?: string; seconds: number; days: Set<string>; progress?: number }
    >();
    const highlightsByTitle = new Map<string, number>();

    const curParts = cnDateParts(now.getTime());
    const curYear = curParts.year;
    const yearDaysSet = new Set<string>();
    const allDaysSet = new Set<string>();

    const monthKeys = buildRecentMonthKeys(now, 12);
    const monthBucket = new Map<string, { seconds: number; days: Set<string>; highlights: number }>(
        monthKeys.map((k) => [k, { seconds: 0, days: new Set<string>(), highlights: 0 }])
    );
    const allMonthBucket = new Map<string, { seconds: number; days: Set<string> }>();
    const weekdayBucket = Array.from({ length: 7 }, () => ({ seconds: 0, days: new Set<string>() }));

    let totalHighlights = 0;
    const allExcerpts: ReadingSidebarModel['excerpts'] = [];
    const seenExcerptText = new Set<string>();

    for (const entry of readingEntries) {
        const dateStr = dateOf(entry);
        const daySeconds =
            typeof entry.data.seconds === 'number' && entry.data.seconds > 0
                ? entry.data.seconds
                : entry.data.books.reduce((sum, b) => sum + (b.seconds ?? 0), 0);

        allDaysSet.add(dateStr);
        const yearNum = Number(dateStr.slice(0, 4));
        if (yearNum === curYear) yearDaysSet.add(dateStr);

        const monthKey = dateStr.slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(monthKey)) {
            const allM = allMonthBucket.get(monthKey) ?? { seconds: 0, days: new Set<string>() };
            allM.seconds += daySeconds;
            allM.days.add(dateStr);
            allMonthBucket.set(monthKey, allM);

            const recentM = monthBucket.get(monthKey);
            if (recentM) {
                recentM.seconds += daySeconds;
                recentM.days.add(dateStr);
            }
        }

        const middayMs = Date.parse(`${dateStr}T12:00:00+08:00`);
        if (Number.isFinite(middayMs)) {
            const dow = new Date(middayMs + CN_OFFSET_MS).getUTCDay();
            if (dow >= 0 && dow < 7) {
                weekdayBucket[dow].seconds += daySeconds;
                weekdayBucket[dow].days.add(dateStr);
            }
        }

        let dayHighlights = 0;
        for (const book of entry.data.books) {
            const hlList = book.highlights ?? [];
            dayHighlights += hlList.length;
            totalHighlights += hlList.length;
            highlightsByTitle.set(book.title, (highlightsByTitle.get(book.title) ?? 0) + hlList.length);

            const prevFb = fallbackBookMap.get(book.title) ?? {
                title: book.title,
                author: book.author,
                seconds: 0,
                days: new Set<string>(),
                progress: book.progress ?? book.progressEst
            };
            prevFb.seconds += book.seconds ?? 0;
            prevFb.days.add(dateStr);
            if (!prevFb.author && book.author) prevFb.author = book.author;
            if (prevFb.progress === undefined && (book.progress ?? book.progressEst) !== undefined) {
                prevFb.progress = book.progress ?? book.progressEst;
            }
            fallbackBookMap.set(book.title, prevFb);

            for (const h of hlList) {
                const raw = (h.content ?? '').replace(/\s+/g, ' ').trim();
                if (raw.length < 12 || seenExcerptText.has(raw)) continue;
                seenExcerptText.add(raw);
                allExcerpts.push({
                    content: raw,
                    bookTitle: book.title,
                    chapter: h.chapter || undefined,
                    date: h.date || entry.data.date
                });
            }
        }

        const recentM = monthBucket.get(monthKey);
        if (recentM) {
            recentM.highlights += dayHighlights;
        }
    }

    const booksSummary =
        options.reading?.books && options.reading.books.length > 0
            ? options.reading.books
            : [...fallbackBookMap.values()].map((b) => ({
                  title: b.title,
                  author: b.author,
                  seconds: b.seconds,
                  days: b.days.size,
                  progress: b.progress
              }));

    const secondsByTitle = new Map<string, number>(booksSummary.map((b) => [b.title, b.seconds]));
    const totalSeconds =
        options.reading?.totals?.seconds ?? readingEntries.reduce((sum, e) => sum + (e.data.seconds ?? 0), 0);
    const totalDays = options.reading?.totals?.days ?? allDaysSet.size;
    const totalBooks = options.reading?.totals?.books ?? booksSummary.length;
    const finishedBooks = booksSummary.filter((b) => (b.progress ?? 0) >= 100);
    const avgMinsPerDay =
        totalDays > 0 && totalSeconds > 0 ? Math.max(1, Math.round(totalSeconds / totalDays / 60)) : 0;

    // 公开 NeoDB 书目（仅 category === 'book'）
    const neoBookMarks = (options.neodbMarks ?? []).filter((m) => m.item && m.item.category === 'book');
    const neoRatedBooks = neoBookMarks.filter((m) => typeof m.rating_grade === 'number' && m.rating_grade > 0);
    const neoBooksCount = neoBookMarks.length;

    // 区块 1：阅读状态环（按当前自然年活跃阅读天数 / 100，当年无记录时用全期天数 / 100 兜底）
    const yearDays = yearDaysSet.size;
    const ringRatio = clamp((yearDays > 0 ? yearDays : totalDays) / 100, 0, 1);
    const ring: ReadingRingStatus = {
        year: curYear,
        yearDays,
        ratio: ringRatio,
        tip:
            yearDays > 0
                ? `${curYear} 年活跃 ${yearDays} 天（全期 ${totalDays} 天）`
                : `${curYear} 年暂无记录（全期 ${totalDays} 天）`
    };

    // 近期在读（最多 5 本，不足 3 本时用其他已读书目补齐）
    const seenShelf = new Set<string>();
    const shelf: ReadingShelfItem[] = [];
    const pushShelfBook = (
        book: Extract<TimelineEntry, { kind: 'reading' }>['data']['books'][number],
        pct: number
    ) => {
        const totalBookSecs = secondsByTitle.get(book.title) ?? book.seconds;
        const hoursLabel = formatHoursShort(totalBookSecs);
        const hlCount = highlightsByTitle.get(book.title) ?? 0;
        const tipParts = [
            book.title,
            book.author,
            `累计 ${hoursLabel}`,
            hlCount > 0 ? `${hlCount} 条划线` : ''
        ].filter(Boolean);
        shelf.push({
            title: book.title,
            author: book.author,
            progress: pct,
            hoursLabel,
            highlights: hlCount,
            tip: tipParts.join(' · ')
        });
    };

    for (const entry of readingEntries) {
        for (const book of entry.data.books) {
            if (seenShelf.has(book.title) || shelf.length >= 5) continue;
            const pct = Math.round(book.progress ?? book.progressEst ?? 0);
            if (pct < 100) {
                seenShelf.add(book.title);
                pushShelfBook(book, Math.max(1, pct));
            }
        }
    }
    if (shelf.length < 3) {
        for (const entry of readingEntries) {
            for (const book of entry.data.books) {
                if (seenShelf.has(book.title) || shelf.length >= 5) continue;
                seenShelf.add(book.title);
                pushShelfBook(book, Math.round(book.progress ?? book.progressEst ?? 100));
            }
        }
    }

    // 均匀抽样最多 60 条书摘进前端随机池（保留完整原文供过长时 Tippy 展示）
    const EXCERPT_POOL_LIMIT = 60;
    const excerpts: ReadingSidebarModel['excerpts'] =
        allExcerpts.length <= EXCERPT_POOL_LIMIT
            ? allExcerpts
            : Array.from(
                  { length: EXCERPT_POOL_LIMIT },
                  (_, i) => allExcerpts[Math.floor((i * allExcerpts.length) / EXCERPT_POOL_LIMIT)]
              );

    // 久读排行 Top 5
    const sortedBooks = [...booksSummary].sort(
        (a, b) => b.seconds - a.seconds || a.title.localeCompare(b.title, 'zh-Hans-CN')
    );
    const topSlice = sortedBooks.slice(0, 5);
    const maxSecs = topSlice[0]?.seconds || 1;
    const topBooks: ReadingTopBook[] = topSlice.map((book) => {
        const hoursLabel = formatHoursShort(book.seconds);
        const progLabel =
            typeof book.progress === 'number'
                ? book.progress >= 100
                    ? '已读完'
                    : `进度 ${Math.round(book.progress)}%`
                : '';
        return {
            title: book.title,
            hoursLabel,
            days: book.days,
            progress: book.progress,
            pct: Math.max(8, Math.round((book.seconds / maxSecs) * 100)),
            tip: [book.title, `${hoursLabel}（${book.days} 天）`, progLabel].filter(Boolean).join(' · ')
        };
    });

    // 区块 2：书房极值 2×2（缺数据时自动跳过）
    const extremes: ReadingExtreme[] = [];

    let bestMonth: { key: string; seconds: number; days: number } | null = null;
    for (const [key, b] of allMonthBucket.entries()) {
        if (b.seconds <= 0) continue;
        if (!bestMonth || b.seconds > bestMonth.seconds || (b.seconds === bestMonth.seconds && key > bestMonth.key)) {
            bestMonth = { key, seconds: b.seconds, days: b.days.size };
        }
    }
    if (bestMonth) {
        extremes.push({
            label: '单月最高',
            value: formatHoursShort(bestMonth.seconds),
            note: `${bestMonth.key.replace('-', '.')} · ${bestMonth.days} 天`
        });
    }

    const longestBook = sortedBooks[0];
    if (longestBook && longestBook.seconds > 0) {
        const hoursLabel = formatHoursShort(longestBook.seconds);
        extremes.push({
            label: '投入最久',
            value: hoursLabel,
            note: `《${longestBook.title}》`,
            tip: `《${longestBook.title}》· ${hoursLabel}（${longestBook.days} 天）`
        });
    }

    let bestWeekday: { dow: number; seconds: number; days: number } | null = null;
    for (let dow = 0; dow < 7; dow += 1) {
        const b = weekdayBucket[dow];
        if (b.seconds <= 0) continue;
        if (!bestWeekday || b.seconds > bestWeekday.seconds) {
            bestWeekday = { dow, seconds: b.seconds, days: b.days.size };
        }
    }
    if (bestWeekday) {
        extremes.push({
            label: '最爱周几',
            value: WEEKDAY_LABELS[bestWeekday.dow],
            note: `累计 ${formatHoursShort(bestWeekday.seconds)} · ${bestWeekday.days} 天`
        });
    }

    if (neoRatedBooks.length > 0) {
        const avgScore = neoRatedBooks.reduce((s, m) => s + (m.rating_grade ?? 0), 0) / neoRatedBooks.length;
        extremes.push({
            label: '个人均分',
            value: `${avgScore.toFixed(1)} 分`,
            note: `NeoDB ${neoRatedBooks.length} 本打分`
        });
    }

    // 区块 3：近 12 个月双指标柱（阅读时长 + 划线数）
    const maxMonthSecs = Math.max(...[...monthBucket.values()].map((b) => b.seconds), 1);
    const maxMonthHighlights = Math.max(...[...monthBucket.values()].map((b) => b.highlights), 1);
    const monthBars: ReadingMonthBar[] = monthKeys.map((key, idx) => {
        const b = monthBucket.get(key) ?? { seconds: 0, days: new Set<string>(), highlights: 0 };
        const monthNum = Number(key.slice(5));
        const hoursLabel = b.seconds > 0 ? formatHoursShort(b.seconds) : '0m';
        const days = b.days.size;
        return {
            key,
            label: idx % 3 === 0 || idx === 11 ? `${monthNum}月` : '',
            seconds: b.seconds,
            hoursLabel,
            days,
            highlights: b.highlights,
            hoursPct: b.seconds > 0 ? Math.max(8, Math.round((b.seconds / maxMonthSecs) * 100)) : 0,
            highlightsPct: b.highlights > 0 ? Math.max(8, Math.round((b.highlights / maxMonthHighlights) * 100)) : 0,
            tip: `${key.replace('-', '.')} · ${hoursLabel}（${days} 天）· ${b.highlights} 条划线`
        };
    });

    return {
        kind: 'reading',
        ring,
        extremes,
        monthBars,
        shelf,
        excerpts,
        topBooks,
        finishedTitles: finishedBooks.map((b) => b.title),
        stats: {
            books: totalBooks,
            finished: finishedBooks.length,
            hours: formatHoursShort(totalSeconds),
            days: totalDays,
            avgMinsPerDay,
            highlights: totalHighlights,
            neoBooks: neoBooksCount
        }
    };
}
