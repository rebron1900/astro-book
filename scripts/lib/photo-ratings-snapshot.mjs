/**
 * /photos/ 评分快照缓存（构建/同步失败不静默清空旧缓存）。
 *
 * - 快照落盘 src/data/photo-ratings.json（公开聚合数据：photoId → {sum,count,avg}）
 * - 同步脚本写盘前先校验响应；失败时绝不覆盖旧文件（原子写 tmp + rename）
 * - 构建期读取快照作为评分筛选的兜底数据
 */
import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export function emptyRatingsSnapshot() {
    return { generatedAt: null, ratings: {} };
}

/** 读取快照；文件缺失或损坏时返回空快照（绝不抛错阻断构建）。 */
export function readRatingsSnapshot(file) {
    try {
        if (!existsSync(file)) return emptyRatingsSnapshot();
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        const ratings = normalizeRatingsPayload(parsed?.ratings ?? parsed);
        return { generatedAt: parsed?.generatedAt ?? null, ratings };
    } catch {
        return emptyRatingsSnapshot();
    }
}

/** 归一化评分聚合：只收 count>0 且 sum/avg 为有限正数的条目。 */
export function normalizeRatingsPayload(payload) {
    const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload.ratings ?? payload : {};
    const ratings = {};
    for (const [photoId, entry] of Object.entries(source || {})) {
        if (!photoId || !entry || typeof entry !== 'object') continue;
        const count = Number(entry.count);
        const avg = Number(entry.avg);
        const sum = Number(entry.sum);
        if (!Number.isFinite(count) || count <= 0) continue;
        if (!Number.isFinite(avg) || avg <= 0) continue;
        ratings[photoId] = {
            sum: Number.isFinite(sum) && sum > 0 ? sum : avg * count,
            count: Math.floor(count),
            avg
        };
    }
    return ratings;
}

/** 校验 API 响应形状：{ ok: true, ratings: {...} }。 */
export function parseRatingsApiResponse(body) {
    if (!body || typeof body !== 'object') throw new Error('响应不是 JSON 对象');
    if (body.ok !== true) throw new Error(`接口返回 ok=${String(body.ok)}`);
    if (!body.ratings || typeof body.ratings !== 'object' || Array.isArray(body.ratings)) {
        throw new Error('响应缺少 ratings 对象');
    }
    return normalizeRatingsPayload(body.ratings);
}

/** 原子写盘：先写同目录临时文件再 rename，避免写一半或失败时清空旧缓存。 */
export function writeRatingsSnapshotAtomic(file, ratings, generatedAt = new Date().toISOString()) {
    const payload = { generatedAt, ratings: normalizeRatingsPayload(ratings) };
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    renameSync(tmp, file);
    return payload;
}
