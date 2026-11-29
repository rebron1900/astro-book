import { describe, expect, it } from 'vitest';
import {
    HEALTH_LEVELS,
    buildHealthRatings,
    dayStats,
    dayTitle,
    formatDecimal,
    formatInt,
    hasDailyHealth,
    hrvScore,
    healthDayTime,
    levelOf,
    rateHealthDay,
    restingHrScore,
    sleepDurationScore,
    sleepLong,
    sleepShort,
    stepsScore
} from '../../src/lib/health';
import healthDays from '../../src/data/health.json';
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

describe('哪些日子进时间线', () => {
    it('只有 CTL/ATL 的日子不算健康记录', () => {
        expect(hasDailyHealth(day('2024-03-12', { ctl: 12, atl: 3 }))).toBe(false);
        expect(hasDailyHealth(day('2026-11-28', { steps: 0 }))).toBe(true);
    });

    it('日期型时间 = 北京时间当天 00:00（排序用，不展示成时刻）', () => {
        expect(healthDayTime('2026-11-28')).toBe(Date.UTC(2026, 10, 27, 16, 0, 0));
    });

    it('卡片标题用当天最值得说的一两件事', () => {
        expect(dayTitle(day('2026-11-28', { sleepSecs: 7 * 3600 + 12 * 60, steps: 8432 }))).toBe('睡了 7 小时 12 分，走了 8,432 步');
        expect(dayTitle(day('2026-11-28', { restingHR: 53 }))).toBe('静息心率 53 bpm');
        expect(dayTitle(day('2026-11-28', { weight: 73.5 }))).toBe('体重 73.5 kg');
    });
});

describe('dayStats', () => {
    it('缺的指标不出现；有心率时心率是 primary', () => {
        const stats = dayStats(day('2026-11-28', { restingHR: 53, steps: 8432 }));
        expect(stats.map((stat) => stat.label)).toEqual(['静息心率', '步数']);
        expect(stats[0]).toMatchObject({ value: '53 bpm', primary: true });
        expect(stats.filter((stat) => stat.primary)).toHaveLength(1);
    });

    it('只有睡眠 / 只有步数时，primary 落在能显示的那一项上', () => {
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

describe('每日评级（0–100 → 5 级）', () => {
    const base = (patch: Partial<HealthDay>): HealthDay => day('2026-11-01', patch);

    it('等级边界：85/70/55/40 各是一级的起点', () => {
        expect(levelOf(100)).toBe(5);
        expect(levelOf(85)).toBe(5);
        expect(levelOf(84)).toBe(4);
        expect(levelOf(70)).toBe(4);
        expect(levelOf(69)).toBe(3);
        expect(levelOf(55)).toBe(3);
        expect(levelOf(54)).toBe(2);
        expect(levelOf(40)).toBe(2);
        expect(levelOf(39)).toBe(1);
        expect(levelOf(0)).toBe(1);
        // 每级都有不同的标题
        expect(new Set(HEALTH_LEVELS.map((item) => item.title)).size).toBe(5);
    });

    it('睡眠：7–9 小时满分，6 小时 55 分，5 小时更低，超过 10.5 小时回落', () => {
        expect(sleepDurationScore(8 * 3600)).toBe(1);
        expect(sleepDurationScore(7 * 3600)).toBe(1);
        expect(sleepDurationScore(9 * 3600)).toBe(1);
        expect(sleepDurationScore(6 * 3600)).toBeCloseTo(0.55, 5);
        expect(sleepDurationScore(5 * 3600)).toBeCloseTo(0.275, 5);
        expect(sleepDurationScore(4 * 3600)).toBeLessThan(0.2);
        expect(sleepDurationScore(11 * 3600)).toBeLessThan(0.8);
    });

    it('步数：8000 满分、6000 是 60%、3000 以下是低分', () => {
        expect(stepsScore(8000)).toBe(1);
        expect(stepsScore(12000)).toBe(1);
        expect(stepsScore(6000)).toBeCloseTo(0.6, 5);
        expect(stepsScore(3000)).toBeCloseTo(0.25, 5);
        expect(stepsScore(0)).toBe(0);
    });

    it('心率 / HRV 只跟个人基线比：低于基线满分，高于 8 bpm 明显扣分', () => {
        expect(restingHrScore(50, 60)).toBe(1);
        expect(restingHrScore(60, 60)).toBeCloseTo(0.75, 5);
        expect(restingHrScore(68, 60)).toBeLessThan(0.3);
        expect(restingHrScore(80, 60)).toBe(0);
        expect(restingHrScore(60, null)).toBeNull();
        expect(hrvScore(40, 30)).toBe(1);
        expect(hrvScore(30, 30)).toBeCloseTo(0.75, 5);
        expect(hrvScore(18, 30)).toBeLessThanOrEqual(0.31); // 60% 基线 → 接近 0.3
        expect(hrvScore(30, null)).toBeNull();
    });

    it('一天的好数据 = 5 级；差数据 = 1 级；只有步数不评级', () => {
        const series: HealthDay[] = [];
        // 先铺 28 天基线：静息心率 60、HRV 30、睡 8 小时
        for (let i = 1; i <= 28; i += 1) series.push(day(`2026-10-${String(i).padStart(2, '0')}`, { restingHR: 60, hrv: 30, sleepSecs: 8 * 3600, sleepScore: 85, steps: 8000 }));
        series.push(base({ restingHR: 54, hrv: 40, sleepSecs: 8 * 3600, sleepScore: 95, steps: 12000 }));
        const good = rateHealthDay(series, series.length - 1)!;
        expect(good.level).toBe(5);
        expect(good.score).toBeGreaterThanOrEqual(85);
        expect(good.title).toBe('满血的一天');

        series.push(base({ restingHR: 72, hrv: 18, sleepSecs: 4.5 * 3600, sleepScore: 40, steps: 800 }));
        const bad = rateHealthDay(series, series.length - 1)!;
        expect(bad.level).toBe(1);
        expect(bad.score).toBeLessThan(40);
        expect(bad.note).toContain('步数偏少');

        // 只有步数（权重 25 < 门槛 60）：不评级
        expect(rateHealthDay([base({ steps: 9000 })], 0)).toBeNull();
        // 只有 CTL/ATL：不是健康记录
        expect(rateHealthDay([base({ ctl: 10 })], 0)).toBeNull();
    });

    it('真实数据：评级覆盖大部分有记录的日子，且分数都在 0–100', () => {
        const real = buildHealthRatings(healthDays as unknown as HealthDay[]);
        const ids = Object.keys(real);
        expect(ids.length).toBeGreaterThan(100);
        for (const id of ids) {
            expect(real[id].score).toBeGreaterThanOrEqual(0);
            expect(real[id].score).toBeLessThanOrEqual(100);
            expect(HEALTH_LEVELS.some((item) => item.level === real[id].level)).toBe(true);
        }
    });
});
