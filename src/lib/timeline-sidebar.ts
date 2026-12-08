import type { Tag } from '@ts-ghost/content-api';
import type { TimelineEntry } from '../api/store';
import type { HealthRating } from './health';
import type { ReadingData } from './reading';
import { buildRelituDays, localDateKey } from './relitu';
import { cnDateKey, cnDateParts, normalizeSlug } from './utils/help';

export interface SparkBar {
    label: string;
    value: number;
    pct: number;
    title: string;
}

export interface HealthVitalPoint {
    date: string;
    fullDate: string;
    value: number;
    formatted: string;
    x: number;
    y: number;
}

export interface HealthVitalTab {
    key: 'sleep' | 'rhr' | 'hrv' | 'steps';
    label: string;
    latest: string;
    latestDate: string;
    deltaLabel?: string;
    deltaTone?: 'good' | 'warn' | 'neutral';
    recent30Label: string;
    allAvgLabel: string;
    refLabel?: string;
    path: string;
    areaPath: string;
    refY?: number;
    bandTopY?: number;
    bandBottomY?: number;
    points: HealthVitalPoint[];
}

export interface HealthStripDay {
    date: string;
    shortDate: string;
    level: number;
    score?: number;
    title: string;
}

export interface HealthRatingShare {
    level: number;
    label: string;
    count: number;
    pct: number;
}

export interface HealthFormStatus {
    ctl: number;
    atl: number;
    tsb: number;
    tsbLabel: string;
    status: string;
    tone: 'fresh' | 'optimal' | 'load' | 'fatigue';
    markerPct: number;
    zeroPct: number;
    date: string;
}

export interface HealthExtreme {
    label: string;
    value: string;
    date: string;
}

export interface RelituCell {
    date: string;
    count: number;
    isToday: boolean;
    style?: string;
    title: string;
}

export interface PostSidebarModel {
    kind: 'post';
    totalPosts: number;
    totalCharsWan: string;
    avgChars: number;
    totalReadHours: string;
    longestPost?: { title: string; href: string; chars: string };
    yearSpan: string;
    relituColumns: RelituCell[][];
    tagCloud: Array<{ name: string; count: number; href: string; weight: 1 | 2 | 3 }>;
    recentPosts: Array<{ title: string; href: string; meta: string }>;
    onThisDay: Array<{ title: string; href: string; dateLabel: string; exact: boolean }>;
}

export interface MemoPhotoItem {
    src: string;
    thumbSrc: string;
    srcset?: string;
    alt: string;
    fullText: string;
    dateLabel: string;
}

export interface MemoSidebarModel {
    kind: 'memo';
    totalMemos: number;
    activeDays: number;
    withMedia: number;
    relituColumns: RelituCell[][];
    photoPool: MemoPhotoItem[];
    randomPool: Array<{ text: string; dateLabel: string }>;
    onThisDay: Array<{ text: string; dateLabel: string; hasPhoto: boolean }>;
}

export interface ReadingSidebarModel {
    kind: 'reading';
    shelf: Array<{ title: string; author?: string; coverKey?: string; progress: number; hoursLabel: string }>;
    excerpts: Array<{ content: string; bookTitle: string; chapter?: string; date: string }>;
    topBooks: Array<{ title: string; hoursLabel: string; days: number; pct: number }>;
    finishedTitles: string[];
    stats: { books: number; finished: number; hours: string; days: number; highlights: number };
}

export interface MediaReelItem {
    title: string;
    kind: 'series' | 'movie';
    kindLabel: string;
    cover?: string;
    rating?: string;
    meta: string;
    footprint: string;
    progressPct?: number;
    overview?: string;
}

export interface MediaHourSlot {
    hour: number;
    label: string;
    count: number;
    pct: number;
    period: 'night' | 'day' | 'prime';
    isPeak: boolean;
}

export interface MediaRankItem {
    title: string;
    valueLabel: string;
    pct: number;
    tip: string;
    rating?: string;
}

