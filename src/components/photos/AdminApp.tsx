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
import exifr from 'exifr';
import { rgbaToThumbHash } from 'thumbhash';

const DEFAULT_API_BASE =
    ((import.meta.env.PUBLIC_PHOTOS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') ||
    '/photos-api';
const TOKEN_KEY = 'photo_admin_token';
const API_BASE_KEY = 'photo_admin_api_base';
// 拆开写，避免源码里出现容易被误认成占位符的连续花括号。
const PASSWORD_FIELD = 'pass' + 'word';
const PAGE_SIZE = 60;

type AlbumVisibility = 'public' | 'private' | 'owner_only';

type Album = {
    id: string;
    slug: string;
    title: string;
    description?: string;
    visibility: AlbumVisibility;
    exposeGps?: boolean;
    coverPhotoId?: string | null;
    photoCount?: number;
    sortOrder?: number;
    createdAt?: string;
    updatedAt?: string;
};

type Photo = {
    id: string;
    title?: string;
    caption?: string;
    visibility: 'public' | 'private';
    bucket: 'public' | 'private';
    albumIds?: string[];
    thumbUrl?: string | null;
    originalUrl?: string | null;
    originalKey?: string;
    thumbKey?: string;
    dateTaken?: string | null;
    city?: string;
    width?: number;
    height?: number;
    size?: number;
    sortOrder?: number;
    exposeGps?: boolean;
    createdAt?: string;
    updatedAt?: string;
    exif?: Record<string, unknown>;
    gps?: { lat: number; lng: number } | null;
    album?: { id: string; slug: string; title: string; visibility: string; exposeGps?: boolean } | null;
};

type Health = {
    ok: boolean;
    worker?: string;
    at?: string;
    redis?: string;
    r2Public?: string;
    r2Private?: string;
    adminAuth?: string;
    syncHub?: string;
    lastBackupAt?: string | null;
    rev?: number;
};

type AlbumForm = {
    slug: string;
    title: string;
    description: string;
    visibility: AlbumVisibility;
    exposeGps: boolean;
    sortOrder: string;
    passphrase: string;
};

type PhotoForm = {
    title: string;
    caption: string;
    dateTaken: string;
    city: string;
    albumId: string;
    sortOrder: string;
    exposeGps: boolean;
};

type UploadStatus = '排队' | '读取图片' | '生成缩略图' | '申请签名' | '上传原图' | '上传缩略图' | '写入元数据' | '完成' | '失败';

type UploadItem = {
    id: string;
    file: File;
    name: string;
    status: UploadStatus;
    progress: number;
    error?: string;
};

type ConfirmState =
    | { kind: 'album'; album: Album }
    | { kind: 'photos'; ids: string[]; title: string };

type ViewKind = 'all' | 'unassigned' | 'album' | 'maintenance';

type SortKey = 'dateTaken' | 'createdAt' | 'sortOrder';

type BatchState = { label: string; done: number; total: number };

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
    exposeGps: false
});

function titleFromFilename(name: string): string {
    return name.replace(/\.[a-z0-9]{2,6}$/i, '').replace(/[_-]+/g, ' ').trim() || name;
}

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

/** 英文/数字标题转 slug；中文等无 ASCII 时返回空串，由调用方回退。 */
function slugifyTitle(value: string): string {
    return value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '');
}

function fallbackAlbumSlug(): string {
    const now = new Date();
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
    const random = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
    return `album-${stamp}-${random}`;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function fileOf(photo: Photo): string {
    const key = photo.originalKey || '';
    return key.split('/').pop() || '';
}

function formatBytes(value: number | undefined): string {
    if (!value || !Number.isFinite(value)) return '';
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
}

function shortDate(value: string | null | undefined): string {
    if (!value) return '';
    return value.slice(0, 10);
}

function toLocalInput(value: string | null | undefined): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value.slice(0, 16);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

function visibilityLabel(value: string): string {
    if (value === 'public') return '公开';
    if (value === 'owner_only') return '仅主人';
    return '私密';
}

function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

function formatExposure(value: unknown): string {
    if (typeof value === 'string' && value.trim()) return value.trim();
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1) return `${Math.round(n * 10) / 10}s`;
    return `1/${Math.round(1 / n)}s`;
}

async function sha256Hex(file: File): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function bitmapOf(file: File): Promise<ImageBitmap> {
    try {
        return await createImageBitmap(file);
    } catch {
        throw new Error('浏览器无法解码这张图；HEIC 请先转成 JPG/PNG/WebP 再上传');
    }
}

async function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
    return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (blob) resolve(blob);
                else reject(new Error('缩略图生成失败'));
            },
            type,
            quality
        );
    });
}

