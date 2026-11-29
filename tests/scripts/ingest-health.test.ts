import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validateDataset } from '../../scripts/lib/ingest/validate.mjs';
import { collect, meta, toHealthDay, todayInChina } from '../../scripts/lib/sources/health.mjs';

/** 执行器注入的 ctx.log 是函数本身（带 .warn/.error），不是 {log} 对象 */
const quiet = Object.assign(() => {}, { warn() {}, error() {} });

/** wellness 的真实形状（字段取自 2026-11-28 的上游响应，另加几个页面不展示的字段）。 */
const RAW = {
    id: '2026-11-28',
    updated: '2026-11-28T09:30:35.330+00:00',
    ctl: 13.469804,
    atl: 13.330753,
    restingHR: 55,
    hrv: 38.5,
    sleepSecs: 25920,
    sleepScore: 78,
    sleepQuality: 3,
    steps: 8432,
    weight: 73.5,
    ctlLoad: 0,
    bodyFat: 18.2,
    bloodGlucose: 5.1,
    comments: 'private note',
    menstrualPhase: null
};

describe('health 来源：字段白名单', () => {
    it('只保留页面用得到的字段，隐私字段和整份上游对象不进仓库', () => {
        const day = toHealthDay(RAW);
        expect(Object.keys(day).sort()).toEqual(['atl', 'ctl', 'ctlLoad', 'hrv', 'id', 'restingHR', 'sleepQuality', 'sleepScore', 'sleepSecs', 'steps', 'updated', 'weight'].sort());
        const asMap = day as unknown as Record<string, unknown>;
        expect(asMap.bodyFat).toBeUndefined();
        expect(asMap.comments).toBeUndefined();
    });

    it('缺失字段写成 null（页面按 null 跳过），非有限数也归 null', () => {
        const day = toHealthDay({ id: '2026-11-29', ctl: 1.5, steps: null, restingHR: undefined, hrv: Number.NaN });
        expect(day.steps).toBeNull();
        expect(day.restingHR).toBeNull();
        expect(day.hrv).toBeNull();
        expect(day.ctl).toBe(1.5);
    });

    it('契约声明与实现一致', () => {
        expect(meta.datasets).toEqual(['intervals.health']);
        expect(meta.datasetVersions['intervals.health']).toBe(1);
    });
});

describe('health 来源：按北京时间的今天收口', () => {
    it('UTC 凌晨仍然算北京时间当天', () => {
        expect(todayInChina(Date.UTC(2026, 10, 28, 17, 0, 0))).toBe('2026-11-29');
        expect(todayInChina(Date.UTC(2026, 10, 28, 15, 59, 0))).toBe('2026-11-28');
    });
});

describe('health 来源：失败与空数据', () => {
    it('没有 key 直接报错（执行器按可选源告警，保留旧文件）', async () => {
        await expect(collect({ env: {}, fetchJson: async () => [] })).rejects.toThrow(/INTERVALS_ICU_API_KEY/);
    });

    it('返回空数组时拒绝覆盖已有数据', async () => {
        await expect(collect({ env: { INTERVALS_ICU_API_KEY: 'k' }, fetchJson: async () => [], log: quiet })).rejects.toThrow(/0 条/);
    });

    it('返回非数组时报错', async () => {
        await expect(collect({ env: { INTERVALS_ICU_API_KEY: 'k' }, fetchJson: async () => ({ error: 'nope' }), log: quiet })).rejects.toThrow(/非数组/);
    });

    it('按日期升序去重，请求带上全量历史窗口', async () => {
        const seen: string[] = [];
        const fetchJson = async (url: string) => {
            seen.push(url);
            return [{ id: '2026-11-29', steps: 10 }, { id: '2026-11-28', steps: 20 }, { id: '2026-11-29', steps: 30 }];
        };
        const { outputs } = await collect({ env: { INTERVALS_ICU_API_KEY: 'k' }, fetchJson, log: quiet });
        expect(outputs[0].dataset).toBe('intervals.health');
        expect(outputs[0].data.map((item: { id: string; steps: number }) => [item.id, item.steps])).toEqual([
            ['2026-11-28', 20],
            ['2026-11-29', 30]
        ]);
        expect(seen[0]).toContain('oldest=2015-01-01');
        expect(seen[0]).toContain('/athlete/0/wellness');
    });
});

describe('health 产物过契约校验', () => {
    it('src/data/health.json：0 错误、升序、键唯一', () => {
        const real = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'src', 'data', 'health.json'), 'utf8'));
        const result = validateDataset('intervals.health', real);
        expect(result.errors).toEqual([]);
        expect(result.count).toBe(real.length);
        expect(real.length).toBeGreaterThan(200);
        for (let i = 1; i < real.length; i += 1) expect(real[i - 1].id < real[i].id).toBe(true);
    });
});
