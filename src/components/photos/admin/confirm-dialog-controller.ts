/**
 * 自定义确认弹窗（相册删除 detach/purge 与照片批量删除）控制器。
 */
import { createMemo, createSignal } from 'solid-js';
import { friendlyMessage, type ApiClient } from './api';
import type { ConfirmState } from './state';
import type { Album } from './types';
import type { BatchState } from './types';
import type { BusyOp, ToastKind } from './controller-types';

export interface ConfirmDialogControllerOptions {
    request: ApiClient['request'];
    busyOf: (op: BusyOp) => boolean;
    begin: (op: BusyOp) => void;
    end: (op: BusyOp) => void;
    toastMessage: (text: string, kind?: ToastKind) => void;
    batch: () => BatchState | null;
    runBatch: (label: string, ids: string[], task: (id: string) => Promise<void>) => Promise<void>;
    selectedAlbumId: () => string;
    onAlbumDeletedCurrentView: (albumId: string) => void;
    onPhotoDeleted: (photoId: string) => void;
    loadLibrary: () => Promise<void>;
}

export function createConfirmDialogController(options: ConfirmDialogControllerOptions) {
    const { request, toastMessage } = options;
    const [confirmState, setConfirmState] = createSignal<ConfirmState | null>(null);
    const confirmMode = () => {
        const state = confirmState();
        return state && state.kind === 'album' ? state.mode : 'detach';
    };
    const confirmAlbum = createMemo(() => {
        const state = confirmState();
        return state && state.kind === 'album' ? state.album : null;
    });
    const confirmPhotoTitle = createMemo(() => {
        const state = confirmState();
        return state && state.kind === 'photos' ? state.title : '';
    });
    const confirmPhotoIds = createMemo(() => {
        const state = confirmState();
        return state && state.kind === 'photos' ? state.ids : [];
    });

    function requestAlbumDelete(album: Album) {
        setConfirmState({ kind: 'album', album, mode: 'detach' });
    }

    function requestPhotoDelete(ids: string[], title: string) {
        if (!ids.length) return;
        setConfirmState({ kind: 'photos', ids, title });
    }

    function setAlbumDeleteMode(mode: 'detach' | 'purge') {
        setConfirmState((state) => (state && state.kind === 'album' ? { ...state, mode } : state));
    }

    function closeConfirm() {
        if (options.busyOf('album') || options.batch() !== null) return;
        setConfirmState(null);
    }

    async function runConfirm() {
        const state = confirmState();
        if (!state) return;
        if (state.kind === 'photos') {
            if (options.batch() !== null) return;
            setConfirmState(null);
            await options.runBatch('删除照片', state.ids, async (id) => {
                await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
                options.onPhotoDeleted(id);
            });
            return;
        }
        if (options.busyOf('album')) return;
        options.begin('album');
        try {
            const purge = state.mode === 'purge';
            const result = await request<{ deletedPhotos?: number; detachedPhotos?: number; warnings?: string[] }>(
                `/admin/albums/${encodeURIComponent(state.album.id)}?deletePhotos=${purge ? '1' : '0'}`,
                { method: 'DELETE' }
            );
            if (options.selectedAlbumId() === state.album.id) options.onAlbumDeletedCurrentView(state.album.id);
            setConfirmState(null);
            await options.loadLibrary();
            if (result.warnings?.length) {
                toastMessage(`相册已删除，但有 ${result.warnings.length} 张照片未能删除：${result.warnings[0]}`, 'error');
            } else {
                toastMessage(purge ? '相册与照片已删除' : '相册已删除，照片保留为未归类');
            }
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            options.end('album');
        }
    }

    return {
        confirmState,
        setConfirmState,
        confirmMode,
        confirmAlbum,
        confirmPhotoTitle,
        confirmPhotoIds,
        requestAlbumDelete,
        requestPhotoDelete,
        setAlbumDeleteMode,
        closeConfirm,
        runConfirm
    };
}

export type ConfirmDialogController = ReturnType<typeof createConfirmDialogController>;
