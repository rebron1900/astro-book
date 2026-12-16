/**
 * 时间线「音乐」卡的数据整形与文案。
 *
 * 数据源：ListenBrainz 公开收听记录（scripts/lib/sources/listenbrainz.mjs → src/data/music.json）。
 * 时间线里一天一条（kind: 'music'），卡片 3 列展示前 6 首，其余收进「还有 N 首」悬停 tippy 清单。
 */
export interface MusicTrack {
    title: string;
    artist: string;
    album: string;
    plays: number;
    /** 单曲时长（秒） */
    duration: number;
    /** 当天最后一次播放的 epoch 秒 */
    lastPlayedAt: number;
    /** 当天最后一次播放的北京时间 HH:MM */
    time: string;
    src: string;
    cover: string | null;
    /** 兜底渐变封面的色相 0–359 */
    hue: number;
}

export interface MusicDay {
    /** 北京时间日期 YYYY-MM-DD */
    id: string;
    plays: number;
    trackCount: number;
    artists: number;
    durationSecs: number;
    tracks: MusicTrack[];
}

/** 日期型时间：北京时间当天 00:00 的 epoch（只用于排序/分页）。 */
export function musicDayTime(date: string): number {
    return new Date(`${date}T00:00:00+08:00`).getTime();
}

export function musicCoverColors(hue: number): { c1: string; c2: string } {
    const h = Number.isFinite(hue) ? ((Math.round(hue) % 360) + 360) % 360 : 210;
    return { c1: `hsl(${h} 58% 48%)`, c2: `hsl(${(h + 42) % 360} 62% 62%)` };
}

/** 秒 → m:ss */
export function formatClock(seconds: number): string {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 秒 → `2h 5m` / `45m` */
export function formatTotalDuration(seconds: number): string {
    const minutes = Math.max(0, Math.round((Number(seconds) || 0) / 60));
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours <= 0) return `${rest}m`;
    return `${hours}h ${rest}m`;
}

/** 卡片文案用的汇总：总播次、估算时长、最常回放曲目。 */
export function musicDaySummary(day: MusicDay): { plays: number; durationLabel: string; top?: MusicTrack } {
    const plays = day.tracks.reduce((sum, track) => sum + track.plays, 0) || day.plays;
    const durationSecs = day.tracks.reduce((sum, track) => sum + track.duration * track.plays, 0) || day.durationSecs;
    return {
        plays,
        durationLabel: formatTotalDuration(durationSecs),
        top: day.tracks[0]
    };
}
