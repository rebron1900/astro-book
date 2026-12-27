/**
 * 音乐月度统计卡片（music-month）。
 */
import { formatMonthDurationShort, monthEndPublishTime } from '../exercise-monthly';
import type { MusicDay } from '../music';
import { musicCoverColors } from '../music';
import {
    buildRatioFromItems,
    firstBadgeChar,
    formatHoursLongFromMinutes,
    groupByMonth,
    monthMeta
} from './shared';
import type { MonthDetailItem, MonthGridCell, MonthTextSegment, TimelineMonthSummary } from './types';

const MUSIC_ACCENT = '#e11d48';
const MUSIC_RATIO_PALETTE = ['#e11d48', '#f43f5e', '#f59e0b', '#8b5cf6'] as const;
const MUSIC_CELL_PALETTE = ['#e11d48', '#f43f5e', '#f59e0b'] as const;

export function summarizeMusicMonth(month: string, days: MusicDay[]): TimelineMonthSummary | null {
    const inMonth = days
        .filter((day) => day.id.startsWith(`${month}-`) && (day.tracks.length > 0 || day.plays > 0))
        .sort((a, b) => b.id.localeCompare(a.id));
    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);

    interface ArtistBucket {
        artist: string;
        plays: number;
        seconds: number;
        tracks: Set<string>;
        hue: number;
        bestWeight: number;
    }

    interface TrackBucket {
        key: string;
        title: string;
        artist: string;
        plays: number;
        seconds: number;
        hue: number;
    }

    const artistMap = new Map<string, ArtistBucket>();
    const trackMap = new Map<string, TrackBucket>();
    let totalPlays = 0;
    let totalSeconds = 0;

    for (const day of inMonth) {
        const dayTrackPlays = day.tracks.reduce((sum, t) => sum + Math.max(0, Number(t.plays) || 0), 0);
        const dayTrackSecs = day.tracks.reduce(
            (sum, t) => sum + Math.max(0, Number(t.duration) || 0) * Math.max(0, Number(t.plays) || 0),
            0
        );
        totalPlays += dayTrackPlays || Math.max(0, Number(day.plays) || 0);
        totalSeconds += dayTrackSecs || Math.max(0, Number(day.durationSecs) || 0);

        for (const track of day.tracks) {
            const title = track.title.trim() || '未知曲目';
            const artist = track.artist.trim() || '未知艺人';
            const plays = Math.max(1, Number(track.plays) || 0);
            const secs = Math.max(0, Number(track.duration) || 0) * plays;
            const trackKey = `${title}\u0000${artist}`;

            const existingTrack = trackMap.get(trackKey);
            if (!existingTrack) {
                trackMap.set(trackKey, { key: trackKey, title, artist, plays, seconds: secs, hue: track.hue });
            } else {
                existingTrack.plays += plays;
                existingTrack.seconds += secs;
            }

            const existingArtist = artistMap.get(artist);
            const weight = secs > 0 ? secs : plays;
            if (!existingArtist) {
                artistMap.set(artist, {
                    artist,
                    plays,
                    seconds: secs,
                    tracks: new Set([title]),
                    hue: track.hue,
                    bestWeight: weight
                });
            } else {
                existingArtist.plays += plays;
                existingArtist.seconds += secs;
                existingArtist.tracks.add(title);
                if (weight > existingArtist.bestWeight) {
                    existingArtist.bestWeight = weight;
                    existingArtist.hue = track.hue;
                }
            }
        }
    }

    const activeDays = inMonth.length;
    const artists = [...artistMap.values()].sort(
        (a, b) => b.seconds - a.seconds || b.plays - a.plays || a.artist.localeCompare(b.artist)
    );
    const tracks = [...trackMap.values()].sort(
        (a, b) => b.plays - a.plays || b.seconds - a.seconds || a.title.localeCompare(b.title)
    );

    const uniqueArtists = artists.length;
    const uniqueTracks = tracks.length;
    const topArtist = artists[0] ?? null;
    const topTrack = tracks[0] ?? null;
    const totalDurationLabel = formatHoursLongFromMinutes(totalSeconds / 60);
    const avgPlaysPerDay = Math.max(1, Math.round(totalPlays / activeDays));

    const { segments: ratio } = buildRatioFromItems(
        artists.map((item) => ({ label: item.artist, weight: item.seconds > 0 ? item.seconds : item.plays })),
        MUSIC_RATIO_PALETTE,
        4,
        (rest) => `其余 ${rest} 位歌手`
    );

    const cells: MonthGridCell[] = [
        ...artists.slice(0, 3).map((artist, index) => ({
            title: artist.artist,
            subtitle: `${artist.tracks.size} 首 · ${formatMonthDurationShort(artist.seconds)}`,
            metric: `${artist.plays} 次`,
            tooltip: `${artist.artist} · ${artist.plays} 次播放 · ${artist.tracks.size} 首曲目 · ${formatMonthDurationShort(artist.seconds)}`,
            thumbVariant: 'solid' as const,
            color: MUSIC_CELL_PALETTE[index] ?? MUSIC_CELL_PALETTE[2],
            letter: firstBadgeChar(artist.artist)
        })),
        {
            title: '活跃歌手',
            subtitle: `${uniqueTracks} 首不重复`,
            metric: `${uniqueArtists} 位`,
            tooltip: `本月收听 ${uniqueArtists} 位歌手的 ${uniqueTracks} 首不重复曲目`,
            thumbVariant: 'soft',
            color: '#8b5cf6',
            icon: 'users'
        },
        {
            title: '最爱单曲',
            subtitle: topTrack ? topTrack.artist : '—',
            metric: topTrack ? `×${topTrack.plays}` : '—',
            tooltip: topTrack ? `《${topTrack.title}》· ${topTrack.artist} · 播放 ${topTrack.plays} 次` : '暂无单曲数据',
            thumbVariant: 'soft',
            color: '#e11d48',
            icon: 'music'
        },
        {
            title: '听歌天数',
            subtitle: `日均 ${avgPlaysPerDay} 次`,
            metric: `${activeDays} 天`,
            tooltip: `本月有 ${activeDays} 天听歌记录，日均约 ${avgPlaysPerDay} 次`,
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'calendar'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '听歌 ' },
        { text: `${activeDays} 天`, bold: true },
        { text: '，' },
        { text: '共播放 ', nowrap: true },
        { text: `${totalPlays} 次`, bold: true, nowrap: true },
        { text: '、' },
        { text: `${uniqueTracks} 首`, bold: true },
        { text: '曲目、' },
        { text: totalDurationLabel, bold: true, nowrap: true },
        { text: '；' }
    ];
    const line2: MonthTextSegment[] = [];
    if (topArtist) {
        line2.push(
            { text: '最常听的歌手是 ', nowrap: true },
            { text: topArtist.artist, bold: true, nowrap: true },
            { text: `（${topArtist.plays} 次）` }
        );
    }
    if (topTrack) {
        if (line2.length > 0) line2.push({ text: '，' });
        line2.push(
            { text: '循环最多 ', nowrap: true },
            { text: `《${topTrack.title}》×${topTrack.plays}`, bold: true, nowrap: true }
        );
    }
    line2.push({ text: '。' });

    const top20 = tracks.slice(0, 20);
    const details: MonthDetailItem[] = top20.map((track) => ({
        color: musicCoverColors(track.hue).c1,
        title: track.title,
        subtitle: [track.artist, track.seconds > 0 ? `累计 ${formatMonthDurationShort(track.seconds)}` : '']
            .filter(Boolean)
            .join(' · '),
        value: `×${track.plays}`
    }));

    return {
        kind: 'music-month',
        category: 'music',
        month,
        ...meta,
        accent: MUSIC_ACCENT,
        ariaLabel: `${meta.label}音乐月度总结`,
        footTitle: `基于 ${meta.label}收听记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel: `Top 歌手收听时长占比：${ratio.map((seg) => `${seg.label} ${seg.percent}%`).join('，')}`,
        ratioTitle: 'Top 歌手时长占比',
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}热播 Top ${top20.length} 曲目明细`,
        togglePrefix: '查看本月热播 ',
        toggleBold: `Top ${top20.length}`,
        toggleSuffix: ' 曲目明细',
        detailTitle: `${meta.label}热播曲目`,
        detailMeta: `共 ${totalPlays} 次播放 · ${totalDurationLabel}`,
        details,
        stats: {
            activeDays,
            totalPlays,
            uniqueTracks,
            uniqueArtists,
            totalSeconds,
            topArtist: topArtist?.artist ?? null,
            topTrack: topTrack?.title ?? null
        }
    };
}

export function musicMonthlySummaries(days: MusicDay[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(
        days.filter((day) => day.tracks.length > 0 || day.plays > 0),
        (day) => day.id.slice(0, 7)
    )
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeMusicMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}
