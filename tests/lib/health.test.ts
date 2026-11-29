import { describe, expect, it } from 'vitest';
import {
    buildHealthEntries,
    dayStats,
    dayTitle,
    formatDecimal,
    formatInt,
    hasDailyHealth,
    healthDayTime,
    healthOverview,
    latestLoad,
    latestWeight,
    sleepLong,
    sleepShort
} from '../../src/lib/health';
import type { HealthDay } from '../../src/lib/health';

function day(id: string, patch: Partial<HealthDay> = {}): HealthDay {
    return {
        id,
        restingHR: null,
        hrv: null,
        sleepSecs: null,
        sleepScore: null,
        sleepQuality: null,
        steps: null,
        weight: null,
        ctl: null,
        atl: null,
        ctlLoad: null,
        ...patch
    };
}

describe('睡眠与数字格式', () => {
    it('睡眠：秒 → 7h12m / 7 小时 12 分，整点不补 00 分', () => {
        expect(sleepShort(7 * 3600 + 12 * 60)).toBe('7h12m');
        expect(sleepShort(7 * 3600 + 12 * 60 + 30)).toBe('7h13m'); // 四舍五入到分钟
        expect(sleepShort(7 * 3600)).toBe('7h');
        expect(sleepShort(45 * 60)).toBe('45m');
        expect(sleepShort(null)).toBe('');
        expect(sleepShort(0)).toBe('');
        expect(sleepLong(7 * 3600 + 12 * 60)).toBe('7 小时 12 分');
        expect(sleepLong(7 * 3600)).toBe('7 小时');
        expect(sleepLong(50 * 60)).toBe('50 分');
    });

    it('千分位与小数：8432 → 8,432；73.50 → 73.5', () => {
        expect(formatInt(8432)).toBe('8,432');
        expect(formatInt(0)).toBe('0');
        expect(formatDecimal(73.5)).toBe('73.5');
        expect(formatDecimal(73.0)).toBe('73');
        expect(formatDecimal(21.0895)).toBe('21.1');
    });
});

describe('一天一条：哪些日子进时间线', () => {
    it('只有 CTL/ATL 的日子不算健康记录', () => {
        expect(hasDailyHealth(day('2024-03-12', { ctl: 12, atl: 3 }))).toBe(false);
        expect(hasDailyHealth(day('2026-11-28', { steps: 0 }))).toBe(true);
    });

    it('条目按日期从新到旧，缺的指标直接不出现', () => {
        const entries = buildHealthEntries([
            day('2025-01-20', { restingHR: 60, sleepSecs: 6 * 3600, steps: 1000 }),
            day('2024-03-12', { ctl: 1, atl: 1 }),
            day('2026-11-28', { restingHR: 53, steps: 8432 })
        ]);
        expect(entries.map((entry) => entry.date)).toEqual(['2026-11-28', '2025-01-20']);
        expect(entries[0].stats.map((stat) => stat.label)).toEqual(['静息心率', '步数']);
        expect(entries[0].stats[0]).toMatchObject({ value: '53 bpm', primary: true });
        expect(entries[1].stats.map((stat) => stat.label)).toEqual(['静息心率', '睡眠', '步数']);
        expect(healthDayTime('2026-11-28')).toBe(Date.UTC(2026, 10, 27, 16, 0, 0));
    });

    it('卡片标题用当天最值得说的一两件事', () => {
        expect(dayTitle(day('2026-11-28', { sleepSecs: 7 * 3600 + 12 * 60, steps: 8432 }))).toBe('睡了 7 小时 12 分，走了 8,432 步');
        expect(dayTitle(day('2026-11-28', { restingHR: 53 }))).toBe('静息心率 53 bpm');
        expect(dayTitle(day('2026-11-28', { weight: 73.5 }))).toBe('体重 73.5 kg');
    });

    it('体重 / 负荷按「最近一次有数据的那天」取，不按最后一天取', () => {
        const days = [day('2026-11-02', { weight: 73.5, ctl: 20.1, atl: 2.4 }), day('2026-11-29', { ctl: 13.4, atl: 13.3 })];
        expect(latestWeight(days)).toEqual({ value: 73.5, date: '11-02' });
        expect(latestLoad(days)).toMatchObject({ ctl: 13.4, atl: 13.3, date: '11-29' });
    });

    it('页头总览：各指标各取最近 7 次，缺记录的天不按 0 算', () => {
        const days = [
            day('2026-11-01', { restingHR: 50, hrv: 40, sleepSecs: 6 * 3600, sleepScore: 70, steps: 4000 }),
            day('2026-11-02', { restingHR: 60, hrv: 30, sleepSecs: 8 * 3600, sleepScore: 90, steps: 8000 }),
            day('2026-11-03', { restingHR: 55, hrv: 50, sleepSecs: 7 * 3600, sleepScore: 80, steps: 12000 })
        ];
        const cards = healthOverview(days);
        expect(cards.map((card) => card.label)).toEqual(['静息心率', 'HRV', '睡眠', '步数']);
        expect(cards[0]).toMatchObject({ value: '55 bpm', note: '近 3 次均值 · 最低 50', tone: 'heart' });
        expect(cards[1]).toMatchObject({ value: '40 ms' });
        expect(cards[2]).toMatchObject({ value: '7 小时', note: '近 3 晚均值 · 评分 80' });
        expect(cards[3]).toMatchObject({ value: '8,000 步' });
    });

    it('只有 1 条体重时页头写「最近一次」，没有体重就不出这张卡', () => {
        expect(healthOverview([day('2026-11-02', { weight: 73.5 })]).map((card) => card.label)).toEqual(['体重']);
        expect(healthOverview([day('2026-11-29', { steps: 100 })])[0].note).toBe('近 1 天日均');
    });

    it('没有任何数据时总览是空数组（页面不渲染这块）', () => {
        expect(healthOverview([])).toEqual([]);
        // 只有负荷没有身体数据：总览只剩「体能 / 疲劳」一张，时间线是空的
        expect(healthOverview([day('2024-03-12', { ctl: 1 })])).toEqual([
            expect.objectContaining({ tone: 'load', label: '体能 / 疲劳', value: '1 / 0' })
        ]);
    });
});

describe('dayStats 的必选高亮只有一个', () => {
    it('有心率时心率是 primary；只有睡眠时睡眠是 primary；只有步数时步数是 primary', () => {
        const hr = dayStats(day('2026-11-28', { restingHR: 53, sleepSecs: 7 * 3600, steps: 8000 }));
        expect(hr.filter((stat) => stat.primary).map((stat) => stat.label)).toEqual(['静息心率']);
        const sleep = dayStats(day('2026-11-28', { sleepSecs: 7 * 3600, steps: 8000 }));
        expect(sleep.filter((stat) => stat.primary).map((stat) => stat.label)).toEqual(['睡眠']);
        const steps = dayStats(day('2026-11-28', { steps: 8000 }));
        expect(steps.filter((stat) => stat.primary).map((stat) => stat.label)).toEqual(['步数']);
    });

    it('负荷为 0 不显示', () => {
        expect(dayStats(day('2026-11-28', { steps: 1, ctlLoad: 0 })).map((stat) => stat.label)).toEqual(['步数']);
        expect(dayStats(day('2026-11-28', { steps: 1, ctlLoad: 120 })).map((stat) => stat.label)).toEqual(['步数', '负荷']);
    });
});
