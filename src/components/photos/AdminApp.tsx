/**
 * /photos/admin/ 的 SolidJS 交互岛。
 *
 * 只在后台路由按需加载；exifr / thumbhash / Canvas 预处理都在这里，
 * 不进入公开相册页的首屏包体。
 *
 * 登录态只写 sessionStorage（绝不 localStorage）；最终切同源 /photos-api 反代时，
 * 后端也接受 HttpOnly Cookie，这里继续用 Bearer 即可零返工。
 */
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { ApiError, createApiClient, friendlyMessage, withErrorToast } from './admin/api';
import {
    batchEditFieldCount,
    batchEditIssue,
    buildBatchEditPayload,
    cleanTagList,
    clearsAllTags,
    createBatchEditDraft,
    parseTagInput,
    type BatchEditDraft
} from './admin/batch-edit';
import {
    UNASSIGNED_ALBUM,
    activeAdminFilterCount,
    adminFacetsOf,
    createAdminFilters,
    matchesAdminFilters,
    pruneSelectedIds,
    type AdminFilters
} from './admin/filter';
import { fallbackAlbumSlug, formatBytes, fromLocalInput, shortDate, slugifyTitle, titleFromFilename, toLocalInput, visibilityLabel } from './admin/format';
import { Icon } from './admin/Icons';
import AiSettings from './admin/AiSettings';
import {
    ACCEPT_ATTR,
    bitmapOf,
    classifyFiles,
    makeThumb,
    putWithProgress,
    readExif,
    sha256Hex,
    thumbHashOf,
    videoContentTypeOf
} from './admin/image-pipeline';
import {
    ADMIN_UI_PAGE_SIZE_STEP,
    ADMIN_UI_STORAGE_KEY,
    INITIAL_ALBUM_MODAL,
    INITIAL_AUTH,
    albumCountMapOf,
    parseAdminUiState,
    reconcileAdminUiState,
    selectedSetOf,
    serializeAdminUiState,
    type AdminUiState,
    type AdminView,
    type AlbumModalState,
    type AuthState,
    type ConfirmState
} from './admin/state';
import type { Album, AlbumForm, AlbumVisibility, BatchState, Health, Photo, PhotoForm, SortKey, UploadItem, UploadStage } from './admin/types';
import {
    cacheLikeOf,
    clearUploadRecords,
    deleteUploadRecord,
    failedUploadsOf,
    isUploadStage,
    listUploadRecords,
    presignSlotExpired,
    putUploadRecord,
    restoredItemsFromRecords,
    resumeStageFor,
    toStoredUploadRecord,
    uploadQueueIdbAvailable,
    uploadStageIndex,
    type UploadStageCache
} from './admin/upload-queue';

