import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import activities from '../../src/data/activities.json';
import { buildRecords, compactRecords } from '../../src/lib/exercise';

/**
 * /activity/ 的两个 island 共用 `src/data/activity-records.json`，
 * 这份文件必须与 activities.json 算出来的一致，否则页面会拿旧数据渲染。
 */
describe('共享运动记录快照', () => {
    const expected = compactRecords(buildRecords(activities));

    it('与 activities.json 的 compactRecords 结果逐字一致', () => {
        const raw = readFileSync(new URL('../../src/data/activity-records.json', import.meta.url), 'utf8');
        expect(JSON.parse(raw)).toEqual(expected);
    });

    it('去掉 polyline 以控制体积', () => {
        expect(expected.length).toBeGreaterThan(0);
        expect(expected.every((record) => !('polyline' in record))).toBe(true);
    });
});
