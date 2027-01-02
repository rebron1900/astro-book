/**
 * 上传队列控制器：入队快照、阶段缓存断点续传、并发池、IndexedDB 恢复与窗口拖拽入队。
 */
import { createSignal, onCleanup, onMount, type Accessor } from 'solid-js';
import { ApiError, friendlyMessage, type ApiClient } from './api';
import { titleFromFilename } from './format';
import {
    ACCEPT_ATTR,
    bitmapOf,
    classifyFiles,
    makeThumb,
    putWithProgress,
    readExif,
    sha256Hex,
    thumbHashOf,
    videoContentTypeOf
} from './image-pipeline';
import type { Album, UploadItem, UploadStage } from './types';
import type { ToastKind } from './controller-types';
import { snapshotUploadAlbumId } from './view-model';
import {
    cacheLikeOf,
    clearUploadRecords,
    deleteUploadRecord,
    failedUploadsOf,
    isUploadStage,
    listUploadRecords,
    presignSlotExpired,
    putUploadRecord,
    restoredItemsFromRecords,
    resumeStageFor,
    toStoredUploadRecord,
    uploadQueueIdbAvailable,
    uploadStageIndex,
    type UploadStageCache
} from './upload-queue';

export interface UploadControllerOptions {
    request: ApiClient['request'];
    toastMessage: (text: string, kind?: ToastKind) => void;
    authed: Accessor<boolean>;
    albumById: Accessor<Map<string, Album>>;
    viewKind: () => string;
    selectedAlbumId: () => string;
    uploadAlbumId: Accessor<string>;
    setUploadAlbumId: (id: string) => void;
    uploadVisibility: Accessor<'public' | 'private'>;
    setUploadVisibility: (value: 'public' | 'private') => void;
    onUploadBatchJump: (albumId: string) => void;
    loadLibrary: (options?: { silent?: boolean }) => Promise<void>;
    onUploadAiReady?: (pendingCount: number) => void;
}

