import { describe, expect, it } from 'vitest';
import type { ExerciseRecord } from '../../src/lib/exercise';
import { activityRecords } from '../../src/lib/activity-records';
import {
    formatMonthDistance,
    formatMonthDuration,
    formatMonthDurationShort,
    formatRecordValue,
    monthEndDate,
    monthEndPublishTime,
    monthlySummaries,
    summarizeExerciseMonth
} from '../../src/lib/exercise-monthly';
import {
    buildTimeline,
    countTimeline,
    isDateOnlyEntry,
    timelineEntryId,
    timelineForKind,
    timelineTimeLabel
} from '../../src/lib/timeline';
import type { TimelineEntry } from '../../src/api/store';

const record = (overrides: Partial<ExerciseRecord> & Pick<ExerciseRecord, 'id' | 'date' | 'sport' | 'seconds'>): ExerciseRecord => {
    const date = overrides.date;
    const [year, month] = date.split('-').map(Number);
    return {
        name: overrides.name ?? '测试运动',
        time: overrides.time ?? '07:00',
        month: `${year}-${String(month).padStart(2, '0')}`,
        year,
        type: overrides.type ?? overrides.sport,
        distance: 0,
        elevation: 0,
        speed: null,
        hr: null,
        hasRoute: false,
        ...overrides
    } as ExerciseRecord;
};

