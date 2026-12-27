/**
 * 管理台视图/筛选/排序/分页/上传目标等持久化 UI 状态与 sessionStorage 记忆。
 */
import { createEffect, createSignal } from 'solid-js';
import { UNASSIGNED_ALBUM, activeAdminFilterCount, createAdminFilters, type AdminFilters } from './filter';
import {
    ADMIN_UI_PAGE_SIZE_STEP,
    ADMIN_UI_STORAGE_KEY,
    parseAdminUiState,
    reconcileAdminUiState,
    serializeAdminUiState,
    type AdminUiState,
    type AdminView,
    type AdminLayout
} from './state';
import type { Album, SortKey } from './types';

export const PAGE_SIZE = ADMIN_UI_PAGE_SIZE_STEP;

function readStoredAdminUiState(): AdminUiState {
    try {
        return parseAdminUiState(sessionStorage.getItem(ADMIN_UI_STORAGE_KEY));
    } catch {
        return parseAdminUiState(null);
    }
}

export interface AdminUiControllerOptions {
    onClearSelection: () => void;
    onLoadHealth: () => void;
}

export function createAdminUiController(options: AdminUiControllerOptions) {
    const persistedUi = readStoredAdminUiState();
    const [view, setView] = createSignal<AdminView>(persistedUi.view);
    const viewKind = () => view().kind;
    const selectedAlbumId = () => {
        const current = view();
        return current.kind === 'album' ? current.albumId : '';
    };

    const [filters, setFilters] = createSignal<AdminFilters>(persistedUi.filters);
    const [filtersOpen, setFiltersOpen] = createSignal(false);
    const [sortKey, setSortKey] = createSignal<SortKey>(persistedUi.sortKey);
    const [sortDir, setSortDir] = createSignal<'desc' | 'asc'>(persistedUi.sortDir);
    const [layout, setLayout] = createSignal<AdminLayout>(persistedUi.layout);
    const [pageSize, setPageSize] = createSignal(persistedUi.pageSize);
    const [sidebarOpen, setSidebarOpen] = createSignal(persistedUi.sidebarOpen);
    const [uploadAlbumId, setUploadAlbumId] = createSignal(persistedUi.uploadAlbumId);
    const [uploadVisibility, setUploadVisibility] = createSignal<'public' | 'private'>(persistedUi.uploadVisibility);

    const activeFilterCount = () => activeAdminFilterCount(filters());

    const currentUiState = (): AdminUiState => ({
        view: view(),
        filters: filters(),
        sortKey: sortKey(),
        sortDir: sortDir(),
        layout: layout(),
        pageSize: pageSize(),
        sidebarOpen: sidebarOpen(),
        uploadAlbumId: uploadAlbumId(),
        uploadVisibility: uploadVisibility()
    });

    createEffect(() => {
        const text = serializeAdminUiState(currentUiState());
        try {
            sessionStorage.setItem(ADMIN_UI_STORAGE_KEY, text);
        } catch {
            // 存储不可用时静默降级为内存状态
        }
    });

    function reconcilePersistedUi(albumIds: string[]) {
        const current = currentUiState();
        const next = reconcileAdminUiState(current, albumIds);
        if (next === current) return;
        if (next.view !== current.view) setView(next.view);
        if (next.filters !== current.filters) setFilters(next.filters);
        if (next.uploadAlbumId !== current.uploadAlbumId) setUploadAlbumId(next.uploadAlbumId);
    }

    function resetPaging() {
        setPageSize(PAGE_SIZE);
    }

    function updateFilters(patch: Partial<AdminFilters>) {
        setFilters((prev) => ({ ...prev, ...patch }));
        resetPaging();
    }

    function resetFilters() {
        setFilters(createAdminFilters());
        options.onClearSelection();
        resetPaging();
    }

    function toggleFilterTag(tag: string) {
        const current = filters().tags;
        const lower = tag.toLowerCase();
        const exists = current.some((item) => item.toLowerCase() === lower);
        updateFilters({ tags: exists ? current.filter((item) => item.toLowerCase() !== lower) : [...current, tag] });
    }

    function hasSelectedTag(tag: string): boolean {
        const lower = tag.toLowerCase();
        return filters().tags.some((item) => item.toLowerCase() === lower);
    }

    function showAll() {
        setView({ kind: 'all' });
        options.onClearSelection();
        setSidebarOpen(false);
        resetPaging();
    }

    function showUnassigned() {
        setView({ kind: 'unassigned' });
        options.onClearSelection();
        setSidebarOpen(false);
        resetPaging();
    }

    function showAlbum(album: Album) {
        setView({ kind: 'album', albumId: album.id });
        options.onClearSelection();
        setSidebarOpen(false);
        resetPaging();
    }

    function showMaintenance() {
        setView({ kind: 'maintenance' });
        setSidebarOpen(false);
        options.onLoadHealth();
    }

    function changeSortKey(key: SortKey) {
        setSortKey(key);
        resetPaging();
    }

    function toggleSortDir() {
        setSortDir(sortDir() === 'desc' ? 'asc' : 'desc');
        resetPaging();
    }

    function loadMore() {
        setPageSize((size) => size + PAGE_SIZE);
    }

    return {
        view,
        setView,
        viewKind,
        selectedAlbumId,
        filters,
        setFilters,
        filtersOpen,
        setFiltersOpen,
        sortKey,
        sortDir,
        layout,
        setLayout,
        pageSize,
        sidebarOpen,
        setSidebarOpen,
        uploadAlbumId,
        setUploadAlbumId,
        uploadVisibility,
        setUploadVisibility,
        activeFilterCount,
        reconcilePersistedUi,
        resetPaging,
        updateFilters,
        resetFilters,
        toggleFilterTag,
        hasSelectedTag,
        showAll,
        showUnassigned,
        showAlbum,
        showMaintenance,
        changeSortKey,
        toggleSortDir,
        loadMore,
        setSearch: (value: string) => updateFilters({ search: value }),
        setVisibility: (value: AdminFilters['visibility']) => updateFilters({ visibility: value })
    };
}

export type AdminUiController = ReturnType<typeof createAdminUiController>;
