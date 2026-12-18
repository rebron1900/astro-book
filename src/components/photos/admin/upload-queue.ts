/**
 * 上传队列纯逻辑 + IndexedDB 持久化（原生封装，不新增依赖）。
 *
 * 纯函数部分（阶段续跑判定、可重试集合、恢复归一化、记录防御解析）零 DOM 依赖，
 * 可在 Node 单测；IndexedDB 读写只在浏览器可用时工作，不可用时降级为纯内存
 * （调用方提示一句，绝不抛错阻塞加文件）。阶段缓存（缩略图 Blob / hash / meta /
 * presign slot / originalDone / thumbDone）只存在同页会话内存里，不进 IndexedDB。
 */
import type { ExifResult } from './image-pipeline';
import type { PresignSlot, UploadItem, UploadStage, UploadStatus } from './types';

export const UPLOAD_STAGES: readonly UploadStage[] = [
    '读取图片',
    '生成缩略图',
    '准备上传',
    '上传原图',
    '上传缩略图',
    '上传视频',
    '保存信息'
] as const;

export const isUploadStage = (value: unknown): value is UploadStage =>
    typeof value === 'string' && (UPLOAD_STAGES as readonly string[]).includes(value);

/** 阶段序号；越小越早。未知阶段回 -1（当作没开始）。 */
export function uploadStageIndex(stage: UploadStage | string | undefined): number {
    if (!stage) return -1;
    return UPLOAD_STAGES.indexOf(stage as UploadStage);
}

/** 阶段缓存的完备度（纯函数入参，不要求真有 Blob）。 */
export interface UploadStageCacheLike {
    hasThumb?: boolean;
    hasHashMeta?: boolean;
    hasSlot?: boolean;
    originalDone?: boolean;
    thumbDone?: boolean;
    hasVideo?: boolean;
    videoDone?: boolean;
}

export interface UploadStageCache {
    thumb?: { blob: Blob; contentType: string };
    thumbHash?: string;
    hash?: string;
    meta?: ExifResult;
    width?: number;
    height?: number;
    slot?: PresignSlot;
    /** presign 响应给出的过期时间（ms 时间戳）；过期后单靠 slot 不许续跑。 */
    slotExpiresAt?: number;
    originalDone?: boolean;
    thumbDone?: boolean;
    videoDone?: boolean;
}

/** presign slot 是否已过期；无过期时间按未过期处理（旧响应无此字段时不误杀）。 */
export const presignSlotExpired = (expiresAt: number | undefined, now: number = Date.now()): boolean =>
    expiresAt !== undefined && Number.isFinite(expiresAt) && expiresAt <= now;

export const cacheLikeOf = (item: { video?: File } | undefined, cache: UploadStageCache | undefined): UploadStageCacheLike => ({
    hasThumb: Boolean(cache?.thumb),
    hasHashMeta: Boolean(cache?.hash !== undefined && cache?.meta),
    hasSlot: Boolean(cache?.slot),
    originalDone: Boolean(cache?.originalDone),
    thumbDone: Boolean(cache?.thumbDone),
    hasVideo: Boolean(item?.video),
    videoDone: Boolean(cache?.videoDone)
});

/**
 * 失败后从哪一步续跑：
 * - 保存信息失败且原图/缩略图都已传完 → 只重 commit；
 * - 上传缩略图失败且原图已传 → 接着传缩略图 + commit；
 * - 上传原图失败且已有 slot → 接着原图起；
 * - 准备上传（presign）失败且本地产物齐 → 只重 presign；
 * - 生成缩略图/读取失败 → 从解码起（调用方会跳过已缓存的子步骤）。
 * 缓存不完整时自动回落到第一个缺失阶段，绝不拿过期 slot 硬重试。
 */
export function resumeStageFor(
    failedStage: UploadStage | undefined,
    cache: UploadStageCacheLike
): UploadStage {
    const videoReady = !cache.hasVideo || Boolean(cache.videoDone);
    if (failedStage === '保存信息' && cache.hasSlot && cache.originalDone && cache.thumbDone && videoReady) return '保存信息';
    if (
        (failedStage === '上传视频' || (failedStage === '保存信息' && !videoReady)) &&
        cache.hasSlot &&
        cache.originalDone &&
        cache.thumbDone
    ) {
        return '上传视频';
    }
    if ((failedStage === '上传缩略图' || failedStage === '上传视频' || failedStage === '保存信息') && cache.hasSlot && cache.originalDone) {
        return '上传缩略图';
    }
    if (
        (failedStage === '上传原图' || failedStage === '上传缩略图' || failedStage === '上传视频' || failedStage === '保存信息') &&
        cache.hasSlot
    ) {
        return '上传原图';
    }
    if (
        (failedStage === '准备上传' ||
            failedStage === '上传原图' ||
            failedStage === '上传缩略图' ||
            failedStage === '上传视频' ||
            failedStage === '保存信息') &&
        cache.hasThumb &&
        cache.hasHashMeta
    ) {
        return '准备上传';
    }
    if (failedStage === '生成缩略图') return '生成缩略图';
    return '读取图片';
}

