import { describe, expect, it } from 'vitest';
import { timeline, timelineVisible } from '../../src/api/store';
import {
    compareTimelineEntries,
    countTimeline,
    isDateOnlyEntry,
    isMonthlySummaryKind,
    paginateTimeline,
    readingEntryTime,
    timelineForHome,
    timelineKey
} from '../../src/lib/timeline';
import { healthDayTime } from '../../src/lib/health';
import { cnDateKey } from '../../src/lib/utils/help';
import readingData from '../../src/data/reading.json';

/** M3：store 产出的时间线必须满足全序、去重、日键口径（真实数据回归）。 */
describe('store 时间线规范（真实数据）', () => {
    it('按全序比较器严格递增：相邻条目 compare < 0', () => {
        for (let i = 1; i < timeline.length; i += 1) {
            expect(compareTimelineEntries(timeline[i - 1], timeline[i])).toBeLessThan(0);
        }
    });

    it('source + id 唯一（构造阶段已去重）', () => {
        const keys = timeline.map(timelineKey);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('阅读条目的排序时间：有 lastReadAt 用真实时刻，旧数据回退北京时间当天 00:00', () => {
        const readings = timeline.filter((entry) => entry.kind === 'reading');
        expect(readings.length).toBeGreaterThan(0);
        for (const entry of readings) {
            if (entry.kind !== 'reading') continue;
            expect(entry.time).toBe(readingEntryTime(entry.data));
            expect(cnDateKey(entry.time)).toBe(entry.data.date);
        }
        const days = readingData.days.map((day) => readingEntryTime(day));
        expect(readings.map((entry) => entry.time)).toEqual(days);
    });

    it('健康条目：一天一条，排序时间 = 北京时间当天 00:00，且是「只有日期」的条目', () => {
        const health = timeline.filter((entry) => entry.kind === 'health');
        expect(health.length).toBeGreaterThan(100);
        for (const entry of health) {
            if (entry.kind !== 'health') continue;
            expect(entry.time).toBe(healthDayTime(entry.data.id));
            expect(isDateOnlyEntry(entry)).toBe(true);
        }
        // 同一天里有阅读时，两条「只有日期」的条目相邻且阅读在前（KIND_ORDER: reading 4 < health 6）
        const days = new Map<string, string[]>();
        for (const entry of timeline) {
            if (!isDateOnlyEntry(entry)) continue;
            const day = cnDateKey(entry.time);
            days.set(day, [...(days.get(day) ?? []), entry.kind]);
        }
        for (const kinds of days.values()) {
            if (kinds.length < 2) continue;
            expect(kinds).toEqual([...kinds].sort((a, b) => (a === 'reading' ? -1 : 1)));
        }
    });

    it('首页分页不含任何月度统计卡、同日不跨页，总条数与页头计数同源', () => {
        const homeEntries = timelineForHome(timelineVisible);
        expect(homeEntries.some((entry) => isMonthlySummaryKind(entry.kind))).toBe(false);
        const pages = paginateTimeline(homeEntries, 10);
        expect(pages.flat()).toHaveLength(homeEntries.length);
        expect(countTimeline(timelineVisible).all).toBe(homeEntries.length);
        // 「同日不跨页」= 同一天的条目必须全在同一页；一页可以包含连续的两天（页内满 10 条后才换天）
        const pageOfDay = new Map<string, number>();
        pages.forEach((page, index) => {
            for (const entry of page) {
                const day = cnDateKey(entry.time);
                if (!pageOfDay.has(day)) pageOfDay.set(day, index);
                expect(pageOfDay.get(day)).toBe(index);
            }
        });
    });
});
