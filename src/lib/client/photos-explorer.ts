/**
 * 相册浏览器：三视图（瀑布流 / 列表 / 画布）+ 博客风格筛选。
 *
 * - 首屏瀑布流由 Astro 服务端输出，客户端只做筛选/排序/视图切换；
 * - 画布由 photo-canvas.ts 负责，排列（照片墙/颜色/日期/相机/相册）在底部 Dock 切换；
 * - 点击任意照片打开独立 photo-lightbox.ts。
 */
import { thumbHashToDataURL } from 'thumbhash';
import { onPageLoad } from './mount';
import { createCanvasController, type CanvasController } from './photo-canvas';
import { createPhotoMapController, type PhotoMapController } from './photo-map';
import { openPhotoLightbox, resetPhotoLightbox } from './photo-lightbox';
import type { PhotoItem } from '../../api/stores/photos';

type View = 'masonry' | 'list' | 'canvas' | 'map';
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

const VIEW_INDEX: Record<View, number> = { masonry: 0, list: 1, canvas: 2, map: 3 };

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

function monthKeyOf(photo: PhotoItem): { key: string; year: string; month: string } {
    const match = /^(\d{4})-(\d{2})/.exec(photo.dateTaken || '');
    if (!match) return { key: 'undated', year: '归档', month: '未记录' };
    return { key: `${match[1]}-${match[2]}`, year: match[1], month: `${Number(match[2])} 月` };
}