/** 「重试全部失败」只捞失败项；运行中状态不算。 */
export const failedUploadsOf = <T extends { status: UploadStatus }>(items: T[]): T[] =>
    items.filter((item) => item.status === '失败');

export const retryableUploadsOf = failedUploadsOf;

export const isUploadQueueRunning = (status: UploadStatus): boolean =>
    status !== '排队' && status !== '完成' && status !== '失败';

/** 恢复归一化：进行中状态一律回「排队」待手动开始；失败原样保留可点重试；完成项不恢复。 */
export function normalizeRestoredStatus(status: unknown): UploadStatus | null {
    if (status === '失败') return '失败';
    if (status === '排队') return '排队';
    if (typeof status === 'string' && isUploadStage(status)) return '排队';
    return null;
}

/** IndexedDB 中存的队列记录（Blob 为原图；阶段缓存不落盘）。 */
export interface StoredUploadRecord {
    id: string;
    name: string;
    type: string;
    size: number;
    lastModified: number;
    blob: Blob;
    /** Live Photo 视频 Blob 与元信息（可选） */
    videoBlob?: Blob;
    videoName?: string;
    videoType?: string;
    videoSize?: number;
    videoLastModified?: number;
    albumId: string;
    visibility: 'public' | 'private';
    attempts: number;
    failedStage?: UploadStage;
    error?: string;
    status: UploadStatus;
    queuedAt: number;
}

const strSlice = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');
const finiteNumber = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const positiveIntCapped = (value: unknown, fallback: number, max: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(0, Math.floor(value)));
};

/** 调用方传入任意旧/坏记录时防御解析；缺 Blob 或关键字段一律丢弃（回 null）。 */
export function normalizeStoredUploadRecord(raw: unknown, now: number = Date.now()): StoredUploadRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as Record<string, unknown>;
    const blob = record.blob as Blob | undefined;
    if (!blob || typeof Blob === 'undefined' || !(blob instanceof Blob)) return null;
    const id = strSlice(record.id, 128);
    const name = strSlice(record.name, 512);
    if (!id || !name) return null;
    const status = normalizeRestoredStatus(record.status);
    if (!status) return null;
    const failedStage = isUploadStage(record.failedStage) ? record.failedStage : undefined;
    const error = strSlice(record.error, 500) || undefined;
    const rawVideoBlob = record.videoBlob as Blob | undefined;
    const videoBlob =
        rawVideoBlob && typeof Blob !== 'undefined' && rawVideoBlob instanceof Blob ? rawVideoBlob : undefined;
    const videoName = videoBlob ? strSlice(record.videoName, 512) : '';
    return {
        id,
        name,
        type: strSlice(record.type, 128) || blob.type || '',
        size: positiveIntCapped(record.size, blob.size, Number.MAX_SAFE_INTEGER),
        lastModified: finiteNumber(record.lastModified, now),
        blob,
        ...(videoBlob && videoName
            ? {
                  videoBlob,
                  videoName,
                  videoType: strSlice(record.videoType, 128) || videoBlob.type || '',
                  videoSize: positiveIntCapped(record.videoSize, videoBlob.size, Number.MAX_SAFE_INTEGER),
                  videoLastModified: finiteNumber(record.videoLastModified, now)
              }
            : {}),
        albumId: strSlice(record.albumId, 128),
        visibility: record.visibility === 'private' ? 'private' : 'public',
        attempts: positiveIntCapped(record.attempts, 0, 999),
        ...(failedStage ? { failedStage } : {}),
        ...(error ? { error } : {}),
        status,
        queuedAt: finiteNumber(record.queuedAt, now)
    };
}

