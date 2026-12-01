import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runIngestSource } from '../../scripts/lib/ingest/executor.mjs';

/**
 * intervals：单个窗口拉满 500 条时不能静默截断。
 *
 * 模拟上游行为：列表接口最多返回 500 条（多的丢掉）。2024 年共 600 条活动，
 * 因此「一年一次」只能拿到 500 条；只有把窗口二分后才拿得到全部 600 条。
 * 旧实现只在 500 条时打 warn，结果是少 100 条活动且无人察觉。
 */

const quiet = { log() {}, warn() {}, error() {} };
const ENV = { INTERVALS_ICU_API_KEY: 'test-key', INTERVALS_ICU_ATHLETE_ID: '0' };
const LIMIT = 500;
const YEAR = 2024;
const TOTAL = 600;

const tempRoots: string[] = [];

function makeProject(): string {
    const root = mkdtempSync(path.join(os.tmpdir(), 'intervals-window-'));
    tempRoots.push(root);
    mkdirSync(path.join(root, 'src', 'data'), { recursive: true });
    return root;
}

/** 2024 年均匀分布的 600 条活动；distance=0 所以不会触发 /map 请求。 */
function buildActivities() {
    const items = [];
    for (let i = 0; i < TOTAL; i += 1) {
        const day = new Date(Date.UTC(YEAR, 0, 1) + Math.floor((i * 365) / TOTAL) * 86400000).toISOString().slice(0, 10);
        items.push({
            id: `w${i}`,
            name: `活动 ${i}`,
            type: 'Run',
            start_date: `${day}T00:00:00Z`,
            start_date_local: `${day}T08:00:00`,
            distance: 0,
            moving_time: 1800,
            elapsed_time: 1800,
            average_speed: 2.5,
            total_elevation_gain: 10,
            average_heartrate: 140
        });
    }
    return items;
}

const ACTIVITIES = buildActivities();

/** 只实现列表接口；按窗口过滤后套用 500 条上限（模拟上游截断）。 */
function stubList() {
    const seen: string[] = [];
    const fetchImpl = async (url: string) => {
        const raw = String(url);
        seen.push(raw);
        if (!raw.includes('/activities?')) return new Response('[]', { status: 200 });
        const params = new URL(raw).searchParams;
        const oldest = params.get('oldest') ?? '';
        const newest = params.get('newest') ?? '';
        const inWindow = ACTIVITIES.filter((a) => a.start_date_local.slice(0, 10) >= oldest && a.start_date_local.slice(0, 10) <= newest);
        return new Response(JSON.stringify(inWindow.slice(0, LIMIT)), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    return { seen, fetchImpl };
}

afterEach(() => {
    for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('intervals：500 条上限时二分窗口重拉', () => {
    it('600 条活动全部写入，不因单窗口 500 条上限丢数据', async () => {
        const root = makeProject();
        const { seen, fetchImpl } = stubList();
        const result = await runIngestSource('intervals', { projectRoot: root, env: ENV, fetchImpl, log: quiet });

        const data = result.outputs[0].data as Array<{ id: string }>;
        expect(data).toHaveLength(TOTAL);
        expect(new Set(data.map((a) => a.id)).size).toBe(TOTAL);

        const written = JSON.parse(readFileSync(path.join(root, 'src/data/activities.json'), 'utf8')) as Array<{ id: string }>;
        expect(written).toHaveLength(TOTAL);

        // 一年的请求被切成两段（2024 上半年 + 下半年）重拉，而不是只发一次就算完
        const yearRequests = seen.filter((url) => url.includes(`oldest=${YEAR}-01-01`) || url.includes(`newest=${YEAR}-12-31`));
        expect(yearRequests.length).toBeGreaterThanOrEqual(2);
        expect(seen.some((url) => url.includes(`oldest=${YEAR}-07`) || url.includes(`newest=${YEAR}-06`))).toBe(true);
    });

    it('正常窗口（不足 500 条）仍然只发一次请求', async () => {
        const root = makeProject();
        const seen: string[] = [];
        const fetchImpl = async (url: string) => {
            const raw = String(url);
            seen.push(raw);
            if (!raw.includes('/activities?')) return new Response('[]', { status: 200 });
            const params = new URL(raw).searchParams;
            const oldest = params.get('oldest') ?? '';
            if (!oldest.startsWith('2023')) return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
            const body = [
                {
                    id: 'one',
                    name: '一次跑步',
                    type: 'Run',
                    start_date: '2023-05-01T00:00:00Z',
                    start_date_local: '2023-05-01T08:00:00',
                    distance: 0,
                    moving_time: 1800,
                    elapsed_time: 1800,
                    average_speed: 2.5,
                    total_elevation_gain: 10,
                    average_heartrate: 140
                }
            ];
            return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const result = await runIngestSource('intervals', { projectRoot: root, env: ENV, fetchImpl, log: quiet });
        expect(result.outputs[0].data).toHaveLength(1);
        expect(seen.filter((url) => url.includes('oldest=2023-01-01'))).toHaveLength(1);
    });
});

describe('intervals：上游异常与单日饱和不能静默丢数据', () => {
    it('上游忽略窗口参数时请求次数受控，本次同步报错且不写数据', async () => {
        const root = makeProject();
        let calls = 0;
        const fetchImpl = async (url: string) => {
            const raw = String(url);
            if (!raw.includes('/activities?')) return new Response('[]', { status: 200 });
            calls += 1;
            // 不管窗口多大都返回同一批 500 条：二分永远收敛不了，只能靠请求预算兜底
            return new Response(JSON.stringify(ACTIVITIES.slice(0, LIMIT)), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        await expect(runIngestSource('intervals', { projectRoot: root, env: ENV, fetchImpl, log: quiet })).rejects.toThrow(/上限 200 次/);
        expect(calls).toBe(200);
        expect(existsSync(path.join(root, 'src/data/activities.json'))).toBe(false);
    });

    it('单日窗口也拉满 500 条时报未拉完，旧数据逐字节保留', async () => {
        const root = makeProject();
        const old = '[{\"id\":\"old-run\"}]';
        writeFileSync(path.join(root, 'src/data/activities.json'), old);
        const day = '2022-06-15';
        const sameDay = ACTIVITIES.slice(0, LIMIT).map((activity) => ({
            ...activity,
            start_date: `${day}T00:00:00Z`,
            start_date_local: `${day}T08:00:00`
        }));
        const fetchImpl = async (url: string) => {
            const raw = String(url);
            if (!raw.includes('/activities?')) return new Response('[]', { status: 200 });
            const params = new URL(raw).searchParams;
            const oldest = params.get('oldest') ?? '';
            const newest = params.get('newest') ?? '';
            const inWindow = day >= oldest && day <= newest ? sameDay : [];
            return new Response(JSON.stringify(inWindow), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        await expect(runIngestSource('intervals', { projectRoot: root, env: ENV, fetchImpl, log: quiet })).rejects.toThrow(/未拉完/);
        expect(readFileSync(path.join(root, 'src/data/activities.json'), 'utf8')).toBe(old);
    });
});
