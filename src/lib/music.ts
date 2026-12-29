/**
 * 时间线「音乐」卡的数据整形与文案。
 *
 * 数据源：ListenBrainz 公开收听记录（scripts/lib/sources/listenbrainz.mjs → src/data/music.json）。
 * 时间线里一天一条（kind: 'music'），顶部全宽汇总 + 按音乐风格收听时长占比细彩条 + 3 格紧凑曲目表，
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
    /** 音乐风格名或「其他」 */
    label: string;
    /** 聚合权重（收听时长秒数；全为 0 时退化为播放次数） */
    weight: number;
    /** 四舍五入占比（0–100），用于无障碍标签与悬停提示 */
    percent: number;
    /** 彩条颜色（按风格名固定色相取 musicCoverColors(hue).c1，「其他」取中性色） */
    color: string;
}

export const OTHER_RATIO_COLOR = 'color-mix(in srgb, var(--text-muted) 42%, transparent)';

/** 常见音乐风格固定色相：保证同一风格跨卡片/跨日期颜色稳定，常见风格间色相尽量错开。 */
export const MUSIC_GENRE_HUE: Readonly<Record<string, number>> = {
    华语流行: 338,
    说唱: 22,
    流行: 216,
    粤语流行: 154,
    原声: 56,
    民谣: 104,
    'R&B': 282,
    电子: 182,
    独立流行: 302,
    摇滚: 4,
    另类: 248,
    古典: 126,
    器乐: 80,
    儿歌: 320,
    法语流行: 39,
    韩流: 199,
    拉丁: 265,
    乡村: 232,
    新世纪: 140,
    轻音乐: 168,
    氛围: 351,
    // 常见英文风格兜底（若上游未中文化）
    pop: 216,
    rock: 4,
    'hip-hop': 22,
    rap: 22,
    'r&b': 282,
    electronic: 182,
    folk: 104,
    soundtrack: 56,
    classical: 126,
    jazz: 198,
    metal: 232,
    indie: 302,
    ambient: 351,
    country: 232
};

const MUSIC_GENRE_HUE_LOWER = new Map(Object.entries(MUSIC_GENRE_HUE).map(([key, hue]) => [key.toLowerCase(), hue]));

/** 未知风格用确定性哈希取色相（黄金比例散布），保证同名跨卡片颜色一致。 */
export function musicGenreHue(genre: string): number {
    const label = genre.trim();
    const known = MUSIC_GENRE_HUE[label] ?? MUSIC_GENRE_HUE_LOWER.get(label.toLowerCase());
    if (known !== undefined) return known;
    let hash = 0;
    for (let i = 0; i < label.length; i++) {
        hash = (Math.imul(hash, 31) + label.charCodeAt(i)) | 0;
    }
    return Math.round((((hash >>> 0) * 0.618033988749895) % 1) * 360) % 360;
}

export function musicGenreColor(genre: string): string {
    return musicCoverColors(musicGenreHue(genre)).c1;
}

/**
 * 按音乐风格（track.genre）聚合收听时长占比：
 * - 忽略空 genre 曲目；若全部曲目均无 genre，返回空数组（调用方隐藏细彩条）；
 * - 权重沿用 duration * plays（已分类曲目全为 0 退化为 plays，再全为 0 按曲目数兜底）；
 * - 取权重最高的前 limit 种风格，超出部分合并为最后一段「其他」（中性色）；
 * - 同一风格固定色相，跨卡片/跨日期颜色稳定。
 */
export function musicRatioSegments(tracks: MusicTrack[], limit = 5): MusicRatioSegment[] {
    const tagged = tracks
        .map((track) => ({ track, genre: typeof track.genre === 'string' ? track.genre.trim() : '' }))
        .filter((item) => item.genre.length > 0);
    if (!tagged.length) return [];

    const maxGenres = Math.max(1, Math.floor(limit));
    const durationWeights = tagged.map(({ track }) => Math.max(0, Number(track.duration) || 0) * Math.max(0, Number(track.plays) || 0));
    const hasDuration = durationWeights.some((weight) => weight > 0);
    const playWeights = tagged.map(({ track }) => Math.max(0, Number(track.plays) || 0));
    const hasPlays = playWeights.some((weight) => weight > 0);

    const groups = new Map<string, { genre: string; weight: number; order: number }>();

    tagged.forEach(({ genre }, index) => {
        const weight = hasDuration ? durationWeights[index] : hasPlays ? playWeights[index] : 1;
        if (weight <= 0) return;

        const existing = groups.get(genre);
        if (!existing) {
            groups.set(genre, { genre, weight, order: index });
            return;
        }
        existing.weight += weight;
    });

    const sorted = Array.from(groups.values()).sort((a, b) => b.weight - a.weight || a.order - b.order);
    const total = sorted.reduce((sum, item) => sum + item.weight, 0);
    if (total <= 0) return [];

    const head = sorted.slice(0, maxGenres);
    const tail = sorted.slice(maxGenres);

    const segments: MusicRatioSegment[] = head.map((item) => ({
        label: item.genre,
        weight: item.weight,
        percent: Math.round((item.weight / total) * 100),
        color: musicGenreColor(item.genre)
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
