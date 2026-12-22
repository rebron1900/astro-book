/**
 * 访客 5 星评分客户端状态与接口封装（与 photo-api /ratings 对接）。
 *
 * - 访客免登录识别：localStorage 持久化随机 voterId，后端结合 IP/UA 做限流与去重；
 * - 单例缓存 + 事件通知：灯箱内打分后派发 `photo-rating-change`，画廊/漫游/信息栏同步刷新。
 */

export interface PhotoRatingSummary {
    sum: number;
    count: number;
    avg: number;
}

export interface RatingsSnapshot {
    ratings: Record<string, PhotoRatingSummary>;
    myScores: Record<string, number>;
}

const API_BASE = '/photos-api';
const VOTER_STORAGE_KEY = 'astro_photo_voter_id';
export const RATING_CHANGE_EVENT = 'photo-rating-change';

let memoryVoterId = '';
let loaded = false;
let inflightLoad: Promise<RatingsSnapshot> | null = null;
const state: RatingsSnapshot = {
    ratings: {},
    myScores: {}
};

function randomVoterId(): string {
    const bytes = new Uint8Array(12);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    return `v_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function getVoterId(): string {
    if (memoryVoterId) return memoryVoterId;
    try {
        const stored = window.localStorage.getItem(VOTER_STORAGE_KEY) || '';
        if (/^[A-Za-z0-9_-]{8,64}$/.test(stored)) {
            memoryVoterId = stored;
            return memoryVoterId;
        }
        const created = randomVoterId();
        window.localStorage.setItem(VOTER_STORAGE_KEY, created);
        memoryVoterId = created;
        return created;
    } catch {
        memoryVoterId = randomVoterId();
        return memoryVoterId;
    }
}

export function getCachedRating(photoId: string): PhotoRatingSummary | null {
    return state.ratings[photoId] ?? null;
}

export function getCachedMyScore(photoId: string): number {
    return state.myScores[photoId] ?? 0;
}

export function getCachedRatingsSnapshot(): RatingsSnapshot {
    return state;
}

/** 用构建期快照（src/data/photo-ratings.json）预填评分：接口不可用时仍能筛选。 */
export function seedRatingsSnapshot(ratings: Record<string, PhotoRatingSummary> | null | undefined): void {
    if (!ratings || typeof ratings !== 'object') return;
    for (const [id, entry] of Object.entries(ratings)) {
        if (entry && Number(entry.count) > 0 && Number(entry.avg) > 0) {
            state.ratings[id] = { sum: Number(entry.sum) || Number(entry.avg) * Number(entry.count), count: Number(entry.count), avg: Number(entry.avg) };
        }
    }
}

/** 将均分归一到 1..5 星分档；无评分返回 0。 */
export function ratingBucketOf(rating?: PhotoRatingSummary | null): number {
    if (!rating || rating.count <= 0 || rating.avg <= 0) return 0;
    return Math.min(5, Math.max(1, Math.round(rating.avg)));
}

function applySnapshot(next: Partial<RatingsSnapshot>): void {
    if (next.ratings) {
        for (const [id, entry] of Object.entries(next.ratings)) {
            if (entry && entry.count > 0) state.ratings[id] = entry;
        }
    }
    if (next.myScores) {
        for (const [id, score] of Object.entries(next.myScores)) {
            const clean = Math.round(Number(score) * 2) / 2;
            if (clean >= 0.5 && clean <= 5) state.myScores[id] = clean;
        }
    }
}

export async function loadAllRatings(force = false): Promise<RatingsSnapshot> {
    if (loaded && !force) return state;
    if (inflightLoad && !force) return inflightLoad;

    const voterId = getVoterId();
    inflightLoad = fetch(`${API_BASE}/ratings?voterId=${encodeURIComponent(voterId)}`, {
        method: 'GET',
        credentials: 'omit'
    })
        .then(async (res) => {
            if (!res.ok) return state;
            const data = (await res.json()) as {
                ok?: boolean;
                ratings?: Record<string, PhotoRatingSummary>;
                myScores?: Record<string, number>;
            };
            if (data && data.ok) {
                applySnapshot({ ratings: data.ratings, myScores: data.myScores });
                loaded = true;
            }
            return state;
        })
        .catch(() => state)
        .finally(() => {
            inflightLoad = null;
        });

    return inflightLoad;
}

export async function submitPhotoRating(
    photoId: string,
    score: number
): Promise<{ ok: boolean; rating?: PhotoRatingSummary; myScore?: number; error?: string }> {
    const cleanScore = Math.round(Number(score) * 2) / 2;
    if (!photoId || !Number.isFinite(cleanScore) || cleanScore < 0.5 || cleanScore > 5) {
        return { ok: false, error: 'invalid_score' };
    }
    const voterId = getVoterId();
    try {
        const res = await fetch(`${API_BASE}/ratings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'omit',
            body: JSON.stringify({ photoId, score: cleanScore, voterId })
        });
        const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            sum?: number;
            count?: number;
            avg?: number;
            myScore?: number;
            error?: string;
        };
        if (!res.ok || !data.ok) {
            return { ok: false, error: data.error || `http_${res.status}` };
        }
        const rating: PhotoRatingSummary = {
            sum: Number(data.sum) || cleanScore,
            count: Number(data.count) || 1,
            avg: Number(data.avg) || cleanScore
        };
        const myScore = Number(data.myScore) || cleanScore;
        state.ratings[photoId] = rating;
        state.myScores[photoId] = myScore;
        if (typeof window !== 'undefined') {
            window.dispatchEvent(
                new CustomEvent(RATING_CHANGE_EVENT, {
                    detail: { photoId, rating, myScore }
                })
            );
        }
        return { ok: true, rating, myScore };
    } catch {
        return { ok: false, error: 'network_error' };
    }
}
