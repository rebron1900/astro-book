/**
 * 列表作用域 / 多维筛选 / 排序 / 可见页派生数据。
 */
import { createMemo, type Accessor } from 'solid-js';
import { adminFacetsOf, matchesAdminFilters } from './filter';
import type { Album, Photo } from './types';
import type { AdminUiController } from './ui-controller';
import type { RatingsMap } from './controller-types';
import { sortAdminPhotos } from './view-model';

export interface ListViewControllerOptions {
    ui: AdminUiController;
    albums: Accessor<Album[]>;
    photos: Accessor<Photo[]>;
    ratings: Accessor<RatingsMap>;
}

export function createListViewController(options: ListViewControllerOptions) {
    const { ui } = options;
    const currentAlbum = createMemo(() => options.albums().find((album) => album.id === ui.selectedAlbumId()) || null);
    const scoped = createMemo<Photo[]>(() => {
        const kind = ui.viewKind();
        if (kind === 'album') {
            const id = ui.selectedAlbumId();
            return options.photos().filter((photo) => (photo.albumIds || []).includes(id));
        }
        if (kind === 'unassigned') return options.photos().filter((photo) => (photo.albumIds || []).length === 0);
        return options.photos();
    });

    const albumTitleMap = createMemo<Record<string, string>>(() =>
        Object.fromEntries(options.albums().map((album) => [album.id, album.title]))
    );
    const facets = createMemo(() => adminFacetsOf(scoped(), options.ratings()));
    const filtered = createMemo<Photo[]>(() => {
        const current = ui.filters();
        const context = { ratings: options.ratings(), albumTitles: albumTitleMap() };
        return scoped().filter((photo) => matchesAdminFilters(photo, current, context));
    });

    const sorted = createMemo<Photo[]>(() => sortAdminPhotos(filtered(), ui.sortKey(), ui.sortDir()));
    const visible = createMemo<Photo[]>(() => sorted().slice(0, ui.pageSize()));
    const targetAlbumOfView = createMemo(() => (ui.viewKind() === 'album' ? currentAlbum() : null));

    function viewTitle(): string {
        if (ui.viewKind() === 'maintenance') return '发布与维护';
        if (ui.viewKind() === 'unassigned') return '未归类';
        if (ui.viewKind() === 'album') return currentAlbum()?.title || '相册';
        return '全部照片';
    }

    return {
        currentAlbum,
        scoped,
        facets,
        filtered,
        sorted,
        visible,
        targetAlbumOfView,
        viewTitle
    };
}

export type ListViewController = ReturnType<typeof createListViewController>;
