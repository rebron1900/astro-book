import type { Tag } from '@ts-ghost/content-api';
import type { NeoDBMark } from '../api/types';
import type { HealthRating } from './health';
import type { ReadingData } from './reading';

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
    points: HealthVitalPoint[];
}

export interface HealthStripDay {
    date: string;
    shortDate: string;
    level: number;
    score?: number;
    /** 柱高百分比（25%–100%）；无记录为 0，渲染为底桩 */
    barPct: number;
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
    tagCloud: Array<{ name: string; count: number; href: string }>;
    recentPosts: Array<{ title: string; href: string; meta: string }>;
    onThisDay: Array<{ title: string; href: string; dateLabel: string; exact: boolean }>;
}

export interface MemoSidebarModel {
    kind: 'memo';
    totalMemos: number;
    yearSpan: string;
    totalCharsWan: string;
    yearBars: Array<{ year: number; count: number; pct: number }>;
    randomPool: Array<{ text: string; dateLabel: string }>;
    onThisDay: Array<{ text: string; dateLabel: string; hasPhoto: boolean }>;
}

export interface ReadingRingStatus {
    year: number;
    yearDays: number;
    ratio: number;
    tip: string;
}

export interface ReadingExtreme {
    label: string;
    value: string;
    note: string;
    tip?: string;
}

export interface ReadingMonthBar {
    key: string;
    label: string;
    seconds: number;
    hoursLabel: string;
    days: number;
    highlights: number;
    hoursPct: number;
    highlightsPct: number;
    tip: string;
}

export interface ReadingShelfItem {
    title: string;
    author?: string;
    progress: number;
    hoursLabel: string;
    highlights: number;
    tip: string;
}

export interface ReadingTopBook {
    title: string;
    hoursLabel: string;
    days: number;
    progress?: number;
    pct: number;
    tip: string;
}

export interface ReadingSidebarModel {
    kind: 'reading';
    ring: ReadingRingStatus;
    extremes: ReadingExtreme[];
    monthBars: ReadingMonthBar[];
    shelf: ReadingShelfItem[];
    excerpts: Array<{ content: string; bookTitle: string; chapter?: string; date: string }>;
    topBooks: ReadingTopBook[];
    finishedTitles: string[];
    stats: {
        books: number;
        finished: number;
        hours: string;
        days: number;
        avgMinsPerDay: number;
        highlights: number;
        neoBooks: number;
    };
}

export interface MediaHourSlot {
    hour: number;
    label: string;
    count: number;
    pct: number;
    period: 'night' | 'day' | 'prime';
    isPeak: boolean;
}

export interface MediaPreferenceItem {
    label: string;
    valueLabel: string;
    pct: number;
    tip: string;
}

export interface MediaProfileSummary {
    stats: MediaPreferenceItem[];
    moviePct: number;
    movieCount: number;
    tvCount: number;
    ratingBins: Array<{ score: number; count: number; pct: number; isPeak: boolean; tip: string }>;
    ratingPeakLabel: string;
    ratingTiers?: {
        highPct: number;
        midPct: number;
        lowPct: number;
        tip: string;
    };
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
        completedEntries: number;
        completionRate: number;
        dateSpan: string;
    };
    hours: MediaHourSlot[];
    peakLabel: string;
    periodSummary: Array<{ label: string; pct: number; tone: 'day' | 'prime' | 'night' }>;
    genrePrefs: MediaPreferenceItem[];
    profilePrefs: MediaPreferenceItem[];
    mediaProfile: MediaProfileSummary;
    yearPrefs: MediaPreferenceItem[];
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

export interface MusicPeriodBar {
    label: string;
    range: string;
    count: number;
    pct: number;
    sharePct: number;
}

export interface MusicHourBar {
    hour: number;
    label: string;
    count: number;
    pct: number;
}

export interface MusicArtistBar {
    label: string;
    count: number;
    pct: number;
}

export interface MusicTrackBar {
    title: string;
    artist: string;
    plays: number;
    durationLabel: string;
    pct: number;
}

export interface MusicGenreBar {
    label: string;
    count: number;
    pct: number;
}

export interface MusicRecentItem {
    title: string;
    artist: string;
    meta: string;
}

export interface MusicSidebarModel {
    kind: 'music';
    listens: number;
    durationLabel: string;
    days: number;
    tracks: number;
    artists: number;
    albums: number;
    yearSpan?: string;
    periods: MusicPeriodBar[];
    peakPeriod?: string;
    peakRange?: string;
    peakCount: number;
    peakSharePct: number;
    hourBars: MusicHourBar[];
    topArtists: MusicArtistBar[];
    topTracks: MusicTrackBar[];
    genres: MusicGenreBar[];
    recent: MusicRecentItem[];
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
    | MusicSidebarModel
    | FallbackSidebarModel;

export interface SidebarBuildOptions {
    reading?: ReadingData;
    tags?: (Tag & { posts?: unknown[] })[];
    healthRatings?: Record<string, HealthRating>;
    neodbMarks?: NeoDBMark[];
    now?: Date;
}