const DEFAULT_API_BASE =
    ((import.meta.env.PUBLIC_PHOTOS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') ||
    '/photos-api';
const TOKEN_KEY = 'photo_admin_token';
const API_BASE_KEY = 'photo_admin_api_base';
// 拆开写，避免源码里出现容易被误认成占位符的连续花括号。
const PASSWORD_FIELD = 'pass' + 'word';
const PAGE_SIZE = ADMIN_UI_PAGE_SIZE_STEP;
const LOCAL_ENDPOINT_HOSTS = new Set(['127.0.0.1', 'localhost']);
/** 生产构建不暴露端点编辑；开发构建默认展开。 */
const ENDPOINT_EDITABLE = import.meta.env.DEV;

/**
 * 端点白名单：同源路径（以 / 开头），或开发环境的本机 http(s) 服务。
 * 启动读取 sessionStorage 与用户保存共用这一条规则，返回 null 表示不可用。
 */
function normalizeEndpoint(next: string): string | null {
    const clean = next.trim().replace(/\/+$/, '');
    if (!clean || clean.startsWith('//')) return null;
    if (clean.startsWith('/')) return clean;
    let url: URL;
    try {
        url = new URL(clean);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!import.meta.env.DEV || !LOCAL_ENDPOINT_HOSTS.has(url.hostname)) return null;
    return clean;
}

function readStoredAdminUiState(): AdminUiState {
    try {
        return parseAdminUiState(sessionStorage.getItem(ADMIN_UI_STORAGE_KEY));
    } catch {
        return parseAdminUiState(null);
    }
}

/** 启动时读取上次端点；不合法就丢掉并回到默认值。 */
function readStoredApiBase(): string {
    const stored = sessionStorage.getItem(API_BASE_KEY);
    if (!stored) return DEFAULT_API_BASE;
    const clean = normalizeEndpoint(stored);
    if (clean) return clean;
    sessionStorage.removeItem(API_BASE_KEY);
    return DEFAULT_API_BASE;
}

type BusyOp = 'login' | 'photo' | 'album' | 'publish' | 'backup' | 'restore' | 'health';

const emptyAlbumForm = (): AlbumForm => ({
    slug: '',
    title: '',
    description: '',
    visibility: 'private',
    exposeGps: false,
    sortOrder: '',
    passphrase: ''
});

const emptyPhotoForm = (): PhotoForm => ({
    title: '',
    caption: '',
    dateTaken: '',
    city: '',
    albumId: '',
    sortOrder: '',
    exposeGps: false,
    tags: []
});

type ModeOption = { value: string; label: string };

/** 弹窗里的更新模式分段按钮（不更新 / 设为 / 清空 等）。 */
function ModeSeg(props: {
    label: string;
    value: string;
    options: ModeOption[];
    disabled?: boolean;
    onChange: (value: string) => void;
}) {
    return (
        <div class="adm-seg adm-seg-wide" role="group" aria-label={props.label}>
            <For each={props.options}>
                {(option) => (
                    <button
                        type="button"
                        classList={{ 'is-active': props.value === option.value }}
                        aria-pressed={props.value === option.value}
                        disabled={props.disabled}
                        onClick={() => props.onChange(option.value)}
                    >
                        {option.label}
                    </button>
                )}
            </For>
        </div>
    );
}

type RatingsMap = Record<string, { avg: number; count: number }>;

export default function AdminApp() {
    // UI 状态记忆：初值同步读 sessionStorage（防御解析，坏数据回默认）；
    // token 仍只走 TOKEN_KEY，不进这份状态、绝不进 localStorage。
    const persistedUi = readStoredAdminUiState();
    const [apiBase, setApiBase] = createSignal(readStoredApiBase());
    const [endpointDraft, setEndpointDraft] = createSignal(apiBase());
    const [endpointOpen, setEndpointOpen] = createSignal(ENDPOINT_EDITABLE);
    const [token, setToken] = createSignal(sessionStorage.getItem(TOKEN_KEY) || '');
    const [passphrase, setPassphrase] = createSignal('');
    const [auth, setAuth] = createSignal<AuthState>(INITIAL_AUTH);
    const authed = () => auth().phase === 'authed';
    const authChecked = () => auth().phase !== 'checking';
    const [busyOps, setBusyOps] = createSignal<Partial<Record<BusyOp, boolean>>>({});
    const busyOf = (op: BusyOp) => Boolean(busyOps()[op]);
    const begin = (op: BusyOp) => setBusyOps((ops) => ({ ...ops, [op]: true }));
    const end = (op: BusyOp) => setBusyOps((ops) => {
        const next = { ...ops };
        delete next[op];
        return next;
    });
    const [toast, setToast] = createSignal<{ text: string; kind: 'info' | 'error' } | null>(null);
    let toastTimer: number | undefined;

    const [albums, setAlbums] = createSignal<Album[]>([]);
    const [photos, setPhotos] = createSignal<Photo[]>([]);
    const [loading, setLoading] = createSignal(false);
    const [loadError, setLoadError] = createSignal('');
    const [view, setView] = createSignal<AdminView>(persistedUi.view);
    const viewKind = () => view().kind;
    const selectedAlbumId = () => {
        const current = view();
        return current.kind === 'album' ? current.albumId : '';
    };

    const [filters, setFilters] = createSignal<AdminFilters>(persistedUi.filters);
    const [filtersOpen, setFiltersOpen] = createSignal(false);
    const [ratings, setRatings] = createSignal<RatingsMap>({});
    const [ratingsState, setRatingsState] = createSignal<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const search = () => filters().search;
    const visibility = () => filters().visibility;
    const [sortKey, setSortKey] = createSignal<SortKey>(persistedUi.sortKey);
    const [sortDir, setSortDir] = createSignal<'desc' | 'asc'>(persistedUi.sortDir);
    const [layout, setLayout] = createSignal<'grid' | 'list'>(persistedUi.layout);
    const [pageSize, setPageSize] = createSignal(persistedUi.pageSize);
    const [sidebarOpen, setSidebarOpen] = createSignal(persistedUi.sidebarOpen);

    const [selected, setSelected] = createSignal<string[]>([]);
    const [lastClicked, setLastClicked] = createSignal(-1);
    const [batch, setBatch] = createSignal<BatchState | null>(null);

    const [inspectorId, setInspectorId] = createSignal('');
    const [photoForm, setPhotoForm] = createSignal<PhotoForm>(emptyPhotoForm());
    const [tagDraft, setTagDraft] = createSignal('');

    const [batchEditOpen, setBatchEditOpen] = createSignal(false);
    const [batchDraft, setBatchDraft] = createSignal<BatchEditDraft>(createBatchEditDraft());
    const [batchTagInput, setBatchTagInput] = createSignal('');

    const [uploadOpen, setUploadOpen] = createSignal(false);
    const [uploads, setUploads] = createSignal<UploadItem[]>([]);
    const [uploadAlbumId, setUploadAlbumId] = createSignal(persistedUi.uploadAlbumId);
    const [uploadVisibility, setUploadVisibility] = createSignal<'public' | 'private'>(persistedUi.uploadVisibility);
    const [uploadRunning, setUploadRunning] = createSignal(false);
    const [restoredUploadCount, setRestoredUploadCount] = createSignal(0);
    const [dragOver, setDragOver] = createSignal(false);
    // 同页会话内的阶段缓存（缩略图/hash/meta/presign/原图缩略图完成标记），不进信号、不落盘。
    const uploadStageCaches = new Map<string, UploadStageCache>();
    let uploadQueueRestored = false;
    let uploadPersistWarned = false;

    // UI 状态记忆写回：任一视图信号变化即整份序列化（纯函数防御清洗后落盘），
    // 会话存储写失败（隐私模式等）只吞掉，不阻塞界面。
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

    /** 相册列表到手后把已删相册的恢复状态兜底掉（纯函数对齐，逐字段回写）。 */
    function reconcilePersistedUi(albumIds: string[]) {
        const current = currentUiState();
        const next = reconcileAdminUiState(current, albumIds);
        if (next === current) return;
        if (next.view !== current.view) setView(next.view);
        if (next.filters !== current.filters) setFilters(next.filters);
        if (next.uploadAlbumId !== current.uploadAlbumId) setUploadAlbumId(next.uploadAlbumId);
    }

    const [albumModal, setAlbumModal] = createSignal<AlbumModalState>(INITIAL_ALBUM_MODAL);
    const albumModalOpen = () => albumModal().kind !== 'closed';
    const editingAlbumId = () => {
        const modal = albumModal();
        return modal.kind === 'edit' ? modal.albumId : '';
    };
    const [albumForm, setAlbumForm] = createSignal<AlbumForm>(emptyAlbumForm());
    const [albumFormError, setAlbumFormError] = createSignal('');
    // 新建相册时 slug 跟随标题自动生成；手动改过就停止覆盖，清空则恢复自动。
    const [slugTouched, setSlugTouched] = createSignal(false);
    let fallbackSlugBase = '';

    const [confirmState, setConfirmState] = createSignal<ConfirmState | null>(null);
    const confirmMode = () => {
        const state = confirmState();
        return state && state.kind === 'album' ? state.mode : 'detach';
    };

    const [health, setHealth] = createSignal<Health | null>(null);
    const [healthError, setHealthError] = createSignal('');
    const [publishResult, setPublishResult] = createSignal('');
    const [backupResult, setBackupResult] = createSignal('');
    const [restoreKey, setRestoreKey] = createSignal('backups/latest.json');
    const [restoreConfirm, setRestoreConfirm] = createSignal('');

    let fileInput: HTMLInputElement | undefined;
    let uploadAlbumSelect: HTMLSelectElement | undefined;
    let photoAlbumSelect: HTMLSelectElement | undefined;
    let loadSeq = 0;
    let loadAbort: AbortController | null = null;

    const albumById = createMemo(() => new Map(albums().map((album) => [album.id, album])));
    const selectedSet = createMemo(() => selectedSetOf(selected()));
    const albumCountMap = createMemo(() => albumCountMapOf(photos()));
    const currentAlbum = createMemo(() => albums().find((album) => album.id === selectedAlbumId()) || null);
    const unassignedCount = createMemo(() => photos().filter((photo) => (photo.albumIds || []).length === 0).length);

    const scoped = createMemo<Photo[]>(() => {
        const kind = viewKind();
        if (kind === 'album') {
            const id = selectedAlbumId();
            return photos().filter((photo) => (photo.albumIds || []).includes(id));
        }
        if (kind === 'unassigned') return photos().filter((photo) => (photo.albumIds || []).length === 0);
        return photos();
    });

    const albumTitleMap = createMemo<Record<string, string>>(() =>
        Object.fromEntries(albums().map((album) => [album.id, album.title]))
    );
    const facets = createMemo(() => adminFacetsOf(scoped(), ratings()));
    const activeFilterCount = createMemo(() => activeAdminFilterCount(filters()));

    const filtered = createMemo<Photo[]>(() => {
        const current = filters();
        const context = { ratings: ratings(), albumTitles: albumTitleMap() };
        return scoped().filter((photo) => matchesAdminFilters(photo, current, context));
    });

    // 筛选条件变化后，选中项里已不在结果中的 id 自动清理。
    createEffect(() => {
        const next = pruneSelectedIds(selected(), filtered());
        if (next !== selected()) setSelected(next);
    });

    const sorted = createMemo<Photo[]>(() => {
        const key = sortKey();
        const dir = sortDir() === 'asc' ? 1 : -1;
        const valueOf = (photo: Photo): number => {
            if (key === 'sortOrder') return Number(photo.sortOrder) || 0;
            const raw = key === 'dateTaken' ? photo.dateTaken : photo.createdAt;
            if (!raw) return 0;
            const time = Date.parse(raw);
            return Number.isNaN(time) ? 0 : time;
        };
        return [...filtered()].sort((a, b) => (valueOf(a) - valueOf(b)) * dir);
    });

    const visible = createMemo<Photo[]>(() => sorted().slice(0, pageSize()));

    const selectedCount = () => selected().length;
    const inspectorPhoto = createMemo(() => photos().find((photo) => photo.id === inspectorId()) || null);
    const inspectorOpen = createMemo(() => inspectorId() !== '' && inspectorPhoto() !== null);
    const inspectorIndex = createMemo(() => sorted().findIndex((photo) => photo.id === inspectorId()));
    const currentAlbumId = createMemo(() => {
        const photo = inspectorPhoto();
        if (!photo) return '';
        return photoForm().albumId || photo.album?.id || '';
    });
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
    const targetAlbumOfView = createMemo(() => (viewKind() === 'album' ? currentAlbum() : null));

    // <For> 重建 option 后浏览器会把原生 select 重置到首项；值以信号为准，重建后回写一次。
    createEffect(() => {
        const albumId = uploadAlbumId();
        albums();
        if (uploadAlbumSelect && uploadAlbumSelect.value !== albumId) uploadAlbumSelect.value = albumId;
    });

    createEffect(() => {
        const albumId = photoForm().albumId;
        albums();
        if (photoAlbumSelect && photoAlbumSelect.value !== albumId) photoAlbumSelect.value = albumId;
    });

    function toastMessage(text: string, kind: 'info' | 'error' = 'info') {
        setToast({ text, kind });
        if (toastTimer) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => setToast(null), 4200);
    }

    onCleanup(() => {
        if (toastTimer) window.clearTimeout(toastTimer);
    });

    /* ---------------- 网络与登录态 ---------------- */

    const api = createApiClient({
        base: () => apiBase(),
        token: () => token(),
        onUnauthorized: () => {
            saveToken('');
            setAuth({ phase: 'guest' });
        }
    });
    const request = api.request;

    function saveToken(next: string) {
        setToken(next);
        if (next) sessionStorage.setItem(TOKEN_KEY, next);
        else sessionStorage.removeItem(TOKEN_KEY);
    }

    /**
     * 端点只允许同源路径（以 / 开头）；开发环境额外允许本机 http 服务。
     * 返回 false 时保持原端点不变并提示，绝不把任意地址保存进 sessionStorage。
     */
    function saveApiBase(next: string): boolean {
        const clean = normalizeEndpoint(next);
        if (!clean) {
            toastMessage(
                ENDPOINT_EDITABLE
                    ? '接口地址只能是 / 开头的同源路径，开发环境可用 http://127.0.0.1 或 http://localhost'
                    : '接口地址只能是 / 开头的同源路径',
                'error'
            );
            return false;
        }
        setApiBase(clean);
        setEndpointDraft(clean);
        sessionStorage.setItem(API_BASE_KEY, clean);
        return true;
    }

    function applyEndpoint() {
        if (!saveApiBase(endpointDraft())) return;
        setEndpointOpen(false);
        if (authed()) void checkAuth();
    }

    async function checkAuth() {
        try {
            const me = await request<{ authenticated: boolean }>('/auth/me');
            if (me.authenticated) {
                setAuth({ phase: 'authed' });
                await loadLibrary();
                void loadRatings();
                return;
            }
            if (token()) saveToken('');
            setAuth({ phase: 'guest' });
        } catch (error) {
            // 请求失败也算「已判定」，否则登录页会一直停在“正在校验”
            setAuth({ phase: 'guest' });
            if (token()) toastMessage(friendlyMessage(error), 'error');
        }
    }

    async function login() {
        if (busyOf('login')) return;
        // 端点折叠时先采用草稿，避免用户改完地址直接登录仍打到旧端点。
        if (endpointDraft().trim().replace(/\/+$/, '') !== apiBase() && !saveApiBase(endpointDraft())) return;
        begin('login');
        try {
            const result = await request<{ ok: boolean; token: string }>('/auth/login', {
                method: 'POST',
                auth: false,
                body: { [PASSWORD_FIELD]: passphrase() }
            });
            saveToken(result.token || '');
            setPassphrase('');
            setAuth({ phase: 'authed' });
            await loadLibrary();
            void loadRatings();
            toastMessage('已登录');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('login');
        }
    }

    async function logout() {
        try {
            await request('/auth/logout', { method: 'POST' });
        } catch {
            // 本地清掉即可
        }
        saveToken('');
        setAuth({ phase: 'guest' });
        loadAbort?.abort();
        loadSeq += 1;
        setPhotos([]);
        setAlbums([]);
        setSelected([]);
        setView({ kind: 'all' });
        setUploads([]);
        uploadStageCaches.clear();
        void clearUploadRecords();
        setInspectorId('');
        setConfirmState(null);
        setAlbumModal({ kind: 'closed' });
        setUploadOpen(false);
        setHealth(null);
        toastMessage('已退出');
    }

    /* ---------------- 数据加载 ---------------- */

    /** 按 cursor 拉完全部照片：搜索/排序/未归类统计都在本地做，必须拿全量。 */
    async function loadLibrary() {
        loadAbort?.abort();
        const controller = new AbortController();
        loadAbort = controller;
        const seq = ++loadSeq;
        setLoading(true);
        setLoadError('');
        try {
            const albumResult = await request<{ albums: Album[] }>('/admin/albums', { signal: controller.signal });
            if (seq !== loadSeq) return;
            setAlbums(albumResult.albums || []);
            reconcilePersistedUi((albumResult.albums || []).map((album) => album.id));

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
            if (viewKind() === 'maintenance') void loadHealth();
            setSelected((ids) => ids.filter((id) => list.some((photo) => photo.id === id)));
            if (cursor !== null) toastMessage('照片数量超过 12000 张，列表只加载了前 12000 张', 'error');
        } catch (error) {
            if (controller.signal.aborted) return;
            if (seq === loadSeq) setLoadError(friendlyMessage(error));
        } finally {
            if (loadAbort === controller) loadAbort = null;
            if (seq === loadSeq) setLoading(false);
        }
    }

    async function loadAlbums() {
        const result = await withErrorToast(
            (text) => toastMessage(text, 'error'),
            () => request<{ albums: Album[] }>('/admin/albums')
        );
        if (result) setAlbums(result.albums || []);
    }

    /** 公开评分汇总：只拉一次，失败不阻塞列表，评分筛选仍可筛「未评分」。 */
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
        if (busyOf('health')) return;
        begin('health');
        setHealthError('');
        try {
            const result = await request<Health>('/health', { auth: false });
            setHealth(result);
        } catch (error) {
            setHealthError(friendlyMessage(error));
        } finally {
            end('health');
        }
    }

    /* ---------------- 视图与筛选 ---------------- */

    function resetPaging() {
        setPageSize(PAGE_SIZE);
    }

    function updateFilters(patch: Partial<AdminFilters>) {
        setFilters((prev) => ({ ...prev, ...patch }));
        resetPaging();
    }

    function setSearch(value: string) {
        updateFilters({ search: value });
    }

    function setVisibility(value: AdminFilters['visibility']) {
        updateFilters({ visibility: value });
    }

    function resetFilters() {
        setFilters(createAdminFilters());
        setSelected([]);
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
        setSelected([]);
        setSidebarOpen(false);
        resetPaging();
    }

    function showUnassigned() {
        setView({ kind: 'unassigned' });
        setSelected([]);
        setSidebarOpen(false);
        resetPaging();
    }

    function showAlbum(album: Album) {
        setView({ kind: 'album', albumId: album.id });
        setSelected([]);
        setSidebarOpen(false);
        resetPaging();
    }

    function showMaintenance() {
        setView({ kind: 'maintenance' });
        setSidebarOpen(false);
        void loadHealth();
    }

    function viewTitle(): string {
        if (viewKind() === 'maintenance') return '发布与维护';
        if (viewKind() === 'unassigned') return '未归类';
        if (viewKind() === 'album') return currentAlbum()?.title || '相册';
        return '全部照片';
    }

    function albumPhotosCount(albumId: string): number {
        return albumCountMap().get(albumId) || 0;
    }

    function albumNamesOf(photo: Photo): string {
        const names = (photo.albumIds || []).map((id) => albumById().get(id)?.title).filter(Boolean);
        return names.length ? names.join('、') : '未归类';
    }

    const tagsOfPhoto = (photo: Photo): string[] => (Array.isArray(photo.tags) ? photo.tags.filter(Boolean) : []);

    /** 标签状态徽章文案：失败 > 待打标 > 来源。 */
    function tagBadge(photo: Photo): string {
        if (photo.tagStatus === 'failed') return '打标失败';
        if (photo.tagStatus === 'pending' || photo.tagStatus === 'processing') return '待打标';
        if (photo.tagSource === 'manual') return '手工';
        if (photo.tagSource === 'xmp') return 'XMP';
        if (photo.tagSource === 'ai') return 'AI';
        return '';
    }

    /* ---------------- 选择与批量 ---------------- */

    function toggleSelect(id: string, shiftKey: boolean) {
        const list = sorted().map((photo) => photo.id);
        const index = list.indexOf(id);
        const anchor = lastClicked();
        if (shiftKey && anchor >= 0 && index >= 0) {
            const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
            const range = list.slice(from, to + 1);
            setSelected((prev) => Array.from(new Set([...prev, ...range])));
            return;
        }
        setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
        setLastClicked(index);
    }

    function selectCurrentPage() {
        setSelected(visible().map((photo) => photo.id));
    }

    function selectAllFiltered() {
        setSelected(sorted().map((photo) => photo.id));
    }

    function clearSelection() {
        setSelected([]);
    }

    async function runBatch(label: string, ids: string[], task: (id: string) => Promise<void>) {
        if (ids.length === 0) return;
        let done = 0;
        const failures: string[] = [];
        const queue = [...ids];
        setBatch({ label, done, total: ids.length });
        const worker = async () => {
            for (;;) {
                const id = queue.shift();
                if (!id) return;
                try {
                    await task(id);
                } catch (error) {
                    failures.push(`${id}：${friendlyMessage(error)}`);
                }
                done += 1;
                setBatch({ label, done, total: ids.length });
            }
        };
        await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
        setBatch(null);
        await loadLibrary();
        setSelected([]);
        if (failures.length) {
            toastMessage(`${label}：成功 ${ids.length - failures.length} 张，失败 ${failures.length} 张（${failures[0]}）`, 'error');
        } else {
            toastMessage(`${label}：${ids.length} 张已完成`);
        }
    }

    /* ---------------- 批量编辑 / AI 重新识别 ---------------- */

    function openBatchEdit() {
        if (!selectedCount()) return;
        setBatchDraft(createBatchEditDraft());
        setBatchTagInput('');
        setBatchEditOpen(true);
    }

    function closeBatchEdit() {
        if (batch() !== null) return;
        setBatchEditOpen(false);
    }

    function patchBatchDraft<K extends keyof BatchEditDraft>(key: K, value: BatchEditDraft[K]) {
        setBatchDraft((prev) => ({ ...prev, [key]: value }));
    }

    function addBatchDraftTag() {
        const tags = parseTagInput(batchTagInput());
        if (!tags.length) return;
        const current = batchDraft().tags;
        const nextValue = cleanTagList([...current.value, ...tags]);
        patchBatchDraft('tags', {
            mode: current.mode === 'keep' ? 'append' : current.mode,
            value: nextValue
        });
        setBatchTagInput('');
    }

    function removeBatchDraftTag(tag: string) {
        const current = batchDraft().tags;
        const lower = tag.toLowerCase();
        patchBatchDraft('tags', {
            ...current,
            value: current.value.filter((item) => item.toLowerCase() !== lower)
        });
    }

    async function saveBatchEdit() {
        const draft = batchDraft();
        const issue = batchEditIssue(draft);
        if (issue) {
            toastMessage(issue, 'error');
            return;
        }
        const ids = [...selected()];
        if (!ids.length) return;
        if (batchEditFieldCount(draft) === 0) return;
        setBatchEditOpen(false);
        await runBatch('批量编辑', ids, async (id) => {
            const photo = photos().find((item) => item.id === id);
            if (!photo) return;
            const body = buildBatchEditPayload(draft, photo);
            if (Object.keys(body).length === 0) return;
            await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'PATCH', body });
        });
    }

    type AiProcessSummary = {
        ok?: boolean;
        processed?: number;
        tagged?: number;
        failed?: number;
        disabled?: boolean;
        paused?: boolean;
        skipped?: string;
        errors?: string[];
    };

    async function processAiOnce(): Promise<AiProcessSummary | null> {
        try {
            return await request<AiProcessSummary>('/admin/ai/process', { method: 'POST' });
        } catch {
            return null;
        }
    }

    async function retagSelected() {
        const ids = [...selected()];
        if (!ids.length || batch() !== null) return;
        setBatch({ label: 'AI 重新识别', done: 0, total: ids.length });
        try {
            const result = await request<{ ok?: boolean; queued?: number; skipped?: number }>('/admin/photos/retag', {
                method: 'POST',
                body: { photoIds: ids, force: true }
            });
            setBatch({ label: 'AI 重新识别', done: ids.length, total: ids.length });
            const summary = await processAiOnce();
            await loadLibrary();
            setSelected([]);
            const parts = [`已加入打标队列 ${result.queued || 0} 张`];
            if (result.skipped) parts.push(`跳过 ${result.skipped} 张`);
            if (!summary) parts.push('本轮未取得处理结果');
            else if (summary.disabled) parts.push('AI 打标尚未启用');
            else if (summary.skipped === 'locked') parts.push('另一轮打标进行中，稍后自动处理');
            else if (summary.paused) parts.push('AI 打标已暂停');
            else if ((summary.tagged || 0) > 0) parts.push(`本轮已重新识别 ${summary.tagged} 张`);
            else if ((summary.failed || 0) > 0) parts.push('本轮识别失败，可稍后重试');
            toastMessage(parts.join('，'), summary && (summary.failed || 0) > 0 ? 'error' : 'info');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            setBatch(null);
        }
    }

    async function moveSelected(albumId: string) {
        const ids = [...selected()];
        if (!ids.length || !albumId) return;
        const album = albumById().get(albumId);
        await runBatch(`移入「${album?.title || '相册'}」`, ids, async (id) => {
            await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { albumId } });
        });
    }

    async function removeSelected() {
        const ids = [...selected()];
        if (!ids.length) return;
        await runBatch('移出相册', ids, async (id) => {
            await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { albumId: '' } });
        });
    }

    function requestBatchDelete(ids: string[], title: string) {
        if (!ids.length) return;
        setConfirmState({ kind: 'photos', ids, title });
    }

    /* ---------------- 照片检视器 ---------------- */

    function openInspector(photo: Photo) {
        setInspectorId(photo.id);
        setPhotoForm({
            title: photo.title || '',
            caption: photo.caption || '',
            dateTaken: toLocalInput(photo.dateTaken),
            city: photo.city || '',
            albumId: photo.album?.id || (photo.albumIds || [])[0] || '',
            sortOrder: typeof photo.sortOrder === 'number' ? String(photo.sortOrder) : '',
            exposeGps: photo.exposeGps === true,
            tags: tagsOfPhoto(photo)
        });
        setTagDraft('');
    }

    function closeInspector() {
        setInspectorId('');
    }

    function navigateInspector(delta: number) {
        const list = sorted();
        const index = list.findIndex((photo) => photo.id === inspectorId());
        const target = index >= 0 ? list[index + delta] : undefined;
        if (target) openInspector(target);
    }

    function patchPhoto(next: Photo) {
        setPhotos((list) => list.map((photo) => (photo.id === next.id ? { ...photo, ...next } : photo)));
    }

    async function savePhoto() {
        const photo = inspectorPhoto();
        if (!photo || busyOf('photo')) return;
        begin('photo');
        try {
            const form = photoForm();
            const body: Record<string, unknown> = {
                title: form.title,
                caption: form.caption,
                dateTaken: fromLocalInput(form.dateTaken),
                city: form.city,
                exposeGps: form.exposeGps,
                sortOrder: Number(form.sortOrder) || 0
            };
            const originalAlbumId = photo.album?.id || (photo.albumIds || [])[0] || '';
            if (form.albumId !== originalAlbumId) body.albumId = form.albumId;
            // 只有用户真的改了标签才提交，避免保存标题时把 AI/XMP 标签误标成 manual。
            if (JSON.stringify(form.tags) !== JSON.stringify(tagsOfPhoto(photo))) body.tags = form.tags;
            const result = await request<{ photo: Photo }>(`/admin/photos/${encodeURIComponent(photo.id)}`, {
                method: 'PATCH',
                body
            });
            patchPhoto(result.photo);
            await loadAlbums();
            toastMessage('照片信息已保存');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('photo');
        }
    }

    function addTagDraft() {
        const text = tagDraft().trim().replace(/\s+/g, ' ').slice(0, 32);
        if (!text) return;
        const current = photoForm().tags;
        if (!current.some((tag) => tag.toLowerCase() === text.toLowerCase())) {
            setPhotoForm({ ...photoForm(), tags: [...current, text].slice(0, 10) });
        }
        setTagDraft('');
    }

    async function retryTag(photo: Photo) {
        if (busyOf('photo')) return;
        begin('photo');
        try {
            // 失败/待打标优先沿用轻量重试；若已有手工或残留标签则必须带 force 才能穿过护栏。
            const retryOnly = photo.tagStatus === 'failed' || photo.tagStatus === 'pending';
            const needsForce = photo.tagSource === 'manual' || tagsOfPhoto(photo).length > 0;
            const force = retryOnly ? needsForce : true;
            const result = await request<{ photo: Photo }>(`/admin/photos/${encodeURIComponent(photo.id)}/retry-tag`, {
                method: 'POST',
                body: force ? { force: true } : {}
            });
            patchPhoto(result.photo);
            const summary = await processAiOnce();
            await loadLibrary();
            if (!summary) toastMessage('已重新加入打标队列');
            else if (summary.disabled) toastMessage('已加入打标队列，AI 打标尚未启用');
            else if (summary.skipped === 'locked') toastMessage('已加入队列，另一轮打标正在进行');
            else if (summary.paused) toastMessage('已加入打标队列，AI 打标已暂停');
            else if ((summary.tagged || 0) > 0) toastMessage(force ? 'AI 已重新识别并更新标签' : 'AI 打标已完成');
            else if ((summary.failed || 0) > 0) toastMessage('已排队，但本轮打标失败，可稍后再试', 'error');
            else toastMessage('已重新加入打标队列');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('photo');
        }
    }

    async function setCover(albumId: string) {
        const photo = inspectorPhoto();
        if (!photo || !albumId || busyOf('photo')) return;
        begin('photo');
        try {
            await request(`/admin/albums/${encodeURIComponent(albumId)}`, {
                method: 'PATCH',
                body: { coverPhotoId: photo.id }
            });
            await loadAlbums();
            toastMessage('已设为相册封面');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('photo');
        }
    }

    /* ---------------- 相册 ---------------- */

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
        setAlbumForm({
            slug: album.slug,
            title: album.title,
            description: album.description || '',
            visibility: album.visibility,
            exposeGps: album.exposeGps === true,
            sortOrder: typeof album.sortOrder === 'number' ? String(album.sortOrder) : '',
            passphrase: ''
        });
        setAlbumFormError('');
    }

    function updateAlbumForm(patch: Partial<AlbumForm>) {
        setAlbumForm({ ...albumForm(), ...patch });
    }

    function uniqueAlbumSlug(base: string): string {
        const taken = new Set(albums().map((album) => album.slug));
        if (!taken.has(base)) return base;
        for (let i = 2; i < 100; i += 1) {
            const candidate = `${base.slice(0, 60)}-${i}`;
            if (!taken.has(candidate)) return candidate;
        }
        return `${base.slice(0, 55)}-${Math.random().toString(36).slice(2, 6)}`;
    }

    function autoSlugFor(title: string): string {
        const base = slugifyTitle(title);
        if (base) {
            fallbackSlugBase = '';
            return uniqueAlbumSlug(base);
        }
        if (!fallbackSlugBase) fallbackSlugBase = fallbackAlbumSlug();
        return uniqueAlbumSlug(fallbackSlugBase);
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
        if (busyOf('album')) return;
        begin('album');
        setAlbumFormError('');
        try {
            const form = albumForm();
            const body: Record<string, unknown> = {
                slug: form.slug,
                title: form.title,
                description: form.description,
                visibility: form.visibility,
                exposeGps: form.exposeGps
            };
            if (form.sortOrder.trim() !== '') body.sortOrder = Number(form.sortOrder) || 0;
            if (form.passphrase) body[PASSWORD_FIELD] = form.passphrase;
            if (editingAlbumId()) {
                await request(`/admin/albums/${encodeURIComponent(editingAlbumId())}`, { method: 'PATCH', body });
                await loadLibrary();
                toastMessage('相册已更新');
            } else {
                const created = await request<{ album: Album }>('/admin/albums', { method: 'POST', body });
                setAlbumModal({ kind: 'closed' });
                await loadLibrary();
                if (created.album) showAlbum(created.album);
                toastMessage('相册已创建');
            }
            setAlbumForm(emptyAlbumForm());
            setAlbumModal({ kind: 'closed' });
        } catch (error) {
            setAlbumFormError(friendlyMessage(error));
        } finally {
            end('album');
        }
    }

    /* ---------------- 自定义确认弹窗 ---------------- */

    function requestAlbumDelete(album: Album) {
        setConfirmState({ kind: 'album', album, mode: 'detach' });
    }

    function closeConfirm() {
        if (busyOf('album') || batch() !== null) return;
        setConfirmState(null);
    }

    async function runConfirm() {
        const state = confirmState();
        if (!state) return;
        if (state.kind === 'photos') {
            // 批量删除以 batch() 为锁：同一时刻只允许一轮批量操作
            if (batch() !== null) return;
            setConfirmState(null);
            await runBatch('删除照片', state.ids, async (id) => {
                await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
                if (inspectorId() === id) setInspectorId('');
            });
            return;
        }
        if (busyOf('album')) return;
        begin('album');
        try {
            const purge = state.mode === 'purge';
            const result = await request<{ deletedPhotos?: number; detachedPhotos?: number; warnings?: string[] }>(
                `/admin/albums/${encodeURIComponent(state.album.id)}?deletePhotos=${purge ? '1' : '0'}`,
                { method: 'DELETE' }
            );
            if (selectedAlbumId() === state.album.id) setView({ kind: 'all' });
            setConfirmState(null);
            await loadLibrary();
            if (result.warnings?.length) {
                toastMessage(`相册已删除，但有 ${result.warnings.length} 张照片未能删除：${result.warnings[0]}`, 'error');
            } else {
                toastMessage(purge ? '相册与照片已删除' : '相册已删除，照片保留为未归类');
            }
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('album');
        }
    }

    /* ---------------- 上传 ---------------- */

    function warnUploadPersistOnce() {
        if (uploadPersistWarned) return;
        uploadPersistWarned = true;
        toastMessage('浏览器无法保存上传队列，刷新后待传图片将丢失', 'error');
    }

    /** 落盘一条队列项（原图 Blob + 快照）；完成删记录；失败只提示一次、不阻塞。 */
    function persistUploadItem(item: UploadItem) {
        if (item.status === '完成') {
            uploadStageCaches.delete(item.id);
            void deleteUploadRecord(item.id);
            return;
        }
        void putUploadRecord(toStoredUploadRecord(item, item.file)).then((ok) => {
            if (!ok) warnUploadPersistOnce();
        });
    }

    function queueFiles(files: File[]) {
        const { groups, rejected } = classifyFiles(files);
        if (rejected.length) {
            // 只列前两个，避免一次拖一堆把提示撑爆
            const detail = rejected
                .slice(0, 2)
                .map((item) => `${item.name}：${item.reason}`)
                .join('；');
            const more = rejected.length > 2 ? ` 等 ${rejected.length} 个文件` : '';
            toastMessage(`已跳过 ${detail}${more}`, 'error');
        }
        if (!groups.length) {
            if (!rejected.length) toastMessage('没有可上传的图片文件', 'error');
            return;
        }
        // 入队快照：此刻就定格相册归属与可见性，之后改下拉不影响已入队项。
        // 当前视图是某相册时沿用旧行为归入该相册（并把下拉同步过去让用户看见）。
        let snapshotAlbumId = viewKind() === 'album' ? selectedAlbumId() : uploadAlbumId();
        if (snapshotAlbumId && !albumById().has(snapshotAlbumId)) snapshotAlbumId = '';
        const snapshotVisibility = uploadVisibility();
        const queuedAt = Date.now();
        const items: UploadItem[] = groups.map((group, index) => ({
            id: `${queuedAt}-${index}-${Math.random().toString(16).slice(2)}`,
            file: group.image,
            name: group.image.name,
            ...(group.video ? { video: group.video, videoName: group.video.name } : {}),
            status: '排队',
            progress: 0,
            albumId: snapshotAlbumId,
            visibility: snapshotVisibility,
            attempts: 0,
            queuedAt
        }));
        setUploads((current) => [...items, ...current]);
        if (snapshotAlbumId !== uploadAlbumId()) setUploadAlbumId(snapshotAlbumId);
        for (const item of items) persistUploadItem(item);
        setUploadOpen(true);
    }

    function updateUpload(id: string, patch: Partial<UploadItem>) {
        setUploads((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
        // 只在关键状态变化时落盘（排队/失败/完成）；进行中阶段刷新后统一归一为排队，
        // 逐阶段重写大 Blob 没有必要。
        if (patch.status === '排队' || patch.status === '失败' || patch.status === '完成') {
            const fresh = uploads().find((item) => item.id === id);
            if (fresh) persistUploadItem(fresh);
            else {
                uploadStageCaches.delete(id);
                void deleteUploadRecord(id);
            }
        }
    }

    function stageOfError(error: unknown, fallback?: UploadStage): UploadStage | undefined {
        const stage = (error as { uploadStage?: unknown } | null)?.uploadStage;
        return isUploadStage(stage) ? stage : fallback;
    }

    async function uploadOne(item: UploadItem) {
        const file = item.file;
        const albumId = item.albumId;
        const visibility = item.visibility;
        const cache = uploadStageCaches.get(item.id) ?? {};
        uploadStageCaches.set(item.id, cache);
        // presign 已过期且还有 PUT 没做完就整槽作废（新 slot 是新 key，两张都得按新 key 重传）；
        // 若两张都已传完只差 commit，commit 只用 slot 里的 photoId/key、不碰 PUT URL，过期不影响，原样复用。
        if (
            cache.slot &&
            presignSlotExpired(cache.slotExpiresAt) &&
            !(cache.originalDone && cache.thumbDone && (!item.video || cache.videoDone))
        ) {
            delete cache.slot;
            delete cache.slotExpiresAt;
            cache.originalDone = false;
            cache.thumbDone = false;
            cache.videoDone = false;
        }
        const startStage = resumeStageFor(item.failedStage, cacheLikeOf(item, cache));
        const startIndex = uploadStageIndex(startStage);
        const atOrAfter = (stage: UploadStage) => startIndex <= uploadStageIndex(stage);
        let stage: UploadStage = startStage;
        let bitmap: ImageBitmap | undefined;
        try {
            if (startIndex <= uploadStageIndex('生成缩略图')) {
                stage = '读取图片';
                updateUpload(item.id, { status: '读取图片', progress: 4, error: undefined });
                bitmap = await bitmapOf(file);
                cache.width = bitmap.width;
                cache.height = bitmap.height;
            }

            if (atOrAfter('生成缩略图')) {
                stage = '生成缩略图';
                updateUpload(item.id, { status: '生成缩略图', progress: 12 });
                if (!bitmap) throw new Error('浏览器无法解码这张图；HEIC 请先转成 JPG/PNG/WebP 再上传');
                if (!cache.thumb) cache.thumb = await makeThumb(bitmap);
                if (!cache.thumbHash) cache.thumbHash = await thumbHashOf(bitmap);
                if (!cache.hash) cache.hash = await sha256Hex(file);
                if (!cache.meta) cache.meta = await readExif(file);
            }

            if (atOrAfter('准备上传')) {
                stage = '准备上传';
                updateUpload(item.id, { status: '准备上传', progress: 22 });
                if (!cache.slot) {
                    if (!cache.thumb) throw new Error('缩略图尚未生成，请重试');
                    if (cache.meta?.video && item.video) {
                        throw new Error('同一张照片不能同时作为 Motion Photo 与 Live Photo 上传');
                    }
                    const presign = await request<{
                        expiresAt?: string;
                        files?: Array<{
                            photoId: string;
                            originalKey: string;
                            thumbKey: string;
                            originalPutUrl: string;
                            thumbPutUrl: string;
                            headers: Record<string, string>;
                            thumbHeaders: Record<string, string>;
                            videoKey?: string;
                            videoPutUrl?: string;
                            videoHeaders?: Record<string, string>;
                        }>;
                    }>('/admin/uploads/presign', {
                        method: 'POST',
                        body: {
                            albumId: albumId || undefined,
                            visibility,
                            files: [
                                {
                                    filename: file.name,
                                    contentType: file.type || 'image/jpeg',
                                    size: file.size,
                                    thumbContentType: cache.thumb.contentType,
                                    thumbSize: cache.thumb.blob.size,
                                    ...(item.video
                                        ? {
                                              video: {
                                                  filename: item.video.name,
                                                  contentType: videoContentTypeOf(item.video),
                                                  size: item.video.size
                                              }
                                          }
                                        : {})
                                }
                            ]
                        }
                    });
                    const slot = presign.files?.[0];
                    if (!slot) throw new Error('无法开始上传，请重试');
                    if (item.video && !slot.videoPutUrl) throw new Error('服务端未返回视频上传槽，请确认后端已升级');
                    cache.slot = slot;
                    cache.slotExpiresAt = presign.expiresAt ? Date.parse(presign.expiresAt) : undefined;
                    cache.originalDone = false;
                    cache.thumbDone = false;
                    cache.videoDone = false;
                }
            }
            const slot = cache.slot;
            if (!slot) throw new Error('无法开始上传，请重试');

            if (atOrAfter('上传原图') && !cache.originalDone) {
                stage = '上传原图';
                updateUpload(item.id, { status: '上传原图', progress: 30 });
                await putWithProgress(slot.originalPutUrl, slot.headers, file, (ratio) => {
                    updateUpload(item.id, { progress: 30 + Math.round(ratio * 30) });
                });
                cache.originalDone = true;
            }

            if (atOrAfter('上传缩略图') && !cache.thumbDone) {
                stage = '上传缩略图';
                updateUpload(item.id, { status: '上传缩略图', progress: 62 });
                if (!cache.thumb) throw new Error('缩略图尚未生成，请重试');
                await putWithProgress(slot.thumbPutUrl, slot.thumbHeaders, cache.thumb.blob, (ratio) => {
                    updateUpload(item.id, { progress: 62 + Math.round(ratio * 12) });
                });
                cache.thumbDone = true;
            }

            if (atOrAfter('上传视频') && item.video && !cache.videoDone) {
                stage = '上传视频';
                updateUpload(item.id, { status: '上传视频', progress: 76 });
                // 视频阶段接在缩略图（62→74）之后
                if (!slot.videoPutUrl) throw new Error('服务端未返回视频上传槽，请确认后端已升级');
                if (!item.video) throw new Error('视频尚未准备好，请重试');
                await putWithProgress(slot.videoPutUrl, slot.videoHeaders || {}, item.video, (ratio) => {
                    updateUpload(item.id, { progress: 76 + Math.round(ratio * 10) });
                });
                cache.videoDone = true;
            }

            if (!cache.meta || !cache.hash || !cache.thumbHash) throw new Error('上传准备不完整，请重试');
            if (cache.meta.video && slot.videoKey) {
                throw new Error('同一张照片不能同时作为 Motion Photo 与 Live Photo 上传');
            }
            stage = '保存信息';
            updateUpload(item.id, { status: '保存信息', progress: 88 });
            await request('/admin/photos/commit', {
                method: 'POST',
                body: {
                    photoId: slot.photoId,
                    albumId: albumId || undefined,
                    visibility,
                    originalKey: slot.originalKey,
                    thumbKey: slot.thumbKey,
                    // 真实 R2 key 是 orig.<ext>，AI 标题占位判断需要原始文件名
                    originalFilename: file.name,
                    width: cache.width ?? bitmap?.width ?? 0,
                    height: cache.height ?? bitmap?.height ?? 0,
                    size: file.size,
                    hash: cache.hash,
                    thumbHash: cache.thumbHash,
                    dateTaken: cache.meta.dateTaken,
                    title: titleFromFilename(file.name),
                    caption: '',
                    exif: cache.meta.exif,
                    gps: cache.meta.gps,
                    city: '',
                    tags: cache.meta.tags,
                    ...(cache.meta.video ? { video: cache.meta.video } : {}),
                    ...(slot.videoKey ? { videoKey: slot.videoKey } : {})
                }
            });
            updateUpload(item.id, { status: '完成', progress: 100 });
        } catch (error) {
            if (error && typeof error === 'object') {
                try {
                    Object.assign(error, { uploadStage: stage });
                } catch {
                    // 错误对象不可写时由 worker 侧兜底到项上原 failedStage
                }
            }
            // 401：登录态已由 api 客户端清掉并走重新登录流；清掉阶段缓存，
            // 重新登录后重试从头来，绝不拿过期 presign slot 硬传。
            if (error instanceof ApiError && error.status === 401) uploadStageCaches.delete(item.id);
            throw error;
        } finally {
            bitmap?.close();
        }
    }

    /** 共享并发池：首跑与重试都走这里，区别只在结束后是否跳视图。 */
    async function runUploadItems(items: UploadItem[], options: { jumpView: boolean }) {
        if (uploadRunning() || !items.length) return;
        setUploadRunning(true);
        const queue = [...items];
        const worker = async () => {
            for (;;) {
                const queued = queue.shift();
                if (!queued) return;
                const fresh = uploads().find((item) => item.id === queued.id) ?? queued;
                try {
                    await uploadOne(fresh);
                } catch (error) {
                    const failedStage = stageOfError(error, fresh.failedStage);
                    const current = uploads().find((item) => item.id === queued.id);
                    updateUpload(queued.id, {
                        status: '失败',
                        error: friendlyMessage(error),
                        attempts: (current?.attempts ?? fresh.attempts ?? 0) + 1,
                        ...(failedStage ? { failedStage } : {})
                    });
                }
            }
        };
        try {
            await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
        } finally {
            setUploadRunning(false);
        }
        await loadLibrary();
        // 只有整批首跑按旧逻辑跳视图（且整批同一归属时才跳）；单张/全部重试不乱跳。
        if (options.jumpView) {
            const albumIds = new Set(items.map((item) => item.albumId));
            if (albumIds.size === 1) {
                const [albumId] = albumIds;
                setView(albumId ? { kind: 'album', albumId } : { kind: 'unassigned' });
                resetPaging();
            }
        }
        const failed = failedUploadsOf(uploads()).length;
        toastMessage(failed ? `上传结束，${failed} 张失败，可在队列里重试` : '上传完成', failed ? 'error' : 'info');
    }

    async function startUploads() {
        if (uploadRunning()) return;
        const items = uploads().filter((item) => item.status === '排队');
        if (!items.length) return;
        await runUploadItems(items, { jumpView: true });
    }

    function retryUpload(item: UploadItem) {
        if (uploadRunning()) return;
        updateUpload(item.id, { status: '排队', progress: 0, error: undefined });
        const fresh = uploads().find((entry) => entry.id === item.id) ?? item;
        void runUploadItems([fresh], { jumpView: false });
    }

    function retryAllFailedUploads() {
        if (uploadRunning()) return;
        const failed = failedUploadsOf(uploads());
        if (!failed.length) return;
        for (const item of failed) updateUpload(item.id, { status: '排队', progress: 0, error: undefined });
        const fresh = failed
            .map((item) => uploads().find((entry) => entry.id === item.id))
            .filter((item): item is UploadItem => Boolean(item));
        void runUploadItems(fresh, { jumpView: false });
    }

    function removeUpload(item: UploadItem) {
        if (uploadRunning()) return;
        setUploads((items) => items.filter((entry) => entry.id !== item.id));
        uploadStageCaches.delete(item.id);
        void deleteUploadRecord(item.id);
    }

    function clearCompletedUploads() {
        if (uploadRunning()) return;
        const removed = uploads().filter((item) => item.status === '完成');
        setUploads((items) => items.filter((item) => item.status !== '完成'));
        for (const item of removed) {
            uploadStageCaches.delete(item.id);
            void deleteUploadRecord(item.id);
        }
    }

    function clearFailedUploads() {
        if (uploadRunning()) return;
        const removed = failedUploadsOf(uploads());
        setUploads((items) => items.filter((item) => item.status !== '失败'));
        for (const item of removed) {
            uploadStageCaches.delete(item.id);
            void deleteUploadRecord(item.id);
        }
    }

    /** 启动时从 IndexedDB 恢复队列：只恢复不自动上传，等用户点开始/重试。 */
    async function restoreUploadQueue() {
        if (uploadQueueRestored) return;
        uploadQueueRestored = true;
        if (!uploadQueueIdbAvailable()) {
            warnUploadPersistOnce();
            return;
        }
        const records = await listUploadRecords();
        if (!records.length) return;
        const restored = restoredItemsFromRecords(records);
        if (!restored.length) return;
        setUploads((current) => [
            ...restored,
            ...current.filter((item) => !restored.some((entry) => entry.id === item.id))
        ]);
        setRestoredUploadCount(restored.length);
        toastMessage(`已恢复 ${restored.length} 张待上传图片，在上传队列里处理`);
    }

    /* ---------------- 发布 / 备份 / 恢复 ---------------- */

    async function publish(immediate: boolean) {
        if (busyOf('publish')) return;
        begin('publish');
        try {
            const result = await request<{ via?: string; status?: number; warnings?: string[] }>('/admin/publish', {
                method: 'POST',
                body: { immediate }
            });
            const text = `${immediate ? '立即发布' : '排队发布'}已提交${
                result.warnings?.length ? `；有 ${result.warnings.length} 条告警：${result.warnings.join('；')}` : ''
            }`;
            setPublishResult(text);
            toastMessage(text);
        } catch (error) {
            setPublishResult(`发布失败：${friendlyMessage(error)}`);
            toastMessage(`发布失败：${friendlyMessage(error)}`, 'error');
        } finally {
            end('publish');
        }
    }

    async function backup() {
        if (busyOf('backup')) return;
        begin('backup');
        try {
            const result = await request<{ key: string; photoCount: number; albumCount: number; bytes?: number }>('/admin/backup', {
                method: 'POST'
            });
            const text = `备份完成：${result.key}（${result.albumCount} 个相册 / ${result.photoCount} 张照片${result.bytes ? ` / ${formatBytes(result.bytes)}` : ''}）`;
            setBackupResult(text);
            toastMessage(text);
            void loadHealth();
        } catch (error) {
            setBackupResult(`备份失败：${friendlyMessage(error)}`);
            toastMessage(`备份失败：${friendlyMessage(error)}`, 'error');
        } finally {
            end('backup');
        }
    }

    async function restore() {
        if (restoreConfirm() !== 'RESTORE_OVERWRITE') {
            toastMessage('恢复确认词必须是 RESTORE_OVERWRITE', 'error');
            return;
        }
        if (busyOf('restore')) return;
        begin('restore');
        try {
            const result = await request<{ restoredFrom: string; preRestoreBackup: string; albums: number; photos: number }>(
                '/admin/restore',
                { method: 'POST', body: { backupKey: restoreKey(), confirm: restoreConfirm() } }
            );
            setRestoreConfirm('');
            await loadLibrary();
            await loadHealth();
            toastMessage(`已恢复 ${result.albums} 个相册 / ${result.photos} 张照片；恢复前快照：${result.preRestoreBackup}`);
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('restore');
        }
    }

    /* ---------------- 全局键盘 / 拖拽 ---------------- */

    onMount(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const typing = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));
            if (event.key === 'Escape') {
                if (confirmState()) setConfirmState(null);
                else if (albumModalOpen()) setAlbumModal({ kind: 'closed' });
                else if (batchEditOpen()) closeBatchEdit();
                else if (uploadOpen()) setUploadOpen(false);
                else if (inspectorOpen()) closeInspector();
                return;
            }
            if (!inspectorOpen() || typing) return;
            if (event.key === 'ArrowLeft') {
                event.preventDefault();
                navigateInspector(-1);
            } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                navigateInspector(1);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        onCleanup(() => document.removeEventListener('keydown', onKeyDown));
    });

    onMount(() => {
        let depth = 0;
        const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types || []).includes('Files');
        const onEnter = (event: DragEvent) => {
            if (!hasFiles(event) || !authed()) return;
            event.preventDefault();
            depth += 1;
            setDragOver(true);
        };
        const onOver = (event: DragEvent) => {
            if (!hasFiles(event) || !authed()) return;
            event.preventDefault();
        };
        const onLeave = (event: DragEvent) => {
            if (!hasFiles(event)) return;
            depth = Math.max(0, depth - 1);
            if (depth === 0) setDragOver(false);
        };
        const onDrop = (event: DragEvent) => {
            if (!hasFiles(event) || !authed()) return;
            event.preventDefault();
            depth = 0;
            setDragOver(false);
            const files = event.dataTransfer?.files;
            if (files?.length) queueFiles(Array.from(files));
        };
        window.addEventListener('dragenter', onEnter);
        window.addEventListener('dragover', onOver);
        window.addEventListener('dragleave', onLeave);
        window.addEventListener('drop', onDrop);
        onCleanup(() => {
            window.removeEventListener('dragenter', onEnter);
            window.removeEventListener('dragover', onOver);
            window.removeEventListener('dragleave', onLeave);
            window.removeEventListener('drop', onDrop);
        });
    });

    onMount(() => {
        void checkAuth();
        void restoreUploadQueue();
    });

    const exifRows = createMemo<Array<[string, string]>>(() => {
        const photo = inspectorPhoto();
        if (!photo) return [];
        const exif = photo.exif || {};
        const textOf = (key: string) => {
            const value = exif[key];
            return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
        };
        const camera = [textOf('make'), textOf('model')].filter(Boolean).join(' ');
        const rows: Array<[string, string]> = [];
        if (camera) rows.push(['相机', camera]);
        if (textOf('lens')) rows.push(['镜头', textOf('lens')]);
        if (exif.fNumber) rows.push(['光圈', `f/${exif.fNumber}`]);
        if (textOf('exposureTime')) rows.push(['快门', textOf('exposureTime')]);
        if (exif.iso) rows.push(['ISO', String(exif.iso)]);
        if (textOf('focalLength')) rows.push(['焦距', textOf('focalLength')]);
        if (photo.width && photo.height) rows.push(['分辨率', `${photo.width} × ${photo.height}`]);
        if (photo.size) rows.push(['文件大小', formatBytes(photo.size)]);
        if (photo.dateTaken) rows.push(['拍摄时间', shortDate(photo.dateTaken)]);
        if (photo.createdAt) rows.push(['上传时间', shortDate(photo.createdAt)]);
        const gps = photo.gps;
        if (gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)) {
            rows.push(['GPS', `${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}${photo.exposeGps ? '（公开）' : '（不公开）'}`]);
        }
        rows.push(['照片 ID', photo.id]);
        return rows;
    });

    return (
        <div class="adm-app">
            <Show when={!authChecked()}>
                <div class="adm-center">
                    <span class="adm-spinner" aria-hidden="true" />
                    <p class="adm-muted">正在校验登录状态…</p>
                </div>
            </Show>

            <Show when={authChecked() && !authed()}>
                <div class="adm-login">
                    <form
                        class="adm-login-form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void login();
                        }}
                    >
                        <h1>相册管理</h1>
                        <label class="adm-field">
                            <span>管理口令</span>
                            <input
                                type="password"
                                value={passphrase()}
                                onInput={(event) => setPassphrase(event.currentTarget.value)}
                                autocomplete="current-password"
                                required
                            />
                        </label>
                        <button type="submit" class="adm-btn is-primary is-block" disabled={busyOf('login')}>
                            {busyOf('login') ? '验证中…' : '登录'}
                        </button>
                        <Show when={ENDPOINT_EDITABLE && endpointOpen()}>
                            <label class="adm-field">
                                <span>API 端点</span>
                                <input
                                    type="url"
                                    value={endpointDraft()}
                                    onInput={(event) => setEndpointDraft(event.currentTarget.value)}
                                    placeholder="http://127.0.0.1:8787/api/photos"
                                />
                            </label>
                            <button type="button" class="adm-btn is-block" onClick={applyEndpoint}>
                                保存并重新连接
                            </button>
                        </Show>
                        <Show when={ENDPOINT_EDITABLE}>
                            <div class="adm-login-foot">
                                <button type="button" class="adm-text-btn" onClick={() => setEndpointOpen(!endpointOpen())}>
                                    {endpointOpen() ? '收起端点设置' : apiBase()}
                                </button>
                            </div>
                        </Show>
                    </form>
                </div>
            </Show>

            <Show when={authed()}>
                <div class="adm-shell">
                    <Show when={sidebarOpen()}>
                        <button type="button" class="adm-sidebar-scrim" aria-label="关闭目录" onClick={() => setSidebarOpen(false)} />
                    </Show>

                    <aside classList={{ 'adm-sidebar': true, 'is-open': sidebarOpen() }}>
                        <div class="adm-sidebar-head">
                            <a class="adm-brand" href="/photos/" title="返回公开相册">
                                相册管理
                                <Icon name="external" size={14} />
                            </a>
                        </div>

                        <nav class="adm-nav" aria-label="图库视图">
                            <button
                                type="button"
                                classList={{ 'adm-nav-item': true, 'is-active': viewKind() === 'all' }}
                                onClick={showAll}
                            >
                                <span class="adm-nav-label">全部照片</span>
                                <span class="adm-nav-count">{photos().length}</span>
                            </button>
                            <button
                                type="button"
                                classList={{ 'adm-nav-item': true, 'is-active': viewKind() === 'unassigned' }}
                                onClick={showUnassigned}
                            >
                                <span class="adm-nav-label">未归类</span>
                                <span class="adm-nav-count">{unassignedCount()}</span>
                            </button>
                        </nav>

                        <div class="adm-side-section">
                            <span>相册</span>
                            <button type="button" class="adm-icon-btn is-small" onClick={startCreateAlbum} aria-label="新建相册" title="新建相册">
                                <Icon name="plus" size={15} />
                            </button>
                        </div>

                        <ul class="adm-album-list">
                            <For each={albums()}>
                                {(album) => (
                                    <li classList={{ 'adm-album': true, 'is-active': viewKind() === 'album' && selectedAlbumId() === album.id }}>
                                        <button type="button" class="adm-album-main" onClick={() => showAlbum(album)}>
                                            <Show when={album.visibility !== 'public'}>
                                                <Icon name="lock" size={13} />
                                            </Show>
                                            <span class="adm-album-title">{album.title}</span>
                                            <span class="adm-album-count">{albumPhotosCount(album.id)}</span>
                                        </button>
                                        <span class="adm-album-tools">
                                            <button type="button" class="adm-icon-btn is-small" onClick={() => startEditAlbum(album)} aria-label={`编辑相册 ${album.title}`} title="编辑相册">
                                                <Icon name="edit" size={14} />
                                            </button>
                                            <button
                                                type="button"
                                                class="adm-icon-btn is-small is-danger"
                                                onClick={() => requestAlbumDelete(album)}
                                                aria-label={`删除相册 ${album.title}`}
                                                title="删除相册"
                                            >
                                                <Icon name="trash" size={14} />
                                            </button>
                                        </span>
                                    </li>
                                )}
                            </For>
                            <Show when={albums().length === 0}>
                                <li class="adm-album-empty">还没有相册</li>
                            </Show>
                        </ul>

                        <div class="adm-sidebar-foot">
                            <button
                                type="button"
                                classList={{ 'adm-nav-item': true, 'is-active': viewKind() === 'maintenance' }}
                                onClick={showMaintenance}
                            >
                                <span class="adm-nav-label">发布与维护</span>
                            </button>
                            <button type="button" class="adm-nav-item" onClick={() => void logout()}>
                                <span class="adm-nav-label">退出登录</span>
                                <Icon name="logout" size={14} />
                            </button>
                        </div>
                    </aside>

                    <main class="adm-main">
                        <Show
                            when={viewKind() !== 'maintenance'}
                            fallback={
                                <header class="adm-toolbar">
                                    <button type="button" class="adm-icon-btn adm-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="打开目录">
                                        <Icon name="menu" />
                                    </button>
                                    <div class="adm-title">
                                        <h1>发布与维护</h1>
                                    </div>
                                    <div class="adm-tools">
                                        <button type="button" class="adm-btn is-sm" disabled={busyOf('health')} onClick={() => void loadHealth()}>
                                            <Icon name="refresh" size={14} />
                                            刷新状态
                                        </button>
                                    </div>
                                </header>
                            }
                        >
                            <header class="adm-toolbar">
                                <button type="button" class="adm-icon-btn adm-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="打开目录">
                                    <Icon name="menu" />
                                </button>
                                <div class="adm-title">
                                    <h1>{viewTitle()}</h1>
                                    <span class="adm-title-count">{scoped().length}</span>
                                    <Show when={activeFilterCount() > 0}>
                                        <span class="adm-title-hit">命中 {filtered().length}</span>
                                    </Show>
                                    <Show when={targetAlbumOfView()}>
                                        {(album) => (
                                            <>
                                                <Show when={album().visibility === 'public'}>
                                                    <a
                                                        class="adm-icon-btn"
                                                        href={`/photos/?album=${encodeURIComponent(album().slug)}`}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        title="打开公开页"
                                                        aria-label="打开公开页"
                                                    >
                                                        <Icon name="external" size={15} />
                                                    </a>
                                                </Show>
                                                <button
                                                    type="button"
                                                    class="adm-icon-btn"
                                                    onClick={() => startEditAlbum(album())}
                                                    title="相册设置"
                                                    aria-label="相册设置"
                                                >
                                                    <Icon name="settings" size={15} />
                                                </button>
                                            </>
                                        )}
                                    </Show>
                                </div>

                                <div class="adm-tools">
                                    <label class="adm-search">
                                        <Icon name="search" size={15} />
                                        <input
                                            type="search"
                                            value={search()}
                                            placeholder="搜索标题 / 描述 / 城市 / 相机 / 标签 / 文件名"
                                            aria-label="搜索照片"
                                            onInput={(event) => setSearch(event.currentTarget.value)}
                                        />
                                    </label>
                                    <select
                                        class="adm-select"
                                        aria-label="可见性筛选"
                                        value={visibility()}
                                        onChange={(event) => setVisibility(event.currentTarget.value as 'all' | 'public' | 'private')}
                                    >
                                        <option value="all">全部可见性</option>
                                        <option value="public">公开</option>
                                        <option value="private">私密</option>
                                    </select>
                                    <button
                                        type="button"
                                        classList={{
                                            'adm-btn': true,
                                            'is-sm': true,
                                            'adm-filter-toggle': true,
                                            'is-active': filtersOpen() || activeFilterCount() > 0
                                        }}
                                        aria-expanded={filtersOpen()}
                                        aria-controls="adm-filter-panel"
                                        onClick={() => setFiltersOpen(!filtersOpen())}
                                    >
                                        <Icon name="filter" size={14} />
                                        筛选
                                        <Show when={activeFilterCount() > 0}>
                                            <span class="adm-filter-badge">{activeFilterCount()}</span>
                                        </Show>
                                    </button>
                                    <Show when={activeFilterCount() > 0}>
                                        <button type="button" class="adm-text-btn adm-filter-reset" onClick={resetFilters}>
                                            重置全部
                                        </button>
                                    </Show>
                                    <select
                                        class="adm-select"
                                        aria-label="排序方式"
                                        value={sortKey()}
                                        onChange={(event) => {
                                            setSortKey(event.currentTarget.value as SortKey);
                                            resetPaging();
                                        }}
                                    >
                                        <option value="createdAt">上传时间</option>
                                        <option value="dateTaken">拍摄时间</option>
                                        <option value="sortOrder">排序权重</option>
                                    </select>
                                    <button
                                        type="button"
                                        class="adm-icon-btn"
                                        title={sortDir() === 'desc' ? '当前降序' : '当前升序'}
                                        aria-label={sortDir() === 'desc' ? '切换为升序' : '切换为降序'}
                                        onClick={() => {
                                            setSortDir(sortDir() === 'desc' ? 'asc' : 'desc');
                                            resetPaging();
                                        }}
                                    >
                                        <Icon name={sortDir() === 'desc' ? 'sort-desc' : 'sort-asc'} size={15} />
                                    </button>
                                    <div class="adm-seg" role="group" aria-label="视图方式">
                                        <button
                                            type="button"
                                            classList={{ 'is-active': layout() === 'grid' }}
                                            aria-pressed={layout() === 'grid'}
                                            title="网格视图"
                                            onClick={() => setLayout('grid')}
                                        >
                                            <Icon name="grid" size={15} />
                                        </button>
                                        <button
                                            type="button"
                                            classList={{ 'is-active': layout() === 'list' }}
                                            aria-pressed={layout() === 'list'}
                                            title="列表视图"
                                            onClick={() => setLayout('list')}
                                        >
                                            <Icon name="list" size={15} />
                                        </button>
                                    </div>
                                    <button
                                        type="button"
                                        class="adm-btn is-primary is-sm"
                                        onClick={() => fileInput?.click()}
                                    >
                                        <Icon name="upload" size={15} />
                                        上传照片
                                    </button>
                                    <button
                                        type="button"
                                        class="adm-btn is-sm adm-publish-btn"
                                        disabled={busyOf('publish')}
                                        onClick={() => void publish(false)}
                                        title="排队发布（合并构建）"
                                        aria-label="排队发布"
                                    >
                                        <Icon name="send" size={15} />
                                        <span class="adm-btn-label">发布</span>
                                    </button>
                                </div>
                            </header>

                            <Show when={filtersOpen()}>
                                <section class="adm-filter-panel" id="adm-filter-panel" aria-label="筛选条件">
                                    <div class="adm-filter-head">
                                        <span class="adm-filter-summary">
                                            筛选命中 <strong>{filtered().length}</strong> / {scoped().length} 张
                                        </span>
                                        <div class="adm-filter-head-actions">
                                            <button
                                                type="button"
                                                class="adm-text-btn"
                                                disabled={activeFilterCount() === 0}
                                                onClick={resetFilters}
                                            >
                                                重置全部
                                            </button>
                                            <button type="button" class="adm-text-btn" onClick={() => setFiltersOpen(false)}>
                                                收起
                                            </button>
                                        </div>
                                    </div>
                                    <div class="adm-filter-grid">
                                        <label class="adm-field">
                                            <span>相册</span>
                                            <select
                                                value={filters().albumId}
                                                onChange={(event) => updateFilters({ albumId: event.currentTarget.value })}
                                            >
                                                <option value="">全部相册</option>
                                                <option value={UNASSIGNED_ALBUM}>未归类</option>
                                                <For each={albums()}>{(album) => <option value={album.id}>{album.title}</option>}</For>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>年份</span>
                                            <select
                                                value={filters().year}
                                                onChange={(event) => updateFilters({ year: event.currentTarget.value })}
                                            >
                                                <option value="">全部年份</option>
                                                <For each={facets().years}>{(year) => <option value={year}>{year}</option>}</For>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>相机</span>
                                            <select
                                                value={filters().camera}
                                                onChange={(event) => updateFilters({ camera: event.currentTarget.value })}
                                            >
                                                <option value="">全部相机</option>
                                                <For each={facets().cameras}>{(camera) => <option value={camera}>{camera}</option>}</For>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>镜头</span>
                                            <select
                                                value={filters().lens}
                                                onChange={(event) => updateFilters({ lens: event.currentTarget.value })}
                                            >
                                                <option value="">全部镜头</option>
                                                <For each={facets().lenses}>{(lens) => <option value={lens}>{lens}</option>}</For>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>焦段</span>
                                            <select
                                                value={filters().focal}
                                                onChange={(event) => updateFilters({ focal: event.currentTarget.value })}
                                            >
                                                <option value="">全部焦段</option>
                                                <For each={facets().focals}>{(focal) => <option value={focal}>{focal}</option>}</For>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>
                                                评分
                                                {ratingsState() === 'loading'
                                                    ? '（读取中…）'
                                                    : ratingsState() === 'ready' && facets().ratedCount === 0
                                                      ? '（暂无评分）'
                                                      : ''}
                                            </span>
                                            <select
                                                value={filters().rating}
                                                disabled={ratingsState() === 'error'}
                                                onChange={(event) => updateFilters({ rating: event.currentTarget.value })}
                                            >
                                                <option value="">{ratingsState() === 'error' ? '评分数据暂不可用' : '全部评分'}</option>
                                                <For each={['5', '4', '3', '2', '1']}>
                                                    {(star) => <option value={star}>{star} 星</option>}
                                                </For>
                                                <option value="0">未评分</option>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>AI 打标状态</span>
                                            <select
                                                value={filters().tagStatus}
                                                onChange={(event) =>
                                                    updateFilters({ tagStatus: event.currentTarget.value as AdminFilters['tagStatus'] })
                                                }
                                            >
                                                <option value="">全部状态</option>
                                                <option value="done">已完成</option>
                                                <option value="pending">待打标</option>
                                                <option value="processing">处理中</option>
                                                <option value="failed">失败</option>
                                            </select>
                                        </label>
                                        <label class="adm-field">
                                            <span>标签来源</span>
                                            <select
                                                value={filters().tagSource}
                                                onChange={(event) =>
                                                    updateFilters({ tagSource: event.currentTarget.value as AdminFilters['tagSource'] })
                                                }
                                            >
                                                <option value="">全部来源</option>
                                                <option value="ai">AI</option>
                                                <option value="manual">手工</option>
                                                <option value="xmp">XMP</option>
                                                <option value="none">无来源</option>
                                            </select>
                                        </label>
                                    </div>
                                    <div class="adm-filter-tags">
                                        <div class="adm-filter-tags-head">
                                            <span class="adm-filter-label">标签</span>
                                            <div class="adm-seg" role="group" aria-label="标签匹配方式">
                                                <button
                                                    type="button"
                                                    classList={{ 'is-active': filters().tagMode === 'or' }}
                                                    aria-pressed={filters().tagMode === 'or'}
                                                    onClick={() => updateFilters({ tagMode: 'or' })}
                                                >
                                                    任一（OR）
                                                </button>
                                                <button
                                                    type="button"
                                                    classList={{ 'is-active': filters().tagMode === 'and' }}
                                                    aria-pressed={filters().tagMode === 'and'}
                                                    onClick={() => updateFilters({ tagMode: 'and' })}
                                                >
                                                    全部（AND）
                                                </button>
                                            </div>
                                            <button
                                                type="button"
                                                classList={{ 'adm-chip': true, 'is-active': filters().untagged }}
                                                aria-pressed={filters().untagged}
                                                onClick={() => updateFilters({ untagged: !filters().untagged })}
                                            >
                                                无标签
                                            </button>
                                        </div>
                                        <div class="adm-filter-chips">
                                            <Show when={facets().tags.length === 0}>
                                                <span class="adm-muted">当前视图暂无标签</span>
                                            </Show>
                                            <For each={facets().tags}>
                                                {(item) => (
                                                    <button
                                                        type="button"
                                                        classList={{ 'adm-chip': true, 'is-active': hasSelectedTag(item.tag) }}
                                                        aria-pressed={hasSelectedTag(item.tag)}
                                                        onClick={() => toggleFilterTag(item.tag)}
                                                    >
                                                        {item.tag}
                                                        <span class="adm-chip-count">{item.count}</span>
                                                    </button>
                                                )}
                                            </For>
                                        </div>
                                    </div>
                                </section>
                            </Show>

                            <div class="adm-content">
                                <Show when={loadError()}>
                                    <div class="adm-error-bar">
                                        <Icon name="alert" size={15} />
                                        <span>{loadError()}</span>
                                        <button type="button" class="adm-text-btn" onClick={() => void loadLibrary()}>
                                            重试
                                        </button>
                                    </div>
                                </Show>

                                <Show when={loading() && photos().length === 0}>
                                    <div class="adm-center">
                                        <span class="adm-spinner" aria-hidden="true" />
                                        <p class="adm-muted">正在读取图库…</p>
                                    </div>
                                </Show>

                                <Show when={!loading() || photos().length > 0}>
                                    <Show when={filtered().length === 0}>
                                        <div class="adm-empty">
                                            <Icon name="image" size={22} />
                                            <p>{activeFilterCount() > 0 ? '没有符合筛选条件的照片' : '这里还没有照片'}</p>
                                            <span class="adm-muted">把图片拖到窗口里，或点右上角「上传照片」</span>
                                        </div>
                                    </Show>

                                    <Show when={filtered().length > 0 && layout() === 'grid'}>
                                        <div class="adm-grid">
                                            <For each={visible()}>
                                                {(photo) => (
                                                    <div classList={{ 'adm-card': true, 'is-selected': selectedSet().has(photo.id) }}>
                                                        <button type="button" class="adm-thumb" onClick={() => openInspector(photo)} aria-label={`查看 ${photo.title || '未命名'}`}>
                                                            <Show when={photo.thumbUrl} fallback={<span class="adm-thumb-empty" />}>
                                                                <img src={photo.thumbUrl || ''} alt="" loading="lazy" />
                                                            </Show>
                                                            <Show when={currentAlbum()?.coverPhotoId === photo.id && viewKind() === 'album'}>
                                                                <span class="adm-cover-tag">封面</span>
                                                            </Show>
                                                        </button>
                                                        <label class="adm-check" title="选择">
                                                            <input
                                                                type="checkbox"
                                                                checked={selectedSet().has(photo.id)}
                                                                onClick={(event) => toggleSelect(photo.id, event.shiftKey)}
                                                            />
                                                        </label>
                                                        <div class="adm-card-meta">
                                                            <span class="adm-card-title">{photo.title || '未命名'}</span>
                                                            <span class="adm-card-sub">
                                                                {[photo.city, shortDate(photo.dateTaken)].filter(Boolean).join(' · ') || '无日期'}
                                                            </span>
                                                            <Show when={tagsOfPhoto(photo).length > 0 || tagBadge(photo)}>
                                                                <span class="adm-card-tags">
                                                                    <For each={tagsOfPhoto(photo).slice(0, 3)}>
                                                                        {(tag) => <span class="adm-tag is-label">{tag}</span>}
                                                                    </For>
                                                                    <Show when={tagsOfPhoto(photo).length > 3}>
                                                                        <span class="adm-tag">+{tagsOfPhoto(photo).length - 3}</span>
                                                                    </Show>
                                                                    <Show when={tagBadge(photo)}>
                                                                        <span
                                                                            classList={{
                                                                                'adm-tag': true,
                                                                                'is-tag-state': true,
                                                                                'is-failed': photo.tagStatus === 'failed',
                                                                                'is-pending': photo.tagStatus === 'pending' || photo.tagStatus === 'processing',
                                                                                'is-source': Boolean(photo.tagSource) && photo.tagStatus !== 'failed' && photo.tagStatus !== 'pending'
                                                                            }}
                                                                        >
                                                                            {tagBadge(photo)}
                                                                        </span>
                                                                    </Show>
                                                                </span>
                                                            </Show>
                                                        </div>
                                                    </div>
                                                )}
                                            </For>
                                        </div>
                                    </Show>

                                    <Show when={filtered().length > 0 && layout() === 'list'}>
                                        <div class="adm-table">
                                            <div class="adm-table-head">
                                                <span class="adm-col-check" />
                                                <span>照片</span>
                                                <span class="adm-col-albums">所属相册</span>
                                                <span class="adm-col-date">拍摄时间</span>
                                                <span class="adm-col-size">尺寸 / 相机</span>
                                                <span class="adm-col-vis">可见性</span>
                                                <span class="adm-col-actions">操作</span>
                                            </div>
                                            <For each={visible()}>
                                                {(photo) => (
                                                    <div classList={{ 'adm-row': true, 'is-selected': selectedSet().has(photo.id) }}>
                                                        <label class="adm-col-check">
                                                            <input
                                                                type="checkbox"
                                                                checked={selectedSet().has(photo.id)}
                                                                onClick={(event) => toggleSelect(photo.id, event.shiftKey)}
                                                                aria-label={`选择 ${photo.title || '未命名'}`}
                                                            />
                                                        </label>
                                                        <button type="button" class="adm-row-main" onClick={() => openInspector(photo)}>
                                                            <span class="adm-row-thumb">
                                                                <Show when={photo.thumbUrl} fallback={<span class="adm-thumb-empty" />}>
                                                                    <img src={photo.thumbUrl || ''} alt="" loading="lazy" />
                                                                </Show>
                                                            </span>
                                                            <span class="adm-row-text">
                                                                <strong>{photo.title || '未命名'}</strong>
                                                                <span>{photo.city || photo.caption || '—'}</span>
                                                                <Show when={tagsOfPhoto(photo).length > 0 || tagBadge(photo)}>
                                                                    <span class="adm-row-tags">
                                                                        <For each={tagsOfPhoto(photo).slice(0, 3)}>
                                                                            {(tag) => <span class="adm-tag is-label">{tag}</span>}
                                                                        </For>
                                                                        <Show when={tagBadge(photo)}>
                                                                            <span class="adm-tag is-tag-state">{tagBadge(photo)}</span>
                                                                        </Show>
                                                                    </span>
                                                                </Show>
                                                            </span>
                                                        </button>
                                                        <span class="adm-cell adm-col-albums">{albumNamesOf(photo)}</span>
                                                        <span class="adm-cell adm-col-date">{shortDate(photo.dateTaken) || '—'}</span>
                                                        <span class="adm-cell adm-col-size">
                                                            {photo.width && photo.height ? `${photo.width}×${photo.height}` : '—'}
                                                            <span class="adm-muted">
                                                                {typeof photo.exif?.model === 'string' ? ` · ${photo.exif.model}` : ''}
                                                            </span>
                                                        </span>
                                                        <span class="adm-cell adm-col-vis">
                                                            <span classList={{ 'adm-tag': true, 'is-public': photo.visibility === 'public' }}>
                                                                {photo.visibility === 'public' ? '公开' : '私密'}
                                                            </span>
                                                        </span>
                                                        <span class="adm-cell adm-col-actions">
                                                            <button type="button" class="adm-text-btn" onClick={() => openInspector(photo)}>
                                                                编辑
                                                            </button>
                                                            <button
                                                                type="button"
                                                                class="adm-text-btn is-danger"
                                                                onClick={() => requestBatchDelete([photo.id], `「${photo.title || '未命名'}」`)}
                                                            >
                                                                删除
                                                            </button>
                                                        </span>
                                                    </div>
                                                )}
                                            </For>
                                        </div>
                                    </Show>

                                    <Show when={filtered().length > 0}>
                                        <div class="adm-loadmore">
                                            <span class="adm-muted">
                                                已显示 {visible().length} / {filtered().length} 张
                                                {filtered().length !== scoped().length ? `（本视图共 ${scoped().length} 张）` : ''}
                                            </span>
                                            <Show when={visible().length < filtered().length}>
                                                <button type="button" class="adm-btn is-sm" onClick={() => setPageSize((size) => size + PAGE_SIZE)}>
                                                    加载更多
                                                </button>
                                            </Show>
                                        </div>
                                    </Show>
                                </Show>
                            </div>
                        </Show>

                        <Show when={viewKind() === 'maintenance'}>
                            <div class="adm-content adm-maint">
                                <section class="adm-block">
                                    <h2>系统状态</h2>
                                    <Show when={healthError()}>
                                        <p class="adm-inline-error">{healthError()}</p>
                                    </Show>
                                    <Show when={health()}>
                                        {(info) => (
                                            <dl class="adm-kv">
                                                <div>
                                                    <dt>服务</dt>
                                                    <dd>{info().redis === 'ok' ? '正常' : '异常'}</dd>
                                                </div>
                                                <div>
                                                    <dt>R2 公开桶</dt>
                                                    <dd>{info().r2Public === 'configured' ? '已配置' : '未配置'}</dd>
                                                </div>
                                                <div>
                                                    <dt>R2 私有桶</dt>
                                                    <dd>{info().r2Private === 'configured' ? '已配置' : '未配置'}</dd>
                                                </div>
                                                <div>
                                                    <dt>管理鉴权</dt>
                                                    <dd>{info().adminAuth === 'configured' ? '已配置' : '未配置'}</dd>
                                                </div>
                                                <div>
                                                    <dt>同步通道</dt>
                                                    <dd>{info().syncHub === 'configured' ? '已配置' : '未配置'}</dd>
                                                </div>
                                                <div>
                                                    <dt>数据版本</dt>
                                                    <dd class="adm-mono">{info().rev ?? 0}</dd>
                                                </div>
                                                <div>
                                                    <dt>最近备份</dt>
                                                    <dd>{info().lastBackupAt ? new Date(info().lastBackupAt as string).toLocaleString() : '无记录'}</dd>
                                                </div>
                                                <div>
                                                    <dt>检查时间</dt>
                                                    <dd>{info().at ? new Date(info().at as string).toLocaleString() : '—'}</dd>
                                                </div>
                                            </dl>
                                        )}
                                    </Show>
                                    <dl class="adm-kv">
                                        <div>
                                            <dt>照片总数</dt>
                                            <dd class="adm-mono">{photos().length}</dd>
                                        </div>
                                        <div>
                                            <dt>公开</dt>
                                            <dd class="adm-mono">{photos().filter((photo) => photo.visibility === 'public').length}</dd>
                                        </div>
                                        <div>
                                            <dt>私密</dt>
                                            <dd class="adm-mono">{photos().filter((photo) => photo.visibility === 'private').length}</dd>
                                        </div>
                                        <div>
                                            <dt>未归类</dt>
                                            <dd class="adm-mono">{unassignedCount()}</dd>
                                        </div>
                                        <div>
                                            <dt>相册数</dt>
                                            <dd class="adm-mono">{albums().length}</dd>
                                        </div>
                                    </dl>
                                </section>

                                <AiSettings request={request} toast={(text, kind) => toastMessage(text, kind)} />

                                <section class="adm-block">
                                    <h2>站点发布</h2>
                                    <p class="adm-muted">排队发布会合并构建；立即发布直接触发线上构建。</p>
                                    <div class="adm-inline-actions">
                                        <button type="button" class="adm-btn" disabled={busyOf('publish')} onClick={() => void publish(false)}>
                                            排队发布
                                        </button>
                                        <button type="button" class="adm-btn is-primary" disabled={busyOf('publish')} onClick={() => void publish(true)}>
                                            立即发布
                                        </button>
                                    </div>
                                    <Show when={publishResult()}>
                                        <p class="adm-result">{publishResult()}</p>
                                    </Show>
                                </section>

                                <section class="adm-block">
                                    <h2>数据备份</h2>
                                    <p class="adm-muted">把相册与照片元数据快照写入私有桶。</p>
                                    <div class="adm-inline-actions">
                                        <button type="button" class="adm-btn" disabled={busyOf('backup')} onClick={() => void backup()}>
                                            立即备份
                                        </button>
                                        <Show when={health()?.lastBackupAt}>
                                            <span class="adm-muted">最近备份：{new Date(health()?.lastBackupAt as string).toLocaleString()}</span>
                                        </Show>
                                    </div>
                                    <Show when={backupResult()}>
                                        <p class="adm-result">{backupResult()}</p>
                                    </Show>

                                    <details class="adm-danger-zone">
                                        <summary>
                                            <Icon name="alert" size={14} />
                                            从备份恢复（覆盖现有数据）
                                        </summary>
                                        <p class="adm-muted">
                                            恢复前会自动备份当前状态。输入确认词 <code>RESTORE_OVERWRITE</code> 后执行。
                                        </p>
                                        <div class="adm-form-row">
                                            <label class="adm-field">
                                                <span>快照 Key</span>
                                                <input value={restoreKey()} onInput={(event) => setRestoreKey(event.currentTarget.value)} />
                                            </label>
                                            <label class="adm-field">
                                                <span>确认词</span>
                                                <input
                                                    value={restoreConfirm()}
                                                    onInput={(event) => setRestoreConfirm(event.currentTarget.value)}
                                                    placeholder="RESTORE_OVERWRITE"
                                                />
                                            </label>
                                        </div>
                                        <div class="adm-inline-actions">
                                            <button type="button" class="adm-btn is-danger" disabled={busyOf('restore')} onClick={() => void restore()}>
                                                执行恢复
                                            </button>
                                        </div>
                                    </details>
                                </section>

                                <Show when={ENDPOINT_EDITABLE}>
                                <section class="adm-block">
                                    <h2>连接</h2>
                                    <label class="adm-field">
                                        <span>API 端点</span>
                                        <input
                                            type="url"
                                            value={endpointDraft()}
                                            onInput={(event) => setEndpointDraft(event.currentTarget.value)}
                                            placeholder="http://127.0.0.1:8787/api/photos"
                                        />
                                    </label>
                                    <p class="adm-muted">本地联调：http://127.0.0.1:8787/api/photos</p>
                                    <div class="adm-inline-actions">
                                        <button type="button" class="adm-btn" onClick={applyEndpoint}>
                                            保存并重新连接
                                        </button>
                                        <span class="adm-mono adm-muted">{apiBase()}</span>
                                    </div>
                                </section>
                                </Show>
                            </div>
                        </Show>
                    </main>
                </div>
            </Show>

            <Show when={authed() && selectedCount() > 0 && viewKind() !== 'maintenance'}>
                <div class="adm-bulk" role="toolbar" aria-label="批量操作">
                    <span class="adm-bulk-count">已选 {selectedCount()} 张</span>
                    <button type="button" class="adm-text-btn" onClick={selectCurrentPage}>
                        全选当前页
                    </button>
                    <button type="button" class="adm-text-btn" onClick={selectAllFiltered}>
                        全选筛选结果（{filtered().length} 张）
                    </button>
                    <button type="button" class="adm-text-btn" onClick={clearSelection}>
                        取消
                    </button>
                    <span class="adm-bulk-sep" aria-hidden="true" />
                    <select
                        class="adm-select is-small"
                        aria-label="移入相册"
                        disabled={Boolean(batch())}
                        value=""
                        onChange={(event) => {
                            const value = event.currentTarget.value;
                            event.currentTarget.value = '';
                            if (value) void moveSelected(value);
                        }}
                    >
                        <option value="">移入相册…</option>
                        <For each={albums()}>{(album) => <option value={album.id}>{album.title}</option>}</For>
                    </select>
                    <button type="button" class="adm-btn is-sm" disabled={Boolean(batch())} onClick={() => void removeSelected()}>
                        移出相册
                    </button>
                    <button type="button" class="adm-btn is-sm" disabled={Boolean(batch())} onClick={openBatchEdit}>
                        批量编辑
                    </button>
                    <button type="button" class="adm-btn is-sm" disabled={Boolean(batch())} onClick={() => void retagSelected()}>
                        AI 重新识别
                    </button>
                    <button
                        type="button"
                        class="adm-btn is-sm is-danger"
                        disabled={Boolean(batch())}
                        onClick={() => requestBatchDelete([...selected()], `选中的 ${selectedCount()} 张照片`)}
                    >
                        批量删除
                    </button>
                    <Show when={batch()}>
                        {(state) => (
                            <span class="adm-bulk-progress">
                                {state().label} {state().done}/{state().total}
                            </span>
                        )}
                    </Show>
                    <Show when={selectedCount() > 0 && batch() === null}>
                        <span class="adm-bulk-hint" aria-hidden="true" />
                    </Show>
                </div>
            </Show>

            <Show when={dragOver()}>
                <div class="adm-draglay" aria-hidden="true">
                    <div class="adm-draglay-inner">
                        <Icon name="upload" size={26} />
                        <strong>松开以上传照片</strong>
                        <span>将归入当前选择的目标相册</span>
                    </div>
                </div>
            </Show>

            <Show when={uploadOpen() && authed()}>
                <section class="adm-uploader" role="dialog" aria-label="上传照片">
                    <header class="adm-uploader-head">
                        <h2>上传</h2>
                        <button type="button" class="adm-icon-btn" onClick={() => setUploadOpen(false)} aria-label="关闭上传面板">
                            <Icon name="close" size={16} />
                        </button>
                    </header>
                    <div class="adm-uploader-body">
                        <label class="adm-field">
                            <span>目标相册</span>
                            <select
                                ref={uploadAlbumSelect}
                                value={uploadAlbumId()}
                                onChange={(event) => setUploadAlbumId(event.currentTarget.value)}
                                disabled={uploadRunning()}
                            >
                                <option value="">不归入相册</option>
                                <For each={albums()}>
                                    {(album) => (
                                        <option value={album.id}>
                                            {album.title}（{visibilityLabel(album.visibility)}）
                                        </option>
                                    )}
                                </For>
                            </select>
                        </label>
                        <Show when={!uploadAlbumId()}>
                            <div class="adm-seg adm-seg-wide" role="group" aria-label="上传可见性">
                                <button
                                    type="button"
                                    classList={{ 'is-active': uploadVisibility() === 'public' }}
                                    aria-pressed={uploadVisibility() === 'public'}
                                    disabled={uploadRunning()}
                                    onClick={() => setUploadVisibility('public')}
                                >
                                    公开
                                </button>
                                <button
                                    type="button"
                                    classList={{ 'is-active': uploadVisibility() === 'private' }}
                                    aria-pressed={uploadVisibility() === 'private'}
                                    disabled={uploadRunning()}
                                    onClick={() => setUploadVisibility('private')}
                                >
                                    私密
                                </button>
                            </div>
                        </Show>

                        <Show when={uploads().length === 0}>
                            <button type="button" class="adm-dropzone" onClick={() => fileInput?.click()}>
                                <Icon name="plus" size={18} />
                                <span>选择图片</span>
                                <span class="adm-muted">或拖到窗口任意位置</span>
                            </button>
                        </Show>

                        <Show when={restoredUploadCount() > 0}>
                            <p class="adm-muted">已恢复 {restoredUploadCount()} 张待处理图片，点「开始上传」或单张重试即可。</p>
                        </Show>

                        <Show when={uploads().length > 0}>
                            <div class="adm-up-list-head">
                                <span class="adm-muted">
                                    待传 {uploads().filter((item) => item.status === '排队').length} 张
                                    <Show when={failedUploadsOf(uploads()).length > 0}>
                                        {' · '}失败 {failedUploadsOf(uploads()).length} 张
                                    </Show>
                                </span>
                                <span>
                                    <Show when={failedUploadsOf(uploads()).length > 0}>
                                        <button type="button" class="adm-text-btn" disabled={uploadRunning()} onClick={() => retryAllFailedUploads()}>
                                            重试全部失败（{failedUploadsOf(uploads()).length}）
                                        </button>
                                    </Show>
                                    <button type="button" class="adm-text-btn" disabled={uploadRunning()} onClick={() => fileInput?.click()}>
                                        添加图片
                                    </button>
                                </span>
                            </div>
                            <ul class="adm-up-list">
                                <For each={uploads()}>
                                    {(item) => (
                                        <li classList={{ 'adm-up-item': true, 'is-failed': item.status === '失败' }}>
                                            <div class="adm-up-row">
                                                <span class="adm-up-name" title={item.video ? `${item.name} + ${item.videoName || '视频'}` : item.name}>
                                                    {item.video ? `${item.name} + ${item.videoName || '视频'}` : item.name}
                                                </span>
                                                <span class="adm-up-status">{item.status}</span>
                                            </div>
                                            <div class="adm-progress">
                                                <span style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} />
                                            </div>
                                            <Show when={item.status === '失败'}>
                                                <div class="adm-up-error">
                                                    第 {Math.max(1, item.attempts)} 次失败 · 停在：{item.failedStage || '未知阶段'}
                                                    {item.error ? ` · ${item.error}` : ''}
                                                </div>
                                            </Show>
                                            <Show when={item.status === '失败' && !uploadRunning()}>
                                                <div class="adm-up-actions">
                                                    <button type="button" class="adm-text-btn" onClick={() => retryUpload(item)}>
                                                        重试
                                                    </button>
                                                    <button type="button" class="adm-text-btn" onClick={() => removeUpload(item)}>
                                                        移除
                                                    </button>
                                                </div>
                                            </Show>
                                        </li>
                                    )}
                                </For>
                            </ul>
                        </Show>
                    </div>
                    <footer class="adm-uploader-foot">
                        <span>
                            <button
                                type="button"
                                class="adm-text-btn"
                                disabled={uploadRunning() || !uploads().some((item) => item.status === '完成')}
                                onClick={clearCompletedUploads}
                            >
                                清除已完成
                            </button>
                            <button
                                type="button"
                                class="adm-text-btn"
                                disabled={uploadRunning() || failedUploadsOf(uploads()).length === 0}
                                onClick={clearFailedUploads}
                            >
                                清除失败
                            </button>
                        </span>
                        <button
                            type="button"
                            class="adm-btn is-primary"
                            disabled={uploadRunning() || !uploads().some((item) => item.status === '排队')}
                            onClick={() => void startUploads()}
                        >
                            {uploadRunning() ? '上传中…' : '开始上传'}
                        </button>
                    </footer>
                </section>
            </Show>

            <Show when={inspectorOpen()}>
                <button type="button" class="adm-inspector-scrim" aria-label="关闭检视器" onClick={closeInspector} />
                <Show when={inspectorPhoto()}>
                    {(photo) => (
                        <aside class="adm-inspector" role="dialog" aria-label="照片检视器">
                            <header class="adm-inspector-head">
                                <span class="adm-inspector-pos">
                                    {inspectorIndex() >= 0 ? `${inspectorIndex() + 1} / ${sorted().length}` : '不在当前列表'}
                                </span>
                                <button type="button" class="adm-icon-btn" onClick={() => navigateInspector(-1)} aria-label="上一张" title="上一张（←）">
                                    <Icon name="chev-left" size={16} />
                                </button>
                                <button type="button" class="adm-icon-btn" onClick={() => navigateInspector(1)} aria-label="下一张" title="下一张（→）">
                                    <Icon name="chev-right" size={16} />
                                </button>
                                <button type="button" class="adm-icon-btn" onClick={closeInspector} aria-label="关闭检视器" title="关闭（Esc）">
                                    <Icon name="close" size={16} />
                                </button>
                            </header>

                            <div class="adm-inspector-scroll">
                                <div class="adm-preview">
                                    <Show when={photo().originalUrl || photo().thumbUrl} fallback={<span class="adm-preview-empty" />}>
                                        <img
                                            src={photo().originalUrl || photo().thumbUrl || ''}
                                            alt={photo().title || '照片预览'}
                                            onError={(event) => {
                                                const image = event.currentTarget;
                                                if (image.dataset.fallback || !photo().thumbUrl) return;
                                                image.dataset.fallback = '1';
                                                image.src = photo().thumbUrl || '';
                                            }}
                                        />
                                    </Show>
                                </div>

                                <form
                                    class="adm-form"
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        void savePhoto();
                                    }}
                                >
                                    <label class="adm-field">
                                        <span>标题</span>
                                        <input
                                            value={photoForm().title}
                                            onInput={(event) => setPhotoForm({ ...photoForm(), title: event.currentTarget.value })}
                                        />
                                    </label>
                                    <label class="adm-field">
                                        <span>描述</span>
                                        <textarea
                                            rows={2}
                                            value={photoForm().caption}
                                            onInput={(event) => setPhotoForm({ ...photoForm(), caption: event.currentTarget.value })}
                                        />
                                    </label>
                                    <div class="adm-form-row">
                                        <label class="adm-field">
                                            <span>拍摄时间</span>
                                            <input
                                                type="datetime-local"
                                                value={photoForm().dateTaken}
                                                onInput={(event) => setPhotoForm({ ...photoForm(), dateTaken: event.currentTarget.value })}
                                            />
                                        </label>
                                        <label class="adm-field">
                                            <span>城市</span>
                                            <input
                                                value={photoForm().city}
                                                onInput={(event) => setPhotoForm({ ...photoForm(), city: event.currentTarget.value })}
                                            />
                                        </label>
                                    </div>
                                    <label class="adm-field">
                                        <span>所属相册</span>
                                        <select
                                            ref={photoAlbumSelect}
                                            value={photoForm().albumId}
                                            onChange={(event) => setPhotoForm({ ...photoForm(), albumId: event.currentTarget.value })}
                                        >
                                            <option value="">不归入相册</option>
                                            <For each={albums()}>
                                                {(album) => (
                                                    <option value={album.id}>
                                                        {album.title}（{visibilityLabel(album.visibility)}）
                                                    </option>
                                                )}
                                            </For>
                                        </select>
                                    </label>
                                    <div class="adm-form-row">
                                        <label class="adm-field">
                                            <span>排序权重</span>
                                            <input
                                                type="number"
                                                value={photoForm().sortOrder}
                                                placeholder="0"
                                                onInput={(event) => setPhotoForm({ ...photoForm(), sortOrder: event.currentTarget.value })}
                                            />
                                        </label>
                                        <label class="adm-switch">
                                            <input
                                                type="checkbox"
                                                checked={photoForm().exposeGps}
                                                onChange={(event) => setPhotoForm({ ...photoForm(), exposeGps: event.currentTarget.checked })}
                                            />
                                            <span>公开清单保留脱敏 GPS</span>
                                        </label>
                                    </div>

                                    <div class="adm-field adm-tag-editor">
                                        <span>
                                            标签 <em class="adm-muted">{tagBadge(photo()) || '未打标'}</em>
                                        </span>
                                        <div class="adm-tag-list">
                                            <For each={photoForm().tags}>
                                                {(tag, index) => (
                                                    <span class="adm-tag is-label">
                                                        {tag}
                                                        <button
                                                            type="button"
                                                            class="adm-tag-remove"
                                                            aria-label={`移除标签 ${tag}`}
                                                            onClick={() =>
                                                                setPhotoForm({
                                                                    ...photoForm(),
                                                                    tags: photoForm().tags.filter((_, i) => i !== index())
                                                                })
                                                            }
                                                        >
                                                            ×
                                                        </button>
                                                    </span>
                                                )}
                                            </For>
                                            <Show when={photoForm().tags.length === 0}>
                                                <span class="adm-muted">暂无标签</span>
                                            </Show>
                                        </div>
                                        <div class="adm-tag-add">
                                            <input
                                                value={tagDraft()}
                                                maxlength={32}
                                                placeholder="输入标签后回车"
                                                onInput={(event) => setTagDraft(event.currentTarget.value)}
                                                onKeyDown={(event) => {
                                                    if (event.key !== 'Enter' || event.isComposing) return;
                                                    event.preventDefault();
                                                    addTagDraft();
                                                }}
                                            />
                                            <button type="button" class="adm-btn is-sm" onClick={addTagDraft}>
                                                添加
                                            </button>
                                        </div>
                                        <Show when={photo().tagStatus === 'failed' && photo().tagError}>
                                            <p class="adm-inline-error">打标失败：{photo().tagError}</p>
                                        </Show>
                                    </div>

                                    <div class="adm-inspector-actions">
                                        <button type="submit" class="adm-btn is-primary" disabled={busyOf('photo')}>
                                            {busyOf('photo') ? '保存中…' : '保存修改'}
                                        </button>
                                        <button
                                            type="button"
                                            class="adm-btn"
                                            disabled={busyOf('photo') || photo().tagStatus === 'processing'}
                                            onClick={() => void retryTag(photo())}
                                            title={
                                                photo().tagStatus === 'failed' || photo().tagStatus === 'pending'
                                                    ? '重新尝试 AI 打标'
                                                    : '忽略现有标签与来源限制，重新调用 AI 识别标签'
                                            }
                                        >
                                            {photo().tagStatus === 'processing'
                                                ? '打标处理中…'
                                                : photo().tagStatus === 'failed' || photo().tagStatus === 'pending'
                                                  ? '重试打标'
                                                  : 'AI 重新识别'}
                                        </button>
                                        <Show when={currentAlbumId()}>
                                            {(albumId) => (
                                                <button type="button" class="adm-btn" disabled={busyOf('photo')} onClick={() => void setCover(albumId())}>
                                                    设为封面
                                                </button>
                                            )}
                                        </Show>
                                        <button
                                            type="button"
                                            class="adm-btn is-danger"
                                            disabled={batch() !== null}
                                            onClick={() => requestBatchDelete([photo().id], `「${photo().title || '未命名'}」`)}
                                        >
                                            删除照片
                                        </button>
                                    </div>
                                </form>

                                <details class="adm-exif" open>
                                    <summary>EXIF / 技术参数</summary>
                                    <dl class="adm-kv is-compact">
                                        <For each={exifRows()}>
                                            {([label, value]) => (
                                                <div>
                                                    <dt>{label}</dt>
                                                    <dd classList={{ 'adm-mono': label === '照片 ID' }}>{value}</dd>
                                                </div>
                                            )}
                                        </For>
                                    </dl>
                                </details>
                            </div>
                        </aside>
                    )}
                </Show>
            </Show>

            <Show when={albumModalOpen()}>
                <div class="adm-backdrop" onClick={() => setAlbumModal({ kind: 'closed' })}>
                    <div class="adm-dialog" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                        <header class="adm-dialog-head">
                            <h2>{editingAlbumId() ? '编辑相册' : '新建相册'}</h2>
                            <button type="button" class="adm-icon-btn" aria-label="关闭" onClick={() => setAlbumModal({ kind: 'closed' })}>
                                <Icon name="close" size={16} />
                            </button>
                        </header>
                        <form class="adm-form" onSubmit={(event) => void saveAlbum(event)}>
                            <div class="adm-form-row">
                                <label class="adm-field">
                                    <span>标题</span>
                                    <input
                                        value={albumForm().title}
                                        onInput={(event) => onAlbumTitleInput(event.currentTarget.value)}
                                        required
                                    />
                                </label>
                                <label class="adm-field">
                                    <span>Slug</span>
                                    <input
                                        value={albumForm().slug}
                                        onInput={(event) => onAlbumSlugInput(event.currentTarget.value)}
                                        onBlur={(event) => normalizeAlbumSlugInput(event.currentTarget.value)}
                                        placeholder={editingAlbumId() ? '可手动修改' : '由标题自动生成'}
                                        pattern="[a-z0-9][a-z0-9\-]*"
                                        required
                                    />
                                </label>
                            </div>
                            <label class="adm-field">
                                <span>简介</span>
                                <textarea
                                    rows={2}
                                    value={albumForm().description}
                                    onInput={(event) => updateAlbumForm({ description: event.currentTarget.value })}
                                />
                            </label>
                            <div class="adm-form-row">
                                <label class="adm-field">
                                    <span>可见性</span>
                                    <select
                                        value={albumForm().visibility}
                                        onChange={(event) => updateAlbumForm({ visibility: event.currentTarget.value as AlbumVisibility })}
                                    >
                                        <option value="private">私密</option>
                                        <option value="public">公开</option>
                                        <option value="owner_only">仅主人</option>
                                    </select>
                                </label>
                                <label class="adm-field">
                                    <span>排序权重</span>
                                    <input
                                        type="number"
                                        value={albumForm().sortOrder}
                                        placeholder="留空自动"
                                        onInput={(event) => updateAlbumForm({ sortOrder: event.currentTarget.value })}
                                    />
                                </label>
                            </div>
                            <label class="adm-field">
                                <span>访问口令（可选）</span>
                                <input
                                    type="password"
                                    value={albumForm().passphrase}
                                    onInput={(event) => updateAlbumForm({ passphrase: event.currentTarget.value })}
                                    placeholder={editingAlbumId() ? '留空表示不修改' : '可选'}
                                />
                            </label>
                            <label class="adm-switch">
                                <input
                                    type="checkbox"
                                    checked={albumForm().exposeGps}
                                    onChange={(event) => updateAlbumForm({ exposeGps: event.currentTarget.checked })}
                                />
                                <span>公开清单保留脱敏 GPS（城市级）</span>
                            </label>
                            <Show when={albumFormError()}>
                                <p class="adm-inline-error">{albumFormError()}</p>
                            </Show>
                            <footer class="adm-dialog-foot">
                                <button type="button" class="adm-btn" onClick={() => setAlbumModal({ kind: 'closed' })}>
                                    取消
                                </button>
                                <button type="submit" class="adm-btn is-primary" disabled={busyOf('album')}>
                                    {busyOf('album') ? '保存中…' : '保存相册'}
                                </button>
                            </footer>
                        </form>
                    </div>
                </div>
            </Show>

            <Show when={batchEditOpen()}>
                <div class="adm-backdrop" onClick={closeBatchEdit}>
                    <div
                        class="adm-dialog adm-batch-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-label="批量编辑照片"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <header class="adm-dialog-head">
                            <h2>批量编辑 {selectedCount()} 张照片</h2>
                            <button
                                type="button"
                                class="adm-icon-btn"
                                aria-label="关闭"
                                disabled={batch() !== null}
                                onClick={closeBatchEdit}
                            >
                                <Icon name="close" size={16} />
                            </button>
                        </header>
                        <div class="adm-form adm-batch-form">
                            <p class="adm-muted adm-batch-tip">
                                默认全部「不更新」；只有本次显式设置或清空的字段才会提交，其余保持原值。
                            </p>

                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>标题</span>
                                    <ModeSeg
                                        label="标题更新方式"
                                        value={batchDraft().title.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'set', label: '设为新值' },
                                            { value: 'clear', label: '清空' }
                                        ]}
                                        disabled={batch() !== null}
                                        onChange={(mode) =>
                                            patchBatchDraft('title', { ...batchDraft().title, mode: mode as BatchEditDraft['title']['mode'] })
                                        }
                                    />
                                </div>
                                <input
                                    value={batchDraft().title.value}
                                    disabled={batchDraft().title.mode === 'clear' || batch() !== null}
                                    placeholder="填写新标题（输入即切换为设为新值）"
                                    onInput={(event) =>
                                        patchBatchDraft('title', { mode: 'set', value: event.currentTarget.value })
                                    }
                                />
                            </div>

                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>描述</span>
                                    <ModeSeg
                                        label="描述更新方式"
                                        value={batchDraft().caption.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'set', label: '设为新值' },
                                            { value: 'clear', label: '清空' }
                                        ]}
                                        disabled={batch() !== null}
                                        onChange={(mode) =>
                                            patchBatchDraft('caption', { ...batchDraft().caption, mode: mode as BatchEditDraft['caption']['mode'] })
                                        }
                                    />
                                </div>
                                <textarea
                                    rows={2}
                                    value={batchDraft().caption.value}
                                    disabled={batchDraft().caption.mode === 'clear' || batch() !== null}
                                    placeholder="填写新描述（输入即切换为设为新值）"
                                    onInput={(event) =>
                                        patchBatchDraft('caption', { mode: 'set', value: event.currentTarget.value })
                                    }
                                />
                            </div>

                            <div class="adm-form-row">
                                <div class="adm-batch-field">
                                    <div class="adm-batch-label">
                                        <span>拍摄时间</span>
                                        <ModeSeg
                                            label="拍摄时间更新方式"
                                            value={batchDraft().dateTaken.mode}
                                            options={[
                                                { value: 'keep', label: '不更新' },
                                                { value: 'set', label: '设为新值' },
                                                { value: 'clear', label: '清空' }
                                            ]}
                                            disabled={batch() !== null}
                                            onChange={(mode) =>
                                                patchBatchDraft('dateTaken', {
                                                    ...batchDraft().dateTaken,
                                                    mode: mode as BatchEditDraft['dateTaken']['mode']
                                                })
                                            }
                                        />
                                    </div>
                                    <input
                                        type="datetime-local"
                                        value={batchDraft().dateTaken.value}
                                        disabled={batchDraft().dateTaken.mode === 'clear' || batch() !== null}
                                        onInput={(event) =>
                                            patchBatchDraft('dateTaken', { mode: 'set', value: event.currentTarget.value })
                                        }
                                    />
                                </div>
                                <div class="adm-batch-field">
                                    <div class="adm-batch-label">
                                        <span>城市 / 地点</span>
                                        <ModeSeg
                                            label="城市更新方式"
                                            value={batchDraft().city.mode}
                                            options={[
                                                { value: 'keep', label: '不更新' },
                                                { value: 'set', label: '设为新值' },
                                                { value: 'clear', label: '清空' }
                                            ]}
                                            disabled={batch() !== null}
                                            onChange={(mode) =>
                                                patchBatchDraft('city', { ...batchDraft().city, mode: mode as BatchEditDraft['city']['mode'] })
                                            }
                                        />
                                    </div>
                                    <input
                                        value={batchDraft().city.value}
                                        disabled={batchDraft().city.mode === 'clear' || batch() !== null}
                                        placeholder="填写新城市（输入即切换为设为新值）"
                                        onInput={(event) =>
                                            patchBatchDraft('city', { mode: 'set', value: event.currentTarget.value })
                                        }
                                    />
                                </div>
                            </div>

                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>所属相册</span>
                                    <ModeSeg
                                        label="所属相册更新方式"
                                        value={batchDraft().albumId.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'set', label: '移入指定相册' },
                                            { value: 'none', label: '移出相册（未归类）' }
                                        ]}
                                        disabled={batch() !== null}
                                        onChange={(mode) =>
                                            patchBatchDraft('albumId', {
                                                ...batchDraft().albumId,
                                                mode: mode as BatchEditDraft['albumId']['mode']
                                            })
                                        }
                                    />
                                </div>
                                <select
                                    value={batchDraft().albumId.value}
                                    disabled={batchDraft().albumId.mode === 'none' || batch() !== null}
                                    onChange={(event) => {
                                        const value = event.currentTarget.value;
                                        patchBatchDraft('albumId', { mode: value ? 'set' : 'keep', value });
                                    }}
                                >
                                    <option value="">选择要移入的相册…</option>
                                    <For each={albums()}>
                                        {(album) => <option value={album.id}>{album.title}</option>}
                                    </For>
                                </select>
                            </div>

                            <div class="adm-form-row">
                                <div class="adm-batch-field">
                                    <div class="adm-batch-label">
                                        <span>排序权重</span>
                                        <ModeSeg
                                            label="排序权重更新方式"
                                            value={batchDraft().sortOrder.mode}
                                            options={[
                                                { value: 'keep', label: '不更新' },
                                                { value: 'set', label: '设为统一数值' }
                                            ]}
                                            disabled={batch() !== null}
                                            onChange={(mode) =>
                                                patchBatchDraft('sortOrder', {
                                                    ...batchDraft().sortOrder,
                                                    mode: mode as BatchEditDraft['sortOrder']['mode']
                                                })
                                            }
                                        />
                                    </div>
                                    <input
                                        type="number"
                                        value={batchDraft().sortOrder.value}
                                        disabled={batch() !== null}
                                        placeholder="例如 0 或 10（输入即切换为设为统一数值）"
                                        onInput={(event) =>
                                            patchBatchDraft('sortOrder', { mode: 'set', value: event.currentTarget.value })
                                        }
                                    />
                                </div>
                                <div class="adm-batch-field">
                                    <div class="adm-batch-label">
                                        <span>公开 GPS</span>
                                        <ModeSeg
                                            label="公开 GPS 更新方式"
                                            value={batchDraft().exposeGps.mode}
                                            options={[
                                                { value: 'keep', label: '不更新' },
                                                { value: 'show', label: '公开' },
                                                { value: 'hide', label: '隐藏' }
                                            ]}
                                            disabled={batch() !== null}
                                            onChange={(mode) =>
                                                patchBatchDraft('exposeGps', {
                                                    mode: mode as BatchEditDraft['exposeGps']['mode']
                                                })
                                            }
                                        />
                                    </div>
                                </div>
                            </div>

                            <div class="adm-batch-field adm-batch-tags">
                                <div class="adm-batch-label">
                                    <span>标签</span>
                                    <ModeSeg
                                        label="标签更新方式"
                                        value={batchDraft().tags.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'append', label: '追加标签' },
                                            { value: 'remove', label: '移除指定标签' },
                                            { value: 'replace', label: '覆盖为指定标签' }
                                        ]}
                                        disabled={batch() !== null}
                                        onChange={(mode) =>
                                            patchBatchDraft('tags', {
                                                ...batchDraft().tags,
                                                mode: mode as BatchEditDraft['tags']['mode']
                                            })
                                        }
                                    />
                                </div>
                                <Show when={batchDraft().tags.mode !== 'keep'}>
                                    <div class="adm-batch-tag-edit">
                                        <div class="adm-tag-list">
                                            <For each={batchDraft().tags.value}>
                                                {(tag) => (
                                                    <span class="adm-tag is-label">
                                                        {tag}
                                                        <button
                                                            type="button"
                                                            class="adm-tag-remove"
                                                            aria-label={`移除标签 ${tag}`}
                                                            disabled={batch() !== null}
                                                            onClick={() => removeBatchDraftTag(tag)}
                                                        >
                                                            ×
                                                        </button>
                                                    </span>
                                                )}
                                            </For>
                                            <Show when={batchDraft().tags.value.length === 0}>
                                                <span class="adm-muted">还没有输入标签</span>
                                            </Show>
                                        </div>
                                        <div class="adm-tag-add">
                                            <input
                                                value={batchTagInput()}
                                                maxlength={64}
                                                disabled={batch() !== null}
                                                placeholder="输入标签后回车，可用逗号一次多个"
                                                onInput={(event) => setBatchTagInput(event.currentTarget.value)}
                                                onKeyDown={(event) => {
                                                    if (event.key !== 'Enter' || event.isComposing) return;
                                                    event.preventDefault();
                                                    addBatchDraftTag();
                                                }}
                                            />
                                            <button
                                                type="button"
                                                class="adm-btn is-sm"
                                                disabled={batch() !== null}
                                                onClick={addBatchDraftTag}
                                            >
                                                添加
                                            </button>
                                        </div>
                                    </div>
                                    <Show when={facets().tags.length > 0}>
                                        <div class="adm-filter-chips adm-batch-tag-suggest">
                                            <For each={facets().tags.slice(0, 12)}>
                                                {(item) => (
                                                    <button
                                                        type="button"
                                                        class="adm-chip"
                                                        disabled={batch() !== null}
                                                        onClick={() => {
                                                            const current = batchDraft().tags;
                                                            patchBatchDraft('tags', {
                                                                mode: current.mode === 'keep' ? 'append' : current.mode,
                                                                value: cleanTagList([...current.value, item.tag])
                                                            });
                                                        }}
                                                    >
                                                        + {item.tag}
                                                    </button>
                                                )}
                                            </For>
                                        </div>
                                    </Show>
                                    <p class="adm-muted adm-batch-hint">
                                        {batchDraft().tags.mode === 'append'
                                            ? '在每张照片原有标签基础上并集去重追加，最多保留 10 个。'
                                            : batchDraft().tags.mode === 'remove'
                                              ? '从每张照片原有标签中移除指定标签，忽略大小写。'
                                              : '用这里的标签替换每张照片原有的全部标签。'}
                                    </p>
                                </Show>
                                <Show when={batchDraft().tags.mode === 'replace'}>
                                    <p classList={{ 'adm-batch-hint': true, 'is-danger': clearsAllTags(batchDraft()) }}>
                                        {clearsAllTags(batchDraft())
                                            ? '注意：未填写任何标签，将清空这些照片的全部标签。'
                                            : '覆盖会替换每张照片现有的全部标签，原有标签不会保留。'}
                                    </p>
                                </Show>
                            </div>
                        </div>
                        <footer class="adm-dialog-foot adm-batch-foot">
                            <div class="adm-batch-foot-info">
                                <span>本次将更新 {batchEditFieldCount(batchDraft())} 个字段，其余字段保持原值</span>
                                <Show when={batchEditIssue(batchDraft())}>
                                    <span class="adm-inline-error">{batchEditIssue(batchDraft())}</span>
                                </Show>
                            </div>
                            <div class="adm-batch-foot-actions">
                                <button
                                    type="button"
                                    class="adm-btn"
                                    disabled={batch() !== null}
                                    onClick={closeBatchEdit}
                                >
                                    取消
                                </button>
                                <button
                                    type="button"
                                    class="adm-btn is-primary"
                                    disabled={
                                        batchEditFieldCount(batchDraft()) === 0 ||
                                        Boolean(batchEditIssue(batchDraft())) ||
                                        batch() !== null
                                    }
                                    onClick={() => void saveBatchEdit()}
                                >
                                    {batch() ? '处理中…' : '保存修改'}
                                </button>
                            </div>
                        </footer>
                    </div>
                </div>
            </Show>

            <Show when={confirmState()}>

                <div class="adm-backdrop" onClick={closeConfirm}>
                    <div class="adm-dialog" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                        <header class="adm-dialog-head">
                            <h2>{confirmAlbum() ? '删除相册' : '删除照片'}</h2>
                            <button type="button" class="adm-icon-btn" aria-label="关闭" onClick={closeConfirm}>
                                <Icon name="close" size={16} />
                            </button>
                        </header>
                        <Show when={confirmAlbum()}>
                            {(album) => (
                                <div class="adm-form">
                                    <p>
                                        <strong>{album().title}</strong>
                                    </p>
                                    <label class="adm-radio">
                                        <input
                                            type="radio"
                                            name="confirm-mode"
                                            checked={confirmMode() === 'detach'}
                                            onChange={() => setConfirmState((state) => (state && state.kind === 'album' ? { ...state, mode: 'detach' } : state))}
                                        />
                                        <span>
                                            仅删除相册（{albumPhotosCount(album().id)} 张照片保留为未归类）
                                        </span>
                                    </label>
                                    <label class="adm-radio is-danger">
                                        <input
                                            type="radio"
                                            name="confirm-mode"
                                            checked={confirmMode() === 'purge'}
                                            onChange={() => setConfirmState((state) => (state && state.kind === 'album' ? { ...state, mode: 'purge' } : state))}
                                        />
                                        <span>
                                            连同相册内 {albumPhotosCount(album().id)} 张照片与 R2 文件永久删除
                                        </span>
                                    </label>
                                    <p class="adm-muted">此操作不可撤销。</p>
                                </div>
                            )}
                        </Show>
                        <Show when={!confirmAlbum()}>
                            <div class="adm-form">
                                <p>
                                    将删除 <strong>{confirmPhotoIds().length}</strong> 张照片
                                    {confirmPhotoIds().length === 1 ? `：${confirmPhotoTitle()}` : ''}
                                </p>
                                <p class="adm-muted">R2 原图与缩略图会一起删除，且无法恢复。</p>
                            </div>
                        </Show>
                        <footer class="adm-dialog-foot">
                            <button type="button" class="adm-btn" disabled={busyOf('album') || batch() !== null} onClick={closeConfirm}>
                                取消
                            </button>
                            <button type="button" class="adm-btn is-danger" disabled={busyOf('album') || batch() !== null} onClick={() => void runConfirm()}>
                                {busyOf('album') || batch() !== null ? '处理中…' : confirmAlbum() && confirmMode() === 'detach' ? '删除相册' : '永久删除'}
                            </button>
                        </footer>
                    </div>
                </div>
            </Show>

            <input
                ref={fileInput}
                type="file"
                accept={ACCEPT_ATTR}
                multiple
                class="adm-file"
                onChange={(event) => {
                    const files = event.currentTarget.files;
                    if (files?.length) queueFiles(Array.from(files));
                    event.currentTarget.value = '';
                }}
            />

            <Show when={toast()}>
                {(item) => (
                    <div classList={{ 'adm-toast': true, 'is-error': item().kind === 'error' }} role="status">
                        <span>{item().text}</span>
                        <button type="button" class="adm-icon-btn is-small" aria-label="关闭提示" onClick={() => setToast(null)}>
                            <Icon name="close" size={14} />
                        </button>
                    </div>
                )}
            </Show>
        </div>
    );
}
