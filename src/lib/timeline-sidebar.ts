import type { TimelineEntry } from '../api/stores/timeline-store';
import { buildRelituDays, localDateKey } from './relitu';
import { formatClock, formatTotalDuration } from './music';
import { cnDateKey, cnDateParts, normalizeSlug } from './utils/help';
import type {
    FallbackSidebarModel,
    HealthExtreme,
    HealthFormStatus,
    HealthRatingShare,
    HealthSidebarModel,
    HealthStripDay,
    HealthVitalPoint,
    HealthVitalTab,
    MediaHourSlot,
    MediaPreferenceItem,
    MediaProfileSummary,
    MediaSidebarModel,
    MemoSidebarModel,
    MusicArtistBar,
    MusicHourBar,
    MusicPeriodBar,
    MusicRecentItem,
    MusicSidebarModel,
    MusicGenreBar,
    MusicTrackBar,
    PostSidebarModel,
    ReadingExtreme,
    ReadingMonthBar,
    ReadingRingStatus,
    ReadingShelfItem,
    ReadingSidebarModel,
    ReadingTopBook,
    RelituCell,
    SidebarBuildOptions,
    SparkBar,
    StravaMonthBar,
    StravaSidebarModel,
    TimelineSidebarModel
} from './timeline-sidebar-types';

export type {
    FallbackSidebarModel,
    HealthExtreme,
    HealthFormStatus,
    HealthRatingShare,
    HealthSidebarModel,
    HealthStripDay,
    HealthVitalPoint,
    HealthVitalTab,
    MediaHourSlot,
    MediaPreferenceItem,
    MediaProfileSummary,
    MediaSidebarModel,
    MemoSidebarModel,
    MusicArtistBar,
    MusicHourBar,
    MusicPeriodBar,
    MusicRecentItem,
    MusicSidebarModel,
    MusicGenreBar,
    MusicTrackBar,
    PostSidebarModel,
    ReadingExtreme,
    ReadingMonthBar,
    ReadingRingStatus,
    ReadingShelfItem,
    ReadingSidebarModel,
    ReadingTopBook,
    RelituCell,
    SidebarBuildOptions,
    SparkBar,
    StravaMonthBar,
    StravaSidebarModel,
    TimelineSidebarModel
};

const DAY_MS = 24 * 60 * 60 * 1000;

function formatYearSpan(entries: TimelineEntry[]): string {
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

function stripHtmlLength(html: string | null | undefined): number {
    if (!html) return 0;
    return html
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, '')
        .trim().length;
}

function avgOf(values: number[]): number | null {
    if (!values.length) return null;
    return values.reduce((sum, n) => sum + n, 0) / values.length;
}

function formatSleepHours(secs: number): string {
    const totalMins = Math.round(secs / 60);
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return m > 0 ? `${h}h${String(m).padStart(2, '0')}m` : `${h}h`;
}

