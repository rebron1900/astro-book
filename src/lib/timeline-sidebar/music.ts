import type { TimelineEntry } from '../../api/stores/timeline-store';
import { formatClock, formatTotalDuration } from '../music';
import { clamp, pad2 } from '../utils/format';
import type {
    MusicArtistBar,
    MusicGenreBar,
    MusicHourBar,
    MusicPeriodBar,
    MusicRecentItem,
    MusicSidebarModel,
    MusicTrackBar
} from '../timeline-sidebar-types';
import { formatYearSpan } from './shared';

function splitArtists(artist: string): string[] {
    const names = String(artist || '')
        .split(/\s*\/\s*/)
        .map((name) => name.trim())
        .filter(Boolean);
    return names.length ? names : ['未知艺人'];
}

export function buildMusicSidebarModel(entries: TimelineEntry[]): MusicSidebarModel {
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
            const periodIndex = Number.isFinite(hour) ? clamp(Math.floor(hour / 6), 0, 3) : 3;
            periods[periodIndex].count += plays;
            if (Number.isFinite(hour)) {
                const h = clamp(Math.floor(hour), 0, 23);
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
        label: `${pad2(hour)}:00`,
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
