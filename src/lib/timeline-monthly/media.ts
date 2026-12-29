/**
 * 观影月度统计卡片（media-month）。
 */
import type { NeoDBMark } from '../../api/types';
import type { EmbyEntry } from '../emby';
import { monthEndPublishTime } from '../exercise-monthly';
import { musicCoverColors } from '../music';
import { cnDateKey } from '../utils/help';
import {
    OTHER_RATIO_COLOR,
    buildPercentages,
    formatHoursCompactFromMinutes,
    formatHoursLongFromMinutes,
    groupByMonth,
    monthMeta,
    normalizeWorkTitle
} from './shared';
import type { MonthDetailItem, MonthGridCell, MonthRatioSegment, MonthTextSegment, TimelineMonthSummary } from './types';

const MEDIA_ACCENT = '#8b5cf6';
const MEDIA_CELL_PALETTE = ['#8b5cf6', '#a78bfa', '#ec4899'] as const;

/** 常见影视题材固定色相（与音乐卡同一套 musicCoverColors(hue).c1 色板质感）。 */
const MEDIA_GENRE_HUE: Readonly<Record<string, number>> = {
    剧情: 248,
    喜剧: 28,
    动作: 4,
    悬疑: 282,
    犯罪: 342,
    科幻: 200,
    奇幻: 312,
    爱情: 114,
    动画: 71,
    冒险: 157,
    惊悚: 224,
    恐怖: 49,
    家庭: 92,
    纪录: 135,
    历史: 178,
    传记: 265,
    音乐: 297,
    歌舞: 327,
    战争: 16,
    灾难: 212,
    运动: 236,
    真人秀: 60,
    短片: 103,
    古装: 146,
    西部: 189
};

/** NeoDB item.genre（多为英文 TMDB 题材）→ 中文题材标签。 */
const MEDIA_GENRE_EN_TO_ZH: Readonly<Record<string, string>> = {
    drama: '剧情',
    comedy: '喜剧',
    action: '动作',
    adventure: '冒险',
    animation: '动画',
    thriller: '惊悚',
    mystery: '悬疑',
    crime: '犯罪',
    'sci-fi': '科幻',
    'science fiction': '科幻',
    fantasy: '奇幻',
    romance: '爱情',
    horror: '恐怖',
    family: '家庭',
    documentary: '纪录',
    history: '历史',
    biography: '传记',
    biographical: '传记',
    music: '音乐',
    musical: '歌舞',
    war: '战争',
    western: '西部',
    disaster: '灾难',
    sports: '运动',
    sport: '运动',
    reality: '真人秀',
    'reality-tv': '真人秀',
    short: '短片',
    'short-film': '短片',
    'period-drama': '古装',
    'ancient-costum': '古装',
    'martial-arts': '动作',
    erotica: '情色',
    'gay/lesbian': '同性'
};

function mediaGenreColor(genre: string): string {
    const known = MEDIA_GENRE_HUE[genre];
    if (known !== undefined) return musicCoverColors(known).c1;
    let hash = 0;
    for (let i = 0; i < genre.length; i++) {
        hash = (Math.imul(hash, 31) + genre.charCodeAt(i)) | 0;
    }
    const hue = Math.round((((hash >>> 0) * 0.618033988749895) % 1) * 360) % 360;
    return musicCoverColors(hue).c1;
}

/** 单个原始题材串 → 中文题材数组（兼容英文、'古装、喜剧'、'动作冒险' 等写法）。 */
function expandMediaGenreText(raw: unknown, splitSlash = false): string[] {
    if (typeof raw !== 'string') return [];
    const text = raw.trim();
    if (!text) return [];
    if (text === '动作冒险') return ['动作', '冒险'];
    const wholeMapped = MEDIA_GENRE_EN_TO_ZH[text.toLowerCase()];
    if (wholeMapped) return [wholeMapped];

    const parts = text
        .split(splitSlash ? /[、，,/]+/ : /[、，,]+/)
        .map((part) => part.trim())
        .filter(Boolean);
    const labels: string[] = [];
    for (const part of parts) {
        const mapped = MEDIA_GENRE_EN_TO_ZH[part.toLowerCase()];
        if (mapped) {
            labels.push(mapped);
        } else if (/^[\u4e00-\u9fa5]{1,6}$/.test(part)) {
            labels.push(part === '纪录片' ? '纪录' : part);
        }
    }
    return [...new Set(labels)];
}

/** 电影 entry.meta（如「2026 · 动作」）兜底提取题材。 */
function mediaGenresFromMeta(meta: string | undefined): string[] {
    if (typeof meta !== 'string' || !meta.trim()) return [];
    const parts = meta
        .split('·')
        .map((part) => part.trim())
        .filter(Boolean);
    const genrePart = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];
    return expandMediaGenreText(genrePart, true);
}

