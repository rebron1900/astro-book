/**
 * 新建/编辑相册弹窗表单与 slug 联动控制器。
 */
import { createSignal } from 'solid-js';
import { friendlyMessage, type ApiClient } from './api';
import { albumFormFromAlbum, buildAlbumSavePayload, emptyAlbumForm } from './forms';
import { fallbackAlbumSlug, slugifyTitle } from './format';
import { INITIAL_ALBUM_MODAL, type AlbumModalState } from './state';
import type { Album, AlbumForm, AlbumVisibility } from './types';
import type { BusyOp, ToastKind } from './controller-types';
import { autoAlbumSlug } from './view-model';

export interface AlbumDialogControllerOptions {
    request: ApiClient['request'];
    busyOf: (op: BusyOp) => boolean;
    begin: (op: BusyOp) => void;
    end: (op: BusyOp) => void;
    toastMessage: (text: string, kind?: ToastKind) => void;
    albumSlugs: () => string[];
    loadLibrary: () => Promise<void>;
    onCreatedShowAlbum: (album: Album) => void;
}

export function createAlbumDialogController(options: AlbumDialogControllerOptions) {
    const { request, toastMessage } = options;
    const [albumModal, setAlbumModal] = createSignal<AlbumModalState>(INITIAL_ALBUM_MODAL);
    const albumModalOpen = () => albumModal().kind !== 'closed';
    const editingAlbumId = () => {
        const modal = albumModal();
        return modal.kind === 'edit' ? modal.albumId : '';
    };
    const [albumForm, setAlbumForm] = createSignal<AlbumForm>(emptyAlbumForm());
    const [albumFormError, setAlbumFormError] = createSignal('');
    const [slugTouched, setSlugTouched] = createSignal(false);
    let fallbackSlugBase = '';

    function autoSlugFor(title: string): string {
        const next = autoAlbumSlug(title, options.albumSlugs(), fallbackSlugBase, fallbackAlbumSlug);
        fallbackSlugBase = next.fallbackBase;
        return next.slug;
    }

    function startCreateAlbum() {
        setAlbumModal({ kind: 'create' });
        setAlbumForm(emptyAlbumForm());
        setAlbumFormError('');
        setSlugTouched(false);
        fallbackSlugBase = '';
    }

    function startEditAlbum(album: Album) {
        setAlbumModal({ kind: 'edit', albumId: album.id });
        setSlugTouched(true);
        fallbackSlugBase = '';
        setAlbumForm(albumFormFromAlbum(album));
        setAlbumFormError('');
    }

    function closeAlbumModal() {
        setAlbumModal({ kind: 'closed' });
    }

    function updateAlbumForm(patch: Partial<AlbumForm>) {
        setAlbumForm({ ...albumForm(), ...patch });
    }

    function onAlbumTitleInput(value: string) {
        setAlbumForm((form) => {
            const next = { ...form, title: value };
            if (!editingAlbumId() && !slugTouched()) next.slug = autoSlugFor(value);
            return next;
        });
    }

    function onAlbumSlugInput(value: string) {
        if (editingAlbumId()) {
            setAlbumForm({ ...albumForm(), slug: value });
            return;
        }
        setSlugTouched(value.trim() !== '');
        setAlbumForm({ ...albumForm(), slug: value.trim() === '' ? autoSlugFor(albumForm().title) : value });
    }

    function normalizeAlbumSlugInput(value: string) {
        if (editingAlbumId()) return;
        const clean = slugifyTitle(value);
        if (!clean) {
            setSlugTouched(false);
            setAlbumForm({ ...albumForm(), slug: autoSlugFor(albumForm().title) });
            return;
        }
        if (clean !== value) setAlbumForm({ ...albumForm(), slug: clean });
    }

    async function saveAlbum(event: Event) {
        event.preventDefault();
        if (options.busyOf('album')) return;
        options.begin('album');
        setAlbumFormError('');
        try {
            const body = buildAlbumSavePayload(albumForm());
            if (editingAlbumId()) {
                await request(`/admin/albums/${encodeURIComponent(editingAlbumId())}`, { method: 'PATCH', body });
                await options.loadLibrary();
                toastMessage('相册已更新');
            } else {
                const created = await request<{ album: Album }>('/admin/albums', { method: 'POST', body });
                setAlbumModal({ kind: 'closed' });
                await options.loadLibrary();
                if (created.album) options.onCreatedShowAlbum(created.album);
                toastMessage('相册已创建');
            }
            setAlbumForm(emptyAlbumForm());
            setAlbumModal({ kind: 'closed' });
        } catch (error) {
            setAlbumFormError(friendlyMessage(error));
        } finally {
            options.end('album');
        }
    }

    return {
        albumModal,
        setAlbumModal,
        albumModalOpen,
        editingAlbumId,
        albumForm,
        albumFormError,
        setSlugTouched,
        startCreateAlbum,
        startEditAlbum,
        closeAlbumModal,
        updateAlbumForm,
        onAlbumTitleInput,
        onAlbumSlugInput,
        normalizeAlbumSlugInput,
        saveAlbum,
        setAlbumVisibility: (visibility: AlbumVisibility) => updateAlbumForm({ visibility })
    };
}

export type AlbumDialogController = ReturnType<typeof createAlbumDialogController>;
