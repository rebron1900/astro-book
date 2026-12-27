/**
 * 照片检视器：表单草稿、上下张导航、保存、标签增删与 AI 重试、设封面。
 */
import { createMemo, createSignal, type Accessor } from 'solid-js';
import { friendlyMessage, type ApiClient } from './api';
import { addPhotoTag, buildPhotoSavePayload, emptyPhotoForm, photoFormFromPhoto, tagsOfPhoto } from './forms';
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
    loadLibrary: () => Promise<void>;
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
        options.begin('photo');
        try {
            const retryOnly = photo.tagStatus === 'failed' || photo.tagStatus === 'pending';
            const needsForce = photo.tagSource === 'manual' || tagsOfPhoto(photo).length > 0;
            const force = retryOnly ? needsForce : true;
            const result = await request<{ photo: Photo }>(`/admin/photos/${encodeURIComponent(photo.id)}/retry-tag`, {
                method: 'POST',
                body: force ? { force: true } : {}
            });
            options.patchPhoto(result.photo);
            let summary: AiRetrySummary | null = null;
            try {
                summary = await request<AiRetrySummary>('/admin/ai/process', { method: 'POST' });
            } catch {
                summary = null;
            }
            await options.loadLibrary();
            if (!summary) options.toastMessage('已重新加入打标队列');
            else if (summary.disabled) options.toastMessage('已加入打标队列，AI 打标尚未启用');
            else if (summary.skipped === 'locked') options.toastMessage('已加入队列，另一轮打标正在进行');
            else if (summary.paused) options.toastMessage('已加入打标队列，AI 打标已暂停');
            else if ((summary.tagged || 0) > 0) options.toastMessage(force ? 'AI 已重新识别并更新标签' : 'AI 打标已完成');
            else if ((summary.failed || 0) > 0) options.toastMessage('已排队，但本轮打标失败，可稍后再试', 'error');
            else options.toastMessage('已重新加入打标队列');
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

type AiRetrySummary = {
    ok?: boolean;
    tagged?: number;
    failed?: number;
    disabled?: boolean;
    paused?: boolean;
    skipped?: string;
};

export type InspectorController = ReturnType<typeof createInspectorController>;