export interface MediaSidebarModel {
    kind: 'media';
    stats: {
        hours: string;
        days: number;
        titles: number;
        seriesCount: number;
        movieCount: number;
        seriesPct: number;
        totalEntries: number;
        avgRating?: string;
        ratedCount: number;
        maxRating?: string;
        dateSpan: string;
    };
    reelPool: MediaReelItem[];
    hours: MediaHourSlot[];
    peakLabel: string;
    periodSummary: Array<{ label: string; pct: number; tone: 'day' | 'prime' | 'night' }>;
    topByHours: MediaRankItem[];
    topRated: MediaRankItem[];
}

export interface StravaMonthBar {
    label: string;
    km: number;
    kmPct: number;
    count: number;
    countPct: number;
    title: string;
}

export interface StravaSidebarModel {
    kind: 'strava';
    totalKm: string;
    totalCount: number;
    totalHours: string;
    totalElevM: number;
    yearSpan: string;
    monthBars: StravaMonthBar[];
    records: Array<{ label: string; value: string; note: string }>;
    sports: Array<{ label: string; count: number; pct: number }>;
    recentActs: Array<{ name: string; meta: string; date: string }>;
}

export interface HealthSidebarModel {
    kind: 'health';
    totalDays: number;
    latestRating?: { title: string; score: number; level: number; date: string; note: string };
    avg14Score?: number;
    strip28: HealthStripDay[];
    ratingShares: HealthRatingShare[];
    vitalTabs: HealthVitalTab[];
    form?: HealthFormStatus;
    extremes: HealthExtreme[];
}

export interface FallbackSidebarModel {
    kind: 'fallback';
    total: number;
    activeDays: number;
    yearSpan?: string;
}

export type TimelineSidebarModel =
    | PostSidebarModel
    | MemoSidebarModel
    | ReadingSidebarModel
    | MediaSidebarModel
    | StravaSidebarModel
    | HealthSidebarModel
    | FallbackSidebarModel;

export interface SidebarBuildOptions {
    reading?: ReadingData;
    tags?: (Tag & { posts?: unknown[] })[];
    healthRatings?: Record<string, HealthRating>;
    imageMeta?: Record<string, { width?: number; height?: number } | undefined>;
    now?: Date;
}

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

const R2_BASE = 'https://s3.996288.xyz/';
const R2_WIDTHS = [240, 480, 960, 1280, 1920];

