/**
 * 照片检视器：表单草稿、上下张导航、保存、标签增删与 AI 重试、设封面。
 */
import { createMemo, createSignal, type Accessor } from 'solid-js';
import { formatAiPauseReason, formatDurationCompact } from './ai-drain';
import { friendlyMessage, type ApiClient } from './api';
import { addPhotoTag, buildPhotoSavePayload, emptyPhotoForm, isPhotoFormDirty, photoFormFromPhoto, tagsOfPhoto } from './forms';
import type { Photo, PhotoForm } from './types';
import type { BusyOp, ToastKind } from './controller-types';

export interface InspectorControllerOptions {
    request: ApiClient['request'];
    busyOf: (op: BusyOp) => boolean;
    begin: (op: BusyOp) => void;
    end: (op: BusyOp) => void;
    toastMessage: (text: string, kind?: ToastKind) => void;
    photos: Accessor<Photo[]>;
    sorted: Accessor<Photo[]>;
    patchPhoto: (next: Photo) => void;
    loadAlbums: () => Promise<void>;
    loadLibrary: (options?: { silent?: boolean }) => Promise<void>;
    onStartAiDrain?: () => void;
}

export function createInspectorController(options: InspectorControllerOptions) {
    const { request } = options;
    const [inspectorId, setInspectorId] = createSignal('');
    const [photoForm, setPhotoForm] = createSignal<PhotoForm>(emptyPhotoForm());
    const [tagDraft, setTagDraft] = createSignal('');

    const inspectorPhoto = createMemo(() => options.photos().find((photo) => photo.id === inspectorId()) || null);
    const inspectorOpen = createMemo(() => inspectorId() !== '' && inspectorPhoto() !== null);
    const inspectorIndex = createMemo(() => options.sorted().findIndex((photo) => photo.id === inspectorId()));

    function openInspector(photo: Photo) {
        setInspectorId(photo.id);
        setPhotoForm(photoFormFromPhoto(photo));
        setTagDraft('');
    }

    function closeInspector() {
        setInspectorId('');
    }

    function navigateInspector(delta: number) {
        const list = options.sorted();
        const index = list.findIndex((photo) => photo.id === inspectorId());
        const target = index >= 0 ? list[index + delta] : undefined;
        if (target) openInspector(target);
    }

    function patchPhotoForm(patch: Partial<PhotoForm>) {
        setPhotoForm({ ...photoForm(), ...patch });
    }

    function patchPhotoFormField<K extends keyof PhotoForm>(key: K, value: PhotoForm[K]) {
        setPhotoForm((prev) => ({ ...prev, [key]: value }));
    }

    async function savePhoto() {
        const photo = inspectorPhoto();
        if (!photo || options.busyOf('photo')) return;
        options.begin('photo');
        try {
            const body = buildPhotoSavePayload(photo, photoForm());
            const result = await request<{ photo: Photo }>(`/admin/photos/${encodeURIComponent(photo.id)}`, {
                method: 'PATCH',
                body
            });
            options.patchPhoto(result.photo);
            await options.loadAlbums();
            options.toastMessage('照片信息已保存');
        } catch (error) {
            options.toastMessage(friendlyMessage(error), 'error');
        } finally {
            options.end('photo');
        }
    }

    function addTagDraft() {
        setPhotoForm((prev) => ({ ...prev, tags: addPhotoTag(prev.tags, tagDraft()) }));
        setTagDraft('');
    }

    async function retryTag(photo: Photo) {
        if (options.busyOf('photo')) return;
        const wasDirty = inspectorId() === photo.id && isPhotoFormDirty(photo, photoForm());
        options.begin('photo');
        try {
            const retryOnly = photo.tagStatus === 'failed' || photo.tagStatus === 'pending';
            const needsForce = photo.tagSource === 'manual' || tagsOfPhoto(photo).length > 0;
            const force = retryOnly ? needsForce : true;
            const result = await request<RetryTagResponse>(`/admin/photos/${encodeURIComponent(photo.id)}/retry-tag`, {
                method: 'POST',
                body: { ...(force ? { force: true } : {}), immediate: true }
            });
            options.patchPhoto(result.photo);
            const isDirtyNow = inspectorId() === photo.id && (wasDirty || isPhotoFormDirty(photo, photoForm()));
            if (inspectorId() === photo.id && !isDirtyNow) {
                setPhotoForm(photoFormFromPhoto(result.photo));
            }
            if (result.immediate) {
                void options.loadLibrary({ silent: true });
                if (result.outcome === 'tagged') {
                    const timing =
                        typeof result.latencyMs === 'number' && result.latencyMs > 0
                            ? `（${formatDurationCompact(result.latencyMs)}）`
                            : '';
                    options.toastMessage(force ? `AI 重新识别完成${timing}` : `AI 打标完成${timing}`);
                } else {
                    const detail = result.error ? `：${result.error}` : '';
                    options.toastMessage(`单张 AI 识别失败${detail}`, 'error');
                }
                return;
            }
            if (result.reason === 'ai_disabled') {
                options.toastMessage('已插到队头，AI 打标尚未启用');
            } else if (result.reason === 'ai_not_configured') {
                options.toastMessage('已插到队头，AI 接口尚未配置');
            } else if (result.outcome === 'paused') {
                options.toastMessage(`已插到队头，AI 打标已暂停（${formatAiPauseReason(result.reason)}）`, 'error');
            } else if (result.reason === 'locked') {
                options.toastMessage('当前有批量任务正在运行，已插到队头等待处理');
                options.onStartAiDrain?.();
            } else {
                options.toastMessage('已插到队头，正在等待后台处理');
                options.onStartAiDrain?.();
            }
        } catch (error) {
            options.toastMessage(friendlyMessage(error), 'error');
        } finally {
            options.end('photo');
        }
    }

    async function setCover(albumId: string) {
        const photo = inspectorPhoto();
        if (!photo || !albumId || options.busyOf('photo')) return;
        options.begin('photo');
        try {
            await request(`/admin/albums/${encodeURIComponent(albumId)}`, {
                method: 'PATCH',
                body: { coverPhotoId: photo.id }
            });
            await options.loadAlbums();
            options.toastMessage('已设为相册封面');
        } catch (error) {
            options.toastMessage(friendlyMessage(error), 'error');
        } finally {
            options.end('photo');
        }
    }

    function clearIfInspecting(id: string) {
        if (inspectorId() === id) setInspectorId('');
    }

    return {
        inspectorId,
        setInspectorId,
        photoForm,
        setPhotoForm,
        tagDraft,
        setTagDraft,
        inspectorPhoto,
        inspectorOpen,
        inspectorIndex,
        openInspector,
        closeInspector,
        navigateInspector,
        patchPhotoForm,
        patchPhotoFormField,
        savePhoto,
        addTagDraft,
        retryTag,
        setCover,
        clearIfInspecting
    };
}

type RetryTagResponse = {
    ok?: boolean;
    photo: Photo;
    immediate?: boolean;
    queued?: boolean;
    outcome?: 'tagged' | 'failed' | 'paused';
    reason?: string;
    error?: string;
    model?: string;
    viaFallback?: boolean;
    latencyMs?: number;
    thumbMs?: number;
    modelMs?: number;
};

export type InspectorController = ReturnType<typeof createInspectorController>;