async function makeThumb(bitmap: ImageBitmap): Promise<{ blob: Blob; contentType: string; width: number; height: number }> {
    const scale = Math.min(1, 600 / Math.max(bitmap.width, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 2D');
    ctx.drawImage(bitmap, 0, 0, width, height);
    let blob = await canvasBlob(canvas, 'image/webp', 0.82);
    let contentType = blob.type || 'image/webp';
    if (contentType !== 'image/webp' && contentType !== 'image/jpeg') {
        blob = await canvasBlob(canvas, 'image/jpeg', 0.85);
        contentType = blob.type || 'image/jpeg';
    }
    return { blob, contentType, width, height };
}

async function thumbHashOf(bitmap: ImageBitmap): Promise<string> {
    const scale = Math.min(1, 100 / Math.max(bitmap.width, bitmap.height, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    return toBase64(rgbaToThumbHash(width, height, data));
}

type ExifResult = {
    exif: Record<string, unknown>;
    gps: { lat: number; lng: number } | null;
    dateTaken: string | null;
};

async function readExif(file: File): Promise<ExifResult> {
    try {
        const raw = (await exifr.parse(file, {
            pick: ['Make', 'Model', 'LensModel', 'Lens', 'FNumber', 'ExposureTime', 'ISO', 'FocalLength', 'DateTimeOriginal', 'CreateDate', 'latitude', 'longitude'],
            gps: true,
            translateValues: true
        })) as Record<string, unknown> | undefined;
        if (!raw) return { exif: {}, gps: null, dateTaken: null };
        const exif: Record<string, unknown> = {
            make: typeof raw.Make === 'string' ? raw.Make.trim() : '',
            model: typeof raw.Model === 'string' ? raw.Model.trim() : '',
            lens: typeof raw.LensModel === 'string' ? raw.LensModel : typeof raw.Lens === 'string' ? raw.Lens : '',
            fNumber: Number(raw.FNumber) || undefined,
            exposureTime: formatExposure(raw.ExposureTime),
            iso: Number(raw.ISO) || undefined,
            focalLength: Number(raw.FocalLength) ? `${Math.round(Number(raw.FocalLength))}mm` : ''
        };
        const lat = Number(raw.latitude);
        const lng = Number(raw.longitude);
        const gps = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
        const taken = raw.DateTimeOriginal || raw.CreateDate;
        const date = taken ? new Date(taken as string | number | Date) : null;
        const dateTaken = date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
        return { exif, gps, dateTaken };
    } catch {
        return { exif: {}, gps: null, dateTaken: null };
    }
}

function putWithProgress(
    url: string,
    headers: Record<string, string>,
    blob: Blob,
    onProgress: (ratio: number) => void
): Promise<void> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
        };
        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error(`R2 上传失败：HTTP ${xhr.status}`));
        };
        xhr.onerror = () => reject(new Error('R2 上传网络错误'));
        xhr.ontimeout = () => reject(new Error('R2 上传超时'));
        xhr.send(blob);
    });
}

/* ---------------- 极简 1.5px 图标 ---------------- */

const ICON_PATHS: Record<string, string[]> = {
    menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
    search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'm20 20-3.6-3.6'],
    close: ['M6 6l12 12', 'M18 6 6 18'],
    plus: ['M12 5v14', 'M5 12h14'],
    edit: ['M4 20h4l10-10a2.83 2.83 0 0 0-4-4L4 16v4Z', 'm14 6 4 4'],
    trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
    lock: ['M6 11h12v9H6z', 'M9 11V8a3 3 0 0 1 6 0v3'],
    external: ['M14 4h6v6', 'M20 4 11 13', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
    settings: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z'],
    upload: ['M12 16V4', 'm7 9 5-5 5 5', 'M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2'],
    grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
    list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
    'sort-desc': ['M7 4v16', 'm3 16 4 4 4-4', 'M14 6h7', 'M14 12h5', 'M14 18h3'],
    'sort-asc': ['M7 20V4', 'm3 8 4-4 4 4', 'M14 6h7', 'M14 12h5', 'M14 18h3'],
    'chev-left': ['m15 6-6 6 6 6'],
    'chev-right': ['m9 6 6 6-6 6'],
    chevron: ['m6 9 6 6 6-6'],
    image: ['M4 5h16v14H4z', 'M4 15l4.5-4.5L14 16', 'M15 11h.01', 'm14 14 3-3 3 3'],
    refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 5v6h-6'],
    check: ['m5 12 4 4L19 6'],
    folder: ['M4 6h6l2 3h8v9H4z'],
    link: ['M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1', 'M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1'],
    alert: ['M12 4 3 20h18L12 4Z', 'M12 10v4', 'M12 17h.01'],
    logout: ['M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3', 'M10 8l-4 4 4 4', 'M6 12h9'],
    send: ['M21 3 10.5 13.5', 'M21 3l-7 18-3.5-7.5L3 10z']
};