describe('exercise-monthly 月度聚合', () => {
    it('多类型月份：汇总总量、出勤天数、平均心率与按时长降序的类型分组', () => {
        const records = [
            record({ id: 'a', date: '2026-10-02', sport: 'run', seconds: 1800, distance: 5000, elevation: 60, hr: 150 }),
            record({ id: 'b', date: '2026-10-02', sport: 'ride', seconds: 3600, distance: 20000, elevation: 200, hr: 130 }),
            record({ id: 'c', date: '2026-10-09', sport: 'run', seconds: 1200, distance: 3200, elevation: 40, hr: 160 }),
            record({ id: 'd', date: '2026-10-12', sport: 'walk', seconds: 900, distance: 1000, elevation: 10 })
        ];
        const summary = summarizeExerciseMonth('2026-10', records)!;
        expect(summary).not.toBeNull();
        expect(summary.count).toBe(4);
        expect(summary.activeDays).toBe(3);
        expect(summary.distance).toBe(29200);
        expect(summary.seconds).toBe(7500);
        expect(summary.elevation).toBe(310);
        expect(summary.maxElevation).toBe(200);
        expect(summary.hrCount).toBe(3);
        expect(summary.avgHr).toBe(147);
        expect(summary.sports.map((s) => s.key)).toEqual(['ride', 'run', 'walk']);
        expect(summary.sports[1]).toMatchObject({ key: 'run', count: 2, distance: 8200, seconds: 3000, elevation: 100 });
        expect(summary.longest?.id).toBe('b');
        expect(summary.publishDate).toBe('2026-10-31');
        expect(summary.publishedAt).toBe(monthEndPublishTime('2026-10'));
        expect(summary.publishedAt).toBe(new Date('2026-10-31T23:00:00+08:00').getTime());
    });

    it('月末日期与 23:00 时刻：覆盖 31 天、30 天、平年 2 月与闰年 2 月', () => {
        expect(monthEndDate('2026-10')).toBe('2026-10-31');
        expect(monthEndDate('2026-12')).toBe('2026-12-31');
        expect(monthEndDate('2026-11')).toBe('2026-11-30');
        expect(monthEndDate('2026-02')).toBe('2026-02-28');
        expect(monthEndDate('2024-02')).toBe('2024-02-29');

        expect(monthEndPublishTime('2026-10')).toBe(new Date('2026-10-31T23:00:00+08:00').getTime());
        expect(monthEndPublishTime('2026-12')).toBe(new Date('2026-12-31T23:00:00+08:00').getTime());
        expect(monthEndPublishTime('2026-11')).toBe(new Date('2026-11-30T23:00:00+08:00').getTime());
        expect(monthEndPublishTime('2026-02')).toBe(new Date('2026-02-28T23:00:00+08:00').getTime());
        expect(monthEndPublishTime('2024-02')).toBe(new Date('2024-02-29T23:00:00+08:00').getTime());

        const leapFeb = summarizeExerciseMonth('2024-02', [
            record({ id: 'leap', date: '2024-02-15', sport: 'run', seconds: 1500, distance: 4000 })
        ])!;
        expect(leapFeb.publishDate).toBe('2024-02-29');
        expect(leapFeb.publishedAt).toBe(new Date('2024-02-29T23:00:00+08:00').getTime());

        const commonFeb = summarizeExerciseMonth('2026-02', [
            record({ id: 'common', date: '2026-02-15', sport: 'run', seconds: 1500, distance: 4000 })
        ])!;
        expect(commonFeb.publishDate).toBe('2026-02-28');
        expect(commonFeb.publishedAt).toBe(new Date('2026-02-28T23:00:00+08:00').getTime());
    });

    it('超过 3 种运动时，前 3 格以外的类型合并成「其他」', () => {
        const records = [
            record({ id: 'a', date: '2026-10-01', sport: 'run', seconds: 4000, distance: 8000 }),
            record({ id: 'b', date: '2026-10-02', sport: 'ride', seconds: 3000, distance: 15000 }),
            record({ id: 'c', date: '2026-10-03', sport: 'swim', seconds: 2000, distance: 1000 }),
            record({ id: 'd', date: '2026-10-04', sport: 'walk', seconds: 1500, distance: 1200 }),
            record({ id: 'e', date: '2026-10-05', sport: 'hike', seconds: 1000, distance: 900 })
        ];
        const summary = summarizeExerciseMonth('2026-10', records)!;
        expect(summary.sports).toHaveLength(5);
        expect(summary.gridSports).toHaveLength(4);
        expect(summary.gridSports.map((s) => s.label)).toEqual(['跑步', '骑行', '游泳', '其他']);
        expect(summary.gridSports[3]).toMatchObject({ count: 2, seconds: 2500, distance: 2100 });
    });

    it('稀疏月（1 次）与无心率记录', () => {
        const records = [record({ id: 's', date: '2026-11-28', sport: 'ride', seconds: 3326, distance: 22847, elevation: 129 })];
        const summary = summarizeExerciseMonth('2026-11', records)!;
        expect(summary.count).toBe(1);
        expect(summary.activeDays).toBe(1);
        expect(summary.avgHr).toBeNull();
        expect(summary.hrCount).toBe(0);
        expect(summary.sports).toHaveLength(1);
        expect(summary.gridSports).toHaveLength(1);
    });

    it('空月返回 null；当月最后一天 22:59:59 不生成，23:00:00 起生成当月汇总', () => {
        const records = [
            record({ id: 'n', date: '2026-11-10', sport: 'run', seconds: 1800, distance: 5000 }),
            record({ id: 'n-late', date: '2026-11-30', time: '23:30', sport: 'walk', seconds: 900, distance: 1200 }),
            record({ id: 'd', date: '2026-12-05', sport: 'run', seconds: 1800, distance: 5000 })
        ];
        expect(summarizeExerciseMonth('2026-09', records)).toBeNull();

        // 2026-11-30 22:59:59：尚未到达月末 23:00，不生成 11 月汇总
        const before = new Date('2026-11-30T22:59:59+08:00').getTime();
        expect(monthlySummaries(records, before).map((s) => s.month)).toEqual([]);

        // 2026-11-30 23:00:00：生成 11 月（含全月记录），不生成未到月末的 12 月
        const onNovEnd = new Date('2026-11-30T23:00:00+08:00').getTime();
        const atNovEnd = monthlySummaries(records, onNovEnd);
        expect(atNovEnd.map((s) => s.month)).toEqual(['2026-11']);
        expect(atNovEnd[0].publishDate).toBe('2026-11-30');
        expect(atNovEnd[0].count).toBe(2);

        // 2026-12-26：仍只有 11 月，未到 12 月底不生成 12 月
        const dec26 = new Date('2026-12-26T08:00:00+08:00').getTime();
        expect(monthlySummaries(records, dec26).map((s) => s.month)).toEqual(['2026-11']);
    });

    it('真实数据：2026-11 稀疏月归属 2026-11-30 23:00，未到月末的 2026-12 在 12 月 26 日不生成', () => {
        const now = new Date('2026-12-26T08:00:00+08:00').getTime();
        const summaries = monthlySummaries(activityRecords, now);
        const byMonth = new Map(summaries.map((s) => [s.month, s]));
        expect(byMonth.has('2026-12')).toBe(false);
        const nov = byMonth.get('2026-11')!;
        expect(nov).toBeDefined();
        expect(nov.publishDate).toBe('2026-11-30');
        expect(nov.publishedAt).toBe(new Date('2026-11-30T23:00:00+08:00').getTime());
        expect(nov.count).toBe(1);
        expect(nov.distance).toBe(22847);
        expect(nov.avgHr).toBe(159);
        expect(nov.sports[0]).toMatchObject({ key: 'ride', label: '骑行' });
        const sep = byMonth.get('2026-09')!;
        expect(sep.publishDate).toBe('2026-09-30');
        expect(sep.count).toBe(11);
        expect(sep.sports.length).toBeGreaterThanOrEqual(2);
    });

    it('格式化：时长 / 距离 / 列表项数值', () => {
        expect(formatMonthDuration(3326)).toBe('55 分钟');
        expect(formatMonthDuration(294 * 60)).toBe('4 小时 54 分');
        expect(formatMonthDuration(3600)).toBe('1 小时');
        expect(formatMonthDurationShort(3326)).toBe('55 min');
        expect(formatMonthDurationShort(5100)).toBe('1h25m');
        expect(formatMonthDistance(49600)).toBe('49.6 km');
        expect(formatMonthDistance(0)).toBe('0 km');
        expect(formatRecordValue({ distance: 22847, seconds: 3326 })).toBe('22.8 km');
        expect(formatRecordValue({ distance: 0, seconds: 2040 })).toBe('34 min');
    });
});

