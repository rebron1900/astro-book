import type { TimelineEntry } from '../../api/stores/timeline-store';
import { clamp, pad2 } from '../utils/format';
import { cnDateKey } from '../utils/help';
import type {
    MediaHourSlot,
    MediaPreferenceItem,
    MediaProfileSummary,
    MediaSidebarModel,
    SidebarBuildOptions
} from '../timeline-sidebar-types';
import { CN_OFFSET_MS, formatHoursShort } from './shared';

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
    return NEODB_GENRE_ZH[clean.toLowerCase()] ?? clean;
}

function formatMinsLabel(mins: number): string {
    if (mins <= 0) return '0m';
    if (mins < 60) return `${mins}m`;
    const h = mins / 60;
    return `${h >= 100 ? Math.round(h) : h.toFixed(1)}h`;
}

export function buildMediaSidebarModel(entries: TimelineEntry[], options: SidebarBuildOptions): MediaSidebarModel {
    const mediaEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'media' }> => e.kind === 'media');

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
        const pct = typeof entry.data.playedPercent === 'number' ? clamp(Math.round(entry.data.playedPercent), 0, 100) : 0;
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
        const period: MediaHourSlot['period'] = hour >= 18 ? 'prime' : hour >= 6 ? 'day' : 'night';
        return {
            hour,
            label: `${pad2(hour)}:00`,
            count,
            pct: count > 0 ? Math.max(10, Math.round((count / maxHourCount) * 100)) : 0,
            period,
            isPeak: peakVal > 0 && count === peakVal
        };
    });

    const peakEnd = (peakHour + 1) % 24;
    const peakLabel = peakVal > 0 ? `高峰 ${pad2(peakHour)}–${pad2(peakEnd)}h` : '暂无记录';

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
            const parts = t.meta
                .split('·')
                .map((s) => s.trim())
                .filter(Boolean);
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
                const g = clamp(Math.round(m.rating_grade ?? 0), 1, 10);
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
                pct: clamp(Math.round((avgPersonal / 10) * 100), 12, 100),
                tip: `已打分 ${neoRated.length} 部（${ratedPct}%）· 8 分以上高分 ${highCount} 部`
            });
        }

        const neoCommented = neodbAv.filter(
            (m) => typeof m.comment_text === 'string' && m.comment_text.trim().length > 0
        ).length;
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
            pct: clamp(Math.round((avgEps / 24) * 100), 12, 100),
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
    const ratingBins: MediaProfileSummary['ratingBins'] =
        totalRatedBins > 0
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