function Icon(props: { name: string; size?: number }) {
    return (
        <svg
            viewBox="0 0 24 24"
            width={props.size ?? 16}
            height={props.size ?? 16}
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
        >
            <For each={ICON_PATHS[props.name] || []}>{(d) => <path d={d} />}</For>
        </svg>
    );
}

export default function AdminApp() {
    const [apiBase, setApiBase] = createSignal(sessionStorage.getItem(API_BASE_KEY) || DEFAULT_API_BASE);
    const [endpointDraft, setEndpointDraft] = createSignal(apiBase());
    const [endpointOpen, setEndpointOpen] = createSignal(false);
    const [token, setToken] = createSignal(sessionStorage.getItem(TOKEN_KEY) || '');
    const [passphrase, setPassphrase] = createSignal('');
    const [authed, setAuthed] = createSignal(false);
    const [authChecked, setAuthChecked] = createSignal(false);
    const [busy, setBusy] = createSignal(false);
    const [toast, setToast] = createSignal<{ text: string; kind: 'info' | 'error' } | null>(null);
    let toastTimer: number | undefined;

    const [albums, setAlbums] = createSignal<Album[]>([]);
    const [photos, setPhotos] = createSignal<Photo[]>([]);
    const [loading, setLoading] = createSignal(false);
    const [loadError, setLoadError] = createSignal('');
    const [viewKind, setViewKind] = createSignal<ViewKind>('all');
    const [selectedAlbumId, setSelectedAlbumId] = createSignal('');

    const [search, setSearch] = createSignal('');
    const [visibility, setVisibility] = createSignal<'all' | 'public' | 'private'>('all');
    const [sortKey, setSortKey] = createSignal<SortKey>('createdAt');
    const [sortDir, setSortDir] = createSignal<'desc' | 'asc'>('desc');
    const [layout, setLayout] = createSignal<'grid' | 'list'>('grid');
    const [pageSize, setPageSize] = createSignal(PAGE_SIZE);
    const [sidebarOpen, setSidebarOpen] = createSignal(false);

    const [selected, setSelected] = createSignal<string[]>([]);
    const [lastClicked, setLastClicked] = createSignal(-1);
    const [batch, setBatch] = createSignal<BatchState | null>(null);

    const [inspectorId, setInspectorId] = createSignal('');
    const [photoForm, setPhotoForm] = createSignal<PhotoForm>(emptyPhotoForm());

    const [uploadOpen, setUploadOpen] = createSignal(false);
    const [uploads, setUploads] = createSignal<UploadItem[]>([]);
    const [uploadAlbumId, setUploadAlbumId] = createSignal('');
    const [uploadVisibility, setUploadVisibility] = createSignal<'public' | 'private'>('public');
    const [uploadRunning, setUploadRunning] = createSignal(false);
    const [dragOver, setDragOver] = createSignal(false);

    const [albumModalOpen, setAlbumModalOpen] = createSignal(false);
    const [editingAlbumId, setEditingAlbumId] = createSignal('');
    const [albumForm, setAlbumForm] = createSignal<AlbumForm>(emptyAlbumForm());
    const [albumFormError, setAlbumFormError] = createSignal('');
    // 新建相册时 slug 跟随标题自动生成；手动改过就停止覆盖，清空则恢复自动。
    const [slugTouched, setSlugTouched] = createSignal(false);
    let fallbackSlugBase = '';

    const [confirmState, setConfirmState] = createSignal<ConfirmState | null>(null);
    const [confirmMode, setConfirmMode] = createSignal<'detach' | 'purge'>('detach');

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

    const albumById = createMemo(() => new Map(albums().map((album) => [album.id, album])));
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

    const filtered = createMemo<Photo[]>(() => {
        const query = search().trim().toLowerCase();
        const vis = visibility();
        let list = scoped();
        if (vis !== 'all') list = list.filter((photo) => photo.visibility === vis);
        if (!query) return list;
        return list.filter((photo) => {
            const haystack = [photo.title, photo.city, photo.caption, fileOf(photo)].join(' ').toLowerCase();
            return haystack.includes(query);
        });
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
    const selectedPhotos = () => photos().filter((photo) => selected().includes(photo.id));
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

    async function request<T>(
        path: string,
        options: { method?: string; body?: unknown; auth?: boolean } = {}
    ): Promise<T> {
        const headers: Record<string, string> = { 'X-Requested-With': 'photo-admin' };
        if (options.auth !== false && token()) headers.Authorization = `Bearer ${token()}`;
        let body: BodyInit | undefined;
        if (options.body !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(options.body);
        }
        const response = await fetch(`${apiBase()}${path}`, {
            method: options.method || 'GET',
            headers,
            body,
            credentials: 'include'
        });
        const text = await response.text();
        let data: unknown = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = text;
        }
        if (!response.ok) {
            if (response.status === 401) {
                saveToken('');
                setAuthed(false);
            }
            const reason =
                data && typeof data === 'object' && 'error' in data
                    ? String((data as { error: unknown }).error)
                    : `HTTP ${response.status}`;
            const error = new Error(reason);
            (error as Error & { status?: number }).status = response.status;
            throw error;
        }
        return data as T;
    }

    function saveToken(next: string) {
        setToken(next);
        if (next) sessionStorage.setItem(TOKEN_KEY, next);
        else sessionStorage.removeItem(TOKEN_KEY);
    }

    function saveApiBase(next: string) {
        const clean = next.trim().replace(/\/+$/, '');
        setApiBase(clean);
        setEndpointDraft(clean);
        sessionStorage.setItem(API_BASE_KEY, clean);
    }

    function applyEndpoint() {
        saveApiBase(endpointDraft());
        setEndpointOpen(false);
        if (authed()) void checkAuth();
    }

    async function checkAuth() {
        try {
            const me = await request<{ authenticated: boolean }>('/auth/me');
            if (me.authenticated) {
                setAuthed(true);
                await loadLibrary();
                return;
            }
            if (token()) saveToken('');
            setAuthed(false);
        } catch (error) {
            if (token()) toastMessage(messageOf(error), 'error');
        } finally {
            setAuthChecked(true);
        }
    }

    async function login() {
        if (busy()) return;
        // 端点折叠时先采用草稿，避免用户改完地址直接登录仍打到旧端点。
        if (endpointDraft().trim().replace(/\/+$/, "") !== apiBase()) saveApiBase(endpointDraft());
        setBusy(true);
        try {
            const result = await request<{ ok: boolean; token: string }>('/auth/login', {
                method: 'POST',
                auth: false,
                body: { [PASSWORD_FIELD]: passphrase() }
            });
            saveToken(result.token || '');
            setPassphrase('');
            setAuthed(true);
            await loadLibrary();
            toastMessage('已登录');
        } catch (error) {
            toastMessage(messageOf(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function logout() {
        try {
            await request('/auth/logout', { method: 'POST' });
        } catch {
            // 本地清掉即可
        }
        saveToken('');
        setAuthed(false);
        setPhotos([]);
        setAlbums([]);
        setSelected([]);
        setSelectedAlbumId('');
        setViewKind('all');
        setUploads([]);
        setInspectorId('');
        setConfirmState(null);
        setAlbumModalOpen(false);
        setUploadOpen(false);
        setHealth(null);
        toastMessage('已退出');
    }

    /* ---------------- 数据加载 ---------------- */

    /** 按 cursor 拉完全部照片：搜索/排序/未归类统计都在本地做，必须拿全量。 */
    async function loadLibrary() {
        const seq = ++loadSeq;
        setLoading(true);
        setLoadError('');
        try {
            const albumResult = await request<{ albums: Album[] }>('/admin/albums');
            if (seq !== loadSeq) return;
            setAlbums(albumResult.albums || []);

            const list: Photo[] = [];
            let cursor: number | null = 0;
            let pages = 0;
            while (cursor !== null && pages < 60) {
                const result: { photos?: Photo[]; nextCursor?: number | null } = await request<
                    { photos?: Photo[]; nextCursor?: number | null }
                >(`/admin/photos?limit=200&cursor=${cursor}`);
                if (seq !== loadSeq) return;
                list.push(...(result.photos || []));
                cursor = typeof result.nextCursor === 'number' ? result.nextCursor : null;
                pages += 1;
            }
            setPhotos(list);
            setSelected((ids) => ids.filter((id) => list.some((photo) => photo.id === id)));
            if (cursor !== null) toastMessage('照片数量超过 12000 张，列表只加载了前 12000 张', 'error');
        } catch (error) {
            if (seq === loadSeq) setLoadError(messageOf(error));
        } finally {
            if (seq === loadSeq) setLoading(false);
        }
    }

    async function loadAlbums() {
        try {
            const result = await request<{ albums: Album[] }>('/admin/albums');
            setAlbums(result.albums || []);
        } catch (error) {
            toastMessage(messageOf(error), 'error');
        }
    }

    async function loadHealth() {
        setHealthError('');
        try {
            const result = await request<Health>('/health', { auth: false });
            setHealth(result);
        } catch (error) {
            setHealthError(messageOf(error));
        }
    }

    /* ---------------- 视图与筛选 ---------------- */

    function resetPaging() {
        setPageSize(PAGE_SIZE);
    }

    function showAll() {
        setViewKind('all');
        setSelectedAlbumId('');
        setSelected([]);
        setSidebarOpen(false);
        resetPaging();
    }

    function showUnassigned() {
        setViewKind('unassigned');
        setSelectedAlbumId('');
        setSelected([]);
        setSidebarOpen(false);
        resetPaging();
    }

    function showAlbum(album: Album) {
        setViewKind('album');
        setSelectedAlbumId(album.id);
        setSelected([]);
        setSidebarOpen(false);
        resetPaging();
    }

    function showMaintenance() {
        setViewKind('maintenance');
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
        return photos().filter((photo) => (photo.albumIds || []).includes(albumId)).length;
    }

    function albumNamesOf(photo: Photo): string {
        const names = (photo.albumIds || []).map((id) => albumById().get(id)?.title).filter(Boolean);
        return names.length ? names.join('、') : '未归类';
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

    function selectAllVisible() {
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
                    failures.push(`${id}：${messageOf(error)}`);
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
            exposeGps: photo.exposeGps === true
        });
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
        if (!photo || busy()) return;
        setBusy(true);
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
            const result = await request<{ photo: Photo }>(`/admin/photos/${encodeURIComponent(photo.id)}`, {
                method: 'PATCH',
                body
            });
            patchPhoto(result.photo);
            await loadAlbums();
            toastMessage('照片信息已保存');
        } catch (error) {
            toastMessage(messageOf(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function setCover(albumId: string) {
        const photo = inspectorPhoto();
        if (!photo || !albumId || busy()) return;
        setBusy(true);
        try {
            await request(`/admin/albums/${encodeURIComponent(albumId)}`, {
                method: 'PATCH',
                body: { coverPhotoId: photo.id }
            });
            await loadAlbums();
            toastMessage('已设为相册封面');
        } catch (error) {
            toastMessage(messageOf(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    /* ---------------- 相册 ---------------- */

    function startCreateAlbum() {
        setEditingAlbumId('');
        setAlbumForm(emptyAlbumForm());
        setAlbumFormError('');
        setSlugTouched(false);
        fallbackSlugBase = '';
        setAlbumModalOpen(true);
    }

    function startEditAlbum(album: Album) {
        setEditingAlbumId(album.id);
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
        setAlbumModalOpen(true);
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
        if (busy()) return;
        setBusy(true);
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
                setAlbumModalOpen(false);
                await loadLibrary();
                if (created.album) showAlbum(created.album);
                toastMessage('相册已创建');
            }
            setAlbumForm(emptyAlbumForm());
            setEditingAlbumId('');
            setAlbumModalOpen(false);
        } catch (error) {
            setAlbumFormError(messageOf(error));
        } finally {
            setBusy(false);
        }
    }

    /* ---------------- 自定义确认弹窗 ---------------- */

    function requestAlbumDelete(album: Album) {
        setConfirmMode('detach');
        setConfirmState({ kind: 'album', album });
    }

    function closeConfirm() {
        if (busy()) return;
        setConfirmState(null);
    }

    async function runConfirm() {
        const state = confirmState();
        if (!state || busy()) return;
        setBusy(true);
        try {
            if (state.kind === 'album') {
                const purge = confirmMode() === 'purge';
                const result = await request<{ deletedPhotos?: number; detachedPhotos?: number; warnings?: string[] }>(
                    `/admin/albums/${encodeURIComponent(state.album.id)}?deletePhotos=${purge ? '1' : '0'}`,
                    { method: 'DELETE' }
                );
                if (selectedAlbumId() === state.album.id) {
                    setViewKind('all');
                    setSelectedAlbumId('');
                }
                setConfirmState(null);
                await loadLibrary();
                if (result.warnings?.length) {
                    toastMessage(
                        `相册已删除，但有 ${result.warnings.length} 张照片未能删除：${result.warnings[0]}`,
                        'error'
                    );
                } else {
                    toastMessage(purge ? '相册与照片已删除' : '相册已删除，照片保留为未归类');
                }
            } else {
                const ids = state.ids;
                setConfirmState(null);
                setBusy(false);
                await runBatch('删除照片', ids, async (id) => {
                    await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
                    if (inspectorId() === id) setInspectorId('');
                });
            }
        } catch (error) {
            toastMessage(messageOf(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    /* ---------------- 上传 ---------------- */

    function queueFiles(files: File[]) {
        const list = files.filter((file) => file.type.startsWith('image/') || /\.(jpe?g|png|webp|avif)$/i.test(file.name));
        if (!list.length) {
            toastMessage('没有可上传的图片文件', 'error');
            return;
        }
        const items: UploadItem[] = list.map((file) => ({
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            file,
            name: file.name,
            status: '排队',
            progress: 0
        }));
        setUploads((current) => [...items, ...current]);
        if (viewKind() === 'album') setUploadAlbumId(selectedAlbumId());
        else if (uploadAlbumId() && !albumById().has(uploadAlbumId())) setUploadAlbumId('');
        setUploadOpen(true);
    }

    function updateUpload(id: string, patch: Partial<UploadItem>) {
        setUploads((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    }

    async function uploadOne(item: UploadItem, albumId: string, visibility: 'public' | 'private') {
        const file = item.file;
        updateUpload(item.id, { status: '读取图片', progress: 4, error: undefined });
        const bitmap = await bitmapOf(file);
        try {
            updateUpload(item.id, { status: '生成缩略图', progress: 12 });
            const thumb = await makeThumb(bitmap);
            const thumbHash = await thumbHashOf(bitmap);
            const hash = await sha256Hex(file);
            const meta = await readExif(file);

            updateUpload(item.id, { status: '申请签名', progress: 22 });
            const presign = await request<{
                files?: Array<{
                    photoId: string;
                    originalKey: string;
                    thumbKey: string;
                    originalPutUrl: string;
                    thumbPutUrl: string;
                    headers: Record<string, string>;
                    thumbHeaders: Record<string, string>;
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
                            thumbContentType: thumb.contentType,
                            thumbSize: thumb.blob.size
                        }
                    ]
                }
            });
            const slot = presign.files?.[0];
            if (!slot) throw new Error('没有拿到直传签名');

            updateUpload(item.id, { status: '上传原图', progress: 30 });
            await putWithProgress(slot.originalPutUrl, slot.headers, file, (ratio) => {
                updateUpload(item.id, { progress: 30 + Math.round(ratio * 30) });
            });

            updateUpload(item.id, { status: '上传缩略图', progress: 62 });
            await putWithProgress(slot.thumbPutUrl, slot.thumbHeaders, thumb.blob, (ratio) => {
                updateUpload(item.id, { progress: 62 + Math.round(ratio * 22) });
            });

            updateUpload(item.id, { status: '写入元数据', progress: 88 });
            await request('/admin/photos/commit', {
                method: 'POST',
                body: {
                    photoId: slot.photoId,
                    albumId: albumId || undefined,
                    visibility,
                    originalKey: slot.originalKey,
                    thumbKey: slot.thumbKey,
                    width: bitmap.width,
                    height: bitmap.height,
                    size: file.size,
                    hash,
                    thumbHash,
                    dateTaken: meta.dateTaken,
                    title: titleFromFilename(file.name),
                    caption: '',
                    exif: meta.exif,
                    gps: meta.gps,
                    city: ''
                }
            });
            updateUpload(item.id, { status: '完成', progress: 100 });
        } finally {
            bitmap.close();
        }
    }

    async function startUploads() {
        if (uploadRunning()) return;
        const items = uploads().filter((item) => item.status === '排队');
        if (!items.length) return;
        const albumId = uploadAlbumId();
        const visibility = uploadVisibility();
        setUploadRunning(true);
        const queue = [...items];
        const worker = async () => {
            for (;;) {
                const item = queue.shift();
                if (!item) return;
                try {
                    await uploadOne(item, albumId, visibility);
                } catch (error) {
                    updateUpload(item.id, { status: '失败', error: messageOf(error) });
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
        setUploadRunning(false);
        await loadLibrary();
        setViewKind(albumId ? 'album' : 'unassigned');
        setSelectedAlbumId(albumId);
        resetPaging();
        const failed = uploads().filter((item) => item.status === '失败').length;
        toastMessage(failed ? `上传结束，${failed} 张失败，可在队列里重试` : '上传完成', failed ? 'error' : 'info');
    }

    function retryUpload(item: UploadItem) {
        updateUpload(item.id, { status: '排队', progress: 0, error: undefined });
        void startUploads();
    }

    function clearCompletedUploads() {
        setUploads((items) => items.filter((item) => item.status !== '完成'));
    }

    /* ---------------- 发布 / 备份 / 恢复 ---------------- */

    async function publish(immediate: boolean) {
        if (busy()) return;
        setBusy(true);
        try {
            const result = await request<{ via?: string; status?: number; warnings?: string[] }>('/admin/publish', {
                method: 'POST',
                body: { immediate }
            });
            const text = `${immediate ? '立即发布' : '排队发布'}已发出（${result.via || '未知通道'}${result.status ? ` / HTTP ${result.status}` : ''}）${
                result.warnings?.length ? `；告警：${result.warnings.join('；')}` : ''
            }`;
            setPublishResult(text);
            toastMessage(text);
        } catch (error) {
            setPublishResult(`发布失败：${messageOf(error)}`);
            toastMessage(`发布失败：${messageOf(error)}`, 'error');
        } finally {
            setBusy(false);
        }
    }

    async function backup() {
        if (busy()) return;
        setBusy(true);
        try {
            const result = await request<{ key: string; photoCount: number; albumCount: number; bytes?: number }>('/admin/backup', {
                method: 'POST'
            });
            const text = `备份完成：${result.key}（${result.albumCount} 个相册 / ${result.photoCount} 张照片${result.bytes ? ` / ${formatBytes(result.bytes)}` : ''}）`;
            setBackupResult(text);
            toastMessage(text);
            void loadHealth();
        } catch (error) {
            setBackupResult(`备份失败：${messageOf(error)}`);
            toastMessage(`备份失败：${messageOf(error)}`, 'error');
        } finally {
            setBusy(false);
        }
    }

    async function restore() {
        if (restoreConfirm() !== 'RESTORE_OVERWRITE') {
            toastMessage('恢复确认词必须是 RESTORE_OVERWRITE', 'error');
            return;
        }
        if (busy()) return;
        setBusy(true);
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
            toastMessage(messageOf(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    /* ---------------- 全局键盘 / 拖拽 ---------------- */

    onMount(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const typing = Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable));
            if (event.key === 'Escape') {
                if (confirmState()) setConfirmState(null);
                else if (albumModalOpen()) setAlbumModalOpen(false);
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
                        <button type="submit" class="adm-btn is-primary is-block" disabled={busy()}>
                            {busy() ? '验证中…' : '登录'}
                        </button>
                        <Show when={endpointOpen()}>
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
                        <div class="adm-login-foot">
                            <button type="button" class="adm-text-btn" onClick={() => setEndpointOpen(!endpointOpen())}>
                                {endpointOpen() ? '收起端点设置' : apiBase()}
                            </button>
                        </div>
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
                                        <button type="button" class="adm-btn is-sm" disabled={busy()} onClick={() => void loadHealth()}>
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
                                            placeholder="搜索标题 / 城市 / 文件名"
                                            aria-label="搜索照片"
                                            onInput={(event) => {
                                                setSearch(event.currentTarget.value);
                                                resetPaging();
                                            }}
                                        />
                                    </label>
                                    <select
                                        class="adm-select"
                                        aria-label="可见性筛选"
                                        value={visibility()}
                                        onChange={(event) => {
                                            setVisibility(event.currentTarget.value as 'all' | 'public' | 'private');
                                            resetPaging();
                                        }}
                                    >
                                        <option value="all">全部可见性</option>
                                        <option value="public">公开</option>
                                        <option value="private">私密</option>
                                    </select>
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
                                        disabled={busy()}
                                        onClick={() => void publish(false)}
                                        title="排队发布（合并构建）"
                                        aria-label="排队发布"
                                    >
                                        <Icon name="send" size={15} />
                                        <span class="adm-btn-label">发布</span>
                                    </button>
                                </div>
                            </header>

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
                                            <p>{search() || visibility() !== 'all' ? '没有符合条件的照片' : '这里还没有照片'}</p>
                                            <span class="adm-muted">把图片拖到窗口里，或点右上角「上传照片」</span>
                                        </div>
                                    </Show>

                                    <Show when={filtered().length > 0 && layout() === 'grid'}>
                                        <div class="adm-grid">
                                            <For each={visible()}>
                                                {(photo) => (
                                                    <div classList={{ 'adm-card': true, 'is-selected': selected().includes(photo.id) }}>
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
                                                                checked={selected().includes(photo.id)}
                                                                onClick={(event) => toggleSelect(photo.id, event.shiftKey)}
                                                            />
                                                        </label>
                                                        <div class="adm-card-meta">
                                                            <span class="adm-card-title">{photo.title || '未命名'}</span>
                                                            <span class="adm-card-sub">
                                                                {[photo.city, shortDate(photo.dateTaken)].filter(Boolean).join(' · ') || '无日期'}
                                                            </span>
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
                                                    <div classList={{ 'adm-row': true, 'is-selected': selected().includes(photo.id) }}>
                                                        <label class="adm-col-check">
                                                            <input
                                                                type="checkbox"
                                                                checked={selected().includes(photo.id)}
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

                                <section class="adm-block">
                                    <h2>站点发布</h2>
                                    <p class="adm-muted">排队发布会合并构建；立即发布直接触发线上构建。</p>
                                    <div class="adm-inline-actions">
                                        <button type="button" class="adm-btn" disabled={busy()} onClick={() => void publish(false)}>
                                            排队发布
                                        </button>
                                        <button type="button" class="adm-btn is-primary" disabled={busy()} onClick={() => void publish(true)}>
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
                                        <button type="button" class="adm-btn" disabled={busy()} onClick={() => void backup()}>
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
                                            <button type="button" class="adm-btn is-danger" disabled={busy()} onClick={() => void restore()}>
                                                执行恢复
                                            </button>
                                        </div>
                                    </details>
                                </section>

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
                            </div>
                        </Show>
                    </main>
                </div>
            </Show>

            <Show when={authed() && selectedCount() > 0 && viewKind() !== 'maintenance'}>
                <div class="adm-bulk" role="toolbar" aria-label="批量操作">
                    <span class="adm-bulk-count">已选 {selectedCount()} 张</span>
                    <button type="button" class="adm-text-btn" onClick={selectAllVisible}>
                        全选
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
                    <Show when={selectedPhotos().length > 0 && batch() === null}>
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

                        <Show when={uploads().length > 0}>
                            <div class="adm-up-list-head">
                                <span class="adm-muted">待传 {uploads().filter((item) => item.status === '排队').length} 张</span>
                                <button type="button" class="adm-text-btn" disabled={uploadRunning()} onClick={() => fileInput?.click()}>
                                    添加图片
                                </button>
                            </div>
                            <ul class="adm-up-list">
                                <For each={uploads()}>
                                    {(item) => (
                                        <li classList={{ 'adm-up-item': true, 'is-failed': item.status === '失败' }}>
                                            <div class="adm-up-row">
                                                <span class="adm-up-name" title={item.name}>
                                                    {item.name}
                                                </span>
                                                <span class="adm-up-status">
                                                    {item.status}
                                                    {item.status === '失败' && item.error ? `：${item.error}` : ''}
                                                </span>
                                            </div>
                                            <div class="adm-progress">
                                                <span style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} />
                                            </div>
                                            <Show when={item.status === '失败' && !uploadRunning()}>
                                                <button type="button" class="adm-text-btn" onClick={() => retryUpload(item)}>
                                                    重试
                                                </button>
                                            </Show>
                                        </li>
                                    )}
                                </For>
                            </ul>
                        </Show>
                    </div>
                    <footer class="adm-uploader-foot">
                        <button type="button" class="adm-text-btn" disabled={uploadRunning()} onClick={clearCompletedUploads}>
                            清除已完成
                        </button>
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

                                    <div class="adm-inspector-actions">
                                        <button type="submit" class="adm-btn is-primary" disabled={busy()}>
                                            {busy() ? '保存中…' : '保存修改'}
                                        </button>
                                        <Show when={currentAlbumId()}>
                                            {(albumId) => (
                                                <button type="button" class="adm-btn" disabled={busy()} onClick={() => void setCover(albumId())}>
                                                    设为封面
                                                </button>
                                            )}
                                        </Show>
                                        <button
                                            type="button"
                                            class="adm-btn is-danger"
                                            disabled={busy()}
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
                <div class="adm-backdrop" onClick={() => setAlbumModalOpen(false)}>
                    <div class="adm-dialog" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                        <header class="adm-dialog-head">
                            <h2>{editingAlbumId() ? '编辑相册' : '新建相册'}</h2>
                            <button type="button" class="adm-icon-btn" aria-label="关闭" onClick={() => setAlbumModalOpen(false)}>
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
                                <button type="button" class="adm-btn" onClick={() => setAlbumModalOpen(false)}>
                                    取消
                                </button>
                                <button type="submit" class="adm-btn is-primary" disabled={busy()}>
                                    {busy() ? '保存中…' : '保存相册'}
                                </button>
                            </footer>
                        </form>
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
                                            onChange={() => setConfirmMode('detach')}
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
                                            onChange={() => setConfirmMode('purge')}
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
                            <button type="button" class="adm-btn" disabled={busy()} onClick={closeConfirm}>
                                取消
                            </button>
                            <button type="button" class="adm-btn is-danger" disabled={busy()} onClick={() => void runConfirm()}>
                                {busy() ? '处理中…' : confirmAlbum() && confirmMode() === 'detach' ? '删除相册' : '永久删除'}
                            </button>
                        </footer>
                    </div>
                </div>
            </Show>

            <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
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
