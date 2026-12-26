/**
 * 聚合层：首页信息流 / 时间线 / 热力图共用的 `TimelineEntry`。
 *
 * 这一层是唯一同时依赖多个数据源的模块（文章 + 微博客 + 书影音 + 运动 + 阅读 + 影视 + 健康）。
 * 只有真正要展示聚合内容的页面才 import 它；博客文章页、花园页等不应引用，
 * 否则单一数据源更新会把这些无关页面一起拖进重渲染。
 */
import type { Post } from '@ts-ghost/content-api';
import type { Memo, NeoDBMark } from '../types';
import type { Activity } from '../../lib/activity-types';
import type { ReadingDay } from '../../lib/reading';
import type { EmbyEntry } from '../../lib/emby';
import type { HealthDay } from '../../lib/health';
import type { MusicDay } from '../../lib/music';
import type { ExerciseMonthSummary } from '../../lib/exercise-monthly';
import { monthlySummaries } from '../../lib/exercise-monthly';
import type { TimelineMonthSummary } from '../../lib/timeline-monthly';
import {
    healthMonthlySummaries,
    mediaMonthlySummaries,
    memoMonthlySummaries,
    musicMonthlySummaries,
    postMonthlySummaries,
    readingMonthlySummaries
} from '../../lib/timeline-monthly';
import { activityRecords } from '../../lib/activity-records';
import { hasDailyHealth, healthDayTime } from '../../lib/health';
import { readingEntryTime } from '../../lib/timeline';
import { buildTimeline } from '../../lib/timeline';

import { postsAll } from './ghost-store';
import { publicMemos } from './memos-store';
import { neodbMarks } from './neodb-store';
import { stravaActivities, stravaStartTime } from './activities-store';
import { reading as readingData } from './reading-store';
import { embyEntries } from './emby-store';
import { healthDays } from './health-store';
import { musicDays } from './music-store';
import { musicDayTime } from '../../lib/music';

// 整合内容源（文章 + 微博客），供时间线页使用
export const allContent = [...postsAll, ...publicMemos].sort((a, b) => {
    const aTime = 'createdTs' in a ? (a as Memo).createdTs * 1000 : new Date((a as Post).created_at).getTime();
    const bTime = 'createdTs' in b ? (b as Memo).createdTs * 1000 : new Date((b as Post).created_at).getTime();
    return bTime - aTime;
});

// 时间线是否收录 NeoDB 书影音条目。老板 2026-11-25 要求时间线暂不展示书影音，
// 数据与 /douban/ 页面全部保留；改回 true 即可恢复「全部」时间线里的 neodb、
// 筛选条的「书影音」按钮，以及 /timeline/neodb/ 路由（三处都读这个常量）。
export const TIMELINE_INCLUDE_NEODB = false;

// 首页信息流：聚合文章 / 微博客 / NeoDB 书影标记 / 运动记录，各取「发生时间」统一降序。
// ponytail: 每条用 discriminated union 区分类型，渲染端按 kind 分支；后续新增源只需加一个分支。
export type TimelineEntry =
    | { kind: 'post'; time: number; data: Post & { type: string } }
    | { kind: 'memo'; time: number; data: Memo }
    | { kind: 'neodb'; time: number; data: NeoDBMark }
    // 运动条目沿用 'strava' 这个 kind：/timeline/strava 路由和 strava-cards 样式是既有 UI 概念
    | { kind: 'strava'; time: number; data: Activity }
    // 阅读：一本书一天一条，data 是当天的书目明细（见 src/lib/reading.ts 的白名单输出）
    | { kind: 'reading'; time: number; data: ReadingDay }
    // 影视：Emby 观看记录（一部电影 / 一集剧），时间线栏目是「观影」
    | { kind: 'media'; time: number; data: EmbyEntry }
    // 健康：intervals.icu 一天一条 wellness，只有日期没有时刻（与阅读一样按当天 00:00 入时间线）
    | { kind: 'health'; time: number; data: HealthDay }
    // 音乐：ListenBrainz 一天一条（kind: 'music'），data 是当天聚合后的歌单
    | { kind: 'music'; time: number; data: MusicDay }
    // 月度运动汇总：每月最后一天 23:00（北京时间）生成当月汇总；仅在运动频道展示，不计入单次运动计数
    | { kind: 'strava-month'; time: number; data: ExerciseMonthSummary }
    // 其余 6 类月末统计卡：统一月末 23:00（北京时间）生成，仅在各自对应频道页展示
    | { kind: 'post-month'; time: number; data: TimelineMonthSummary }
    | { kind: 'memo-month'; time: number; data: TimelineMonthSummary }
    | { kind: 'media-month'; time: number; data: TimelineMonthSummary }
    | { kind: 'reading-month'; time: number; data: TimelineMonthSummary }
    | { kind: 'health-month'; time: number; data: TimelineMonthSummary }
    | { kind: 'music-month'; time: number; data: TimelineMonthSummary };

