/**
 * 相册浏览器：两视图（漫游画布 / 照片地图）+ 博客风格筛选。
 *
 * - 默认与首屏都是漫游画布，`?view=map` 才进照片地图；历史遗留的
 *   `?view=masonry|list|canvas` 一律落到漫游画布并清掉该参数；
 * - 画布由 photo-canvas.ts 负责，排列（照片墙/颜色/日期/相机/相册）在底部 Dock 切换；
 * - 点击任意照片打开独立 photo-lightbox.ts；
 * - 筛选面板的开合与图标提示分别在 explorer/filter-panel.ts、explorer/tooltips.ts。
 */
import { onPageLoad } from './mount';
import { createCanvasController, type CanvasController } from './photo-canvas';
import { createPhotoMapController, type PhotoMapController } from './photo-map';
import { closePhotoLightbox, openPhotoLightbox, resetPhotoLightbox } from './photo-lightbox';
import { createExplorerTooltips, type TipInstance } from './explorer/tooltips';
import { createFilterPanel } from './explorer/filter-panel';
import { albumFromSearch, photoIdFromSearch, photosUrlWithAlbum, photosUrlWithPhoto } from '../utils/photo-url';
import { matchesPhotoFilters, sortPhotos, type PhotoFilterState } from '../photos/filter';
import { resolveLightboxList } from '../photos/lightbox-scope';
import type { PhotoItem, PhotoSortOrder } from '../photos/types';
import { getCachedRatingsSnapshot, loadAllRatings, RATING_CHANGE_EVENT, seedRatingsSnapshot } from './photo-ratings';

type View = 'canvas' | 'map';
type SortOrder = PhotoSortOrder;
type FilterKey = 'year' | 'camera' | 'lens' | 'focal' | 'rating';
type Filters = PhotoFilterState;

/** 保留 Astro ClientRouter 写在 history.state 里的 index/scroll，只叠加自己的键。 */
const mergeHistoryState = (patch: Record<string, unknown>) => ({ ...(window.history.state || {}), ...patch });