export function createUploadController(options: UploadControllerOptions) {
    const { request, toastMessage } = options;
    const [uploadOpen, setUploadOpen] = createSignal(false);
    const [uploads, setUploads] = createSignal<UploadItem[]>([]);
    const [uploadRunning, setUploadRunning] = createSignal(false);
    const [restoredUploadCount, setRestoredUploadCount] = createSignal(0);
    const [dragOver, setDragOver] = createSignal(false);
    const uploadStageCaches = new Map<string, UploadStageCache>();
    let uploadQueueRestored = false;
    let uploadPersistWarned = false;

    function warnUploadPersistOnce() {
        if (uploadPersistWarned) return;
        uploadPersistWarned = true;
        toastMessage('浏览器无法保存上传队列，刷新后待传图片将丢失', 'error');
    }

    function persistUploadItem(item: UploadItem) {
        if (item.status === '完成') {
            uploadStageCaches.delete(item.id);
            void deleteUploadRecord(item.id);
            return;
        }
        void putUploadRecord(toStoredUploadRecord(item, item.file)).then((ok) => {
            if (!ok) warnUploadPersistOnce();
        });
    }

    function queueFiles(files: File[]) {
        const { groups, rejected } = classifyFiles(files);
        if (rejected.length) {
            const detail = rejected
                .slice(0, 2)
                .map((item) => `${item.name}：${item.reason}`)
                .join('；');
            const more = rejected.length > 2 ? ` 等 ${rejected.length} 个文件` : '';
            toastMessage(`已跳过 ${detail}${more}`, 'error');
        }
        if (!groups.length) {
            if (!rejected.length) toastMessage('没有可上传的图片文件', 'error');
            return;
        }
        const snapshotAlbumId = snapshotUploadAlbumId(
            options.viewKind(),
            options.selectedAlbumId(),
            options.uploadAlbumId(),
            new Set(options.albumById().keys())
        );
        const snapshotVisibility = options.uploadVisibility();
        const queuedAt = Date.now();
        const items: UploadItem[] = groups.map((group, index) => ({
            id: `${queuedAt}-${index}-${Math.random().toString(16).slice(2)}`,
            file: group.image,
            name: group.image.name,
            ...(group.video ? { video: group.video, videoName: group.video.name } : {}),
            status: '排队',
            progress: 0,
            albumId: snapshotAlbumId,
            visibility: snapshotVisibility,
            attempts: 0,
            queuedAt
        }));
        setUploads((current) => [...items, ...current]);
        if (snapshotAlbumId !== options.uploadAlbumId()) options.setUploadAlbumId(snapshotAlbumId);
        for (const item of items) persistUploadItem(item);
        setUploadOpen(true);
    }

    function updateUpload(id: string, patch: Partial<UploadItem>) {
        setUploads((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
        if (patch.status === '排队' || patch.status === '失败' || patch.status === '完成') {
            const fresh = uploads().find((item) => item.id === id);
            if (fresh) persistUploadItem(fresh);
            else {
                uploadStageCaches.delete(id);
                void deleteUploadRecord(id);
            }
        }
    }

    function stageOfError(error: unknown, fallback?: UploadStage): UploadStage | undefined {
        const stage = (error as { uploadStage?: unknown } | null)?.uploadStage;
        return isUploadStage(stage) ? stage : fallback;
    }

    async function uploadOne(item: UploadItem) {
        const file = item.file;
        const albumId = item.albumId;
        const visibility = item.visibility;
        const cache = uploadStageCaches.get(item.id) ?? {};
        uploadStageCaches.set(item.id, cache);
        if (
            cache.slot &&
            presignSlotExpired(cache.slotExpiresAt) &&
            !(cache.originalDone && cache.thumbDone && (!item.video || cache.videoDone))
        ) {
            delete cache.slot;
            delete cache.slotExpiresAt;
            cache.originalDone = false;
            cache.thumbDone = false;
            cache.videoDone = false;
        }
        const startStage = resumeStageFor(item.failedStage, cacheLikeOf(item, cache));
        const startIndex = uploadStageIndex(startStage);
        const atOrAfter = (stage: UploadStage) => startIndex <= uploadStageIndex(stage);
        let stage: UploadStage = startStage;
        let bitmap: ImageBitmap | undefined;
        try {
            if (startIndex <= uploadStageIndex('生成缩略图')) {
                stage = '读取图片';
                updateUpload(item.id, { status: '读取图片', progress: 4, error: undefined });
                bitmap = await bitmapOf(file);
                cache.width = bitmap.width;
                cache.height = bitmap.height;
            }

            if (atOrAfter('生成缩略图')) {
                stage = '生成缩略图';
                updateUpload(item.id, { status: '生成缩略图', progress: 12 });
                if (!bitmap) throw new Error('浏览器无法解码这张图；HEIC 请先转成 JPG/PNG/WebP 再上传');
                if (!cache.thumb) cache.thumb = await makeThumb(bitmap);
                if (!cache.thumbHash) cache.thumbHash = await thumbHashOf(bitmap);
                if (!cache.hash) cache.hash = await sha256Hex(file);
                if (!cache.meta) cache.meta = await readExif(file);
            }

            if (atOrAfter('准备上传')) {
                stage = '准备上传';
                updateUpload(item.id, { status: '准备上传', progress: 22 });
                if (!cache.slot) {
                    if (!cache.thumb) throw new Error('缩略图尚未生成，请重试');
                    if (cache.meta?.video && item.video) {
                        throw new Error('同一张照片不能同时作为 Motion Photo 与 Live Photo 上传');
                    }
                    const presign = await request<{
                        expiresAt?: string;
                        files?: Array<{
                            photoId: string;
                            originalKey: string;
                            thumbKey: string;
                            originalPutUrl: string;
                            thumbPutUrl: string;
                            headers: Record<string, string>;
                            thumbHeaders: Record<string, string>;
                            videoKey?: string;
                            videoPutUrl?: string;
                            videoHeaders?: Record<string, string>;
                        }>;
                    }>('/admin/uploads/presign', {
                        method: 'POST',
                        body: {
                            albumId: albumId || undefined,
                            visibility,
                            files: [
                                {
                                    filename: file.name,
                                    contentType: file.type || 'image/jpeg',
                                    size: file.size,
                                    thumbContentType: cache.thumb.contentType,
                                    thumbSize: cache.thumb.blob.size,
                                    ...(item.video
                                        ? {
                                              video: {
                                                  filename: item.video.name,
                                                  contentType: videoContentTypeOf(item.video),
                                                  size: item.video.size
                                              }
                                          }
                                        : {})
                                }
                            ]
                        }
                    });
                    const slot = presign.files?.[0];
                    if (!slot) throw new Error('无法开始上传，请重试');
                    if (item.video && !slot.videoPutUrl) throw new Error('服务端未返回视频上传槽，请确认后端已升级');
                    cache.slot = slot;
                    cache.slotExpiresAt = presign.expiresAt ? Date.parse(presign.expiresAt) : undefined;
                    cache.originalDone = false;
                    cache.thumbDone = false;
                    cache.videoDone = false;
                }
            }
            const slot = cache.slot;
            if (!slot) throw new Error('无法开始上传，请重试');

            if (atOrAfter('上传原图') && !cache.originalDone) {
                stage = '上传原图';
                updateUpload(item.id, { status: '上传原图', progress: 30 });
                await putWithProgress(slot.originalPutUrl, slot.headers, file, (ratio) => {
                    updateUpload(item.id, { progress: 30 + Math.round(ratio * 30) });
                });
                cache.originalDone = true;
            }

            if (atOrAfter('上传缩略图') && !cache.thumbDone) {
                stage = '上传缩略图';
                updateUpload(item.id, { status: '上传缩略图', progress: 62 });
                if (!cache.thumb) throw new Error('缩略图尚未生成，请重试');
                await putWithProgress(slot.thumbPutUrl, slot.thumbHeaders, cache.thumb.blob, (ratio) => {
                    updateUpload(item.id, { progress: 62 + Math.round(ratio * 12) });
                });
                cache.thumbDone = true;
            }

            if (atOrAfter('上传视频') && item.video && !cache.videoDone) {
                stage = '上传视频';
                updateUpload(item.id, { status: '上传视频', progress: 76 });
                if (!slot.videoPutUrl) throw new Error('服务端未返回视频上传槽，请确认后端已升级');
                if (!item.video) throw new Error('视频尚未准备好，请重试');
                await putWithProgress(slot.videoPutUrl, slot.videoHeaders || {}, item.video, (ratio) => {
                    updateUpload(item.id, { progress: 76 + Math.round(ratio * 10) });
                });
                cache.videoDone = true;
            }

            if (!cache.meta || !cache.hash || !cache.thumbHash) throw new Error('上传准备不完整，请重试');
            if (cache.meta.video && slot.videoKey) {
                throw new Error('同一张照片不能同时作为 Motion Photo 与 Live Photo 上传');
            }
            stage = '保存信息';
            updateUpload(item.id, { status: '保存信息', progress: 88 });
            const commitResult = await request<{ photo?: { tagStatus?: string } }>('/admin/photos/commit', {
                method: 'POST',
                body: {
                    photoId: slot.photoId,
                    albumId: albumId || undefined,
                    visibility,
                    originalKey: slot.originalKey,
                    thumbKey: slot.thumbKey,
                    originalFilename: file.name,
                    width: cache.width ?? bitmap?.width ?? 0,
                    height: cache.height ?? bitmap?.height ?? 0,
                    size: file.size,
                    hash: cache.hash,
                    thumbHash: cache.thumbHash,
                    dateTaken: cache.meta.dateTaken,
                    title: titleFromFilename(file.name),
                    caption: '',
                    exif: cache.meta.exif,
                    gps: cache.meta.gps,
                    city: '',
                    tags: cache.meta.tags,
                    ...(cache.meta.video ? { video: cache.meta.video } : {}),
                    ...(slot.videoKey ? { videoKey: slot.videoKey } : {})
                }
            });
            updateUpload(item.id, { status: '完成', progress: 100 });
            return { needsAi: commitResult?.photo?.tagStatus === 'pending' };
        } catch (error) {
            if (error && typeof error === 'object') {
                try {
                    Object.assign(error, { uploadStage: stage });
                } catch {
                    // 错误对象不可写时由 worker 侧兜底到项上原 failedStage
                }
            }
            if (error instanceof ApiError && error.status === 401) uploadStageCaches.delete(item.id);
            throw error;
        } finally {
            bitmap?.close();
        }
    }

    async function runUploadItems(items: UploadItem[], optionsArg: { jumpView: boolean }) {
        if (uploadRunning() || !items.length) return;
        setUploadRunning(true);
        const queue = [...items];
        let succeeded = 0;
        let pendingAi = 0;
        const worker = async () => {
            for (;;) {
                const queued = queue.shift();
                if (!queued) return;
                const fresh = uploads().find((item) => item.id === queued.id) ?? queued;
                try {
                    const outcome = await uploadOne(fresh);
                    succeeded += 1;
                    if (outcome?.needsAi) pendingAi += 1;
                } catch (error) {
                    const failedStage = stageOfError(error, fresh.failedStage);
                    const current = uploads().find((item) => item.id === queued.id);
                    updateUpload(queued.id, {
                        status: '失败',
                        error: friendlyMessage(error),
                        attempts: (current?.attempts ?? fresh.attempts ?? 0) + 1,
                        ...(failedStage ? { failedStage } : {})
                    });
                }
            }
        };
        try {
            await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
        } finally {
            setUploadRunning(false);
        }
        await options.loadLibrary();
        if (optionsArg.jumpView) {
            const albumIds = new Set(items.map((item) => item.albumId));
            if (albumIds.size === 1) {
                const [albumId] = albumIds;
                options.onUploadBatchJump(albumId || '');
            }
        }
        const failed = failedUploadsOf(uploads()).length;
        if (succeeded > 0 && pendingAi > 0) {
            options.onUploadAiReady?.(pendingAi);
            toastMessage(
                failed
                    ? `上传结束，${failed} 张失败；${pendingAi} 张已进入后台 AI 识别`
                    : `上传完成，${pendingAi} 张已开始后台 AI 识别`,
                failed ? 'error' : 'info'
            );
        } else {
            toastMessage(failed ? `上传结束，${failed} 张失败，可在队列里重试` : '上传完成', failed ? 'error' : 'info');
        }
    }

    async function startUploads() {
        if (uploadRunning()) return;
        const items = uploads().filter((item) => item.status === '排队');
        if (!items.length) return;
        await runUploadItems(items, { jumpView: true });
    }

    function retryUpload(item: UploadItem) {
        if (uploadRunning()) return;
        updateUpload(item.id, { status: '排队', progress: 0, error: undefined });
        const fresh = uploads().find((entry) => entry.id === item.id) ?? item;
        void runUploadItems([fresh], { jumpView: false });
    }

    function retryAllFailedUploads() {
        if (uploadRunning()) return;
        const failed = failedUploadsOf(uploads());
        if (!failed.length) return;
        for (const item of failed) updateUpload(item.id, { status: '排队', progress: 0, error: undefined });
        const fresh = failed
            .map((item) => uploads().find((entry) => entry.id === item.id))
            .filter((item): item is UploadItem => Boolean(item));
        void runUploadItems(fresh, { jumpView: false });
    }

    function removeUpload(item: UploadItem) {
        if (uploadRunning()) return;
        setUploads((items) => items.filter((entry) => entry.id !== item.id));
        uploadStageCaches.delete(item.id);
        void deleteUploadRecord(item.id);
    }

    function clearCompletedUploads() {
        if (uploadRunning()) return;
        const removed = uploads().filter((item) => item.status === '完成');
        setUploads((items) => items.filter((item) => item.status !== '完成'));
        for (const item of removed) {
            uploadStageCaches.delete(item.id);
            void deleteUploadRecord(item.id);
        }
    }

    function clearFailedUploads() {
        if (uploadRunning()) return;
        const removed = failedUploadsOf(uploads());
        setUploads((items) => items.filter((item) => item.status !== '失败'));
        for (const item of removed) {
            uploadStageCaches.delete(item.id);
            void deleteUploadRecord(item.id);
        }
    }

    async function restoreUploadQueue() {
        if (uploadQueueRestored) return;
        uploadQueueRestored = true;
        if (!uploadQueueIdbAvailable()) {
            warnUploadPersistOnce();
            return;
        }
        const records = await listUploadRecords();
        if (!records.length) return;
        const restored = restoredItemsFromRecords(records);
        if (!restored.length) return;
        setUploads((current) => [
            ...restored,
            ...current.filter((item) => !restored.some((entry) => entry.id === item.id))
        ]);
        setRestoredUploadCount(restored.length);
        toastMessage(`已恢复 ${restored.length} 张待上传图片，在上传队列里处理`);
    }

    function resetUploadsOnLogout() {
        setUploads([]);
        uploadStageCaches.clear();
        void clearUploadRecords();
        setUploadOpen(false);
        setDragOver(false);
    }

    onMount(() => {
        void restoreUploadQueue();

        let depth = 0;
        const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types || []).includes('Files');
        const onEnter = (event: DragEvent) => {
            if (!hasFiles(event) || !options.authed()) return;
            event.preventDefault();
            depth += 1;
            setDragOver(true);
        };
        const onOver = (event: DragEvent) => {
            if (!hasFiles(event) || !options.authed()) return;
            event.preventDefault();
        };
        const onLeave = (event: DragEvent) => {
            if (!hasFiles(event)) return;
            depth = Math.max(0, depth - 1);
            if (depth === 0) setDragOver(false);
        };
        const onDrop = (event: DragEvent) => {
            if (!hasFiles(event) || !options.authed()) return;
            event.preventDefault();
            depth = 0;
            setDragOver(false);
            const files = event.dataTransfer?.files;
            if (files?.length) queueFiles(Array.from(files));
        };
        window.addEventListener('dragenter', onEnter);
        window.addEventListener('dragover', onOver);
        window.addEventListener('dragleave', onLeave);
        window.addEventListener('drop', onDrop);
        onCleanup(() => {
            window.removeEventListener('dragenter', onEnter);
            window.removeEventListener('dragover', onOver);
            window.removeEventListener('dragleave', onLeave);
            window.removeEventListener('drop', onDrop);
        });
    });

    return {
        uploadOpen,
        setUploadOpen,
        uploads,
        uploadRunning,
        restoredUploadCount,
        dragOver,
        queueFiles,
        startUploads,
        retryUpload,
        retryAllFailedUploads,
        removeUpload,
        clearCompletedUploads,
        clearFailedUploads,
        resetUploadsOnLogout
    };
}

export { ACCEPT_ATTR };
export type UploadController = ReturnType<typeof createUploadController>;