function dayLabel(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[2]}.${match[3]}` : '未记录';
}

function exifValues(photo: PhotoItem): string[] {
    const exif = photo.exif || {};
    return [
        exif.focalLength ? String(exif.focalLength) : '',
        exif.fNumber ? `f/${exif.fNumber}` : '',
        exif.exposureTime ? String(exif.exposureTime) : '',
        exif.iso ? `ISO ${exif.iso}` : ''
    ].filter(Boolean);
}

function decodeThumbHash(hash: string): string {
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return thumbHashToDataURL(bytes);
    } catch {
        return '';
    }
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
    if (!Array.isArray(all) || all.length === 0) return;

    let albumTitles: Record<string, string> = {};
    try {
        albumTitles = JSON.parse(root.querySelector<HTMLScriptElement>('[data-album-data]')?.textContent || '{}');
    } catch {
        albumTitles = {};
    }

    const grid = root.querySelector<HTMLElement>('[data-photo-grid]');
    const listPanel = root.querySelector<HTMLElement>('[data-view-panel="list"]');
    const canvas = root.querySelector<HTMLElement>('[data-canvas]');
    const mapRoot = root.querySelector<HTMLElement>('[data-photo-map-view]');
    const countNode = root.querySelector<HTMLElement>('[data-photo-count]');
    const emptyNode = root.querySelector<HTMLElement>('[data-empty]');
    const filterPanel = root.querySelector<HTMLElement>('[data-filter-panel]');
    const filterToggles = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-filter-toggle]'));
    const filterBadges = Array.from(root.querySelectorAll<HTMLElement>('[data-filter-badge]'));
    const filterClose = root.querySelector<HTMLButtonElement>('[data-filter-close]');
    const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-btn]'));
    const seg = root.querySelector<HTMLElement>('.pce-seg');
    const albumTabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-album-tab]'));
    const searchInput = root.querySelector<HTMLInputElement>('[data-filter-search]');
    const resetButton = root.querySelector<HTMLButtonElement>('[data-filter-reset]');
    const cards = new Map<string, HTMLElement>();
    for (const card of Array.from(grid?.querySelectorAll<HTMLElement>('.pcard') || [])) {
        const id = card.dataset.photoId;
        if (id) cards.set(id, card);
    }

    const abort = new AbortController();
    const signal = abort.signal;
    const filters: Filters = {
        search: '',
        album: root.dataset.activeAlbum || '',
        year: '',
        camera: '',
        lens: '',
        focal: ''
    };
    let sortOrder: SortOrder = 'newest';
    let view: View = 'masonry';
    let filtered: PhotoItem[] = [];

    const canvasTitleNode = canvas?.querySelector<HTMLElement>('[data-canvas-title]') ?? null;
    const canvasFiltersNode = canvas?.querySelector<HTMLElement>('[data-canvas-filters]') ?? null;
    const canvasTotalNode = canvas?.querySelector<HTMLElement>('[data-canvas-total]') ?? null;
    const mapTotalNode = mapRoot?.querySelector<HTMLElement>('[data-photo-map-total]') ?? null;
    const canvasClearBtn = canvas?.querySelector<HTMLButtonElement>('[data-canvas-clear]') ?? null;
    const baseCanvasTitle = canvasTitleNode?.textContent?.trim() || '光影集';

    const canvasController: CanvasController | null = canvas
        ? createCanvasController(canvas, {
              albumTitles,
              onOpen: (photoId) => openById(photoId),
              onExit: () => setActiveView('masonry'),
              getSortOrder: () => sortOrder,
              onSortToggle: () => setSortOrder(sortOrder === 'newest' ? 'oldest' : 'newest')
          })
        : null;

    const mapController: PhotoMapController | null = mapRoot
        ? createPhotoMapController(mapRoot, {
              onOpen: (photoId) => openById(photoId)
          })
        : null;

    const setSeg = (next: View) => {
        for (const button of viewButtons) {
            const active = button.dataset.viewBtn === next;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
            button.tabIndex = active ? 0 : -1;
        }
        seg?.style.setProperty('--seg-index', String(VIEW_INDEX[next]));
    };

    const filterPanelHome = filterPanel?.parentElement ?? null;
    const filterPanelAnchor = filterPanel?.nextSibling ?? null;

    function setActiveView(next: View) {
        view = next;
        setSeg(next);
        for (const panel of Array.from(root.querySelectorAll<HTMLElement>('[data-view-panel]'))) {
            panel.hidden = panel.dataset.viewPanel !== next;
        }
        const isCanvas = next === 'canvas';
        const isMap = next === 'map';
        const isImmersive = isCanvas || isMap;
        document.documentElement.classList.toggle('photos-canvas-active', isImmersive);
        document.documentElement.classList.toggle('photos-canvas-open', isImmersive);
        document.documentElement.classList.toggle('photos-map-active', isMap);
        if (isCanvas) {
            if (filterPanel && canvas && filterPanel.parentElement !== canvas) canvas.appendChild(filterPanel);
            // 先喂照片再激活：setPhotos 在未激活时是空操作，激活后只重建一次
            canvasController?.setPhotos(filtered);
            canvasController?.activate();
            mapController?.deactivate();
        } else if (isMap) {
            setFilterOpen(false);
            if (filterPanel && mapRoot && filterPanel.parentElement !== mapRoot) mapRoot.appendChild(filterPanel);
            mapController?.setPhotos(filtered);
            mapController?.activate();
            canvasController?.deactivate();
        } else {
            setFilterOpen(false);
            if (filterPanel && filterPanelHome && filterPanel.parentElement !== filterPanelHome) {
                filterPanelHome.insertBefore(filterPanel, filterPanelAnchor);
            }
            canvasController?.deactivate();
            mapController?.deactivate();
        }
        const url = new URL(window.location.href);
        if (next === 'masonry') url.searchParams.delete('view');
        else url.searchParams.set('view', next);
        window.history.replaceState(null, '', url);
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

    const applyMasonry = (list: PhotoItem[]) => {
        if (!grid) return;
        grid.dataset.density = list.length <= 4 ? 'compact' : list.length <= 9 ? 'sparse' : 'normal';
        const ids = new Set(list.map((photo) => photo.id));
        for (const [id, card] of cards) card.hidden = !ids.has(id);
        for (const photo of list) {
            const card = cards.get(photo.id);
            if (card) grid.appendChild(card);
        }
    };

    const buildList = (list: PhotoItem[]) => {
        if (!listPanel) return;
        listPanel.replaceChildren();
        const showAlbumTag = !root.dataset.activeAlbum;
        const grouped = new Map<string, { year: string; month: string; items: PhotoItem[] }>();
        for (const photo of list) {
            const info = monthKeyOf(photo);
            let bucket = grouped.get(info.key);
            if (!bucket) {
                bucket = { year: info.year, month: info.month, items: [] };
                grouped.set(info.key, bucket);
            }
            bucket.items.push(photo);
        }

        let seq = 0;
        for (const group of grouped.values()) {
            const section = document.createElement('section');
            section.className = 'plist-group';

            const head = document.createElement('div');
            head.className = 'plist-group-head';
            const yearEl = document.createElement('span');
            yearEl.className = 'plist-group-year';
            yearEl.textContent = group.year;
            const monthEl = document.createElement('strong');
            monthEl.className = 'plist-group-month';
            monthEl.textContent = group.month;
            const countEl = document.createElement('span');
            countEl.className = 'plist-group-count';
            countEl.textContent = `${group.items.length} 张`;
            head.append(yearEl, monthEl, countEl);

            const rows = document.createElement('div');
            rows.className = 'plist-group-rows';

            for (const photo of group.items) {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'plist-row';
                row.dataset.photoId = photo.id;
                row.dataset.index = String(seq);
                seq += 1;

                const thumb = document.createElement('span');
                thumb.className = 'plist-thumb';
                const ph = document.createElement('span');
                ph.className = 'plist-ph';
                const hash = photo.thumbHash ? decodeThumbHash(photo.thumbHash) : '';
                if (hash) ph.style.backgroundImage = `url("${hash}")`;
                const img = document.createElement('img');
                img.src = photo.thumbUrl;
                img.alt = '';
                img.loading = 'lazy';
                img.decoding = 'async';
                thumb.append(ph, img);

                const body = document.createElement('span');
                body.className = 'plist-body';

                const topLine = document.createElement('span');
                topLine.className = 'plist-top';
                if (photo.dominantColor) {
                    const swatch = document.createElement('span');
                    swatch.className = 'plist-swatch';
                    swatch.style.setProperty('--swatch', photo.dominantColor);
                    swatch.setAttribute('aria-hidden', 'true');
                    topLine.append(swatch);
                }
                const title = document.createElement('strong');
                title.className = 'plist-title';
                title.textContent = photo.title || '未命名';
                topLine.append(title);

                if (showAlbumTag) {
                    const albumSlug = photo.albumSlugs?.[0] || '';
                    const albumLabel = albumTitles[albumSlug];
                    if (albumLabel) {
                        const badge = document.createElement('span');
                        badge.className = 'plist-album';
                        badge.textContent = albumLabel;
                        topLine.append(badge);
                    }
                }

                const meta = document.createElement('span');
                meta.className = 'plist-meta';
                meta.textContent = [dayLabel(photo), photo.city || '', cameraOf(photo)].filter(Boolean).join(' · ');

                body.append(topLine, meta);

                const exif = document.createElement('span');
                exif.className = 'plist-exif';
                for (const value of exifValues(photo)) {
                    const tag = document.createElement('em');
                    tag.textContent = value;
                    exif.append(tag);
                }

                const arrow = document.createElement('span');
                arrow.className = 'plist-arrow';
                arrow.setAttribute('aria-hidden', 'true');
                arrow.textContent = '→';

                row.append(thumb, body, exif, arrow);
                rows.append(row);
            }

            section.append(head, rows);
            listPanel.append(section);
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
    };

    canvasClearBtn?.addEventListener(
        'click',
        () => {
            resetButton?.click();
        },
        { signal }
    );

    const applyFilters = () => {
        filtered = sortPhotos(
            all.filter((photo) => matches(photo, filters)),
            sortOrder
        );
        if (countNode) countNode.textContent = `${filtered.length} 张`;
        if (emptyNode) emptyNode.hidden = filtered.length > 0;
        syncFilterBadge();
        syncCanvasTopbar();
        applyMasonry(filtered);
        buildList(filtered);
        if (view === 'canvas') {
            canvasController?.setPhotos(filtered);
        } else if (view === 'map') {
            mapController?.setPhotos(filtered);
        }
    };

    function openById(photoId: string) {
        const idx = filtered.findIndex((photo) => photo.id === photoId);
        if (idx >= 0) openPhotoLightbox(filtered, idx, albumTitles);
    }

    // 瀑布流点击
    grid?.addEventListener(
        'click',
        (event) => {
            const target = event.target as Element | null;
            const card = target?.closest<HTMLElement>('.pcard');
            if (card?.dataset.photoId) openById(card.dataset.photoId);
        },
        { signal }
    );

    // 列表点击
    listPanel?.addEventListener(
        'click',
        (event) => {
            const target = event.target as Element | null;
            const row = target?.closest<HTMLElement>('.plist-row');
            if (row?.dataset.photoId) openById(row.dataset.photoId);
        },
        { signal }
    );

    // 视图切换（分段 Tab + 键盘左右）
    viewButtons.forEach((button, i) => {
        button.addEventListener('click', () => {
            const next = (button.dataset.viewBtn || 'masonry') as View;
            if (next === view) return;
            setActiveView(next);
        });
        button.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const offset = event.key === 'ArrowRight' ? 1 : -1;
            const target = viewButtons[(i + offset + viewButtons.length) % viewButtons.length];
            target.focus();
            target.click();
        });
    });

    // 相册 Tabs（筛选模式）
    albumTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            filters.album = tab.dataset.albumValue || '';
            for (const item of albumTabs) item.classList.toggle('is-active', item === tab);
            applyFilters();
        });
    });

    // 筛选面板
    const setFilterOpen = (open: boolean) => {
        if (!filterPanel) return;
        filterPanel.hidden = !open;
        for (const toggle of filterToggles) {
            toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
            toggle.classList.toggle('is-open', open);
        }
    };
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

    // 地图模式：Esc 返回瀑布流（筛选面板开着时先由上面的处理器关面板）
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Escape' || view !== 'map') return;
            if (filterPanel && !filterPanel.hidden) return;
            setActiveView('masonry');
        },
        { signal }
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
    });

    // 首屏：把 ThumbHash 画成占位
    for (const ph of Array.from(grid?.querySelectorAll<HTMLImageElement>('img.pcard-ph[data-thumbhash]') || [])) {
        const hash = ph.dataset.thumbhash;
        if (!hash) continue;
        const data = decodeThumbHash(hash);
        if (data) ph.src = data;
    }
    for (const img of Array.from(grid?.querySelectorAll<HTMLImageElement>('.pcard-img') || [])) {
        if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
        else img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
    }

    applyFilters();

    const queryView = new URLSearchParams(window.location.search).get('view');
    if (queryView === 'masonry' || queryView === 'list' || queryView === 'map') {
        setActiveView(queryView);
    } else {
        setActiveView('canvas');
    }

    // ?p=<photoId> 自动打开
    let autoTimer = 0;
    const photoId = new URLSearchParams(window.location.search).get('p');
    if (photoId) {
        autoTimer = window.setTimeout(() => openById(photoId), 160);
    }

    return () => {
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
