/**
 * 观影月度统计卡片（media-month）。
 */
import type { NeoDBMark } from '../../api/types';
import type { EmbyEntry } from '../emby';
import { monthEndPublishTime } from '../exercise-monthly';
import { cnDateKey } from '../utils/help';
import {
    buildRatioFromItems,
    formatHoursCompactFromMinutes,
    formatHoursLongFromMinutes,
    groupByMonth,
    monthMeta,
    normalizeWorkTitle
} from './shared';
import type { MonthDetailItem, MonthGridCell, MonthTextSegment, TimelineMonthSummary } from './types';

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