function initRoot(root: HTMLElement): (() => void) | void {
    const dataNode = root.querySelector<HTMLScriptElement>('[data-photo-data]');
    if (!dataNode?.textContent) return;
    let all: PhotoItem[] = [];
    try {
        all = JSON.parse(dataNode.textContent) as PhotoItem[];
    } catch {
        return;
    }
    if (!Array.isArray(all)) return;

    let albumTitles: Record<string, string> = {};
    try {
        albumTitles = JSON.parse(root.querySelector<HTMLScriptElement>('[data-album-data]')?.textContent || '{}');
    } catch {
        albumTitles = {};
    }
    try {
        const seedRaw = root.querySelector<HTMLScriptElement>('[data-rating-data]')?.textContent;
        if (seedRaw) seedRatingsSnapshot(JSON.parse(seedRaw));
    } catch {
        // 快照损坏时忽略，仍可走接口实时数据
    }

    const canvas = root.querySelector<HTMLElement>('[data-canvas]');
    const mapRoot = root.querySelector<HTMLElement>('[data-photo-map-view]');
    const filterPanel = root.querySelector<HTMLElement>('[data-filter-panel]');
    const filterToggles = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-filter-toggle]'));
    const filterBadges = Array.from(root.querySelectorAll<HTMLElement>('[data-filter-badge]'));
    const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-btn]'));
    const searchInput = root.querySelector<HTMLInputElement>('[data-filter-search]');
    const resetButton = root.querySelector<HTMLButtonElement>('[data-filter-reset]');

    const abort = new AbortController();
    const signal = abort.signal;
    const albumSlugs = Object.keys(albumTitles);
    const rootTitle = root.dataset.rootTitle || '相册';
    const albumTabsMode = root.dataset.albumTabsMode === 'link' ? 'link' : 'filter';
    const urlParams = new URLSearchParams(window.location.search);
    const filters: Filters = {
        search: urlParams.get('search') || '',
        album:
            albumTabsMode === 'link'
                ? root.dataset.activeAlbum || ''
                : albumFromSearch(window.location.search, albumSlugs),
        year: urlParams.get('year') || '',
        camera: urlParams.get('camera') || '',
        lens: urlParams.get('lens') || '',
        focal: urlParams.get('focal') || '',
        rating: urlParams.get('rating') || '',
        tags: (urlParams.get('tags') || '').split(',').map((t) => t.trim()).filter(Boolean),
        tagMode: urlParams.get('tagMode') === 'and' ? 'and' : 'or'
    };
    let sortOrder: SortOrder = urlParams.get('sort') === 'oldest' ? 'oldest' : 'newest';
    let view: View = 'canvas';
    let filtered: PhotoItem[] = [];
    let clearFilterTip: TipInstance | null = null;

    const canvasTitleNode = canvas?.querySelector<HTMLElement>('[data-canvas-title]') ?? null;
    const canvasFiltersNode = canvas?.querySelector<HTMLElement>('[data-canvas-filters]') ?? null;
    const canvasTotalNode = canvas?.querySelector<HTMLElement>('[data-canvas-total]') ?? null;
    const canvasClearBtn = canvas?.querySelector<HTMLButtonElement>('[data-canvas-clear]') ?? null;
    const canvasEmptyNode = canvas?.querySelector<HTMLElement>('[data-canvas-empty]') ?? null;
    const mapTotalNode = mapRoot?.querySelector<HTMLElement>('[data-photo-map-total]') ?? null;
    const baseCanvasTitle = canvasTitleNode?.textContent?.trim() || root.dataset.rootTitle || '相册';

    const filterPanelCtl = createFilterPanel({
        panel: filterPanel,
        toggles: filterToggles,
        closeButton: root.querySelector<HTMLButtonElement>('[data-filter-close]'),
        signal
    });

    let canvasController: CanvasController | null = null;
    canvasController = canvas
        ? createCanvasController(canvas, {
              albumTitles,
              onOpen: (photoId, scopePhotoIds) => openById(photoId, true, scopePhotoIds),
              // 漫游画布里的 Esc 不再跳转视图：拉回居中鸟瞰即可
              onExit: () => canvasController?.resetCamera(),
              getSortOrder: () => sortOrder,
              onSortToggle: () => setSortOrder(sortOrder === 'newest' ? 'oldest' : 'newest')
          })
        : null;

    const mapController: PhotoMapController | null = mapRoot
        ? createPhotoMapController(mapRoot, {
              onOpen: (photoId) => openById(photoId)
          })
        : null;

    function setActiveView(next: View) {
        view = next;
        for (const button of viewButtons) {
            const active = button.dataset.viewBtn === next;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
        }
        for (const panel of Array.from(root.querySelectorAll<HTMLElement>('[data-view-panel]'))) {
            panel.hidden = panel.dataset.viewPanel !== next;
        }
        document.documentElement.classList.add('photos-canvas-active');
        if (next === 'map') {
            filterPanelCtl.setOpen(false);
            if (filterPanel && mapRoot && filterPanel.parentElement !== mapRoot) mapRoot.appendChild(filterPanel);
            mapController?.setPhotos(filtered);
            mapController?.activate();
            canvasController?.deactivate();
        } else {
            if (filterPanel && canvas && filterPanel.parentElement !== canvas) canvas.appendChild(filterPanel);
            // 先喂照片再激活：setPhotos 在未激活时是空操作，激活后只重建一次
            canvasController?.setPhotos(filtered);
            canvasController?.activate();
            mapController?.deactivate();
        }
        const url = new URL(window.location.href);
        if (next === 'map') url.searchParams.set('view', 'map');
        else url.searchParams.delete('view');
        window.history.replaceState(window.history.state, '', url);
    }

    /** 画布分组标题上的排序切换与筛选面板里的「最新/最早」保持同一份状态。 */
    function setSortOrder(next: SortOrder) {
        sortOrder = next;
        // 筛选面板在漫游模式会被搬进 canvas（canvas 又挂在 body 下），这里用 document 查
        for (const chip of Array.from(
            document.querySelectorAll<HTMLButtonElement>('[data-filter-group="sort"] [data-filter-value]')
        )) {
            chip.classList.toggle('is-active', (chip.dataset.filterValue || 'newest') === next);
        }
        applyFilters();
    }

    /** 相册筛选统一入口：更新 chips、过滤结果，并把 ?album= 同步进 history。 */
    function setAlbumFilter(slug: string, push = true) {
        const active = slug && albumTitles[slug] ? slug : '';
        filters.album = active;
        syncAlbumChips();
        applyFilters();
        if (push) {
            window.history.pushState(mergeHistoryState({ album: active }), '', photosUrlWithAlbum(window.location.href, active));
        }
    }

    const syncFilterBadge = () => {
        const albumActive = albumTabsMode === 'link' ? '' : filters.album;
        const count = [
            filters.search,
            albumActive,
            filters.year,
            filters.camera,
            filters.lens,
            filters.focal,
            filters.rating || '',
            filters.tags.length > 0 ? 'tags' : '',
            sortOrder === 'oldest' ? 'oldest' : ''
        ].filter(Boolean).length;
        for (const badge of filterBadges) {
            badge.hidden = count === 0;
            badge.textContent = String(count);
        }
    };

    const syncCanvasTopbar = () => {
        if (!canvas) return;
        const activeAlbum = albumTabsMode === 'link' ? '' : filters.album;
        if (canvasTitleNode) {
            canvasTitleNode.textContent = activeAlbum ? albumTitles[activeAlbum] || activeAlbum : baseCanvasTitle;
        }
        if (clearFilterTip) {
            clearFilterTip.setContent(activeAlbum ? `返回全部${rootTitle}` : '清空筛选');
        }
        const canvasBack = canvas?.querySelector<HTMLElement>('.canvas-back-mobile') ?? null;
        if (canvasBack) {
            canvasBack.setAttribute('aria-label', activeAlbum ? `返回全部${rootTitle}` : '返回博客首页');
        }
        const parts: string[] = [];
        if (filters.year) parts.push(`${filters.year}年`);
        if (filters.camera) parts.push(filters.camera);
        if (filters.lens) parts.push(filters.lens);
        if (filters.focal) parts.push(filters.focal);
        if (filters.rating) parts.push(filters.rating === '0' ? '未评分' : `${filters.rating} 星`);
        if (filters.tags.length > 0) {
            const shownTags = filters.tags.slice(0, 2).join(' / ');
            parts.push(filters.tags.length > 2 ? `标签 ${shownTags} +${filters.tags.length - 2}` : `标签 ${shownTags}`);
        }
        if (filters.search) parts.push(`“${filters.search}”`);
        if (sortOrder === 'oldest') parts.push('最早优先');

        const hasFilter = Boolean(activeAlbum || parts.length > 0);
        if (canvasFiltersNode) {
            if (parts.length > 0) {
                const shown = parts.slice(0, 2).join(' · ');
                canvasFiltersNode.textContent = parts.length > 2 ? `${shown} +${parts.length - 2}` : shown;
                canvasFiltersNode.title = parts.join(' · ');
                canvasFiltersNode.hidden = false;
            } else {
                canvasFiltersNode.textContent = '';
                canvasFiltersNode.title = '';
                canvasFiltersNode.hidden = true;
            }
        }
        const total = hasFilter ? `${filtered.length} / ${all.length} 张` : `${all.length} 张`;
        if (canvasTotalNode) canvasTotalNode.textContent = total;
        // 地图顶栏的张数跟同一份筛选结果同步（地点数由地图控制器单独维护）
        if (mapTotalNode) mapTotalNode.textContent = total;
        if (canvasClearBtn) canvasClearBtn.hidden = !hasFilter;
        if (canvasEmptyNode) {
            // 0 张照片由 SSR 的空态负责；这里只提示「筛选后没结果」
            canvasEmptyNode.hidden = all.length === 0 || filtered.length > 0;
        }
    };

    const applyFilters = () => {
        const ratings = getCachedRatingsSnapshot().ratings;
        filtered = sortPhotos(
            all.filter((photo) => matchesPhotoFilters(photo, filters, ratings)),
            sortOrder
        );
        syncFilterBadge();
        syncCanvasTopbar();
        if (view === 'canvas') {
            canvasController?.setPhotos(filtered);
        } else if (view === 'map') {
            mapController?.setPhotos(filtered);
        }
    };

    function openById(photoId: string, push = true, scopePhotoIds?: string[]) {
        const selection = resolveLightboxList(filtered, photoId, scopePhotoIds);
        if (!selection) {
            closePhotoLightbox();
            return;
        }
        // 灯箱是独立的全屏层：先暂停 WebGL 渲染循环，关闭时再恢复
        canvasController?.pause();
        openPhotoLightbox(selection.list, selection.index, albumTitles, {
            onAlbumSelect: (slug) => {
                closePhotoLightbox();
                setAlbumFilter(slug, true);
            },
            onTagSelect: (tag) => {
                closePhotoLightbox();
                setTagFilter([tag]);
            }
        });
        if (push) {
            window.history.pushState(mergeHistoryState({ photo: photoId }), '', photosUrlWithPhoto(window.location.href, photoId));
        }
    }

    canvasClearBtn?.addEventListener(
        'click',
        () => {
            resetButton?.click();
        },
        { signal }
    );

    // 相册筛选时，移动端左上角返回键直接清空相册筛选（不离开 /photos/）
    canvas?.querySelectorAll<HTMLElement>('.canvas-back-mobile').forEach((button) => {
        button.addEventListener(
            'click',
            (event) => {
                if (!filters.album || albumTabsMode === 'link') return;
                event.preventDefault();
                setAlbumFilter('', true);
            },
            { signal }
        );
    });

    // 视图切换（漫游 ⇄ 地图）
    for (const button of viewButtons) {
        button.addEventListener('click', () => {
            const next = button.dataset.viewBtn === 'map' ? 'map' : 'canvas';
            if (next === view) return;
            setActiveView(next);
        });
    }

    // 地图模式：Esc 回到漫游画布（筛选面板开着时先由 filter-panel 关面板并吃掉按键）
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Escape' || view !== 'map') return;
            if (filterPanelCtl.isOpen()) return;
            setActiveView('canvas');
        },
        { signal }
    );

    // 全站统一 tippy：画布与灯箱里的纯图标/隐性交互控件
    const tooltips = createExplorerTooltips();
    clearFilterTip = tooltips.addTip(canvasClearBtn, '清空筛选');
    syncCanvasTopbar();

    // 筛选芯片：每组单选
    /** 相册 chips 可能随口面板被搬进 canvas，用 document 查；供初始、切换、重置、前进后退共用。 */
    function syncAlbumChips() {
        for (const chip of Array.from(
            document.querySelectorAll<HTMLButtonElement>('[data-filter-group="album"] [data-filter-value]')
        )) {
            chip.classList.toggle('is-active', (chip.dataset.filterValue || '') === filters.album);
        }
    }

    /** 标签多选：chip 可多选，mode 为任一（OR）/ 全部（AND）。 */
    function syncTagChips() {
        const selected = new Set(filters.tags.map((tag) => tag.toLowerCase()));
        for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tag-value]'))) {
            chip.classList.toggle('is-active', selected.has((chip.dataset.tagValue || '').toLowerCase()));
        }
        for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tag-mode]'))) {
            chip.classList.toggle('is-active', (chip.dataset.tagMode === 'and' ? 'and' : 'or') === filters.tagMode);
        }
    }

    /** 灯箱点标签：关闭灯箱并只保留这一个标签筛选。 */
    function setTagFilter(tags: string[]) {
        filters.tags = [...new Set(tags.filter(Boolean))];
        filters.tagMode = 'or';
        syncTagChips();
        applyFilters();
    }

    for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tag-value]'))) {
        chip.addEventListener(
            'click',
            () => {
                const value = chip.dataset.tagValue || '';
                if (!value) return;
                filters.tags = filters.tags.includes(value) ? filters.tags.filter((tag) => tag !== value) : [...filters.tags, value];
                syncTagChips();
                applyFilters();
            },
            { signal }
        );
    }
    for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tag-mode]'))) {
        chip.addEventListener(
            'click',
            () => {
                filters.tagMode = chip.dataset.tagMode === 'and' ? 'and' : 'or';
                syncTagChips();
                applyFilters();
            },
            { signal }
        );
    }
    syncTagChips();

    for (const group of Array.from(root.querySelectorAll<HTMLElement>('[data-filter-group]'))) {
        const key = group.dataset.filterGroup || '';
        const chips = Array.from(group.querySelectorAll<HTMLButtonElement>('[data-filter-value]'));
        for (const chip of chips) {
            chip.addEventListener('click', () => {
                const value = chip.dataset.filterValue || '';
                for (const item of chips) item.classList.toggle('is-active', item === chip);
                if (key === 'sort') {
                    setSortOrder((value || 'newest') as SortOrder);
                    return;
                }
                if (key === 'album') {
                    setAlbumFilter(value, true);
                    return;
                }
                filters[key as FilterKey] = value;
                applyFilters();
            });
        }
    }
    syncAlbumChips();

    /** 把当前 URL 的筛选参数回填到状态（初始加载与 popstate 共用）。 */
    function readFiltersFromUrl() {
        const params = new URLSearchParams(window.location.search);
        filters.search = params.get('search') || '';
        filters.album = albumTabsMode === 'link' ? root.dataset.activeAlbum || '' : albumFromSearch(window.location.search, albumSlugs);
        filters.year = params.get('year') || '';
        filters.camera = params.get('camera') || '';
        filters.lens = params.get('lens') || '';
        filters.focal = params.get('focal') || '';
        filters.rating = params.get('rating') || '';
        filters.tags = (params.get('tags') || '')
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean);
        filters.tagMode = params.get('tagMode') === 'and' ? 'and' : 'or';
        sortOrder = params.get('sort') === 'oldest' ? 'oldest' : 'newest';
    }

    /** 把状态回到搜索框与所有 chips（搜索/单选组/标签/相册）。 */
    function syncFilterUi() {
        if (searchInput) searchInput.value = filters.search;
        for (const group of Array.from(root.querySelectorAll<HTMLElement>('[data-filter-group]'))) {
            const key = group.dataset.filterGroup || '';
            const currentValue = key === 'sort' ? sortOrder : key === 'album' ? filters.album : (filters as unknown as Record<string, unknown>)[key];
            for (const chip of Array.from(group.querySelectorAll<HTMLButtonElement>('[data-filter-value]'))) {
                chip.classList.toggle('is-active', (chip.dataset.filterValue || '') === String(currentValue ?? ''));
            }
        }
        syncAlbumChips();
        syncTagChips();
    }

    // URL 初始筛选回填到搜索框与 chips（支持文章内 photos 短代码「查看全部」带条件跳转）
    syncFilterUi();

    searchInput?.addEventListener(
        'input',
        () => {
            filters.search = searchInput.value || '';
            syncFilterBadge();
            applyFilters();
        },
        { signal }
    );

    resetButton?.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        filters.search = '';
        filters.year = '';
        filters.camera = '';
        filters.lens = '';
        filters.focal = '';
        filters.rating = '';
        filters.tags = [];
        filters.tagMode = 'or';
        sortOrder = 'newest';
        if (albumTabsMode !== 'link') filters.album = '';
        for (const group of Array.from(root.querySelectorAll<HTMLElement>('[data-filter-group]'))) {
            const key = group.dataset.filterGroup;
            for (const chip of Array.from(group.querySelectorAll<HTMLButtonElement>('[data-filter-value]'))) {
                const isDefault = key === 'sort' ? chip.dataset.filterValue === 'newest' : chip.dataset.filterValue === '';
                chip.classList.toggle('is-active', isDefault);
            }
        }
        syncTagChips();
        applyFilters();
        if (albumTabsMode !== 'link') {
            window.history.pushState(mergeHistoryState({ album: '' }), '', photosUrlWithAlbum(window.location.href, ''));
        }
    });

    applyFilters();

    // 只有 ?view=map 才进地图；masonry/list/canvas 等历史参数一律回落漫游画布并清 URL
    const queryView = new URLSearchParams(window.location.search).get('view');
    setActiveView(queryView === 'map' ? 'map' : 'canvas');

    // ?p=<photoId> / ?photo=<id> 自动打开（不新增 history）
    let autoTimer = 0;
    const initialPhotoId = photoIdFromSearch(window.location.search);
    if (initialPhotoId) {
        autoTimer = window.setTimeout(() => openById(initialPhotoId, false), 160);
    }

    // 关闭灯箱时把 ?p 从地址栏移除；popstate 时还原相册与灯箱
    document.addEventListener(
        'photo-lightbox:close',
        () => {
            canvasController?.resume();
            const next = photosUrlWithPhoto(window.location.href, '');
            if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
                window.history.replaceState(window.history.state, '', next);
            }
        },
        { signal }
    );
    window.addEventListener(
        'popstate',
        () => {
            // 前进/后退：把全部公开筛选参数（search/album/year/camera/lens/focal/rating/tags/tagMode/sort）一并还原
            readFiltersFromUrl();
            syncFilterUi();
            applyFilters();
            const id = photoIdFromSearch(window.location.search);
            if (id) openById(id, false);
            else closePhotoLightbox();
        },
        { signal }
    );

    window.addEventListener(
        RATING_CHANGE_EVENT,
        () => {
            applyFilters();
        },
        { signal }
    );

    void loadAllRatings().then(() => {
        if (!signal.aborted) applyFilters();
    });

    return () => {
        tooltips.destroy();
        window.clearTimeout(autoTimer);
        abort.abort();
        canvasController?.destroy();
        mapController?.destroy();
        resetPhotoLightbox();
        document.documentElement.classList.remove('photos-canvas-active');
    };
}

onPageLoad(() => {
    const root = document.querySelector<HTMLElement>('[data-photo-explorer]');
    if (!root) return;
    return initRoot(root);
});