function buildMemoPhotoUrls(raw: string): { src: string; thumbSrc: string; srcset?: string } {
    const mediaSrc = raw
        .replace(/^https:\/\/social\.1900\.live\/fileserver\//, R2_BASE)
        .replace(/!\d+w$/, '');
    if (mediaSrc.startsWith(R2_BASE) && !mediaSrc.includes('?')) {
        const path = encodeURI(mediaSrc.slice(R2_BASE.length));
        const variant = (w: number) => `${R2_BASE}cdn-cgi/image/width=${w}%2Cquality=80%2Cformat=auto/${path}`;
        return {
            src: encodeURI(mediaSrc),
            thumbSrc: variant(240),
            srcset: R2_WIDTHS.map((w) => `${variant(w)} ${w}w`).join(', ')
        };
    }
    const encoded = encodeURI(mediaSrc);
    return { src: encoded, thumbSrc: encoded };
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
    band?: [number, number];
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
    if (params.band) {
        min = Math.min(min, params.band[0]);
        max = Math.max(max, params.band[1]);
    }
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
        bandTopY: params.band ? toY(params.band[1]) : undefined,
        bandBottomY: params.band ? toY(params.band[0]) : undefined,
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
        const maxTag = publicTags[0]?.count?.posts ?? 1;
        const tagCloud = publicTags.map((item) => {
            const count = item.count?.posts ?? 0;
            const ratio = count / maxTag;
            const weight: 1 | 2 | 3 = ratio >= 0.65 ? 3 : ratio >= 0.35 ? 2 : 1;
            return {
                name: item.name,
                count,
                href: `/tag${normalizeSlug(item.slug)}`,
                weight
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
        const activeDaySet = new Set<string>();
        const allPhotos: MemoPhotoItem[] = [];
        const seenPhotoUrls = new Set<string>();
        const randomCandidates: MemoSidebarModel['randomPool'] = [];
        const onThisDay: MemoSidebarModel['onThisDay'] = [];

        const curParts = cnDateParts(now.getTime());
        let withMedia = 0;

        for (const item of memos) {
            activeDaySet.add(cnDateKey(item.time));
            const html = item.data.content ?? '';
            const plain = stripMemoHtml(html);
            const p = cnDateParts(item.time);
            const dateLabel = `${p.year}.${String(p.month).padStart(2, '0')}.${String(p.day).padStart(2, '0')}`;

            const resources = Array.isArray(item.data.resourceList) ? item.data.resourceList : [];
            const imageResources = resources.filter((r) => r && r.type === 'image' && (r.externalLink || r.filename));
            if (resources.length > 0) withMedia += 1;

            if (imageResources.length > 0) {
                // 每条随记最多取 1 张代表图进随机池，避免同一组连拍霸占格子
                const firstImg = imageResources[0];
                const rawSrc = String(firstImg.externalLink || firstImg.filename);
                if (rawSrc && !seenPhotoUrls.has(rawSrc)) {
                    seenPhotoUrls.add(rawSrc);
                    const urls = buildMemoPhotoUrls(rawSrc);
                    // 根源防 404：只收录自有图床（s3.996288.xyz）且在 image-meta.json 里验证过真实尺寸的图片
                    const isOwnHost = urls.src.startsWith(R2_BASE);
                    const metaEntry = options.imageMeta ? options.imageMeta[`size_${urls.src}`] : undefined;
                    const verified = options.imageMeta ? Boolean(isOwnHost && metaEntry?.width && metaEntry?.height) : true;
                    if (verified) {
                        const fullText = plain.length > 220 ? `${plain.slice(0, 220)}…` : plain;
                        allPhotos.push({
                            ...urls,
                            alt: fullText ? `${dateLabel} · ${fullText.slice(0, 48)}` : `${dateLabel} 随手拍`,
                            fullText,
                            dateLabel
                        });
                    }
                }
            }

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

        // 随机随手拍池：跳过列表第一屏已经看得到的最新 9 张，跨年份均匀抽样最多 45 张供前端随机展示 9 张
        const photoSource = allPhotos.length > 18 ? allPhotos.slice(9) : allPhotos;
        const PHOTO_POOL_LIMIT = 45;
        const photoPool: MemoPhotoItem[] =
            photoSource.length <= PHOTO_POOL_LIMIT
                ? photoSource
                : Array.from({ length: PHOTO_POOL_LIMIT }, (_, i) => photoSource[Math.floor((i * photoSource.length) / PHOTO_POOL_LIMIT)]);

        // 跨年份均匀抽样最多 40 条，让每次穿越能偶遇不同年份的碎片，同时保持构建确定性
        const POOL_LIMIT = 40;
        const randomPool: MemoSidebarModel['randomPool'] =
            randomCandidates.length <= POOL_LIMIT
                ? randomCandidates
                : Array.from({ length: POOL_LIMIT }, (_, i) => randomCandidates[Math.floor((i * randomCandidates.length) / POOL_LIMIT)]);

        return {
            kind: 'memo',
            totalMemos: memos.length,
            activeDays: activeDaySet.size,
            withMedia,
            relituColumns: buildRelituColumns(memos, now, '条'),
            photoPool,
            randomPool,
            onThisDay
        };
    }

    if (kind === 'reading') {
        const readingEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'reading' }> => e.kind === 'reading');
        const booksSummary = options.reading?.books ?? [];
        const secondsByTitle = new Map<string, number>(booksSummary.map((b) => [b.title, b.seconds]));
        const totalSeconds = options.reading?.totals?.seconds ?? readingEntries.reduce((sum, e) => sum + (e.data.seconds ?? 0), 0);
        const totalDays = options.reading?.totals?.days ?? readingEntries.length;
        const totalBooks = options.reading?.totals?.books ?? booksSummary.length;
        const finishedBooks = booksSummary.filter((b) => (b.progress ?? 0) >= 100);

        let totalHighlights = 0;
        const allExcerpts: ReadingSidebarModel['excerpts'] = [];
        const seenExcerptText = new Set<string>();
        const seen = new Set<string>();
        const shelf: ReadingSidebarModel['shelf'] = [];

        for (const entry of readingEntries) {
            for (const book of entry.data.books) {
                const hlList = book.highlights ?? [];
                totalHighlights += hlList.length;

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

                if (!seen.has(book.title) && shelf.length < 4) {
                    const pct = Math.round(book.progress ?? book.progressEst ?? 0);
                    if (pct < 100) {
                        seen.add(book.title);
                        shelf.push({
                            title: book.title,
                            author: book.author,
                            coverKey: book.cover,
                            progress: Math.max(1, pct),
                            hoursLabel: formatHoursShort(secondsByTitle.get(book.title) ?? book.seconds)
                        });
                    }
                }
            }
        }

        // 均匀抽样最多 60 条书摘进前端随机池（保留完整原文供过长时 Tippy 展示）
        const EXCERPT_POOL_LIMIT = 60;
        const excerpts: ReadingSidebarModel['excerpts'] =
            allExcerpts.length <= EXCERPT_POOL_LIMIT
                ? allExcerpts
                : Array.from({ length: EXCERPT_POOL_LIMIT }, (_, i) => allExcerpts[Math.floor((i * allExcerpts.length) / EXCERPT_POOL_LIMIT)]);

        if (shelf.length < 3) {
            for (const entry of readingEntries) {
                for (const book of entry.data.books) {
                    if (seen.has(book.title) || shelf.length >= 4) continue;
                    seen.add(book.title);
                    shelf.push({
                        title: book.title,
                        author: book.author,
                        coverKey: book.cover,
                        progress: Math.round(book.progress ?? book.progressEst ?? 100),
                        hoursLabel: formatHoursShort(secondsByTitle.get(book.title) ?? book.seconds)
                    });
                }
            }
        }

        const sortedBooks = [...booksSummary].sort((a, b) => b.seconds - a.seconds).slice(0, 5);
        const maxSecs = sortedBooks[0]?.seconds || 1;
        const topBooks = sortedBooks.map((book) => ({
            title: book.title,
            hoursLabel: formatHoursShort(book.seconds),
            days: book.days,
            pct: Math.max(8, Math.round((book.seconds / maxSecs) * 100))
        }));

        return {
            kind: 'reading',
            shelf,
            excerpts,
            topBooks,
            finishedTitles: finishedBooks.map((b) => b.title),
            stats: {
                books: totalBooks,
                finished: finishedBooks.length,
                hours: formatHoursShort(totalSeconds),
                days: totalDays,
                highlights: totalHighlights
            }
        };
    }

    if (kind === 'media') {
        const mediaEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'media' }> => e.kind === 'media');
        const CN_OFFSET_MS = 8 * 60 * 60 * 1000;

        interface AggregatedTitle {
            title: string;
            kind: 'series' | 'movie';
            cover?: string;
            rating: number | null;
            meta?: string;
            overview?: string;
            entries: number;
            effectiveMins: number;
            lastTime: number;
            latestCode?: string;
            latestPlayed: boolean;
            latestPct: number;
        }

        const titleMap = new Map<string, AggregatedTitle>();
        const watchDays = new Set<string>();
        const hourCounts = Array.from({ length: 24 }, () => 0);
        let totalEffectiveMins = 0;

        for (const entry of mediaEntries) {
            const rawMins = typeof entry.data.minutes === 'number' && entry.data.minutes > 0 ? entry.data.minutes : 0;
            const pct = typeof entry.data.playedPercent === 'number' ? clampNum(Math.round(entry.data.playedPercent), 0, 100) : 0;
            const effMins = entry.data.played ? rawMins : Math.round((rawMins * pct) / 100);
            totalEffectiveMins += effMins;

            if (Number.isFinite(entry.time)) {
                watchDays.add(cnDateKey(entry.time));
                const h = new Date(entry.time + CN_OFFSET_MS).getUTCHours();
                if (h >= 0 && h < 24) hourCounts[h] += 1;
            }

            const itemKind: 'series' | 'movie' = entry.data.type === 'movie' ? 'movie' : 'series';
            const key = `${itemKind}:${entry.data.title}`;
            const ratingVal = entry.data.seriesRating ?? entry.data.rating ?? null;
            const validRating = typeof ratingVal === 'number' && ratingVal > 0 ? ratingVal : null;
            const overviewVal =
                itemKind === 'series'
                    ? (entry.data.seriesOverview || entry.data.overview || '').trim()
                    : (entry.data.overview || '').trim();

            const prev = titleMap.get(key);
            if (!prev) {
                titleMap.set(key, {
                    title: entry.data.title,
                    kind: itemKind,
                    cover: entry.data.cover ?? undefined,
                    rating: validRating,
                    meta: entry.data.meta ?? undefined,
                    overview: overviewVal || undefined,
                    entries: 1,
                    effectiveMins: effMins,
                    lastTime: entry.time,
                    latestCode: entry.data.episodeCode ?? undefined,
                    latestPlayed: Boolean(entry.data.played),
                    latestPct: entry.data.played ? 100 : pct
                });
            } else {
                prev.entries += 1;
                prev.effectiveMins += effMins;
                if (entry.time >= prev.lastTime) {
                    prev.lastTime = entry.time;
                    prev.latestCode = entry.data.episodeCode ?? prev.latestCode;
                    prev.latestPlayed = Boolean(entry.data.played);
                    prev.latestPct = entry.data.played ? 100 : pct;
                    if (entry.data.cover) prev.cover = entry.data.cover;
                }
                if (!prev.cover && entry.data.cover) prev.cover = entry.data.cover;
                if (prev.rating === null && validRating !== null) prev.rating = validRating;
                if (!prev.meta && entry.data.meta) prev.meta = entry.data.meta;
                if (!prev.overview && overviewVal) prev.overview = overviewVal;
            }
        }

        const allTitles = [...titleMap.values()].sort((a, b) => b.lastTime - a.lastTime);
        const seriesCount = allTitles.filter((t) => t.kind === 'series').length;
        const movieCount = allTitles.filter((t) => t.kind === 'movie').length;
        const totalTitles = allTitles.length;
        const seriesPct = totalTitles > 0 ? Math.round((seriesCount / totalTitles) * 100) : 0;

        const ratedTitles = allTitles.filter((t): t is AggregatedTitle & { rating: number } => t.rating !== null);
        const avgRatingNum = ratedTitles.length
            ? ratedTitles.reduce((sum, t) => sum + t.rating, 0) / ratedTitles.length
            : null;
        const maxRatingNum = ratedTitles.length ? Math.max(...ratedTitles.map((t) => t.rating)) : null;

        const sortedDays = [...watchDays].sort();
        const dateSpan =
            sortedDays.length >= 2
                ? `${sortedDays[0]} ～ ${sortedDays[sortedDays.length - 1]}`
                : (sortedDays[0] ?? '');

        const formatMinsLabel = (mins: number): string => {
            if (mins <= 0) return '刚开场';
            if (mins < 60) return `${mins}m`;
            const h = mins / 60;
            return `${h >= 100 ? Math.round(h) : h.toFixed(1)}h`;
        };

        // 胶片选片池：按最近观看降序，供 SSR 初始 5 帧与客户端随机抽片使用
        const reelPool: MediaReelItem[] = allTitles.map((t) => {
            const kindLabel = t.kind === 'series' ? '剧集' : '电影';
            const meta =
                t.kind === 'series'
                    ? t.latestCode
                        ? `剧集 · ${t.latestCode}`
                        : '剧集'
                    : t.meta
                      ? `电影 · ${t.meta}`
                      : '电影';

            const durText = formatMinsLabel(t.effectiveMins);
            let footprint: string;
            let progressPct: number | undefined;

            if (t.kind === 'series') {
                footprint = t.effectiveMins > 0 ? `已追 ${t.entries} 集 · ${durText}` : `已追 ${t.entries} 集`;
                if (!t.latestPlayed && t.latestPct > 0 && t.latestPct < 100) {
                    progressPct = t.latestPct;
                }
            } else if (t.latestPlayed) {
                footprint = t.effectiveMins > 0 ? `已看完 · ${durText}` : '已看完';
            } else if (t.latestPct > 0) {
                footprint = `看到 ${t.latestPct}%${t.effectiveMins > 0 ? ` · ${durText}` : ''}`;
                progressPct = t.latestPct;
            } else {
                footprint = '刚开场';
            }

            return {
                title: t.title,
                kind: t.kind,
                kindLabel,
                cover: t.cover,
                rating: t.rating !== null ? t.rating.toFixed(1) : undefined,
                meta,
                footprint,
                progressPct,
                overview: t.overview
            };
        });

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

        // 片库榜单 A：久看排行（按累计实看分钟数，若无分钟则按条目数兜底）
        const sortedByHours = [...allTitles]
            .sort((a, b) => b.effectiveMins - a.effectiveMins || b.entries - a.entries || b.lastTime - a.lastTime)
            .slice(0, 5);
        const maxTitleMins = sortedByHours[0]?.effectiveMins || 0;
        const maxTitleEntries = sortedByHours[0]?.entries || 1;
        const topByHours: MediaRankItem[] = sortedByHours.map((t) => {
            const pct =
                maxTitleMins > 0
                    ? Math.max(8, Math.round((t.effectiveMins / maxTitleMins) * 100))
                    : Math.max(8, Math.round((t.entries / maxTitleEntries) * 100));
            const valLabel = t.effectiveMins > 0 ? formatMinsLabel(t.effectiveMins) : `${t.entries} 集`;
            const tipParts = [
                t.kind === 'series' ? `剧集 · ${t.entries} 集` : '电影',
                t.rating !== null ? `★ ${t.rating.toFixed(1)}` : '',
                t.latestCode ? `最新 ${t.latestCode}` : t.latestPlayed ? '已看完' : `看到 ${t.latestPct}%`
            ].filter(Boolean);
            return {
                title: t.title,
                valueLabel: valLabel,
                pct,
                tip: tipParts.join(' · ')
            };
        });

        // 片库榜单 B：口碑高分（优先过滤掉不足 15 分钟的浅尝试看，不足 5 部时回退全体）
        const substantialRated = ratedTitles.filter((t) => t.effectiveMins >= 15 || t.latestPlayed);
        const ratedPool = substantialRated.length >= 5 ? substantialRated : ratedTitles;
        const topRated: MediaRankItem[] = [...ratedPool]
            .sort((a, b) => b.rating - a.rating || b.effectiveMins - a.effectiveMins || b.lastTime - a.lastTime)
            .slice(0, 5)
            .map((t) => {
                const dur = formatMinsLabel(t.effectiveMins);
                const tipParts = [
                    t.kind === 'series' ? `剧集 · ${t.entries} 集` : (t.meta ? `电影 · ${t.meta}` : '电影'),
                    t.effectiveMins > 0 ? `实看 ${dur}` : ''
                ].filter(Boolean);
                return {
                    title: t.title,
                    valueLabel: t.rating.toFixed(1),
                    rating: t.rating.toFixed(1),
                    pct: Math.max(12, Math.round((t.rating / 10) * 100)),
                    tip: tipParts.join(' · ')
                };
            });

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
                avgRating: avgRatingNum !== null ? avgRatingNum.toFixed(1) : undefined,
                ratedCount: ratedTitles.length,
                maxRating: maxRatingNum !== null ? maxRatingNum.toFixed(1) : undefined,
                dateSpan
            },
            reelPool,
            hours,
            peakLabel,
            periodSummary,
            topByHours,
            topRated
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
            strip28.push({
                date: dateStr,
                shortDate: dateStr.slice(5).replace('-', '.'),
                level: rating?.level ?? 0,
                score: rating?.score,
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
            band: [7 * 3600, 9 * 3600],
            refLabel: '健康 7–9h',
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

    return {
        kind: 'fallback',
        total: entries.length,
        activeDays: new Set(entries.map((e) => cnDateKey(e.time))).size,
        yearSpan: formatYearSpan(entries)
    };
}