describe('月度汇总接入时间线', () => {
    const novSummary = summarizeExerciseMonth('2026-11', activityRecords)!;
    const monthly: TimelineEntry = {
        kind: 'strava-month',
        time: novSummary.publishedAt,
        data: novSummary
    };
    const singleSameDay: TimelineEntry = {
        kind: 'strava',
        time: new Date('2026-11-30T14:00:00+08:00').getTime(),
        data: { id: 'same-day-run' } as any
    };

    it('运动栏目包含月度汇总卡，以月份为独立 id，且按精确时刻 23:00 展示', () => {
        const items = timelineForKind([singleSameDay, monthly], 'strava');
        expect(items.map((entry) => entry.kind)).toEqual(['strava', 'strava-month']);
        expect(timelineEntryId(monthly)).toBe('2026-11');
        expect(isDateOnlyEntry(monthly)).toBe(false);
        expect(timelineTimeLabel(monthly)).toBe('23:00');
    });

    it('同日（2026-11-30）下月度汇总（23:00）排在当天 14:00 单次运动之前（降序收口在月末顶部）', () => {
        const built = buildTimeline([singleSameDay, monthly], {
            now: new Date('2026-12-01T00:00:00+08:00').getTime()
        });
        expect(built.map((entry) => entry.kind)).toEqual(['strava-month', 'strava']);
    });

    it('月度汇总卡不计入单次运动数（strava 计数只统计单次记录）', () => {
        const counts = countTimeline([singleSameDay, monthly]);
        expect(counts.strava).toBe(1);
        expect(counts.all).toBe(2);
    });
});
