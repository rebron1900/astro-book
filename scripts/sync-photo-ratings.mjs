#!/usr/bin/env node
/**
 * 同步 /photos/ 访客评分的构建期快照。
 *
 *   node scripts/sync-photo-ratings.mjs
 *   PHOTO_RATINGS_API_BASE=http://127.0.0.1:4321 node scripts/sync-photo-ratings.mjs
 *
 * 成功：原子写入 src/data/photo-ratings.json（并打印条数）。
 * 失败：保留旧缓存不动、退出码 1 —— 不静默清空已有评分。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRatingsApiResponse, readRatingsSnapshot, writeRatingsSnapshotAtomic } from './lib/photo-ratings-snapshot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'photo-ratings.json');
const API_BASE = (process.env.PHOTO_RATINGS_API_BASE || 'https://1900.live/photos-api').replace(/\/$/, '');
const URL = `${API_BASE}/ratings`;

async function main() {
    const existing = readRatingsSnapshot(OUT_FILE);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await fetch(URL, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        const ratings = parseRatingsApiResponse(body);
        const payload = writeRatingsSnapshotAtomic(OUT_FILE, ratings);
        console.log(`[photo-ratings] 已更新快照：${Object.keys(payload.ratings).length} 条评分（${OUT_FILE}）`);
    } catch (error) {
        console.error(`[photo-ratings] 同步失败：${error.message}；保留旧缓存（${Object.keys(existing.ratings).length} 条），未清空`);
        process.exitCode = 1;
    } finally {
        clearTimeout(timer);
    }
}

await main();
