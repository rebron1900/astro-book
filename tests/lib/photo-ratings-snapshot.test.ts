import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import {
    emptyRatingsSnapshot,
    normalizeRatingsPayload,
    parseRatingsApiResponse,
    readRatingsSnapshot,
    writeRatingsSnapshotAtomic
} from '../../scripts/lib/photo-ratings-snapshot.mjs';

describe('/photos/ 评分快照缓存', () => {
    it('失败响应必须抛错且不改旧缓存文件；成功时原子写入', () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), 'ratings-'));
        try {
            const file = path.join(dir, 'photo-ratings.json');
            const initial = { generatedAt: '2026-01-01T00:00:00.000Z', ratings: { ph_1: { sum: 10, count: 2, avg: 5 } } };
            writeRatingsSnapshotAtomic(file, initial.ratings, initial.generatedAt);
            const before = readFileSync(file, 'utf8');
            expect(() => parseRatingsApiResponse({ ok: false, error: 'down' })).toThrow();
            expect(() => parseRatingsApiResponse({})).toThrow();
            expect(readFileSync(file, 'utf8')).toBe(before);

            const ratings = parseRatingsApiResponse({ ok: true, ratings: { ph_1: { sum: 5, count: 1, avg: 5 }, bad: { count: 0, avg: 0 } } });
            expect(Object.keys(ratings)).toEqual(['ph_1']);
            writeRatingsSnapshotAtomic(file, ratings);
            const saved = JSON.parse(readFileSync(file, 'utf8'));
            expect(saved.ratings.ph_1).toEqual({ sum: 5, count: 1, avg: 5 });
            expect(saved.generatedAt).toBeTruthy();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('缺失或损坏快照读取为空快照（不阻断构建）', () => {
        expect(readRatingsSnapshot('/tmp/does-not-exist-photo-ratings.json')).toEqual(emptyRatingsSnapshot());
        expect(normalizeRatingsPayload({ x: { count: 1, avg: 4 } })).toEqual({ x: { sum: 4, count: 1, avg: 4 } });
    });
});
