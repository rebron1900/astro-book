import type { TimelineEntry } from '../../api/stores/timeline-store';
import { cnDateKey } from '../utils/help';
import type { SidebarBuildOptions, TimelineSidebarModel } from '../timeline-sidebar-types';
import { buildHealthSidebarModel } from './health';
import { buildMediaSidebarModel } from './media';
import { buildMemoSidebarModel } from './memo';
import { buildMusicSidebarModel } from './music';
import { buildPostSidebarModel } from './post';
import { buildReadingSidebarModel } from './reading';
import { formatYearSpan } from './shared';
import { buildStravaSidebarModel } from './strava';

export type {
    FallbackSidebarModel,
    HealthExtreme,
    HealthFormStatus,
    HealthRatingShare,
    HealthSidebarModel,
    HealthStripDay,
    HealthVitalPoint,
    HealthVitalTab,
    MediaHourSlot,
    MediaPreferenceItem,
    MediaProfileSummary,
    MediaSidebarModel,
    MemoSidebarModel,
    MusicArtistBar,
    MusicGenreBar,
    MusicHourBar,
    MusicPeriodBar,
    MusicRecentItem,
    MusicSidebarModel,
    MusicTrackBar,
    PostSidebarModel,
    ReadingExtreme,
    ReadingMonthBar,
    ReadingRingStatus,
    ReadingShelfItem,
    ReadingSidebarModel,
    ReadingTopBook,
    RelituCell,
    SidebarBuildOptions,
    SparkBar,
    StravaMonthBar,
    StravaSidebarModel,
    TimelineSidebarModel
} from '../timeline-sidebar-types';

export function buildTimelineSidebarModel(
    kind: string,
    entries: TimelineEntry[],
    options: SidebarBuildOptions = {}
): TimelineSidebarModel {
    const now = options.now ?? new Date();

    if (kind === 'post') return buildPostSidebarModel(entries, options, now);
    if (kind === 'memo') return buildMemoSidebarModel(entries, now);
    if (kind === 'reading') return buildReadingSidebarModel(entries, options, now);
    if (kind === 'media') return buildMediaSidebarModel(entries, options);
    if (kind === 'strava') return buildStravaSidebarModel(entries, now);
    if (kind === 'health') return buildHealthSidebarModel(entries, options, now);
    if (kind === 'music') return buildMusicSidebarModel(entries);

    return {
        kind: 'fallback',
        total: entries.length,
        activeDays: new Set(entries.map((e) => cnDateKey(e.time))).size,
        yearSpan: formatYearSpan(entries)
    };
}