export function toStoredUploadRecord(item: UploadItem, blob: Blob): StoredUploadRecord {
    const record = normalizeStoredUploadRecord(
        {
            id: item.id,
            name: item.name || item.file?.name || 'image',
            type: blob.type || item.file?.type || '',
            size: blob.size,
            lastModified: item.file?.lastModified || item.queuedAt,
            blob,
            ...(item.video
                ? {
                      videoBlob: item.video,
                      videoName: item.video.name,
                      videoType: item.video.type || '',
                      videoSize: item.video.size,
                      videoLastModified: item.video.lastModified || item.queuedAt
                  }
                : {}),
            albumId: item.albumId,
            visibility: item.visibility,
            attempts: item.attempts,
            failedStage: item.failedStage,
            error: item.error,
            status: item.status,
            queuedAt: item.queuedAt
        },
        item.queuedAt
    );
    // 完成项不应走持久化（调用方先拦截删除记录）；到这里说明状态不可恢复，明确抛错而非静默坏数据。
    if (!record) throw new Error('无法持久化该上传项：状态不可恢复');
    return record;
}

/** 恢复记录 → 队列项：重建 File，状态已归一化，不自动上传。 */
export function recordToUploadItem(record: StoredUploadRecord): UploadItem {
    const file = new File([record.blob], record.name, {
        type: record.type || record.blob.type || 'image/jpeg',
        lastModified: record.lastModified
    });
    const video =
        record.videoBlob && record.videoName
            ? new File([record.videoBlob], record.videoName, {
                  type: record.videoType || record.videoBlob.type || 'video/quicktime',
                  lastModified: record.videoLastModified || record.lastModified
              })
            : undefined;
    return {
        id: record.id,
        file,
        name: record.name,
        ...(video ? { video, videoName: video.name } : {}),
        status: record.status,
        progress: 0,
        ...(record.error ? { error: record.error } : {}),
        albumId: record.albumId,
        visibility: record.visibility,
        attempts: record.attempts,
        ...(record.failedStage ? { failedStage: record.failedStage } : {}),
        queuedAt: record.queuedAt
    };
}

/** 批量恢复映射：坏记录跳过，进行中状态归一为排队。 */
export function restoredItemsFromRecords(records: unknown[]): UploadItem[] {
    const items: UploadItem[] = [];
    for (const raw of records) {
        const record = normalizeStoredUploadRecord(raw);
        if (record) items.push(recordToUploadItem(record));
    }
    return items;
}

/* ---------------- IndexedDB（原生封装，全部吞错降级） ---------------- */

const DB_NAME = 'photo-admin-upload-queue';
const DB_VERSION = 1;
const STORE_NAME = 'uploads';

export const uploadQueueIdbAvailable = (): boolean => {
    try {
        return typeof indexedDB !== 'undefined' && indexedDB !== null;
    } catch {
        return false;
    }
};

function openUploadQueueDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('IndexedDB 打开被阻塞'));
    });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** 写入一条队列记录；失败回 false，由调用方提示（不阻塞主流程）。 */
export async function putUploadRecord(record: StoredUploadRecord): Promise<boolean> {
    if (!uploadQueueIdbAvailable()) return false;
    let db: IDBDatabase | undefined;
    try {
        db = await openUploadQueueDb();
        await idbRequest(db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(record));
        return true;
    } catch {
        return false;
    } finally {
        db?.close();
    }
}

export async function deleteUploadRecord(id: string): Promise<boolean> {
    if (!uploadQueueIdbAvailable()) return false;
    let db: IDBDatabase | undefined;
    try {
        db = await openUploadQueueDb();
        await idbRequest(db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(id));
        return true;
    } catch {
        return false;
    } finally {
        db?.close();
    }
}

export async function clearUploadRecords(): Promise<boolean> {
    if (!uploadQueueIdbAvailable()) return false;
    let db: IDBDatabase | undefined;
    try {
        db = await openUploadQueueDb();
        await idbRequest(db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).clear());
        return true;
    } catch {
        return false;
    } finally {
        db?.close();
    }
}

/** 读全部记录并逐条防御解析；不可用/失败回 []。 */
export async function listUploadRecords(): Promise<StoredUploadRecord[]> {
    if (!uploadQueueIdbAvailable()) return [];
    let db: IDBDatabase | undefined;
    try {
        db = await openUploadQueueDb();
        const raw = await idbRequest(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll());
        if (!Array.isArray(raw)) return [];
        const records: StoredUploadRecord[] = [];
        for (const item of raw) {
            const record = normalizeStoredUploadRecord(item);
            if (record) records.push(record);
        }
        return records;
    } catch {
        return [];
    } finally {
        db?.close();
    }
}
