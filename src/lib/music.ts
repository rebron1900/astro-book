/**
 * 时间线「音乐」卡的数据整形与文案。
 *
 * 数据源：ListenBrainz 公开收听记录（scripts/lib/sources/listenbrainz.mjs → src/data/music.json）。
 * 时间线里一天一条（kind: 'music'），顶部全宽汇总 + 按歌手收听时长占比细彩条 + 6 格紧凑曲目表，
 * 底部按钮悬停 / 聚焦 / 点按由 tippy 弹出完整曲目清单。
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
    /** 曲风（由同步脚本按艺人补齐，可为空） */
    genre?: string | null;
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

export interface MusicRatioSegment {
    /** 歌手名或「其他」 */
    label: string;
    /** 聚合权重（收听时长秒数；全为 0 时退化为播放次数） */
    weight: number;
    /** 四舍五入占比（0–100），用于无障碍标签与悬停提示 */
    percent: number;
    /** 彩条颜色（前 N 位歌手取最高权重曲目的 c1，「其他」取中性色） */
    color: string;
}

const OTHER_RATIO_COLOR = 'color-mix(in srgb, var(--text-muted) 42%, transparent)';

/**
 * 按歌手聚合收听时长（duration * plays，若全为 0 则退化为 plays，再全为 0 则按曲目数兜底），
 * 取权重最高的前 limit 位歌手，超出部分合并为最后一段「其他」。
 */
export function musicRatioSegments(tracks: MusicTrack[], limit = 5): MusicRatioSegment[] {
    if (!tracks.length) return [];

    const maxArtists = Math.max(1, Math.floor(limit));
    const durationWeights = tracks.map((track) => Math.max(0, Number(track.duration) || 0) * Math.max(0, Number(track.plays) || 0));
    const hasDuration = durationWeights.some((weight) => weight > 0);
    const playWeights = tracks.map((track) => Math.max(0, Number(track.plays) || 0));
    const hasPlays = playWeights.some((weight) => weight > 0);

    const groups = new Map<string, { artist: string; weight: number; bestWeight: number; bestHue: number; order: number }>();

    tracks.forEach((track, index) => {
        const artist = track.artist.trim() || '未知艺人';
        const weight = hasDuration ? durationWeights[index] : hasPlays ? playWeights[index] : 1;
        if (weight <= 0) return;

        const existing = groups.get(artist);
        if (!existing) {
            groups.set(artist, { artist, weight, bestWeight: weight, bestHue: track.hue, order: index });
            return;
        }
        existing.weight += weight;
        if (weight > existing.bestWeight) {
            existing.bestWeight = weight;
            existing.bestHue = track.hue;
        }
    });

    const sorted = Array.from(groups.values()).sort((a, b) => b.weight - a.weight || a.order - b.order);
    const total = sorted.reduce((sum, item) => sum + item.weight, 0);
    if (total <= 0) return [];

    const head = sorted.slice(0, maxArtists);
    const tail = sorted.slice(maxArtists);

    const segments: MusicRatioSegment[] = head.map((item) => ({
        label: item.artist,
        weight: item.weight,
        percent: Math.round((item.weight / total) * 100),
        color: musicCoverColors(item.bestHue).c1
    }));

    if (tail.length > 0) {
        const otherWeight = tail.reduce((sum, item) => sum + item.weight, 0);
        segments.push({
            label: '其他',
            weight: otherWeight,
            percent: Math.round((otherWeight / total) * 100),
            color: OTHER_RATIO_COLOR
        });
    }

    return segments;
}