function formatHoursShort(seconds: number): string {
    if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
    const hours = seconds / 3600;
    return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)}h`;
}

function buildRelituColumns(entries: TimelineEntry[], now: Date, unit: string): RelituCell[][] {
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

function stripMemoHtml(html: string | null | undefined): string {
    if (!html) return '';
    return html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function clampNum(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, v));
}

function buildVitalTab(params: {
    key: HealthVitalTab['key'];
    label: string;
    records: Array<{ fullDate: string; value: number }>;
    recent30Avg: number | null;
    allAvg: number | null;
    formatShort: (v: number) => string;
    formatDetail?: (v: number) => string;
    formatDelta?: (latest: number, ref: number) => { label: string; tone: 'good' | 'warn' | 'neutral' } | undefined;
    refValue?: number | null;
    refLabel?: string;
    width?: number;
    height?: number;
}): HealthVitalTab | undefined {
    const { records } = params;
    if (records.length < 2) return undefined;

    const width = params.width ?? 200;
    const height = params.height ?? 64;
    const padX = 6;
    const padTop = 8;
    const padBottom = 8;
    const innerW = width - padX * 2;
    const innerH = height - padTop - padBottom;

    const rawValues = records.map((r) => r.value);
    let min = Math.min(...rawValues);
    let max = Math.max(...rawValues);
    if (typeof params.refValue === 'number' && Number.isFinite(params.refValue)) {
        min = Math.min(min, params.refValue);
        max = Math.max(max, params.refValue);
    }
    const span = max - min || 1;
    const toY = (v: number) => Number((padTop + (1 - (v - min) / span) * innerH).toFixed(1));

    const fmtDetail = params.formatDetail ?? params.formatShort;
    const points: HealthVitalPoint[] = records.map((rec, index) => {
        const x = Number((padX + (index / (records.length - 1)) * innerW).toFixed(1));
        const y = toY(rec.value);
        return {
            date: rec.fullDate.slice(5).replace('-', '.'),
            fullDate: rec.fullDate,
            value: rec.value,
            formatted: fmtDetail(rec.value),
            x,
            y
        };
    });

    // 平滑三次贝塞尔曲线（防越界钳制）
    const tension = 0.2;
    const cmds: string[] = [`M${points[0].x} ${points[0].y}`];
    for (let i = 0; i < points.length - 1; i += 1) {
        const p0 = points[Math.max(0, i - 1)];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[Math.min(points.length - 1, i + 2)];
        const cp1x = Number((p1.x + (p2.x - p0.x) * tension).toFixed(1));
        const cp1y = Number(clampNum(p1.y + (p2.y - p0.y) * tension, padTop - 2, height - padBottom + 2).toFixed(1));
        const cp2x = Number((p2.x - (p3.x - p1.x) * tension).toFixed(1));
        const cp2y = Number(clampNum(p2.y - (p3.y - p1.y) * tension, padTop - 2, height - padBottom + 2).toFixed(1));
        cmds.push(`C${cp1x} ${cp1y} ${cp2x} ${cp2y} ${p2.x} ${p2.y}`);
    }
    const path = cmds.join(' ');
    const first = points[0];
    const last = points[points.length - 1];
    const areaPath = `${path} L${last.x} ${height} L${first.x} ${height} Z`;

    const latestRec = records[records.length - 1];
    const delta =
        params.formatDelta && params.recent30Avg !== null ? params.formatDelta(latestRec.value, params.recent30Avg) : undefined;

    return {
        key: params.key,
        label: params.label,
        latest: params.formatShort(latestRec.value),
        latestDate: latestRec.fullDate.slice(5).replace('-', '.'),
        deltaLabel: delta?.label,
        deltaTone: delta?.tone,
        recent30Label: params.recent30Avg !== null ? params.formatShort(params.recent30Avg) : '—',
        allAvgLabel: params.allAvg !== null ? params.formatShort(params.allAvg) : '—',
        refLabel: params.refLabel,
        path,
        areaPath,
        refY: typeof params.refValue === 'number' && Number.isFinite(params.refValue) ? toY(params.refValue) : undefined,
        points
    };
}

const SPORT_LABELS: Record<string, string> = {
    Run: '跑步',
    TrailRun: '越野跑',
    Walk: '步行',
    Hike: '徒步',
    Ride: '骑行',
    VirtualRide: '室内骑行',
    MountainBikeRide: '山地骑行',
    EBikeRide: '电助力骑行',
    StairStepper: '爬楼',
    RockClimbing: '攀岩',
    Swim: '游泳',
    WeightTraining: '力量',
    Workout: '训练',
    Yoga: '瑜伽',
    Elliptical: '椭圆机',
    Rowing: '划船',
    Badminton: '羽毛球',
    TableTennis: '乒乓球',
    Crossfit: '综合体能',
    HighIntensityIntervalTraining: 'HIIT'
};

const NEODB_GENRE_ZH: Record<string, string> = {
    drama: '剧情',
    action: '动作',
    comedy: '喜剧',
    adventure: '冒险',
    crime: '犯罪',
    fantasy: '奇幻',
    'sci-fi': '科幻',
    'science fiction': '科幻',
    thriller: '惊悚',
    animation: '动画',
    romance: '爱情',
    mystery: '悬疑',
    family: '家庭',
    horror: '恐怖',
    war: '战争',
    'ancient-costum': '古装',
    'martial-arts': '武侠',
    history: '历史',
    'period-drama': '年代',
    music: '音乐',
    disaster: '灾难',
    documentary: '纪录片',
    biography: '传记',
    western: '西部',
    musical: '歌舞'
};

function formatNeodbGenre(raw: string): string {
    const clean = raw.trim();
    const mapped = NEODB_GENRE_ZH[clean.toLowerCase()];
    return mapped ?? clean;
}

export function buildTimelineSidebarModel(kind: string, entries: TimelineEntry[], options: SidebarBuildOptions = {}): TimelineSidebarModel {
    const now = options.now ?? new Date();

    if (kind === 'post') {
        const posts = entries.filter((e): e is Extract<TimelineEntry, { kind: 'post' }> => e.kind === 'post');
        let totalChars = 0;
        let totalReadMins = 0;
        let longest: { post: Extract<TimelineEntry, { kind: 'post' }>; chars: number } | null = null;

        for (const post of posts) {
            const len = stripHtmlLength(post.data.html);
            totalChars += len;
            totalReadMins += Number(post.data.reading_time) || 0;
            if (!longest || len > longest.chars) longest = { post, chars: len };
        }

        const relituColumns = buildRelituColumns(posts, now, '篇');

        const publicTags = (options.tags ?? [])
            .filter((item) => item.visibility === 'public' && (item.count?.posts ?? 0) >= 2)
            .sort((a, b) => (b.count?.posts ?? 0) - (a.count?.posts ?? 0))
            .slice(0, 14);
        const tagCloud = publicTags.map((item) => {
            const count = item.count?.posts ?? 0;
            return {
                name: item.name,
                count,
                href: `/tag${normalizeSlug(item.slug)}`
            };
        });

        const recentPosts = posts.slice(0, 4).map((post) => {
            const p = cnDateParts(post.time);
            const mins = Number(post.data.reading_time) || 0;
            return {
                title: post.data.title ?? '无题',
                href: normalizeSlug(post.data.slug ?? ''),
                meta: mins > 0 ? `${p.year}.${String(p.month).padStart(2, '0')} · ${mins}m` : `${p.year}.${String(p.month).padStart(2, '0')}`
            };
        });

        // 往年今日：严格只取往年精确同月同日（不补足，没有则整栏不显示；超过 3 篇由前端随机展示 3 篇）
        const curParts = cnDateParts(now.getTime());
        const exactSameDay = posts
            .filter((post) => {
                const p = cnDateParts(post.time);
                return p.year < curParts.year && p.month === curParts.month && p.day === curParts.day;
            })
            .sort((a, b) => b.time - a.time);

        const onThisDay = exactSameDay.map((post) => {
            const p = cnDateParts(post.time);
            return {
                title: post.data.title ?? '无题',
                href: normalizeSlug(post.data.slug ?? ''),
                dateLabel: `${p.year}.${String(p.month).padStart(2, '0')}.${String(p.day).padStart(2, '0')}`,
                exact: true
            };
        });

        return {
            kind: 'post',
            totalPosts: posts.length,
            totalCharsWan: (totalChars / 10000).toFixed(1),
            avgChars: posts.length > 0 ? Math.round(totalChars / posts.length) : 0,
            totalReadHours: formatHoursShort(totalReadMins * 60),
            longestPost: longest
                ? {
                      title: longest.post.data.title ?? '无题',
                      href: normalizeSlug(longest.post.data.slug ?? ''),
                      chars: longest.chars >= 10000 ? `${(longest.chars / 10000).toFixed(1)} 万字` : `${longest.chars.toLocaleString('en-US')} 字`
                  }
                : undefined,
            yearSpan: formatYearSpan(posts),
            relituColumns,
            tagCloud,
            recentPosts,
            onThisDay
        };
    }

    if (kind === 'memo') {
        const memos = entries.filter((e): e is Extract<TimelineEntry, { kind: 'memo' }> => e.kind === 'memo');
        const randomCandidates: MemoSidebarModel['randomPool'] = [];
        const onThisDay: MemoSidebarModel['onThisDay'] = [];
        const yearCounts = new Map<number, number>();

        const curParts = cnDateParts(now.getTime());
        let totalChars = 0;

        for (const item of memos) {
            const html = item.data.content ?? '';
            const plain = stripMemoHtml(html);
            totalChars += plain.length;
            const p = cnDateParts(item.time);
            const dateLabel = `${p.year}.${String(p.month).padStart(2, '0')}.${String(p.day).padStart(2, '0')}`;
            yearCounts.set(p.year, (yearCounts.get(p.year) ?? 0) + 1);

            const resources = Array.isArray(item.data.resourceList) ? item.data.resourceList : [];
            const imageResources = resources.filter((r) => r && r.type === 'image' && (r.externalLink || r.filename));

            const isReply = /^\s*<p>\s*<span class="h-card"/.test(html);
            const isNeodb = /neodb\.social|#Neodb|[🌕🌗🌑]{3}/i.test(html);

            // 记忆虫洞候选池：纯原创、非 NeoDB 同步、字数适中的完整碎片
            if (!isReply && !isNeodb && plain.length >= 16 && plain.length <= 120) {
                randomCandidates.push({ text: plain, dateLabel });
            }

            // 往年今日：严格同月同日，过滤掉开头 @他人的零碎回复，只留原创碎片
            if (!isReply && plain && p.year < curParts.year && p.month === curParts.month && p.day === curParts.day) {
                onThisDay.push({
                    text: plain.length > 72 ? `${plain.slice(0, 72)}…` : plain,
                    dateLabel,
                    hasPhoto: imageResources.length > 0
                });
            }
        }

        // 年度足迹：按年份降序取最近最多 6 个有记录的年份，用横向细条展示条数分布
        const topYears = [...yearCounts.entries()].sort((a, b) => b[0] - a[0]).slice(0, 6);
        const maxYearCount = Math.max(1, ...topYears.map(([, count]) => count));
        const yearBars: MemoSidebarModel['yearBars'] = topYears.map(([year, count]) => ({
            year,
            count,
            pct: Math.max(6, Math.round((count / maxYearCount) * 100))
        }));

        // 跨年份均匀抽样最多 40 条，让每次穿越能偶遇不同年份的碎片，同时保持构建确定性
        const POOL_LIMIT = 40;
        const randomPool: MemoSidebarModel['randomPool'] =
            randomCandidates.length <= POOL_LIMIT
                ? randomCandidates
                : Array.from({ length: POOL_LIMIT }, (_, i) => randomCandidates[Math.floor((i * randomCandidates.length) / POOL_LIMIT)]);

        return {
            kind: 'memo',
            totalMemos: memos.length,
            yearSpan: formatYearSpan(memos),
            totalCharsWan: (totalChars / 10000).toFixed(1),
            yearBars,
            randomPool,
            onThisDay
        };
    }

    if (kind === 'reading') {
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

        const monthKeys: string[] = [];
        for (let offset = 11; offset >= 0; offset -= 1) {
            const d = new Date(Date.UTC(curParts.year, curParts.month - 1 - offset, 1));
            monthKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
        }
        const monthBucket = new Map<string, { seconds: number; days: Set<string>; highlights: number }>(
            monthKeys.map((k) => [k, { seconds: 0, days: new Set<string>(), highlights: 0 }])
        );
        const allMonthBucket = new Map<string, { seconds: number; days: Set<string> }>();
        const weekdayBucket = Array.from({ length: 7 }, () => ({ seconds: 0, days: new Set<string>() }));
        const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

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
                const dow = new Date(middayMs + 8 * 3600 * 1000).getUTCDay();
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
        const ringRatio = clampNum((yearDays > 0 ? yearDays : totalDays) / 100, 0, 1);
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
        const pushShelfBook = (book: Extract<TimelineEntry, { kind: 'reading' }>['data']['books'][number], pct: number) => {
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
                : Array.from({ length: EXCERPT_POOL_LIMIT }, (_, i) => allExcerpts[Math.floor((i * allExcerpts.length) / EXCERPT_POOL_LIMIT)]);

        // 久读排行 Top 5
        const sortedBooks = [...booksSummary].sort((a, b) => b.seconds - a.seconds || a.title.localeCompare(b.title, 'zh-Hans-CN'));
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

    if (kind === 'media') {
        const mediaEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'media' }> => e.kind === 'media');
        const CN_OFFSET_MS = 8 * 60 * 60 * 1000;

        interface AggregatedTitle {
            title: string;
            kind: 'series' | 'movie';
            meta?: string;
            entries: number;
            effectiveMins: number;
            lastTime: number;
        }

        const titleMap = new Map<string, AggregatedTitle>();
        const watchDays = new Set<string>();
        const dayPlayCounts = new Map<string, number>();
        const hourCounts = Array.from({ length: 24 }, () => 0);
        let totalEffectiveMins = 0;
        let completedEntries = 0;
        let weekdayPlays = 0;
        let weekendPlays = 0;

        for (const entry of mediaEntries) {
            const rawMins = typeof entry.data.minutes === 'number' && entry.data.minutes > 0 ? entry.data.minutes : 0;
            const pct = typeof entry.data.playedPercent === 'number' ? clampNum(Math.round(entry.data.playedPercent), 0, 100) : 0;
            const effMins = entry.data.played ? rawMins : Math.round((rawMins * pct) / 100);
            totalEffectiveMins += effMins;
            if (entry.data.played) completedEntries += 1;

            if (Number.isFinite(entry.time)) {
                const dayKey = cnDateKey(entry.time);
                watchDays.add(dayKey);
                dayPlayCounts.set(dayKey, (dayPlayCounts.get(dayKey) ?? 0) + 1);
                const cnDate = new Date(entry.time + CN_OFFSET_MS);
                const h = cnDate.getUTCHours();
                if (h >= 0 && h < 24) hourCounts[h] += 1;
                const dow = cnDate.getUTCDay();
                if (dow === 0 || dow === 6) weekendPlays += 1;
                else weekdayPlays += 1;
            }

            const itemKind: 'series' | 'movie' = entry.data.type === 'movie' ? 'movie' : 'series';
            const key = `${itemKind}:${entry.data.title}`;

            const prev = titleMap.get(key);
            if (!prev) {
                titleMap.set(key, {
                    title: entry.data.title,
                    kind: itemKind,
                    meta: entry.data.meta ?? undefined,
                    entries: 1,
                    effectiveMins: effMins,
                    lastTime: entry.time
                });
            } else {
                prev.entries += 1;
                prev.effectiveMins += effMins;
                if (entry.time >= prev.lastTime) {
                    prev.lastTime = entry.time;
                }
                if (!prev.meta && entry.data.meta) prev.meta = entry.data.meta;
            }
        }

        const allTitles = [...titleMap.values()].sort((a, b) => b.lastTime - a.lastTime);
        const seriesTitles = allTitles.filter((t) => t.kind === 'series');
        const seriesCount = seriesTitles.length;
        const movieCount = allTitles.filter((t) => t.kind === 'movie').length;
        const totalTitles = allTitles.length;
        const seriesPct = totalTitles > 0 ? Math.round((seriesCount / totalTitles) * 100) : 0;
        const completionRate = mediaEntries.length > 0 ? Math.round((completedEntries / mediaEntries.length) * 100) : 0;

        const sortedDays = [...watchDays].sort();
        const dateSpan =
            sortedDays.length >= 2
                ? `${sortedDays[0]} ～ ${sortedDays[sortedDays.length - 1]}`
                : (sortedDays[0] ?? '');

        // 24 小时放映时段频谱
        const maxHourCount = Math.max(...hourCounts, 1);
        let peakHour = 20;
        let peakVal = -1;
        hourCounts.forEach((c, h) => {
            if (c > peakVal) {
                peakVal = c;
                peakHour = h;
            }
        });
        const hours: MediaHourSlot[] = hourCounts.map((count, hour) => {
            const period: MediaHourSlot['period'] =
                hour >= 18 ? 'prime' : hour >= 6 ? 'day' : 'night';
            return {
                hour,
                label: `${String(hour).padStart(2, '0')}:00`,
                count,
                pct: count > 0 ? Math.max(10, Math.round((count / maxHourCount) * 100)) : 0,
                period,
                isPeak: peakVal > 0 && count === peakVal
            };
        });

        const peakEnd = (peakHour + 1) % 24;
        const peakLabel =
            peakVal > 0
                ? `高峰 ${String(peakHour).padStart(2, '0')}–${String(peakEnd).padStart(2, '0')}h`
                : '暂无记录';

        const totalHourPlays = hourCounts.reduce((s, n) => s + n, 0);
        const dayPlays = hourCounts.slice(6, 18).reduce((s, n) => s + n, 0);
        const primePlays = hourCounts.slice(18, 24).reduce((s, n) => s + n, 0);
        const nightPlays = hourCounts.slice(0, 6).reduce((s, n) => s + n, 0);
        const periodSummary: MediaSidebarModel['periodSummary'] = totalHourPlays
            ? [
                  { label: '日间', pct: Math.round((dayPlays / totalHourPlays) * 100), tone: 'day' as const },
                  { label: '夜场', pct: Math.round((primePlays / totalHourPlays) * 100), tone: 'prime' as const },
                  { label: '深夜', pct: Math.round((nightPlays / totalHourPlays) * 100), tone: 'night' as const }
              ].filter((p) => p.pct > 0)
            : [];

        const formatMinsLabel = (mins: number): string => {
            if (mins <= 0) return '0m';
            if (mins < 60) return `${mins}m`;
            const h = mins / 60;
            return `${h >= 100 ? Math.round(h) : h.toFixed(1)}h`;
        };

        // 看片喜好：优先使用 NeoDB 公开观影标记（全量历史），辅以 Emby 近期实看习惯
        const neodbAv = (options.neodbMarks ?? []).filter(
            (m) => m.item && (m.item.category === 'movie' || m.item.category === 'tv')
        );
        const neodbWithGenres = neodbAv.filter((m) => Array.isArray(m.item.genre) && m.item.genre.length > 0);

        let genrePrefs: MediaPreferenceItem[] = [];
        if (neodbWithGenres.length > 0) {
            const neoGenreMap = new Map<string, { count: number; movie: number; tv: number }>();
            for (const m of neodbWithGenres) {
                const seenInItem = new Set<string>();
                for (const rawG of m.item.genre as string[]) {
                    if (typeof rawG !== 'string' || !rawG.trim()) continue;
                    const label = formatNeodbGenre(rawG);
                    if (seenInItem.has(label)) continue;
                    seenInItem.add(label);
                    const prev = neoGenreMap.get(label) ?? { count: 0, movie: 0, tv: 0 };
                    prev.count += 1;
                    if (m.item.category === 'movie') prev.movie += 1;
                    else prev.tv += 1;
                    neoGenreMap.set(label, prev);
                }
            }
            const sortedNeoGenres = [...neoGenreMap.entries()]
                .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], 'zh-Hans-CN'))
                .slice(0, 10);
            const maxNeoGenre = sortedNeoGenres[0]?.[1].count || 1;
            genrePrefs = sortedNeoGenres.map(([label, info]) => {
                const share = Math.round((info.count / neodbWithGenres.length) * 100);
                return {
                    label,
                    valueLabel: `${info.count} 部`,
                    pct: Math.max(10, Math.round((info.count / maxNeoGenre) * 100)),
                    tip: `占 ${share}% · 电影 ${info.movie} 部 · 剧集 ${info.tv} 部`
                };
            });
        } else {
            // 兜底：从 Emby meta 提取近期题材
            const genreMap = new Map<string, { count: number; mins: number }>();
            let genreTaggedTitles = 0;
            for (const t of allTitles) {
                if (!t.meta) continue;
                const parts = t.meta.split('·').map((s) => s.trim()).filter(Boolean);
                for (const part of parts) {
                    if (/^\d{4}$/.test(part)) continue;
                    const prevG = genreMap.get(part) ?? { count: 0, mins: 0 };
                    prevG.count += 1;
                    prevG.mins += t.effectiveMins;
                    genreMap.set(part, prevG);
                    genreTaggedTitles += 1;
                }
            }
            const sortedGenres = [...genreMap.entries()]
                .sort((a, b) => b[1].count - a[1].count || b[1].mins - a[1].mins || a[0].localeCompare(b[0], 'zh-Hans-CN'))
                .slice(0, 10);
            const maxGenreCount = sortedGenres[0]?.[1].count || 1;
            genrePrefs = sortedGenres.map(([genre, info]) => {
                const share = genreTaggedTitles > 0 ? Math.round((info.count / genreTaggedTitles) * 100) : 0;
                const tipParts = [`占比 ${share}%`, info.mins > 0 ? `实看 ${formatMinsLabel(info.mins)}` : ''].filter(Boolean);
                return {
                    label: genre,
                    valueLabel: `${info.count} 部`,
                    pct: Math.max(10, Math.round((info.count / maxGenreCount) * 100)),
                    tip: tipParts.join(' · ')
                };
            });
        }

        const profilePrefs: MediaPreferenceItem[] = [];
        const yearPrefs: MediaPreferenceItem[] = [];
        const ratingCounts = Array.from({ length: 10 }, () => 0);
        let neoMovieCount = 0;
        let neoTvCount = 0;
        let neoMoviePct = 0;
        let peakYearLabel: { year: number; total: number; tip: string } | null = null;
        let neoSpanLabel = '';
        let ratingTiers: MediaProfileSummary['ratingTiers'];

        if (neodbAv.length > 0) {
            neoMovieCount = neodbAv.filter((m) => m.item.category === 'movie').length;
            neoTvCount = neodbAv.filter((m) => m.item.category === 'tv').length;
            const neoTotal = neodbAv.length;
            neoMoviePct = Math.round((neoMovieCount / neoTotal) * 100);
            const preferMovie = neoMovieCount >= neoTvCount;
            profilePrefs.push({
                label: preferMovie ? '偏爱电影' : '偏爱剧集',
                valueLabel: `${preferMovie ? neoMoviePct : 100 - neoMoviePct}%`,
                pct: Math.max(12, preferMovie ? neoMoviePct : 100 - neoMoviePct),
                tip: `NeoDB 累计 ${neoTotal} 部 · 电影 ${neoMovieCount} 部 · 剧集 ${neoTvCount} 部`
            });

            const neoRated = neodbAv.filter((m) => typeof m.rating_grade === 'number' && m.rating_grade > 0);
            if (neoRated.length > 0) {
                const ratedPct = Math.round((neoRated.length / neoTotal) * 100);
                const avgPersonal = neoRated.reduce((s, m) => s + (m.rating_grade ?? 0), 0) / neoRated.length;
                let highCount = 0;
                let midCount = 0;
                let lowCount = 0;
                for (const m of neoRated) {
                    const g = clampNum(Math.round(m.rating_grade ?? 0), 1, 10);
                    ratingCounts[g - 1] += 1;
                    if (g >= 8) highCount += 1;
                    else if (g >= 5) midCount += 1;
                    else lowCount += 1;
                }
                const highPct = Math.round((highCount / neoRated.length) * 100);
                const lowPct = Math.round((lowCount / neoRated.length) * 100);
                const midPct = Math.max(0, 100 - highPct - lowPct);
                ratingTiers = {
                    highPct,
                    midPct,
                    lowPct,
                    tip: `8–10 分 ${highCount} 部 · 5–7 分 ${midCount} 部 · 1–4 分 ${lowCount} 部`
                };
                profilePrefs.push({
                    label: '个人打分',
                    valueLabel: `均分 ${avgPersonal.toFixed(1)}`,
                    pct: clampNum(Math.round((avgPersonal / 10) * 100), 12, 100),
                    tip: `已打分 ${neoRated.length} 部（${ratedPct}%）· 8 分以上高分 ${highCount} 部`
                });
            }

            const neoCommented = neodbAv.filter((m) => typeof m.comment_text === 'string' && m.comment_text.trim().length > 0).length;
            const commentPct = Math.round((neoCommented / neoTotal) * 100);
            profilePrefs.push({
                label: '短评记录',
                valueLabel: `${commentPct}%`,
                pct: Math.max(10, commentPct),
                tip: `写过短评 ${neoCommented} / ${neoTotal} 部`
            });

            // 年度足迹（近 6 个有记录的年份）
            const yearBucket = new Map<number, { total: number; movie: number; tv: number; ratedSum: number; ratedCnt: number }>();
            for (const m of neodbAv) {
                const ms = m.created_time ? Date.parse(m.created_time) : NaN;
                if (!Number.isFinite(ms)) continue;
                const y = new Date(ms + CN_OFFSET_MS).getUTCFullYear();
                const b = yearBucket.get(y) ?? { total: 0, movie: 0, tv: 0, ratedSum: 0, ratedCnt: 0 };
                b.total += 1;
                if (m.item.category === 'movie') b.movie += 1;
                else b.tv += 1;
                if (typeof m.rating_grade === 'number' && m.rating_grade > 0) {
                    b.ratedSum += m.rating_grade;
                    b.ratedCnt += 1;
                }
                yearBucket.set(y, b);
            }
            const allYearKeys = [...yearBucket.keys()].sort((a, b) => a - b);
            if (allYearKeys.length >= 2) {
                neoSpanLabel = `${allYearKeys[0]}–${allYearKeys[allYearKeys.length - 1]}`;
            } else if (allYearKeys.length === 1) {
                neoSpanLabel = `${allYearKeys[0]}`;
            }
            const topYearEntry = [...yearBucket.entries()].sort((a, b) => b[1].total - a[1].total || b[0] - a[0])[0];
            if (topYearEntry) {
                peakYearLabel = {
                    year: topYearEntry[0],
                    total: topYearEntry[1].total,
                    tip: `${topYearEntry[0]} 年看过 ${topYearEntry[1].total} 部（电影 ${topYearEntry[1].movie} · 剧集 ${topYearEntry[1].tv}）`
                };
            }
            const recentYears = [...yearBucket.entries()].sort((a, b) => b[0] - a[0]).slice(0, 6);
            const maxYearTotal = Math.max(...recentYears.map(([, b]) => b.total), 1);
            for (const [year, b] of recentYears) {
                const avgStr = b.ratedCnt > 0 ? ` · 均分 ${(b.ratedSum / b.ratedCnt).toFixed(1)}` : '';
                yearPrefs.push({
                    label: `${year} 年`,
                    valueLabel: `${b.total} 部`,
                    pct: Math.max(10, Math.round((b.total / maxYearTotal) * 100)),
                    tip: `电影 ${b.movie} 部 · 剧集 ${b.tv} 部${avgStr}`
                });
            }
        }

        // 补充近期 Emby 实看习惯（工作日/周末、追剧深度）
        const datedPlays = weekdayPlays + weekendPlays;
        if (datedPlays > 0) {
            const weekdayPct = Math.round((weekdayPlays / datedPlays) * 100);
            const weekendPct = 100 - weekdayPct;
            const preferWeekday = weekdayPct >= weekendPct;
            profilePrefs.push({
                label: preferWeekday ? '工作日观影' : '周末观影',
                valueLabel: `${preferWeekday ? weekdayPct : weekendPct}%`,
                pct: Math.max(10, preferWeekday ? weekdayPct : weekendPct),
                tip: `近 90 天：工作日 ${weekdayPlays} 次 · 周末 ${weekendPlays} 次`
            });
        }

        if (seriesCount > 0) {
            const totalSeriesEntries = seriesTitles.reduce((s, t) => s + t.entries, 0);
            const avgEps = totalSeriesEntries / seriesCount;
            const longestSeries = [...seriesTitles].sort((a, b) => b.entries - a.entries || b.effectiveMins - a.effectiveMins)[0];
            profilePrefs.push({
                label: '追剧深度',
                valueLabel: `${avgEps >= 10 ? Math.round(avgEps) : avgEps.toFixed(1)} 集/部`,
                pct: clampNum(Math.round((avgEps / 24) * 100), 12, 100),
                tip: longestSeries
                    ? `近 90 天共 ${seriesCount} 部剧集 · 最长连追《${longestSeries.title}》${longestSeries.entries} 集`
                    : `近 90 天共 ${seriesCount} 部剧集`
            });
        }

        const maxRatingBin = Math.max(...ratingCounts, 0);
        const totalRatedBins = ratingCounts.reduce((s, n) => s + n, 0);
        let peakScore = 8;
        ratingCounts.forEach((cnt, idx) => {
            if (cnt === maxRatingBin && maxRatingBin > 0) peakScore = idx + 1;
        });
        const ratingBins: MediaProfileSummary['ratingBins'] = totalRatedBins > 0
            ? ratingCounts.map((count, idx) => {
                  const score = idx + 1;
                  const share = Math.round((count / totalRatedBins) * 100);
                  return {
                      score,
                      count,
                      pct: count > 0 ? Math.max(10, Math.round((count / maxRatingBin) * 100)) : 0,
                      isPeak: maxRatingBin > 0 && count === maxRatingBin,
                      tip: `${score} 分 · ${count} 部（${share}%）`
                  };
              })
            : [];

        const profileStats: MediaPreferenceItem[] = [];
        if (neodbAv.length > 0) {
            profileStats.push({
                label: '历史标记',
                valueLabel: `${neodbAv.length} 部`,
                pct: 100,
                tip: neoSpanLabel ? `NeoDB 公开记录（${neoSpanLabel}）` : 'NeoDB 公开影视记录'
            });
        }
        profileStats.push(...profilePrefs.filter((i) => i.label !== '偏爱电影' && i.label !== '偏爱剧集'));
        if (peakYearLabel) {
            profileStats.push({
                label: '最高产年',
                valueLabel: `${peakYearLabel.year}`,
                pct: 100,
                tip: peakYearLabel.tip
            });
        }

        const mediaProfile: MediaProfileSummary = {
            stats: profileStats,
            moviePct: neoMoviePct,
            movieCount: neoMovieCount,
            tvCount: neoTvCount,
            ratingBins,
            ratingPeakLabel: totalRatedBins > 0 ? `最常给 ${peakScore} 分 (${maxRatingBin} 部)` : '',
            ratingTiers
        };

        return {
            kind: 'media',
            stats: {
                hours: formatHoursShort(totalEffectiveMins * 60),
                days: watchDays.size,
                titles: totalTitles,
                seriesCount,
                movieCount,
                seriesPct,
                totalEntries: mediaEntries.length,
                completedEntries,
                completionRate,
                dateSpan
            },
            hours,
            peakLabel,
            periodSummary,
            genrePrefs,
            profilePrefs,
            mediaProfile,
            yearPrefs
        };
    }

    if (kind === 'strava') {
        const acts = entries.filter((e): e is Extract<TimelineEntry, { kind: 'strava' }> => e.kind === 'strava');
        const totalKmRaw = acts.reduce((sum, e) => sum + (Number(e.data.distance) || 0), 0) / 1000;
        const totalSecs = acts.reduce((sum, e) => sum + (Number(e.data.moving_time) || 0), 0);
        const totalElevM = Math.round(acts.reduce((sum, e) => sum + (Number(e.data.elevation_gain) || 0), 0));

        const curParts = cnDateParts(now.getTime());
        const monthKeys: string[] = [];
        for (let offset = 11; offset >= 0; offset -= 1) {
            const d = new Date(Date.UTC(curParts.year, curParts.month - 1 - offset, 1));
            monthKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
        }
        const kmByMonth = new Map<string, number>(monthKeys.map((k) => [k, 0]));
        const countByMonth = new Map<string, number>(monthKeys.map((k) => [k, 0]));
        const allMonthKm = new Map<string, number>();

        let maxDist: Extract<TimelineEntry, { kind: 'strava' }> | null = null;
        let maxTime: Extract<TimelineEntry, { kind: 'strava' }> | null = null;
        let maxElev: Extract<TimelineEntry, { kind: 'strava' }> | null = null;

        for (const item of acts) {
            const p = cnDateParts(item.time);
            const key = `${p.year}-${String(p.month).padStart(2, '0')}`;
            const km = (Number(item.data.distance) || 0) / 1000;
            if (kmByMonth.has(key)) {
                kmByMonth.set(key, (kmByMonth.get(key) ?? 0) + km);
                countByMonth.set(key, (countByMonth.get(key) ?? 0) + 1);
            }
            allMonthKm.set(key, (allMonthKm.get(key) ?? 0) + km);

            if (!maxDist || (Number(item.data.distance) || 0) > (Number(maxDist.data.distance) || 0)) maxDist = item;
            if (!maxTime || (Number(item.data.moving_time) || 0) > (Number(maxTime.data.moving_time) || 0)) maxTime = item;
            if (!maxElev || (Number(item.data.elevation_gain) || 0) > (Number(maxElev.data.elevation_gain) || 0)) maxElev = item;
        }

        const maxKm = Math.max(...kmByMonth.values(), 1);
        const maxCount = Math.max(...countByMonth.values(), 1);
        const monthBars: StravaMonthBar[] = monthKeys.map((key, idx) => {
            const km = kmByMonth.get(key) ?? 0;
            const count = countByMonth.get(key) ?? 0;
            const monthNum = Number(key.slice(5));
            return {
                label: idx % 3 === 0 || idx === 11 ? `${monthNum}月` : '',
                km: Number(km.toFixed(1)),
                kmPct: km > 0 ? Math.max(8, Math.round((km / maxKm) * 100)) : 0,
                count,
                countPct: count > 0 ? Math.max(8, Math.round((count / maxCount) * 100)) : 0,
                title: `${key} · ${km.toFixed(1)} km · ${count} 次`
            };
        });

        let bestMonth: { key: string; km: number } | null = null;
        for (const [key, km] of allMonthKm.entries()) {
            if (!bestMonth || km > bestMonth.km) bestMonth = { key, km };
        }

        const records: StravaSidebarModel['records'] = [];
        if (maxDist && (Number(maxDist.data.distance) || 0) > 0) {
            records.push({
                label: '单次最远',
                value: `${((Number(maxDist.data.distance) || 0) / 1000).toFixed(1)} km`,
                note: cnDateKey(maxDist.time)
            });
        }
        if (maxTime && (Number(maxTime.data.moving_time) || 0) > 0) {
            records.push({
                label: '单次最长',
                value: formatHoursShort(Number(maxTime.data.moving_time) || 0),
                note: cnDateKey(maxTime.time)
            });
        }
        if (maxElev && (Number(maxElev.data.elevation_gain) || 0) > 0) {
            records.push({
                label: '最大爬升',
                value: `${Math.round(Number(maxElev.data.elevation_gain) || 0)} m`,
                note: cnDateKey(maxElev.time)
            });
        }
        if (bestMonth && bestMonth.km > 0) {
            records.push({
                label: '最高月里程',
                value: `${bestMonth.km.toFixed(1)} km`,
                note: bestMonth.key
            });
        }

        const byType = new Map<string, number>();
        for (const item of acts) {
            const label = SPORT_LABELS[item.data.type] ?? item.data.type ?? '其他';
            byType.set(label, (byType.get(label) ?? 0) + 1);
        }
        const sortedSports = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
        const maxSportCount = sortedSports[0]?.[1] ?? 1;
        const sports = sortedSports.map(([label, count]) => ({
            label,
            count,
            pct: Math.max(6, Math.round((count / maxSportCount) * 100))
        }));

        const recentActs = acts.slice(0, 4).map((item) => {
            const km = (Number(item.data.distance) || 0) / 1000;
            const dur = formatHoursShort(Number(item.data.moving_time) || 0);
            return {
                name: item.data.name || SPORT_LABELS[item.data.type] || '运动',
                meta: km >= 0.1 ? `${km.toFixed(1)} km · ${dur}` : dur,
                date: cnDateKey(item.time).slice(5)
            };
        });

        return {
            kind: 'strava',
            totalKm: totalKmRaw >= 100 ? Math.round(totalKmRaw).toLocaleString('en-US') : totalKmRaw.toFixed(1),
            totalCount: acts.length,
            totalHours: formatHoursShort(totalSecs),
            totalElevM,
            yearSpan: formatYearSpan(acts),
            monthBars,
            records,
            sports,
            recentActs
        };
    }

    if (kind === 'health') {
        const healthEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'health' }> => e.kind === 'health');
        const byDate = new Map<string, Extract<TimelineEntry, { kind: 'health' }>>();
        for (const e of healthEntries) byDate.set(e.data.id, e);

        const cutoff30 = now.getTime() - 30 * DAY_MS;
        const recent30 = healthEntries.filter((e) => e.time >= cutoff30);
        const sample30 = recent30.length >= 5 ? recent30 : healthEntries.slice(0, 30);

        let latestRating: HealthSidebarModel['latestRating'];
        const recentScores: number[] = [];
        const ratingMap = new Map<number, { label: string; count: number }>();
        let ratedTotal = 0;

        if (options.healthRatings) {
            healthEntries.forEach((entry, index) => {
                const r = options.healthRatings?.[entry.data.id];
                if (!r) return;
                ratedTotal += 1;
                if (index < 14) {
                    if (!latestRating) {
                        latestRating = {
                            title: r.title,
                            score: r.score,
                            level: r.level,
                            date: entry.data.id.slice(5).replace('-', '.'),
                            note: r.note
                        };
                    }
                    recentScores.push(r.score);
                }
                const bucket = ratingMap.get(r.level);
                if (bucket) bucket.count += 1;
                else ratingMap.set(r.level, { label: r.title, count: 1 });
            });
        }
        const avg14Score = recentScores.length ? Math.round(recentScores.reduce((s, n) => s + n, 0) / recentScores.length) : undefined;

        const ratingShares: HealthRatingShare[] = [...ratingMap.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([level, b]) => ({
                level,
                label: b.label,
                count: b.count,
                pct: ratedTotal > 0 ? Number(((b.count / ratedTotal) * 100).toFixed(1)) : 0
            }));

        // 近 28 天（4×7）状态色块矩阵：以最新一条记录的日期为终点
        const strip28: HealthStripDay[] = [];
        const anchorMs = healthEntries[0]?.time ?? now.getTime();
        for (let offset = 27; offset >= 0; offset -= 1) {
            const dateStr = cnDateKey(anchorMs - offset * DAY_MS);
            const entry = byDate.get(dateStr);
            const rating = options.healthRatings?.[dateStr];
            const parts: string[] = [dateStr];
            if (rating) parts.push(`${rating.title} ${rating.score}分`);
            if (entry?.data.sleepSecs) parts.push(`睡 ${formatSleepHours(entry.data.sleepSecs)}`);
            if (entry?.data.restingHR) parts.push(`${Math.round(entry.data.restingHR)} bpm`);
            if (entry?.data.steps) parts.push(`${Math.round(entry.data.steps).toLocaleString('en-US')} 步`);
            if (parts.length === 1) parts.push('无记录');
            // 有评分时按 25%–100% 线性映射柱高，让状态起伏一眼可见；无记录置 0 走底桩样式
            const score = rating?.score;
            const barPct =
                typeof score === 'number' && Number.isFinite(score)
                    ? Math.round(25 + 0.75 * Math.max(0, Math.min(100, score)))
                    : 0;
            strip28.push({
                date: dateStr,
                shortDate: dateStr.slice(5).replace('-', '.'),
                level: rating?.level ?? 0,
                score,
                barPct,
                title: parts.join(' · ')
            });
        }

        // 4 个体征示波器 Tab（睡眠 / 静息心率 / HRV / 步数）
        const collect14 = (pick: (d: Extract<TimelineEntry, { kind: 'health' }>['data']) => number | null) =>
            healthEntries
                .map((e) => ({ fullDate: e.data.id, value: pick(e.data) }))
                .filter((r): r is { fullDate: string; value: number } => typeof r.value === 'number' && r.value > 0)
                .slice(0, 14)
                .reverse();

        const rSleep = avgOf(sample30.map((e) => e.data.sleepSecs).filter((v): v is number => typeof v === 'number' && v > 0));
        const aSleep = avgOf(healthEntries.map((e) => e.data.sleepSecs).filter((v): v is number => typeof v === 'number' && v > 0));
        const rRhr = avgOf(sample30.map((e) => e.data.restingHR).filter((v): v is number => typeof v === 'number' && v > 0));
        const aRhr = avgOf(healthEntries.map((e) => e.data.restingHR).filter((v): v is number => typeof v === 'number' && v > 0));
        const rHrv = avgOf(sample30.map((e) => e.data.hrv).filter((v): v is number => typeof v === 'number' && v > 0));
        const aHrv = avgOf(healthEntries.map((e) => e.data.hrv).filter((v): v is number => typeof v === 'number' && v > 0));
        const rSteps = avgOf(sample30.map((e) => e.data.steps).filter((v): v is number => typeof v === 'number' && v > 0));
        const aSteps = avgOf(healthEntries.map((e) => e.data.steps).filter((v): v is number => typeof v === 'number' && v > 0));

        const vitalTabs: HealthVitalTab[] = [];

        const sleepTab = buildVitalTab({
            key: 'sleep',
            label: '睡眠',
            records: collect14((d) => d.sleepSecs),
            recent30Avg: rSleep,
            allAvg: aSleep,
            formatShort: formatSleepHours,
            refValue: rSleep,
            refLabel: '30天均值',
            formatDelta: (latest, ref) => {
                const diffMins = Math.round((latest - ref) / 60);
                if (Math.abs(diffMins) < 10) return { label: '持平', tone: 'neutral' };
                const sign = diffMins > 0 ? '+' : '-';
                const abs = Math.abs(diffMins);
                const h = Math.floor(abs / 60);
                const m = abs % 60;
                const txt = h > 0 ? (m > 0 ? `${sign}${h}h${m}m` : `${sign}${h}h`) : `${sign}${m}m`;
                const tone = latest >= 7 * 3600 && latest <= 9.5 * 3600 ? 'good' : latest < 6.5 * 3600 ? 'warn' : 'neutral';
                return { label: txt, tone };
            }
        });
        if (sleepTab) vitalTabs.push(sleepTab);

        const rhrTab = buildVitalTab({
            key: 'rhr',
            label: '心率',
            records: collect14((d) => d.restingHR),
            recent30Avg: rRhr,
            allAvg: aRhr,
            formatShort: (v) => `${Math.round(v)} bpm`,
            refValue: rRhr,
            refLabel: '30天均值',
            formatDelta: (latest, ref) => {
                const diff = Math.round(latest - ref);
                if (diff === 0) return { label: '持平', tone: 'neutral' };
                return {
                    label: `${diff > 0 ? '+' : ''}${diff} bpm`,
                    tone: diff <= -2 ? 'good' : diff >= 4 ? 'warn' : 'neutral'
                };
            }
        });
        if (rhrTab) vitalTabs.push(rhrTab);

        const hrvTab = buildVitalTab({
            key: 'hrv',
            label: 'HRV',
            records: collect14((d) => d.hrv),
            recent30Avg: rHrv,
            allAvg: aHrv,
            formatShort: (v) => `${Math.round(v)} ms`,
            refValue: rHrv,
            refLabel: '30天均值',
            formatDelta: (latest, ref) => {
                const diff = Math.round(latest - ref);
                if (diff === 0) return { label: '持平', tone: 'neutral' };
                return {
                    label: `${diff > 0 ? '+' : ''}${diff} ms`,
                    tone: diff >= 3 ? 'good' : diff <= -4 ? 'warn' : 'neutral'
                };
            }
        });
        if (hrvTab) vitalTabs.push(hrvTab);

        const stepsTab = buildVitalTab({
            key: 'steps',
            label: '步数',
            records: collect14((d) => d.steps),
            recent30Avg: rSteps,
            allAvg: aSteps,
            formatShort: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`),
            formatDetail: (v) => `${Math.round(v).toLocaleString('en-US')} 步`,
            refValue: 8000,
            refLabel: '8k 目标线',
            formatDelta: (latest, ref) => {
                const diff = Math.round(latest - ref);
                if (Math.abs(diff) < 300) return { label: '持平', tone: 'neutral' };
                const k = (Math.abs(diff) / 1000).toFixed(1);
                return {
                    label: `${diff > 0 ? '+' : '-'}${k}k`,
                    tone: latest >= 8000 ? 'good' : latest < 4000 ? 'warn' : 'neutral'
                };
            }
        });
        if (stepsTab) vitalTabs.push(stepsTab);

        // 体能与恢复平衡仪（CTL / ATL / TSB）
        let form: HealthFormStatus | undefined;
        const latestFormEntry = healthEntries.find(
            (e) =>
                typeof e.data.ctl === 'number' &&
                typeof e.data.atl === 'number' &&
                (e.data.ctl > 0 || e.data.atl > 0)
        );
        if (latestFormEntry && latestFormEntry.data.ctl !== null && latestFormEntry.data.atl !== null) {
            const ctl = Number(latestFormEntry.data.ctl.toFixed(1));
            const atl = Number(latestFormEntry.data.atl.toFixed(1));
            const tsb = Number((ctl - atl).toFixed(1));
            const tsbLabel = `${tsb > 0 ? '+' : ''}${tsb.toFixed(1)}`;
            const [status, tone]: [string, HealthFormStatus['tone']] =
                tsb > 5
                    ? ['恢复充沛', 'fresh']
                    : tsb >= -10
                      ? ['状态平衡', 'optimal']
                      : tsb >= -25
                        ? ['训练累积', 'load']
                        : ['疲劳偏高', 'fatigue'];
            const scaleMin = -35;
            const scaleMax = 25;
            const span = scaleMax - scaleMin;
            form = {
                ctl,
                atl,
                tsb,
                tsbLabel,
                status,
                tone,
                markerPct: Number((clampNum((tsb - scaleMin) / span, 0, 1) * 100).toFixed(1)),
                zeroPct: Number((((0 - scaleMin) / span) * 100).toFixed(1)),
                date: latestFormEntry.data.id.slice(5).replace('-', '.')
            };
        }

        // 身体极值（2×2）
        let bestSleep: Extract<TimelineEntry, { kind: 'health' }> | null = null;
        let lowestRhr: Extract<TimelineEntry, { kind: 'health' }> | null = null;
        let bestHrv: Extract<TimelineEntry, { kind: 'health' }> | null = null;
        let maxSteps: Extract<TimelineEntry, { kind: 'health' }> | null = null;

        for (const item of healthEntries) {
            const d = item.data;
            if (typeof d.sleepSecs === 'number' && d.sleepSecs > 0 && (!bestSleep || d.sleepSecs > (bestSleep.data.sleepSecs ?? 0))) {
                bestSleep = item;
            }
            if (typeof d.restingHR === 'number' && d.restingHR > 0 && (!lowestRhr || d.restingHR < (lowestRhr.data.restingHR ?? Infinity))) {
                lowestRhr = item;
            }
            if (typeof d.hrv === 'number' && d.hrv > 0 && (!bestHrv || d.hrv > (bestHrv.data.hrv ?? 0))) {
                bestHrv = item;
            }
            if (typeof d.steps === 'number' && d.steps > 0 && (!maxSteps || d.steps > (maxSteps.data.steps ?? 0))) {
                maxSteps = item;
            }
        }

        const extremes: HealthExtreme[] = [];
        if (bestSleep?.data.sleepSecs) {
            extremes.push({ label: '最长一觉', value: formatSleepHours(bestSleep.data.sleepSecs), date: bestSleep.data.id });
        }
        if (lowestRhr?.data.restingHR) {
            extremes.push({ label: '最低静息', value: `${Math.round(lowestRhr.data.restingHR)} bpm`, date: lowestRhr.data.id });
        }
        if (bestHrv?.data.hrv) {
            extremes.push({ label: '最高 HRV', value: `${Math.round(bestHrv.data.hrv)} ms`, date: bestHrv.data.id });
        }
        if (maxSteps?.data.steps) {
            extremes.push({ label: '暴走纪录', value: `${Math.round(maxSteps.data.steps).toLocaleString('en-US')} 步`, date: maxSteps.data.id });
        }

        return {
            kind: 'health',
            totalDays: healthEntries.length,
            latestRating,
            avg14Score,
            strip28,
            ratingShares,
            vitalTabs,
            form,
            extremes
        };
    }

    if (kind === 'music') {
        const musicEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'music' }> => e.kind === 'music');
        interface MusicTrackAgg {
            title: string;
            artist: string;
            album: string;
            plays: number;
            duration: number;
            lastPlayedAt: number;
            time: string;
            src: string;
        }
        const trackMap = new Map<string, MusicTrackAgg>();
        const artistPlays = new Map<string, number>();
        const splitArtists = (artist: string): string[] => {
            const names = String(artist || '')
                .split(/\s*\/\s*/)
                .map((name) => name.trim())
                .filter(Boolean);
            return names.length ? names : ['未知艺人'];
        };
        const genreCounts = new Map<string, number>();
        let genreListens = 0;
        const albumSet = new Set<string>();
        const periods: MusicPeriodBar[] = [
            { label: '凌晨', range: '00–06', count: 0, pct: 0, sharePct: 0 },
            { label: '上午', range: '06–12', count: 0, pct: 0, sharePct: 0 },
            { label: '下午', range: '12–18', count: 0, pct: 0, sharePct: 0 },
            { label: '晚间', range: '18–24', count: 0, pct: 0, sharePct: 0 }
        ];
        const hourCounts = new Array<number>(24).fill(0);
        let listens = 0;
        let totalSecs = 0;
        const recentAll: Array<{ title: string; artist: string; meta: string; lastPlayedAt: number }> = [];

        for (const entry of musicEntries) {
            const day = entry.data;
            for (const track of day.tracks ?? []) {
                const plays = Math.max(1, Number(track.plays) || 1);
                const duration = track.duration > 0 ? track.duration : 210;
                const key = `${track.title}\u0000${track.artist}`;
                listens += plays;
                totalSecs += duration * plays;
                const prev = trackMap.get(key);
                if (prev) {
                    prev.plays += plays;
                    if (track.lastPlayedAt >= prev.lastPlayedAt) {
                        prev.lastPlayedAt = track.lastPlayedAt;
                        prev.time = track.time;
                    }
                    if (!prev.album && track.album) prev.album = track.album;
                } else {
                    trackMap.set(key, {
                        title: track.title,
                        artist: track.artist,
                        album: track.album,
                        plays,
                        duration,
                        lastPlayedAt: track.lastPlayedAt,
                        time: track.time,
                        src: track.src || 'ListenBrainz'
                    });
                }
                for (const name of splitArtists(track.artist)) {
                    artistPlays.set(name, (artistPlays.get(name) ?? 0) + plays);
                }
                if (track.album) albumSet.add(track.album);
                const genre = typeof track.genre === 'string' ? track.genre.trim() : '';
                if (genre) {
                    genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + plays);
                    genreListens += plays;
                }

                let hour = Number(track.time?.slice(0, 2));
                if (Number.isFinite(track.lastPlayedAt) && track.lastPlayedAt > 0) {
                    hour = new Date((track.lastPlayedAt + 8 * 60 * 60) * 1000).getUTCHours();
                }
                const periodIndex = Number.isFinite(hour) ? Math.min(3, Math.max(0, Math.floor(hour / 6))) : 3;
                periods[periodIndex].count += plays;
                if (Number.isFinite(hour)) {
                    const h = Math.min(23, Math.max(0, Math.floor(hour)));
                    hourCounts[h] += plays;
                }

                recentAll.push({
                    title: track.title,
                    artist: track.artist,
                    meta: `${day.id.slice(5).replace('-', '.')} ${track.time} · ${formatClock(duration)}`,
                    lastPlayedAt: track.lastPlayedAt
                });
            }
        }

        const maxPeriod = Math.max(1, ...periods.map((p) => p.count));
        for (const period of periods) {
            period.pct = period.count > 0 ? Math.max(6, Math.round((period.count / maxPeriod) * 100)) : 0;
            period.sharePct = listens > 0 ? Math.round((period.count / listens) * 100) : 0;
        }
        const peak = periods.reduce<MusicPeriodBar | null>((best, p) => (!best || p.count > best.count ? p : best), null);

        const maxHour = Math.max(1, ...hourCounts);
        const hourBars: MusicHourBar[] = hourCounts.map((count, hour) => ({
            hour,
            label: `${String(hour).padStart(2, '0')}:00`,
            count,
            pct: count > 0 ? Math.max(10, Math.round((count / maxHour) * 100)) : 0
        }));

        const artistSorted = [...artistPlays.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'));
        const maxArtistPlays = artistSorted[0]?.[1] || 1;
        const topArtists: MusicArtistBar[] = artistSorted.slice(0, 15).map(([label, count]) => ({
            label,
            count,
            pct: Math.max(8, Math.round((count / maxArtistPlays) * 100))
        }));

        const trackSorted = [...trackMap.values()].sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt);
        const maxTrackPlays = trackSorted[0]?.plays || 1;
        const topTracks: MusicTrackBar[] = trackSorted.slice(0, 15).map((track) => ({
            title: track.title,
            artist: track.artist,
            plays: track.plays,
            durationLabel: formatClock(track.duration),
            pct: Math.max(8, Math.round((track.plays / maxTrackPlays) * 100))
        }));

        const genres: MusicGenreBar[] = [...genreCounts.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
            .slice(0, 15)
            .map(([label, count]) => ({
                label,
                count,
                pct: genreListens > 0 ? Math.round((count / genreListens) * 100) : 0
            }));

        const recent: MusicRecentItem[] = [...recentAll]
            .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
            .slice(0, 4)
            .map(({ title, artist, meta }) => ({ title, artist, meta }));

        return {
            kind: 'music',
            listens,
            durationLabel: formatTotalDuration(totalSecs),
            days: new Set(musicEntries.map((e) => e.data.id)).size,
            tracks: trackMap.size,
            artists: artistPlays.size,
            albums: albumSet.size,
            yearSpan: formatYearSpan(musicEntries),
            periods,
            peakPeriod: peak && peak.count > 0 ? peak.label : undefined,
            peakRange: peak && peak.count > 0 ? peak.range : undefined,
            peakCount: peak?.count ?? 0,
            peakSharePct: peak && listens > 0 ? Math.round((peak.count / listens) * 100) : 0,
            hourBars,
            topArtists,
            topTracks,
            genres,
            recent
        };
    }

    return {
        kind: 'fallback',
        total: entries.length,
        activeDays: new Set(entries.map((e) => cnDateKey(e.time))).size,
        yearSpan: formatYearSpan(entries)
    };
}
