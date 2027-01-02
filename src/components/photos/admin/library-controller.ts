/**
 * 管理台图库数据（相册、照片、评分、健康检查、发布/备份/恢复）控制器。
 */
import { createMemo, createSignal } from 'solid-js';
import { friendlyMessage, withErrorToast, type ApiClient } from './api';
import { formatBytes } from './format';
import type { Album, Health, Photo } from './types';
import type { BusyOp, RatingsMap, ToastKind } from './controller-types';

export interface LibraryControllerOptions {
    request: ApiClient['request'];
    toastMessage: (text: string, kind?: ToastKind) => void;
    busyOf: (op: BusyOp) => boolean;
    begin: (op: BusyOp) => void;
    end: (op: BusyOp) => void;
    reconcilePersistedUi: (albumIds: string[]) => void;
    filterSelectedToLoaded: (list: Photo[]) => void;
    isMaintenanceView: () => boolean;
}

export function createLibraryController(options: LibraryControllerOptions) {
    const { request } = options;
    const [albums, setAlbums] = createSignal<Album[]>([]);
    const [photos, setPhotos] = createSignal<Photo[]>([]);
    const [loading, setLoading] = createSignal(false);
    const [loadError, setLoadError] = createSignal('');
    const [ratings, setRatings] = createSignal<RatingsMap>({});
    const [ratingsState, setRatingsState] = createSignal<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const [health, setHealth] = createSignal<Health | null>(null);
    const [healthError, setHealthError] = createSignal('');
    const [publishResult, setPublishResult] = createSignal('');
    const [backupResult, setBackupResult] = createSignal('');
    const [restoreKey, setRestoreKey] = createSignal('backups/latest.json');
    const [restoreConfirm, setRestoreConfirm] = createSignal('');

    let loadSeq = 0;
    let loadAbort: AbortController | null = null;

    const albumById = createMemo(() => new Map(albums().map((album) => [album.id, album])));
    const unassignedCount = createMemo(() => photos().filter((photo) => (photo.albumIds || []).length === 0).length);
    const publicCount = createMemo(() => photos().filter((photo) => photo.visibility === 'public').length);
    const privateCount = createMemo(() => photos().filter((photo) => photo.visibility === 'private').length);

    function abortAndClearLibrary() {
        loadAbort?.abort();
        loadSeq += 1;
        setPhotos([]);
        setAlbums([]);
    }

    async function loadLibrary(loadOptions?: { silent?: boolean }) {
        const silent = loadOptions?.silent === true;
        loadAbort?.abort();
        const controller = new AbortController();
        loadAbort = controller;
        const seq = ++loadSeq;
        if (!silent) {
            setLoading(true);
            setLoadError('');
        }
        try {
            const albumResult = await request<{ albums: Album[] }>('/admin/albums', { signal: controller.signal });
            if (seq !== loadSeq) return;
            setAlbums(albumResult.albums || []);
            options.reconcilePersistedUi((albumResult.albums || []).map((album) => album.id));

            const list: Photo[] = [];
            let cursor: number | null = 0;
            let pages = 0;
            while (cursor !== null && pages < 60) {
                const result: { photos?: Photo[]; nextCursor?: number | null } = await request<
                    { photos?: Photo[]; nextCursor?: number | null }
                >(`/admin/photos?limit=200&cursor=${cursor}`, { signal: controller.signal });
                if (seq !== loadSeq) return;
                list.push(...(result.photos || []));
                cursor = typeof result.nextCursor === 'number' ? result.nextCursor : null;
                pages += 1;
            }
            setPhotos(list);
            if (options.isMaintenanceView()) void loadHealth();
            options.filterSelectedToLoaded(list);
            if (cursor !== null) options.toastMessage('照片数量超过 12000 张，列表只加载了前 12000 张', 'error');
        } catch (error) {
            if (controller.signal.aborted) return;
            if (!silent && seq === loadSeq) setLoadError(friendlyMessage(error));
        } finally {
            if (loadAbort === controller) loadAbort = null;
            if (!silent && seq === loadSeq) setLoading(false);
        }
    }

    async function loadAlbums() {
        const result = await withErrorToast(
            (text) => options.toastMessage(text, 'error'),
            () => request<{ albums: Album[] }>('/admin/albums')
        );
        if (result) setAlbums(result.albums || []);
    }

    async function loadRatings() {
        if (ratingsState() === 'loading') return;
        setRatingsState('loading');
        try {
            const result = await request<{ ok?: boolean; ratings?: RatingsMap }>('/ratings', { auth: false });
            setRatings(result.ratings || {});
            setRatingsState('ready');
        } catch {
            setRatingsState('error');
        }
    }

    async function loadHealth() {
        if (options.busyOf('health')) return;
        options.begin('health');
        setHealthError('');
        try {
            const result = await request<Health>('/health', { auth: false });
            setHealth(result);
        } catch (error) {
            setHealthError(friendlyMessage(error));
        } finally {
            options.end('health');
        }
    }

    function patchPhoto(next: Photo) {
        setPhotos((list) => list.map((photo) => (photo.id === next.id ? { ...photo, ...next } : photo)));
    }

    async function publish(immediate: boolean) {
        if (options.busyOf('publish')) return;
        options.begin('publish');
        try {
            const result = await request<{ via?: string; status?: number; warnings?: string[] }>('/admin/publish', {
                method: 'POST',
                body: { immediate }
            });
            const text = `${immediate ? '立即发布' : '排队发布'}已提交${
                result.warnings?.length ? `；有 ${result.warnings.length} 条告警：${result.warnings.join('；')}` : ''
            }`;
            setPublishResult(text);
            options.toastMessage(text);
        } catch (error) {
            setPublishResult(`发布失败：${friendlyMessage(error)}`);
            options.toastMessage(`发布失败：${friendlyMessage(error)}`, 'error');
        } finally {
            options.end('publish');
        }
    }

    async function backup() {
        if (options.busyOf('backup')) return;
        options.begin('backup');
        try {
            const result = await request<{ key: string; photoCount: number; albumCount: number; bytes?: number }>('/admin/backup', {
                method: 'POST'
            });
            const text = `备份完成：${result.key}（${result.albumCount} 个相册 / ${result.photoCount} 张照片${result.bytes ? ` / ${formatBytes(result.bytes)}` : ''}）`;
            setBackupResult(text);
            options.toastMessage(text);
            void loadHealth();
        } catch (error) {
            setBackupResult(`备份失败：${friendlyMessage(error)}`);
            options.toastMessage(`备份失败：${friendlyMessage(error)}`, 'error');
        } finally {
            options.end('backup');
        }
    }

    async function restore() {
        if (restoreConfirm() !== 'RESTORE_OVERWRITE') {
            options.toastMessage('恢复确认词必须是 RESTORE_OVERWRITE', 'error');
            return;
        }
        if (options.busyOf('restore')) return;
        options.begin('restore');
        try {
            const result = await request<{ restoredFrom: string; preRestoreBackup: string; albums: number; photos: number }>(
                '/admin/restore',
                { method: 'POST', body: { backupKey: restoreKey(), confirm: restoreConfirm() } }
            );
            setRestoreConfirm('');
            await loadLibrary();
            await loadHealth();
            options.toastMessage(`已恢复 ${result.albums} 个相册 / ${result.photos} 张照片；恢复前快照：${result.preRestoreBackup}`);
        } catch (error) {
            options.toastMessage(friendlyMessage(error), 'error');
        } finally {
            options.end('restore');
        }
    }

    return {
        albums,
        setAlbums,
        photos,
        setPhotos,
        loading,
        loadError,
        ratings,
        ratingsState,
        health,
        setHealth,
        healthError,
        publishResult,
        backupResult,
        restoreKey,
        setRestoreKey,
        restoreConfirm,
        setRestoreConfirm,
        albumById,
        unassignedCount,
        publicCount,
        privateCount,
        abortAndClearLibrary,
        loadLibrary,
        loadAlbums,
        loadRatings,
        loadHealth,
        patchPhoto,
        publish,
        backup,
        restore
    };
}

export type LibraryController = ReturnType<typeof createLibraryController>;