/** 用 NeoDB movie/tv 标记按规范化标题建立题材索引（与评分索引同一匹配口径）。 */
function buildNeodbMediaGenres(marks: NeoDBMark[] = []): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const mark of marks) {
        const category = mark?.item?.category;
        if (category !== 'movie' && category !== 'tv') continue;
        const rawGenres = Array.isArray(mark.item?.genre) ? (mark.item.genre as unknown[]) : [];
        const genres = [...new Set(rawGenres.flatMap((item) => expandMediaGenreText(item)))];
        if (genres.length === 0) continue;
        const titles = [mark.item?.display_title, mark.item?.title_cn, mark.item?.title, mark.title].filter(
            (value): value is string => typeof value === 'string' && value.trim().length > 0
        );
        for (const title of titles) {
            const key = normalizeWorkTitle(title);
            if (key && !map.has(key)) map.set(key, genres);
        }
    }
    return map;
}

/** 按题材聚合观看时长：同一作品多题材均分时长，前 limit 类 + 其他；无题材作品不计入占比。 */
function buildMediaGenreRatio(
    works: Array<{ title: string; minutes: number; count: number; type: 'movie' | 'episode' }>,
    metaGenresByTitle: Map<string, string[]>,
    neodbGenres: Map<string, string[]>,
    limit = 5
): { ratio: MonthRatioSegment[]; genresByTitle: Map<string, string[]> } {
    const genreWeights = new Map<string, { label: string; weight: number; order: number }>();
    const genresByTitle = new Map<string, string[]>();

    for (const work of works) {
        const fromNeodb = neodbGenres.get(normalizeWorkTitle(work.title));
        const genres = fromNeodb?.length ? fromNeodb : (metaGenresByTitle.get(work.title) ?? []);
        genresByTitle.set(work.title, genres);
        if (genres.length === 0) continue;

        const weight = work.minutes > 0 ? work.minutes : Math.max(1, work.count);
        const share = weight / genres.length;
        for (const genre of genres) {
            const existing = genreWeights.get(genre);
            if (existing) existing.weight += share;
            else genreWeights.set(genre, { label: genre, weight: share, order: genreWeights.size });
        }
    }

    const sorted = [...genreWeights.values()].sort((a, b) => b.weight - a.weight || a.order - b.order);
    if (sorted.length === 0) return { ratio: [], genresByTitle };

    const maxHead = Math.max(1, Math.floor(limit));
    const head = sorted.slice(0, maxHead);
    const tail = sorted.slice(maxHead);
    const raw = head.map((item) => ({ label: item.label, weight: item.weight, color: mediaGenreColor(item.label) }));
    if (tail.length > 0) {
        raw.push({
            label: '其他',
            weight: tail.reduce((sum, item) => sum + item.weight, 0),
            color: OTHER_RATIO_COLOR
        });
    }
    const percents = buildPercentages(raw.map((item) => item.weight));
    return {
        ratio: raw.map((item, index) => ({
            label: item.label,
            weight: item.weight,
            percent: percents[index],
            color: item.color,
            title: `${item.label} · ${percents[index]}%`
        })),
        genresByTitle
    };
}

function buildNeodbMediaRatings(marks: NeoDBMark[] = []): Map<string, number> {
    const map = new Map<string, number>();
    for (const mark of marks) {
        const category = mark?.item?.category;
        if (category !== 'movie' && category !== 'tv') continue;
        const grade = Number(mark.rating_grade);
        if (!Number.isFinite(grade) || grade <= 0) continue;
        const titles = [mark.item?.display_title, mark.item?.title_cn, mark.item?.title, mark.title].filter(
            (value): value is string => typeof value === 'string' && value.trim().length > 0
        );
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
    const neodbGenres = buildNeodbMediaGenres(neodbMarks);
    const metaGenresByTitle = new Map<string, string[]>();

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
        const mins =
            typeof entry.minutes === 'number' && Number.isFinite(entry.minutes) && entry.minutes > 0 ? entry.minutes : 0;
        totalMinutes += mins;
        if (entry.type === 'episode') episodeCount += 1;
        else movieCount += 1;

        const title = entry.title.trim() || '未命名作品';
        if (!metaGenresByTitle.has(title)) {
            metaGenresByTitle.set(title, entry.type === 'movie' ? mediaGenresFromMeta(entry.meta) : []);
        }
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

    const { ratio, genresByTitle } = buildMediaGenreRatio(works, metaGenresByTitle, neodbGenres, 5);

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
            tooltip:
                ratedWorks.length > 0
                    ? `${ratedWorks.length} 部有评分作品均分 ${avgRating?.toFixed(1)} 分`
                    : '本月作品暂无评分数据',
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

    const details: MonthDetailItem[] = works.map((work) => {
        const primaryGenre = genresByTitle.get(work.title)?.[0];
        return {
            color: primaryGenre ? mediaGenreColor(primaryGenre) : work.type === 'movie' ? '#f59e0b' : '#8b5cf6',
            title: work.title,
            subtitle: [
                work.type === 'episode' ? `剧集 · ${work.count} 集` : '电影',
                work.rating !== null ? `${work.rating.toFixed(1)} 分` : ''
            ]
                .filter(Boolean)
                .join(' · '),
            value: work.minutes > 0 ? formatHoursCompactFromMinutes(work.minutes) : `${work.count} 集`
        };
    });

    return {
        kind: 'media-month',
        category: 'media',
        month,
        ...meta,
        accent: MEDIA_ACCENT,
        ariaLabel: `${meta.label}观影月度总结`,
        footTitle: `基于 ${meta.label}观影记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `题材观看时长占比：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: '题材观看时长占比',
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
