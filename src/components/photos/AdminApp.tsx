/**
 * /photos/admin/ 的 SolidJS 交互岛。
 *
 * 只在后台路由按需加载；exifr / thumbhash / Canvas 预处理都在这里，
 * 不进入公开相册页的首屏包体。
 *
 * 登录态只写 sessionStorage（绝不 localStorage）；最终切同源 /photos-api 反代时，
 * 后端也接受 HttpOnly Cookie，这里继续用 Bearer 即可零返工。
 */
import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import exifr from 'exifr';
import { rgbaToThumbHash } from 'thumbhash';

const DEFAULT_API_BASE =
    ((import.meta.env.PUBLIC_PHOTOS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') ||
    '/photos-api';
const TOKEN_KEY = 'photo_admin_token';
const API_BASE_KEY = 'photo_admin_api_base';
// 拆开写，避免源码里出现容易被误认成占位符的连续花括号。
const PASSWORD_FIELD = 'pass' + 'word';

type Album = {
    id: string;
    slug: string;
    title: string;
    description?: string;
    visibility: 'public' | 'private' | 'owner_only';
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
    dateTaken?: string | null;
    city?: string;
    width?: number;
    height?: number;
    album?: { id: string; slug: string; title: string; visibility: string } | null;
};

type UploadItem = {
    id: string;
    name: string;
    status: string;
    progress: number;
    error?: string;
};

type AlbumForm = {
    slug: string;
    title: string;
    description: string;
    visibility: 'public' | 'private' | 'owner_only';
    exposeGps: boolean;
    password: string;
};

const emptyAlbumForm = (): AlbumForm => ({
    slug: '',
    title: '',
    description: '',
    visibility: 'private',
    exposeGps: false,
    password: ''
});

function titleFromFilename(name: string): string {
    return name.replace(/\.[a-z0-9]{2,6}$/i, '').replace(/[_-]+/g, ' ').trim() || name;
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

export default function AdminApp() {
    const [apiBase, setApiBase] = createSignal(sessionStorage.getItem(API_BASE_KEY) || DEFAULT_API_BASE);
    const [token, setToken] = createSignal(sessionStorage.getItem(TOKEN_KEY) || '');
    const [password, setPassword] = createSignal('');
    const [authed, setAuthed] = createSignal(false);
    const [authChecked, setAuthChecked] = createSignal(false);
    const [busy, setBusy] = createSignal(false);
    const [message, setMessage] = createSignal('');
    const [messageKind, setMessageKind] = createSignal<'info' | 'error'>('info');
    const [apiOverride, setApiOverride] = createSignal(false);

    const [albums, setAlbums] = createSignal<Album[]>([]);
    const [photos, setPhotos] = createSignal<Photo[]>([]);
    const [selectedAlbumId, setSelectedAlbumId] = createSignal('');
    const [uploadAlbumId, setUploadAlbumId] = createSignal('');
    const [allPhotoCount, setAllPhotoCount] = createSignal(0);
    const [albumForm, setAlbumForm] = createSignal<AlbumForm>(emptyAlbumForm());
    const [editingAlbumId, setEditingAlbumId] = createSignal('');
    const [uploads, setUploads] = createSignal<UploadItem[]>([]);
    const [dragActive, setDragActive] = createSignal(false);

    const [editingPhoto, setEditingPhoto] = createSignal<Photo | null>(null);
    const [photoTitle, setPhotoTitle] = createSignal('');
    const [photoCaption, setPhotoCaption] = createSignal('');
    const [photoDate, setPhotoDate] = createSignal('');
    const [photoCity, setPhotoCity] = createSignal('');
    const [photoAlbumId, setPhotoAlbumId] = createSignal('');

    const [restoreKey, setRestoreKey] = createSignal('backups/latest.json');
    const [restoreConfirm, setRestoreConfirm] = createSignal('');
    const [albumModalOpen, setAlbumModalOpen] = createSignal(false);
    const [showRestore, setShowRestore] = createSignal(false);

    // 首次加载才默认选中第一个相册；此后用户主动选「全部照片」不会被下次 loadAll 覆盖。
    let hasInitialized = false;
    // 照片列表请求序号：只有最后一次发出的请求可以写入状态，避免快速切换相册时旧响应盖掉新相册。
    let photoReqSeq = 0;
    let uploadBatchRunning = false;

    const selectedAlbum = createMemo(() => albums().find((album) => album.id === selectedAlbumId()) || null);
    const uploadAlbum = createMemo(() => albums().find((album) => album.id === uploadAlbumId()) || null);

    function note(text: string, kind: 'info' | 'error' = 'info') {
        setMessage(text);
        setMessageKind(kind);
    }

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
        sessionStorage.setItem(API_BASE_KEY, clean);
    }

    async function login() {
        setBusy(true);
        note('');
        try {
            const result = await request<{ ok: boolean; token: string }>('/auth/login', {
                method: 'POST',
                auth: false,
                body: { [PASSWORD_FIELD]: password() }
            });
            saveToken(result.token || '');
            setPassword('');
            setAuthed(true);
            await loadAll();
            note('登录成功');
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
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
        setAlbums([]);
        setPhotos([]);
        setSelectedAlbumId('');
        setUploads([]);
        setEditingPhoto(null);
        setEditingAlbumId('');
        setAlbumModalOpen(false);
        setShowRestore(false);
        hasInitialized = false;
        photoReqSeq += 1;
        note('已退出');
    }

    async function fetchPhotos(albumId: string): Promise<Photo[]> {
        const seq = ++photoReqSeq;
        const query = albumId ? `?albumId=${encodeURIComponent(albumId)}&limit=200` : '?limit=200';
        const result = await request<{ photos: Photo[]; total?: number }>(`/admin/photos${query}`);
        if (seq !== photoReqSeq) return photos(); // 已有更晚的请求发出，丢弃这次过期响应
        const list = result.photos || [];
        setPhotos(list);
        if (!albumId) setAllPhotoCount(typeof result.total === 'number' ? result.total : list.length);
        return list;
    }

    async function loadAll() {
        const albumResult = await request<{ albums: Album[] }>('/admin/albums');
        const list = albumResult.albums || [];
        setAlbums(list);
        let activeId = selectedAlbumId();
        if (activeId && !list.some((album) => album.id === activeId)) {
            activeId = '';
            setSelectedAlbumId('');
        }
        // 相册被删后，上传目标不能继续指向失效 id（否则上传会 404）
        if (uploadAlbumId() && !list.some((album) => album.id === uploadAlbumId())) {
            setUploadAlbumId('');
        }
        if (!hasInitialized && !activeId) {
            // 默认「全部照片」，未归类照片也可见；不再自动跳到第一个相册。
            activeId = '';
            setSelectedAlbumId('');
        }
        hasInitialized = true;
        await fetchPhotos(activeId);
    }

    async function refreshPhotos(albumId = selectedAlbumId()) {
        try {
            await fetchPhotos(albumId);
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        }
    }

    async function reload() {
        try {
            await loadAll();
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        }
    }

    function startCreateAlbum() {
        setEditingAlbumId('');
        setAlbumForm(emptyAlbumForm());
        setAlbumModalOpen(true);
    }

    function startEditAlbum(album: Album) {
        setEditingAlbumId(album.id);
        setAlbumForm({
            slug: album.slug,
            title: album.title,
            description: album.description || '',
            visibility: album.visibility,
            exposeGps: album.exposeGps === true,
            password: ''
        });
        setAlbumModalOpen(true);
    }

    function updateAlbumForm(patch: Partial<AlbumForm>) {
        setAlbumForm({ ...albumForm(), ...patch });
    }

    async function saveAlbum(event: Event) {
        event.preventDefault();
        setBusy(true);
        note('');
        try {
            const form = albumForm();
            const body: Record<string, unknown> = {
                slug: form.slug,
                title: form.title,
                description: form.description,
                visibility: form.visibility,
                exposeGps: form.exposeGps
            };
            if (form.password) body[PASSWORD_FIELD] = form.password;
            if (editingAlbumId()) {
                await request(`/admin/albums/${encodeURIComponent(editingAlbumId())}`, { method: 'PATCH', body });
                note('相册已更新');
            } else {
                const created = await request<{ album: Album }>('/admin/albums', { method: 'POST', body });
                setSelectedAlbumId(created.album.id);
                note('相册已创建');
            }
            setAlbumForm(emptyAlbumForm());
            setEditingAlbumId('');
            setAlbumModalOpen(false);
            await loadAll();
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function deleteAlbum(album: Album, deletePhotos: boolean) {
        const hint = deletePhotos ? '连同相册内照片与 R2 对象一起删除？' : '只删除相册，照片保留为未分类？';
        if (!window.confirm(`${album.title}\n\n${hint}`)) return;
        setBusy(true);
        try {
            await request(`/admin/albums/${encodeURIComponent(album.id)}?deletePhotos=${deletePhotos ? '1' : '0'}`, { method: 'DELETE' });
            if (selectedAlbumId() === album.id) setSelectedAlbumId('');
            await loadAll();
            note('相册已删除');
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    function updateUpload(id: string, patch: Partial<UploadItem>) {
        setUploads((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    }

    async function uploadOne(file: File, id: string, albumId: string) {
        updateUpload(id, { status: '读取图片', progress: 4 });
        const bitmap = await bitmapOf(file);
        try {
            updateUpload(id, { status: '生成 EXIF / 缩略图', progress: 12 });
            const thumb = await makeThumb(bitmap);
            const thumbHash = await thumbHashOf(bitmap);
            const hash = await sha256Hex(file);
            const meta = await readExif(file);

            updateUpload(id, { status: '申请直传签名', progress: 22 });
            const presign = await request<{
                files: Array<{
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

            updateUpload(id, { status: '直传原图', progress: 30 });
            await putWithProgress(slot.originalPutUrl, slot.headers, file, (ratio) => {
                updateUpload(id, { progress: 30 + Math.round(ratio * 30) });
            });

            updateUpload(id, { status: '直传缩略图', progress: 62 });
            await putWithProgress(slot.thumbPutUrl, slot.thumbHeaders, thumb.blob, (ratio) => {
                updateUpload(id, { progress: 62 + Math.round(ratio * 22) });
            });

            updateUpload(id, { status: '写入元数据', progress: 88 });
            await request('/admin/photos/commit', {
                method: 'POST',
                body: {
                    photoId: slot.photoId,
                    albumId: albumId || undefined,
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
            updateUpload(id, { status: '完成', progress: 100 });
        } finally {
            bitmap.close();
        }
    }

    async function handleFiles(files: FileList | File[]) {
        const albumId = uploadAlbumId();
        if (uploadBatchRunning) {
            note('上一批上传还在进行，等它结束再添加新文件', 'error');
            return;
        }
        const list = Array.from(files);
        if (list.length === 0) return;
        const pairs = list.map((file) => ({
            file,
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`
        }));
        setUploads((items) => [
            ...pairs.map(({ file, id }) => ({ id, name: file.name, status: '排队', progress: 0 })),
            ...items
        ]);

        const queue = [...pairs];
        uploadBatchRunning = true;
        const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
            for (;;) {
                const pair = queue.shift();
                if (!pair) break;
                try {
                    await uploadOne(pair.file, pair.id, albumId);
                } catch (error) {
                    updateUpload(pair.id, { status: '失败', error: error instanceof Error ? error.message : String(error) });
                }
            }
        });
        try {
            await Promise.all(workers);
            // 上传完成后切到实际目标，保证刚传的照片（含未归类）立即可见。
            setSelectedAlbumId(albumId);
            await loadAll();
        } catch (error) {
            note(`上传任务已结束，但刷新照片列表失败：${error instanceof Error ? error.message : String(error)}`, 'error');
            return;
        } finally {
            uploadBatchRunning = false;
        }
        note('上传任务已结束，检查下方结果');
    }

    function startEditPhoto(photo: Photo) {
        setEditingPhoto(photo);
        setPhotoTitle(photo.title || '');
        setPhotoCaption(photo.caption || '');
        setPhotoDate(photo.dateTaken || '');
        setPhotoCity(photo.city || '');
        setPhotoAlbumId(photo.album?.id || '');
    }

    async function savePhoto(event: Event) {
        event.preventDefault();
        const photo = editingPhoto();
        if (!photo) return;
        setBusy(true);
        try {
            const body: Record<string, unknown> = {
                title: photoTitle(),
                caption: photoCaption(),
                dateTaken: photoDate() || null,
                city: photoCity()
            };
            // 只有用户真的改了归属才发送，避免把多相册照片意外收窄。
            if (photoAlbumId() !== (photo.album?.id || '')) body.albumId = photoAlbumId();
            await request(`/admin/photos/${encodeURIComponent(photo.id)}`, {
                method: 'PATCH',
                body
            });
            setEditingPhoto(null);
            await loadAll();
            note('照片信息已保存');
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function deletePhoto(photo: Photo) {
        if (!window.confirm(`删除「${photo.title || photo.id}」？R2 原图与缩略图会一起删除。`)) return;
        setBusy(true);
        try {
            await request(`/admin/photos/${encodeURIComponent(photo.id)}`, { method: 'DELETE' });
            await loadAll();
            note('照片已删除');
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function publish(immediate: boolean) {
        setBusy(true);
        try {
            const result = await request<{ via?: string; status?: number; warnings?: string[] }>('/admin/publish', {
                method: 'POST',
                body: { immediate }
            });
            note(`发布请求已发出（${result.via || 'unknown'}${result.status ? ` / HTTP ${result.status}` : ''}）${result.warnings?.length ? `；降级告警：${result.warnings.join('；')}` : ''}`);
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function backup() {
        setBusy(true);
        try {
            const result = await request<{ key: string; photoCount: number; albumCount: number }>('/admin/backup', { method: 'POST' });
            note(`备份完成：${result.key}（${result.albumCount} 个相册 / ${result.photoCount} 张照片）`);
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    async function restore() {
        if (restoreConfirm() !== 'RESTORE_OVERWRITE') {
            note('恢复确认词必须是 RESTORE_OVERWRITE', 'error');
            return;
        }
        setBusy(true);
        try {
            const result = await request<{ restoredFrom: string; preRestoreBackup: string; albums: number; photos: number }>('/admin/restore', {
                method: 'POST',
                body: { backupKey: restoreKey(), confirm: restoreConfirm() }
            });
            await loadAll();
            note(`已从 ${result.restoredFrom} 恢复（${result.albums} 个相册 / ${result.photos} 张照片）；恢复前快照：${result.preRestoreBackup}`);
        } catch (error) {
            note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setBusy(false);
        }
    }

    onMount(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            if (albumModalOpen()) {
                setAlbumModalOpen(false);
            } else if (editingPhoto()) {
                setEditingPhoto(null);
            } else if (showRestore()) {
                setShowRestore(false);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        onCleanup(() => document.removeEventListener('keydown', onKeyDown));
    });

    onMount(async () => {
        try {
            // 即使 sessionStorage 没有 token，也先探测同源 HttpOnly Cookie。
            const me = await request<{ authenticated: boolean }>('/auth/me');
            if (me.authenticated) {
                setAuthed(true);
                await loadAll();
            } else if (token()) {
                saveToken('');
            }
        } catch (error) {
            if (token()) note(error instanceof Error ? error.message : String(error), 'error');
        } finally {
            setAuthChecked(true);
        }
    });

    return (
        <div class="admin-shell">
            <header class="admin-topbar">
                <div class="admin-topbar-inner">
                    <div class="admin-brand">
                        <a class="admin-brand-home" href="/photos/" title="返回公开相册">
                            <span class="admin-brand-mark" aria-hidden="true">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                                    <circle cx="12" cy="12" r="9"></circle>
                                    <path d="M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16L3.95 6.06M14.31 16H2.83M16.62 12l-5.74 9.94"></path>
                                </svg>
                            </span>
                            <span class="admin-brand-text">
                                <strong>光影集</strong>
                                <span class="admin-brand-tag">Studio</span>
                            </span>
                        </a>
                        <span class="admin-topbar-sep" aria-hidden="true"></span>
                        <a class="admin-back-link" href="/photos/">
                            ← 公开画廊
                        </a>
                    </div>

                    <div class="admin-topbar-actions">
                        <button
                            type="button"
                            class={apiOverride() ? 'admin-btn is-ghost is-active' : 'admin-btn is-ghost'}
                            onClick={() => setApiOverride(!apiOverride())}
                        >
                            API 端点
                        </button>
                        <Show when={authed()}>
                            <button type="button" class="admin-btn is-ghost" disabled={busy()} onClick={() => void reload()}>
                                刷新
                            </button>
                            <button type="button" class="admin-btn is-primary" disabled={busy()} onClick={() => void publish(true)}>
                                立即发布
                            </button>
                            <button type="button" class="admin-btn" onClick={() => void logout()}>
                                退出
                            </button>
                        </Show>
                    </div>
                </div>

                <Show when={apiOverride()}>
                    <div class="admin-endpoint-bar">
                        <div class="admin-endpoint-inner">
                            <label class="admin-endpoint-field">
                                <span>API Base</span>
                                <input
                                    type="url"
                                    value={apiBase()}
                                    onInput={(event) => saveApiBase(event.currentTarget.value)}
                                    placeholder="http://127.0.0.1:8787/api/photos"
                                />
                            </label>
                            <span class="admin-hint">本地联调：http://127.0.0.1:8787/api/photos</span>
                            <button type="button" class="admin-btn is-ghost" onClick={() => setApiOverride(false)}>
                                完成
                            </button>
                        </div>
                    </div>
                </Show>
            </header>

            <div class="admin-root">
                <Show when={message()}>
                    <div class={messageKind() === 'error' ? 'admin-toast is-error' : 'admin-toast'} role="status">
                        <span>{message()}</span>
                        <button type="button" class="admin-toast-close" aria-label="关闭提示" onClick={() => note('')}>
                            ×
                        </button>
                    </div>
                </Show>

                <Show when={!authChecked()}>
                    <div class="admin-center-state">
                        <span class="admin-spinner" aria-hidden="true"></span>
                        <p class="admin-hint">正在校验登录状态…</p>
                    </div>
                </Show>

                <Show when={authChecked() && !authed()}>
                    <div class="admin-auth-wrap">
                        <form
                            class="admin-login-card"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void login();
                            }}
                        >
                            <div class="admin-login-emblem" aria-hidden="true">
                                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                                    <circle cx="12" cy="12" r="9"></circle>
                                    <path d="M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16L3.95 6.06M14.31 16H2.83M16.62 12l-5.74 9.94"></path>
                                </svg>
                            </div>
                            <h1>光影集 Studio</h1>
                            <p class="admin-login-desc">输入管理员口令，管理相册、直传照片与触发全站发布。</p>
                            <label class="admin-field">
                                <span>管理口令</span>
                                <input
                                    type="password"
                                    value={password()}
                                    onInput={(event) => setPassword(event.currentTarget.value)}
                                    placeholder="••••••••••••"
                                    autocomplete="current-password"
                                    required
                                />
                            </label>
                            <button type="submit" class="admin-btn is-primary is-block" disabled={busy()}>
                                {busy() ? '验证中…' : '进入工作台'}
                            </button>
                            <div class="admin-login-foot">
                                <span class="admin-endpoint-pill" title={apiBase()}>{apiBase()}</span>
                                <button type="button" class="admin-link" onClick={() => setApiOverride(!apiOverride())}>
                                    {apiOverride() ? '收起设置' : '切换端点'}
                                </button>
                            </div>
                        </form>
                    </div>
                </Show>

                <Show when={authed()}>
                    <div class="admin-layout">
                        <aside class="admin-sidebar">
                            <div class="admin-sidebar-head">
                                <h2>相册目录</h2>
                                <button type="button" class="admin-btn is-sm is-primary" onClick={startCreateAlbum}>
                                    + 新建
                                </button>
                            </div>

                            <ul class="admin-album-list">
                                <li class={selectedAlbumId() === '' ? 'is-active' : ''}>
                                    <button
                                        type="button"
                                        class="admin-album-select"
                                        onClick={() => {
                                            setSelectedAlbumId('');
                                            void refreshPhotos('');
                                        }}
                                    >
                                        <span class="admin-album-name">
                                            <span class="admin-vis-dot is-all" aria-hidden="true"></span>
                                            <strong>全部照片</strong>
                                        </span>
                                        <span class="admin-album-count">{allPhotoCount()}</span>
                                    </button>
                                </li>
                                <For each={albums()}>
                                    {(album) => (
                                        <li class={album.id === selectedAlbumId() ? 'is-active' : ''}>
                                            <button
                                                type="button"
                                                class="admin-album-select"
                                                onClick={() => {
                                                    setSelectedAlbumId(album.id);
                                                    void refreshPhotos(album.id);
                                                }}
                                            >
                                                <span class="admin-album-name">
                                                    <span
                                                        class={`admin-vis-dot is-${album.visibility}`}
                                                        title={album.visibility === 'public' ? '公开' : album.visibility === 'owner_only' ? '仅主人' : '私密'}
                                                    ></span>
                                                    <strong>{album.title}</strong>
                                                </span>
                                                <span class="admin-album-count">{album.photoCount || 0}</span>
                                            </button>
                                            <div class="admin-album-hover-actions">
                                                <button type="button" class="admin-icon-btn" title="编辑相册" onClick={() => startEditAlbum(album)}>
                                                    编辑
                                                </button>
                                                <button type="button" class="admin-icon-btn is-danger" title="删除相册" onClick={() => void deleteAlbum(album, true)}>
                                                    删除
                                                </button>
                                            </div>
                                        </li>
                                    )}
                                </For>
                                <Show when={albums().length === 0}>
                                    <li class="admin-empty-li">还没有相册，点击右上角新建。</li>
                                </Show>
                            </ul>

                            <div class="admin-sidebar-foot">
                                <div class="admin-sidebar-ops">
                                    <button type="button" class="admin-btn is-sm" disabled={busy()} onClick={() => void publish(false)}>
                                        排队发布
                                    </button>
                                    <button type="button" class="admin-btn is-sm" disabled={busy()} onClick={() => void backup()}>
                                        立即备份
                                    </button>
                                </div>
                                <button type="button" class="admin-link" onClick={() => setShowRestore(!showRestore())}>
                                    {showRestore() ? '收起灾备恢复' : '元数据恢复（高级）'}
                                </button>
                            </div>
                        </aside>

                        <main class="admin-main">
                            <section class="admin-stage-head">
                                <div class="admin-stage-title">
                                    <h2>{selectedAlbum()?.title || '全部照片'}</h2>
                                    <Show when={selectedAlbum()}>
                                        {(album) => (
                                            <span class={`admin-pill is-${album().visibility}`}>
                                                {album().visibility === 'public' ? '公开' : album().visibility === 'owner_only' ? '仅主人' : '私密'}
                                            </span>
                                        )}
                                    </Show>
                                    <span class="admin-stage-count">{photos().length} 张</span>
                                </div>
                                <Show when={selectedAlbum()?.description}>
                                    <p class="admin-stage-desc">{selectedAlbum()?.description}</p>
                                </Show>
                                <Show when={selectedAlbum()}>
                                    {(album) => (
                                        <div class="admin-stage-actions">
                                            <Show when={album().visibility === 'public'}>
                                                <a class="admin-btn is-sm is-ghost" href={`/photos/${album().slug}/`} target="_blank" rel="noreferrer">
                                                    查看公开页 ↗
                                                </a>
                                            </Show>
                                            <button type="button" class="admin-btn is-sm" onClick={() => startEditAlbum(album())}>
                                                相册设置
                                            </button>
                                        </div>
                                    )}
                                </Show>
                            </section>

                            <section class="admin-panel admin-upload-panel">
                                <div
                                    class={dragActive() ? 'admin-drop is-active' : 'admin-drop'}
                                    onDragOver={(event) => {
                                        event.preventDefault();
                                        setDragActive(true);
                                    }}
                                    onDragLeave={() => setDragActive(false)}
                                    onDrop={(event) => {
                                        event.preventDefault();
                                        setDragActive(false);
                                        if (event.dataTransfer?.files) void handleFiles(event.dataTransfer.files);
                                    }}
                                >
                                    <div class="admin-drop-icon" aria-hidden="true">
                                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                                            <path d="M12 16V4m0 0l-4 4m4-4l4 4"></path>
                                            <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"></path>
                                        </svg>
                                    </div>
                                    <div class="admin-drop-copy">
                                        <strong>
                                            {uploadAlbum()
                                                ? `拖入照片直传至「${uploadAlbum()?.title}」`
                                                : '拖入照片直传（不归入相册，默认公开）'}
                                        </strong>
                                        <p class="admin-hint">浏览器端自动提取 EXIF、生成 600px WebP 缩略图与 ThumbHash，3 路并发直传 R2。</p>
                                        <label class="admin-field admin-upload-target">
                                            <span>上传到</span>
                                            <select
                                                value={uploadAlbumId()}
                                                onChange={(event) => setUploadAlbumId(event.currentTarget.value)}
                                            >
                                                <option value="">不归入相册（默认公开）</option>
                                                <For each={albums()}>
                                                    {(album) => (
                                                        <option value={album.id}>
                                                            {album.title}（{album.visibility === 'public' ? '公开' : '私密'}）
                                                        </option>
                                                    )}
                                                </For>
                                            </select>
                                        </label>
                                    </div>
                                    <label class="admin-btn is-primary">
                                        选择照片
                                        <input
                                            type="file"
                                            accept="image/jpeg,image/png,image/webp,image/avif"
                                            multiple
                                            class="admin-file"
                                            onChange={(event) => {
                                                const files = event.currentTarget.files;
                                                if (files) void handleFiles(files);
                                                event.currentTarget.value = '';
                                            }}
                                        />
                                    </label>
                                </div>

                                <Show when={uploads().length > 0}>
                                    <ul class="admin-uploads">
                                        <For each={uploads()}>
                                            {(item) => (
                                                <li>
                                                    <div class="admin-upload-head">
                                                        <span>{item.name}</span>
                                                        <span class={item.error ? 'is-error' : ''}>
                                                            {item.status}{item.error ? `：${item.error}` : ''}
                                                        </span>
                                                    </div>
                                                    <div class="admin-progress">
                                                        <span style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} />
                                                    </div>
                                                </li>
                                            )}
                                        </For>
                                    </ul>
                                </Show>
                            </section>

                            <section class="admin-panel">
                                <div class="admin-photo-grid">
                                    <For each={photos()}>
                                        {(photo) => (
                                            <article class="admin-photo-card">
                                                <button type="button" class="admin-photo-thumb" onClick={() => startEditPhoto(photo)} aria-label={`编辑 ${photo.title || '未命名'}`}>
                                                    {photo.thumbUrl ? <img src={photo.thumbUrl} alt="" loading="lazy" /> : <span />}
                                                    <span class={photo.visibility === 'public' ? 'admin-badge is-public' : 'admin-badge'}>
                                                        {photo.visibility === 'public' ? '公开' : '私密'}
                                                    </span>
                                                </button>
                                                <div class="admin-photo-body">
                                                    <strong>{photo.title || '未命名'}</strong>
                                                    <span class="admin-hint">
                                                        {[photo.city, photo.dateTaken?.slice(0, 10) || '无日期'].filter(Boolean).join(' · ')}
                                                    </span>
                                                    <div class="admin-row-actions">
                                                        <button type="button" class="admin-link" onClick={() => startEditPhoto(photo)}>
                                                            编辑
                                                        </button>
                                                        <button type="button" class="admin-link is-danger" onClick={() => void deletePhoto(photo)}>
                                                            删除
                                                        </button>
                                                    </div>
                                                </div>
                                            </article>
                                        )}
                                    </For>
                                </div>
                                <Show when={photos().length === 0}>
                                    <div class="admin-empty-state">
                                        <p>当前相册还没有照片</p>
                                        <span class="admin-hint">拖拽图片到上方区域即可开始上传</span>
                                    </div>
                                </Show>
                            </section>

                            <Show when={showRestore()}>
                                <section class="admin-panel admin-danger-panel">
                                    <div class="admin-panel-head">
                                        <h3>从备份恢复元数据</h3>
                                        <button type="button" class="admin-link" onClick={() => setShowRestore(false)}>
                                            收起
                                        </button>
                                    </div>
                                    <p class="admin-hint">恢复前会自动备份当前状态。请输入确认词 <code>RESTORE_OVERWRITE</code> 后执行。</p>
                                    <div class="admin-restore-grid">
                                        <label class="admin-field">
                                            <span>快照 Key</span>
                                            <input value={restoreKey()} onInput={(event) => setRestoreKey(event.currentTarget.value)} />
                                        </label>
                                        <label class="admin-field">
                                            <span>确认词</span>
                                            <input
                                                value={restoreConfirm()}
                                                onInput={(event) => setRestoreConfirm(event.currentTarget.value)}
                                                placeholder="RESTORE_OVERWRITE"
                                            />
                                        </label>
                                    </div>
                                    <div class="admin-form-actions">
                                        <button type="button" class="admin-btn is-danger" disabled={busy()} onClick={() => void restore()}>
                                            执行恢复
                                        </button>
                                    </div>
                                </section>
                            </Show>
                        </main>
                    </div>
                </Show>
            </div>

            <Show when={albumModalOpen()}>
                <div class="admin-modal-backdrop" onClick={() => setAlbumModalOpen(false)}>
                    <div class="admin-modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                        <div class="admin-modal-head">
                            <h3>{editingAlbumId() ? '编辑相册' : '新建相册'}</h3>
                            <button type="button" class="admin-modal-close" aria-label="关闭" onClick={() => setAlbumModalOpen(false)}>
                                ×
                            </button>
                        </div>
                        <form class="admin-form" onSubmit={(event) => void saveAlbum(event)}>
                            <div class="admin-form-row">
                                <label class="admin-field">
                                    <span>标题</span>
                                    <input
                                        value={albumForm().title}
                                        onInput={(event) => updateAlbumForm({ title: event.currentTarget.value })}
                                        placeholder="2026 冬日切片"
                                        required
                                    />
                                </label>
                                <label class="admin-field">
                                    <span>Slug</span>
                                    <input
                                        value={albumForm().slug}
                                        onInput={(event) => updateAlbumForm({ slug: event.currentTarget.value })}
                                        placeholder="2026-winter"
                                        pattern="[a-z0-9][a-z0-9-]*"
                                        required
                                    />
                                </label>
                            </div>
                            <label class="admin-field">
                                <span>简介</span>
                                <textarea
                                    rows={2}
                                    value={albumForm().description}
                                    onInput={(event) => updateAlbumForm({ description: event.currentTarget.value })}
                                    placeholder="展示在子相册页顶部的简短故事…"
                                />
                            </label>
                            <div class="admin-form-row">
                                <label class="admin-field">
                                    <span>可见性</span>
                                    <select
                                        value={albumForm().visibility}
                                        onChange={(event) => updateAlbumForm({ visibility: event.currentTarget.value as AlbumForm['visibility'] })}
                                    >
                                        <option value="private">私密</option>
                                        <option value="public">公开</option>
                                        <option value="owner_only">仅主人</option>
                                    </select>
                                </label>
                                <label class="admin-field">
                                    <span>访问口令（可选）</span>
                                    <input
                                        type="password"
                                        value={albumForm().password}
                                        onInput={(event) => updateAlbumForm({ password: event.currentTarget.value })}
                                        placeholder={editingAlbumId() ? '留空表示不修改' : '可选'}
                                    />
                                </label>
                            </div>
                            <label class="admin-check">
                                <input
                                    type="checkbox"
                                    checked={albumForm().exposeGps}
                                    onChange={(event) => updateAlbumForm({ exposeGps: event.currentTarget.checked })}
                                />
                                <span>公开清单保留脱敏 GPS（城市级）</span>
                            </label>
                            <div class="admin-modal-foot">
                                <button type="button" class="admin-btn" onClick={() => setAlbumModalOpen(false)}>
                                    取消
                                </button>
                                <button type="submit" class="admin-btn is-primary" disabled={busy()}>
                                    {busy() ? '保存中…' : '保存相册'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            </Show>

            <Show when={editingPhoto()}>
                {(photo) => (
                    <div class="admin-modal-backdrop" onClick={() => setEditingPhoto(null)}>
                        <div class="admin-modal is-wide" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                            <div class="admin-modal-head">
                                <h3>编辑照片</h3>
                                <button type="button" class="admin-modal-close" aria-label="关闭" onClick={() => setEditingPhoto(null)}>
                                    ×
                                </button>
                            </div>
                            <div class="admin-photo-editor">
                                <div class="admin-photo-preview">
                                    {photo().thumbUrl ? <img src={photo().thumbUrl || ''} alt="" /> : <div class="admin-photo-preview-empty" />}
                                    <span class="admin-hint">{photo().id}</span>
                                </div>
                                <form class="admin-form" onSubmit={(event) => void savePhoto(event)}>
                                    <label class="admin-field">
                                        <span>标题</span>
                                        <input value={photoTitle()} onInput={(event) => setPhotoTitle(event.currentTarget.value)} />
                                    </label>
                                    <label class="admin-field">
                                        <span>描述</span>
                                        <textarea rows={3} value={photoCaption()} onInput={(event) => setPhotoCaption(event.currentTarget.value)} />
                                    </label>
                                    <div class="admin-form-row">
                                        <label class="admin-field">
                                            <span>拍摄时间</span>
                                            <input value={photoDate()} onInput={(event) => setPhotoDate(event.currentTarget.value)} placeholder="2026-01-18T15:42:00+08:00" />
                                        </label>
                                        <label class="admin-field">
                                            <span>城市</span>
                                            <input value={photoCity()} onInput={(event) => setPhotoCity(event.currentTarget.value)} />
                                        </label>
                                    </div>
                                    <label class="admin-field">
                                        <span>所属相册</span>
                                        <select value={photoAlbumId()} onChange={(event) => setPhotoAlbumId(event.currentTarget.value)}>
                                            <option value="">不归入相册（保留当前可见性）</option>
                                            <For each={albums()}>
                                                {(album) => (
                                                    <option value={album.id}>
                                                        {album.title}（{album.visibility === 'public' ? '公开' : '私密'}）
                                                    </option>
                                                )}
                                            </For>
                                        </select>
                                    </label>
                                    <div class="admin-modal-foot">
                                        <button type="button" class="admin-btn" onClick={() => setEditingPhoto(null)}>
                                            取消
                                        </button>
                                        <button type="submit" class="admin-btn is-primary" disabled={busy()}>
                                            {busy() ? '保存中…' : '保存修改'}
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                )}
            </Show>
        </div>
    );
}
