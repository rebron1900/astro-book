/**
 * 相册浏览器：两视图（漫游画布 / 照片地图）+ 博客风格筛选。
 *
 * - 默认与首屏都是漫游画布，`?view=map` 才进照片地图；历史遗留的
 *   `?view=masonry|list|canvas` 一律落到漫游画布并清掉该参数；
 * - 画布由 photo-canvas.ts 负责，排列（照片墙/颜色/日期/相机/相册）在底部 Dock 切换；
 * - 点击任意照片打开独立 photo-lightbox.ts。
 */
import { onPageLoad } from './mount';
import { createTippy } from './tippy';
import { createCanvasController, type CanvasController } from './photo-canvas';
import { createPhotoMapController, type PhotoMapController } from './photo-map';
import { closePhotoLightbox, openPhotoLightbox, resetPhotoLightbox } from './photo-lightbox';
import { albumFromSearch, photoIdFromSearch, photosUrlWithAlbum, photosUrlWithPhoto } from '../utils/photo-url';
import type { PhotoItem } from '../../api/stores/photos';

type View = 'canvas' | 'map';
type SortOrder = 'newest' | 'oldest';
type FilterKey = 'year' | 'camera' | 'lens' | 'focal';

type Filters = {
    search: string;
    album: string;
    year: string;
    camera: string;
    lens: string;
    focal: string;
};

function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
}

function lensOf(photo: PhotoItem): string {
    return String(photo.exif?.lens || '');
}

function focalBucket(photo: PhotoItem): string {
    const match = /(\d+(?:\.\d+)?)/.exec(String(photo.exif?.focalLength || ''));
    if (!match) return '';
    const mm = Number(match[1]);
    if (!Number.isFinite(mm)) return '';
    if (mm < 24) return '<24mm';
    if (mm < 35) return '24–35mm';
    if (mm < 70) return '35–70mm';
    if (mm < 135) return '70–135mm';
    return '≥135mm';
}

function yearOf(photo: PhotoItem): string {
    return (/^(\d{4})/.exec(photo.dateTaken || '') || [])[1] || '';
}

function matches(photo: PhotoItem, filters: Filters): boolean {
    const search = filters.search.trim().toLowerCase();
    if (search) {
        const haystack = [photo.title || '', photo.caption || '', photo.city || '', cameraOf(photo), lensOf(photo), ...(photo.albumSlugs || [])]
            .join(' ')
            .toLowerCase();
        if (!haystack.includes(search)) return false;
    }
    if (filters.album && !(photo.albumSlugs || []).includes(filters.album)) return false;
    if (filters.year && yearOf(photo) !== filters.year) return false;
    if (filters.camera && cameraOf(photo) !== filters.camera) return false;
    if (filters.lens && lensOf(photo) !== filters.lens) return false;
    if (filters.focal && focalBucket(photo) !== filters.focal) return false;
    return true;
}