export const timeline: TimelineEntry[] = buildTimeline([
    ...postsAll.map((p) => ({ kind: 'post' as const, time: new Date(p.published_at ?? p.created_at).getTime(), data: p })),
    ...publicMemos.map((m) => ({ kind: 'memo' as const, time: m.createdTs * 1000, data: m })),
    ...neodbMarks.map((m) => ({ kind: 'neodb' as const, time: new Date(m.created_time).getTime(), data: m })),
    ...stravaActivities.map((a) => ({ kind: 'strava' as const, time: stravaStartTime(a), data: a })),
    // 阅读：新版（modureader ≥1.3.13）有精确结束时刻，按真实时刻入时间线；旧版纯日期回退北京时间当天 00:00
    ...(readingData.days ?? []).map((day) => ({
        kind: 'reading' as const,
        time: readingEntryTime(day),
        data: day
    })),
    // 影视：同步脚本只写入有观看时间的条目；按最后观看时间入时间线。
    ...embyEntries
        .filter((entry) => typeof entry.lastPlayedAt === 'number')
        .map((entry) => ({ kind: 'media' as const, time: entry.lastPlayedAt as number, data: entry })),
    // 健康：只收有身体数据（静息心率 / 睡眠 / 步数 / 体重）的日子，按北京时间当天 00:00 入时间线
    ...healthDays.filter(hasDailyHealth).map((day) => ({ kind: 'health' as const, time: healthDayTime(day.id), data: day })),
    // 音乐：ListenBrainz 一天一条，按北京时间当天 00:00 入时间线（与健康一样是日期型条目）
    ...musicDays.map((day) => ({ kind: 'music' as const, time: musicDayTime(day.id), data: day })),
    // 全分类月度统计卡：每月最后一天 23:00（北京时间）生成当月汇总，仅对到达该时刻且有记录的月份入时间线
    ...monthlySummaries(activityRecords).map((summary) => ({
        kind: 'strava-month' as const,
        time: summary.publishedAt,
        data: summary
    })),
    ...postMonthlySummaries(postsAll).map((summary) => ({
        kind: 'post-month' as const,
        time: summary.publishedAt,
        data: summary
    })),
    ...memoMonthlySummaries(publicMemos).map((summary) => ({
        kind: 'memo-month' as const,
        time: summary.publishedAt,
        data: summary
    })),
    ...mediaMonthlySummaries(embyEntries, neodbMarks).map((summary) => ({
        kind: 'media-month' as const,
        time: summary.publishedAt,
        data: summary
    })),
    ...readingMonthlySummaries(readingData.days ?? []).map((summary) => ({
        kind: 'reading-month' as const,
        time: summary.publishedAt,
        data: summary
    })),
    ...healthMonthlySummaries(healthDays).map((summary) => ({
        kind: 'health-month' as const,
        time: summary.publishedAt,
        data: summary
    })),
    ...musicMonthlySummaries(musicDays).map((summary) => ({
        kind: 'music-month' as const,
        time: summary.publishedAt,
        data: summary
    }))
]);

/**
 * 时间线展示用数据源：按 TIMELINE_INCLUDE_NEODB 决定是否剔除 neodb。
 * `timeline` 保持完整（/douban/ 直接依赖它，条数与改前一致）。
 */
export const timelineVisible: TimelineEntry[] = TIMELINE_INCLUDE_NEODB
    ? timeline
    : timeline.filter((entry) => entry.kind !== 'neodb');