function sortPhotos(list: PhotoItem[], order: SortOrder): PhotoItem[] {
    return [...list].sort((a, b) => {
        const at = Date.parse(a.dateTaken || '') || 0;
        const bt = Date.parse(b.dateTaken || '') || 0;
        return order === 'oldest' ? at - bt : bt - at;
    });
}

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

    const canvas = root.querySelector<HTMLElement>('[data-canvas]');
    const mapRoot = root.querySelector<HTMLElement>('[data-photo-map-view]');
    const filterPanel = root.querySelector<HTMLElement>('[data-filter-panel]');
    const filterToggles = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-filter-toggle]'));
    const filterBadges = Array.from(root.querySelectorAll<HTMLElement>('[data-filter-badge]'));
    const filterClose = root.querySelector<HTMLButtonElement>('[data-filter-close]');
    const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-btn]'));
    const albumTabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-album-tab]'));
    const searchInput = root.querySelector<HTMLInputElement>('[data-filter-search]');
    const resetButton = root.querySelector<HTMLButtonElement>('[data-filter-reset]');

    const abort = new AbortController();
    const signal = abort.signal;
    const albumSlugs = Object.keys(albumTitles);
    const rootTitle = root.dataset.rootTitle || '相册';
    const filters: Filters = {
        search: '',
        album:
            root.dataset.albumTabsMode === 'link'
                ? root.dataset.activeAlbum || ''
                : albumFromSearch(window.location.search, albumSlugs),
        year: '',
        camera: '',
        lens: '',
        focal: ''
    };
    let sortOrder: SortOrder = 'newest';
    let view: View = 'canvas';
    let filtered: PhotoItem[] = [];
    let clearFilterTip: ReturnType<typeof createTippy>[number] | null = null;

    const canvasTitleNode = canvas?.querySelector<HTMLElement>('[data-canvas-title]') ?? null;
    const canvasFiltersNode = canvas?.querySelector<HTMLElement>('[data-canvas-filters]') ?? null;
    const canvasTotalNode = canvas?.querySelector<HTMLElement>('[data-canvas-total]') ?? null;
    const canvasClearBtn = canvas?.querySelector<HTMLButtonElement>('[data-canvas-clear]') ?? null;
    const canvasEmptyNode = canvas?.querySelector<HTMLElement>('[data-canvas-empty]') ?? null;
    const mapTotalNode = mapRoot?.querySelector<HTMLElement>('[data-photo-map-total]') ?? null;
    const baseCanvasTitle = canvasTitleNode?.textContent?.trim() || root.dataset.rootTitle || '相册';

    let canvasController: CanvasController | null = null;
    canvasController = canvas
        ? createCanvasController(canvas, {
              albumTitles,
              onOpen: (photoId) => openById(photoId),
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
        const isMap = next === 'map';
        document.documentElement.classList.add('photos-canvas-active');
        document.documentElement.classList.toggle('photos-canvas-open', true);
        document.documentElement.classList.toggle('photos-map-active', isMap);
        if (isMap) {
            setFilterOpen(false);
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
        // 保留 Astro ClientRouter 写在 history.state 里的 index/scroll，否则前进后退会丢状态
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

    /** 相册筛选统一入口：更新 tabs、过滤结果，并把 ?album= 同步进 history。 */
    function setAlbumFilter(slug: string, push = true) {
        const active = slug && albumTitles[slug] ? slug : '';
        filters.album = active;
        for (const tab of albumTabs) {
            tab.classList.toggle('is-active', (tab.dataset.albumValue || '') === active);
        }
        applyFilters();
        if (push) {
            window.history.pushState(
                { album: active },
                '',
                photosUrlWithAlbum(window.location.href, active)
            );
        }
    }

    const syncFilterBadge = () => {
        const albumActive = root.dataset.albumTabsMode === 'link' ? '' : filters.album;
        const count = [
            filters.search,
            albumActive,
            filters.year,
            filters.camera,
            filters.lens,
            filters.focal,
            sortOrder === 'oldest' ? 'oldest' : ''
        ].filter(Boolean).length;
        for (const badge of filterBadges) {
            badge.hidden = count === 0;
            badge.textContent = String(count);
        }
    };

    const FOCAL_LABELS: Record<string, string> = {
        wide: '广角',
        standard: '标准',
        tele: '长焦'
    };

    const syncCanvasTopbar = () => {
        if (!canvas) return;
        const albumModeIsLink = root.dataset.albumTabsMode === 'link';
        const activeAlbum = albumModeIsLink ? '' : filters.album;
        if (canvasTitleNode) {
            canvasTitleNode.textContent = activeAlbum ? albumTitles[activeAlbum] || activeAlbum : baseCanvasTitle;
        }
        if (clearFilterTip) {
            clearFilterTip.setContent(activeAlbum ? `返回全部${rootTitle}` : '清空筛选');
        }
        const canvasBack = canvas?.querySelector<HTMLElement>('.canvas-back-mobile') ?? null;
        if (canvasBack) {
            canvasBack.setAttribute(
                'aria-label',
                activeAlbum ? `返回全部${rootTitle}` : '返回博客首页'
            );
        }
        const parts: string[] = [];
        if (filters.year) parts.push(`${filters.year}年`);
        if (filters.camera) parts.push(filters.camera);
        if (filters.lens) parts.push(filters.lens);
        if (filters.focal) parts.push(FOCAL_LABELS[filters.focal] || filters.focal);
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
        if (canvasTotalNode) {
            canvasTotalNode.textContent = hasFilter ? `${filtered.length} / ${all.length} 张` : `${all.length} 张`;
        }
        // 地图顶栏的张数跟同一份筛选结果同步（地点数由地图控制器单独维护）
        if (mapTotalNode) {
            mapTotalNode.textContent = hasFilter ? `${filtered.length} / ${all.length} 张` : `${all.length} 张`;
        }
        if (canvasClearBtn) {
            canvasClearBtn.hidden = !hasFilter;
        }
        if (canvasEmptyNode) {
            // 0 张照片由 SSR 的空态负责；这里只提示「筛选后没结果」
            canvasEmptyNode.hidden = all.length === 0 || filtered.length > 0;
        }
    };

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
                if (!filters.album || root.dataset.albumTabsMode === 'link') return;
                event.preventDefault();
                setAlbumFilter('', true);
            },
            { signal }
        );
    });

    const applyFilters = () => {
        filtered = sortPhotos(
            all.filter((photo) => matches(photo, filters)),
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

    function openById(photoId: string, push = true) {
        const idx = filtered.findIndex((photo) => photo.id === photoId);
        if (idx < 0) {
            closePhotoLightbox();
            return;
        }
        // 灯箱是独立的全屏层：先暂停 WebGL 渲染循环，关闭时再恢复
        canvasController?.pause();
        openPhotoLightbox(filtered, idx, albumTitles, {
            onAlbumSelect: (slug) => {
                closePhotoLightbox();
                setAlbumFilter(slug, true);
            }
        });
        if (push) window.history.pushState({ photo: photoId }, '', photosUrlWithPhoto(window.location.href, photoId));
    }

    // 视图切换（漫游 ⇄ 地图）
    for (const button of viewButtons) {
        button.addEventListener('click', () => {
            const next = button.dataset.viewBtn === 'map' ? 'map' : 'canvas';
            if (next === view) return;
            setActiveView(next);
        });
    }

    // 相册 Tabs（筛选模式）
    albumTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            setAlbumFilter(tab.dataset.albumValue || '', true);
        });
    });

    // 筛选面板
    function setFilterOpen(open: boolean) {
        if (!filterPanel) return;
        filterPanel.hidden = !open;
        for (const toggle of filterToggles) {
            toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
            toggle.classList.toggle('is-open', open);
        }
    }
    for (const toggle of filterToggles) {
        toggle.addEventListener('click', (event) => {
            event.stopPropagation();
            setFilterOpen(filterPanel?.hidden !== false);
        });
    }
    filterClose?.addEventListener('click', () => setFilterOpen(false));
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (!filterPanel || filterPanel.hidden) return;
            const target = event.target as Node | null;
            if (target && (filterPanel.contains(target) || filterToggles.some((toggle) => toggle.contains(target)))) return;
            setFilterOpen(false);
        },
        { signal }
    );
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Escape' || !filterPanel || filterPanel.hidden) return;
            setFilterOpen(false);
            // 面板吃掉这次 Esc：画布/灯箱的 window 监听器不再收到，避免同时退出漫游
            event.stopImmediatePropagation();
        },
        { signal }
    );

    // 地图模式：Esc 回到漫游画布（筛选面板开着时先由上面的处理器关面板）
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Escape' || view !== 'map') return;
            if (filterPanel && !filterPanel.hidden) return;
            setActiveView('canvas');
        },
        { signal }
    );

    // 全站统一 tippy：画布与灯箱里的纯图标/隐性交互控件
    const tips: Array<ReturnType<typeof createTippy>[number]> = [];
    const addTip = (
        target: Element | null,
        content: string,
        placement: 'top' | 'bottom' | 'top-start' = 'bottom'
    ) => {
        if (!target) return null;
        target.removeAttribute('title');
        const created = createTippy(target, { content, placement, touch: false, zIndex: 100001, appendTo: () => document.body });
        tips.push(...created);
        return created[0] ?? null;
    };

    const credit = document.querySelector<HTMLElement>('[data-credit-toggle]');
    if (credit) {
        credit.removeAttribute('title');
        tips.push(
            ...createTippy(credit, {
                content:
                    '本页面通过 AI 借鉴 <a href="https://github.com/Afilmory/Afilmory" target="_blank" rel="noreferrer">Afilmory</a> 项目，感谢 <a href="https://github.com/Innei" target="_blank" rel="noreferrer">Innei</a>！<br>漫游画布使用 <a href="https://github.com/Afilmory/Afilmory/tree/main/packages/photo-canvas" target="_blank" rel="noreferrer">@afilmory/photo-canvas</a>（MIT License）渲染，照片墙 / 群岛布局源自该项目。',
                allowHTML: true,
                interactive: true,
                placement: 'top-start',
                trigger: 'mouseenter focus click',
                hideOnClick: true,
                theme: 'photo-credit',
                maxWidth: 460,
                zIndex: 100001,
                appendTo: () => document.body
            })
        );
    }

    document.querySelectorAll<HTMLElement>('.canvas-topright [data-view-btn="map"]').forEach((node) => addTip(node, '照片地图'));
    document.querySelectorAll<HTMLElement>('[data-filter-toggle]').forEach((node) => addTip(node, '筛选照片'));
    document.querySelectorAll<HTMLElement>('.canvas-login-btn').forEach((node) => addTip(node, '管理登录'));
    document.querySelectorAll<HTMLElement>('.canvas-back-mobile').forEach((node) =>
        addTip(node, node.getAttribute('aria-label') || '返回')
    );
    document.querySelectorAll<HTMLElement>('[data-canvas-zoom-out]').forEach((node) => addTip(node, '缩小', 'top'));
    document.querySelectorAll<HTMLElement>('[data-canvas-zoom-in]').forEach((node) => addTip(node, '放大', 'top'));
    document.querySelectorAll<HTMLElement>('[data-canvas-zoom]').forEach((node) =>
        addTip(node, '单击居中 · 双击输入比例', 'top')
    );
    clearFilterTip =
        addTip(document.querySelector<HTMLElement>('[data-canvas-clear]'), '清空筛选') ?? clearFilterTip;
    syncCanvasTopbar();
    document.querySelectorAll<HTMLElement>('[data-filter-close]').forEach((node) =>
        addTip(node, node.getAttribute('aria-label') || '关闭筛选')
    );

    // 筛选芯片：每组单选
    const filterGroups = Array.from(root.querySelectorAll<HTMLElement>('[data-filter-group]'));
    for (const group of filterGroups) {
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
                filters[key as FilterKey] = value;
                applyFilters();
            });
        }
    }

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
        sortOrder = 'newest';
        if (root.dataset.albumTabsMode !== 'link') {
            filters.album = '';
            for (const tab of albumTabs) tab.classList.toggle('is-active', (tab.dataset.albumValue || '') === '');
        }
        for (const group of filterGroups) {
            const key = group.dataset.filterGroup;
            const chips = Array.from(group.querySelectorAll<HTMLButtonElement>('[data-filter-value]'));
            for (const chip of chips) {
                const isDefault = key === 'sort' ? chip.dataset.filterValue === 'newest' : chip.dataset.filterValue === '';
                chip.classList.toggle('is-active', isDefault);
            }
        }
        applyFilters();
        if (root.dataset.albumTabsMode !== 'link') {
            window.history.pushState({ album: '' }, '', photosUrlWithAlbum(window.location.href, ''));
        }
    });

    applyFilters();
    for (const tab of albumTabs) {
        tab.classList.toggle('is-active', (tab.dataset.albumValue || '') === filters.album);
    }

    // 只有 ?view=map 才进地图；masonry/list/canvas 等历史参数一律回落漫游画布并清 URL
    const queryView = new URLSearchParams(window.location.search).get('view');
    setActiveView(queryView === 'map' ? 'map' : 'canvas');

    // ?p=<photoId> / ?photo=<id> 自动打开（不新增 history）
    let autoTimer = 0;
    const photoId = photoIdFromSearch(window.location.search);
    if (photoId) {
        autoTimer = window.setTimeout(() => openById(photoId, false), 160);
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
            const slug = root.dataset.albumTabsMode === 'link' ? filters.album : albumFromSearch(window.location.search, albumSlugs);
            filters.album = slug;
            for (const tab of albumTabs) {
                tab.classList.toggle('is-active', (tab.dataset.albumValue || '') === slug);
            }
            applyFilters();
            const id = photoIdFromSearch(window.location.search);
            if (id) openById(id, false);
            else closePhotoLightbox();
        },
        { signal }
    );

    return () => {
        tips.forEach((tip) => tip.destroy());
        window.clearTimeout(autoTimer);
        abort.abort();
        canvasController?.destroy();
        mapController?.destroy();
        resetPhotoLightbox();
        document.documentElement.classList.remove('photos-canvas-active');
        document.documentElement.classList.remove('photos-canvas-open');
        document.documentElement.classList.remove('photos-map-active');
    };
}

onPageLoad(() => {
    const root = document.querySelector<HTMLElement>('[data-photo-explorer]');
    if (!root) return;
    return initRoot(root);
});
