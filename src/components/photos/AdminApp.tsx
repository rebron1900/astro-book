/**
 * /photos/admin/ 的 SolidJS 交互岛。
 *
 * 只在后台路由按需加载；exifr / thumbhash / Canvas 预处理都在这里，
 * 不进入公开相册页的首屏包体。
 *
 * 登录态只写 sessionStorage（绝不 localStorage）；最终切同源 /photos-api 反代时，
 * 后端也接受 HttpOnly Cookie，这里继续用 Bearer 即可零返工。
 */
import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import exifr from 'exifr';
import { rgbaToThumbHash } from 'thumbhash';

const DEFAULT_API_BASE =
    ((import.meta.env.PUBLIC_PHOTOS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') ||
    'https://less.190102.xyz:4433/api/photos';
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
    const [albumForm, setAlbumForm] = createSignal<AlbumForm>(emptyAlbumForm());
    const [editingAlbumId, setEditingAlbumId] = createSignal('');
    const [uploads, setUploads] = createSignal<UploadItem[]>([]);
    const [dragActive, setDragActive] = createSignal(false);

    const [editingPhoto, setEditingPhoto] = createSignal<Photo | null>(null);
    const [photoTitle, setPhotoTitle] = createSignal('');
    const [photoCaption, setPhotoCaption] = createSignal('');
    const [photoDate, setPhotoDate] = createSignal('');
    const [photoCity, setPhotoCity] = createSignal('');

    const [restoreKey, setRestoreKey] = createSignal('backups/latest.json');
    const [restoreConfirm, setRestoreConfirm] = createSignal('');

    const selectedAlbum = createMemo(() => albums().find((album) => album.id === selectedAlbumId()) || null);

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
        note('已退出');
    }

    async function loadAll() {
        const [albumResult, photoResult] = await Promise.all([
            request<{ albums: Album[] }>('/admin/albums'),
            request<{ photos: Photo[] }>('/admin/photos?limit=200')
        ]);
        setAlbums(albumResult.albums || []);
        setPhotos(photoResult.photos || []);
        const current = selectedAlbumId();
        if (!current && albumResult.albums?.length) {
            setSelectedAlbumId(albumResult.albums[0].id);
        }
    }

    async function refreshPhotos() {
        const query = selectedAlbumId() ? `?albumId=${encodeURIComponent(selectedAlbumId())}&limit=200` : '?limit=200';
        const result = await request<{ photos: Photo[] }>(`/admin/photos${query}`);
        setPhotos(result.photos || []);
    }

    function startCreateAlbum() {
        setEditingAlbumId('');
        setAlbumForm(emptyAlbumForm());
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
                    albumId,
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
                    albumId,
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
        const albumId = selectedAlbumId();
        if (!albumId) {
            note('先在左侧选择一个相册，再上传照片', 'error');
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
        await Promise.all(workers);
        await loadAll();
        note('上传任务已结束，检查下方结果');
    }

    function startEditPhoto(photo: Photo) {
        setEditingPhoto(photo);
        setPhotoTitle(photo.title || '');
        setPhotoCaption(photo.caption || '');
        setPhotoDate(photo.dateTaken || '');
        setPhotoCity(photo.city || '');
    }

    async function savePhoto(event: Event) {
        event.preventDefault();
        const photo = editingPhoto();
        if (!photo) return;
        setBusy(true);
        try {
            await request(`/admin/photos/${encodeURIComponent(photo.id)}`, {
                method: 'PATCH',
                body: {
                    title: photoTitle(),
                    caption: photoCaption(),
                    dateTaken: photoDate() || null,
                    city: photoCity()
                }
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
        <div class="admin-root">
            <header class="admin-header">
                <div>
                    <h1>相册管理</h1>
                    <p class="admin-sub">
                        {apiBase()}
                        <button type="button" class="admin-link" onClick={() => setApiOverride(!apiOverride())}>
                            {apiOverride() ? '收起 API 设置' : '本地联调 API Base'}
                        </button>
                    </p>
                </div>
                <Show when={authed()}>
                    <div class="admin-header-actions">
                        <button type="button" class="admin-btn" disabled={busy()} onClick={() => void loadAll()}>
                            刷新
                        </button>
                        <button type="button" class="admin-btn" onClick={() => void logout()}>
                            退出
                        </button>
                    </div>
                </Show>
            </header>

            <Show when={apiOverride()}>
                <div class="admin-inline-form">
                    <label>
                        API Base
                        <input
                            type="url"
                            value={apiBase()}
                            onInput={(event) => saveApiBase(event.currentTarget.value)}
                            placeholder="http://127.0.0.1:8787/api/photos"
                        />
                    </label>
                    <p class="admin-hint">本地 Mock：http://127.0.0.1:8787/api/photos（口令见 photo-api/README.md）</p>
                </div>
            </Show>

            <Show when={message()}>
                <p class={messageKind() === 'error' ? 'admin-message is-error' : 'admin-message'}>{message()}</p>
            </Show>

            <Show when={!authChecked()}>
                <p class="admin-hint">正在检查登录态…</p>
            </Show>

            <Show when={authChecked() && !authed()}>
                <form class="admin-login" onSubmit={(event) => { event.preventDefault(); void login(); }}>
                    <h2>管理员登录</h2>
                    <label>
                        口令
                        <input
                            type="password"
                            value={password()}
                            onInput={(event) => setPassword(event.currentTarget.value)}
                            autocomplete="current-password"
                            required
                        />
                    </label>
                    <button type="submit" class="admin-btn is-primary" disabled={busy()}>
                        {busy() ? '验证中…' : '登录'}
                    </button>
                </form>
            </Show>

            <Show when={authed()}>
                <div class="admin-layout">
                    <aside class="admin-panel admin-albums">
                        <div class="admin-panel-head">
                            <h2>相册</h2>
                            <button type="button" class="admin-btn" onClick={startCreateAlbum}>
                                新建
                            </button>
                        </div>
                        <ul class="admin-album-list">
                            <For each={albums()}>
                                {(album) => (
                                    <li class={album.id === selectedAlbumId() ? 'is-active' : ''}>
                                        <button
                                            type="button"
                                            class="admin-album-select"
                                            onClick={() => {
                                                setSelectedAlbumId(album.id);
                                                void refreshPhotos();
                                            }}
                                        >
                                            <strong>{album.title}</strong>
                                            <span>
                                                {album.visibility === 'public' ? '公开' : album.visibility === 'owner_only' ? '仅主人' : '私密'} · {album.photoCount || 0} 张
                                            </span>
                                        </button>
                                        <div class="admin-row-actions">
                                            <button type="button" class="admin-link" onClick={() => startEditAlbum(album)}>
                                                编辑
                                            </button>
                                            <button type="button" class="admin-link is-danger" onClick={() => void deleteAlbum(album, true)}>
                                                删除
                                            </button>
                                        </div>
                                    </li>
                                )}
                            </For>
                            <Show when={albums().length === 0}>
                                <li class="admin-empty">还没有相册，先新建一个。</li>
                            </Show>
                        </ul>

                        <form class="admin-form" onSubmit={(event) => void saveAlbum(event)}>
                            <h3>{editingAlbumId() ? '编辑相册' : '新建相册'}</h3>
                            <label>
                                标题
                                <input
                                    value={albumForm().title}
                                    onInput={(event) => updateAlbumForm({ title: event.currentTarget.value })}
                                    required
                                />
                            </label>
                            <label>
                                Slug
                                <input
                                    value={albumForm().slug}
                                    onInput={(event) => updateAlbumForm({ slug: event.currentTarget.value })}
                                    placeholder="2026-winter"
                                    pattern="[a-z0-9][a-z0-9-]*"
                                    required
                                />
                            </label>
                            <label>
                                简介
                                <textarea
                                    rows={2}
                                    value={albumForm().description}
                                    onInput={(event) => updateAlbumForm({ description: event.currentTarget.value })}
                                />
                            </label>
                            <label>
                                可见性
                                <select
                                    value={albumForm().visibility}
                                    onChange={(event) => updateAlbumForm({ visibility: event.currentTarget.value as AlbumForm['visibility'] })}
                                >
                                    <option value="private">私密</option>
                                    <option value="public">公开</option>
                                    <option value="owner_only">仅主人</option>
                                </select>
                            </label>
                            <label class="admin-check">
                                <input
                                    type="checkbox"
                                    checked={albumForm().exposeGps}
                                    onChange={(event) => updateAlbumForm({ exposeGps: event.currentTarget.checked })}
                                />
                                公开清单保留脱敏 GPS
                            </label>
                            <label>
                                访问口令（可选）
                                <input
                                    type="password"
                                    value={albumForm().password}
                                    onInput={(event) => updateAlbumForm({ password: event.currentTarget.value })}
                                    placeholder={editingAlbumId() ? '留空表示不修改' : ''}
                                />
                            </label>
                            <div class="admin-form-actions">
                                <button type="submit" class="admin-btn is-primary" disabled={busy()}>
                                    保存
                                </button>
                                <Show when={editingAlbumId()}>
                                    <button type="button" class="admin-btn" onClick={startCreateAlbum}>
                                        取消编辑
                                    </button>
                                </Show>
                            </div>
                        </form>
                    </aside>

                    <main class="admin-main">
                        <section class="admin-panel">
                            <div class="admin-panel-head">
                                <h2>上传到：{selectedAlbum()?.title || '未选择相册'}</h2>
                            </div>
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
                                <p>把照片拖到这里，或</p>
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
                                <p class="admin-hint">浏览器端生成 600px WebP + ThumbHash + EXIF，然后直传 R2；最多 3 张并发。</p>
                            </div>

                            <Show when={uploads().length > 0}>
                                <ul class="admin-uploads">
                                    <For each={uploads()}>
                                        {(item) => (
                                            <li>
                                                <div class="admin-upload-head">
                                                    <span>{item.name}</span>
                                                    <span>{item.status}{item.error ? `：${item.error}` : ''}</span>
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
                            <div class="admin-panel-head">
                                <h2>照片</h2>
                                <span class="admin-hint">{photos().length} 张（当前筛选）</span>
                            </div>
                            <div class="admin-photo-grid">
                                <For each={photos()}>
                                    {(photo) => (
                                        <article class="admin-photo-card">
                                            <div class="admin-photo-thumb">
                                                {photo.thumbUrl ? <img src={photo.thumbUrl} alt="" loading="lazy" /> : <span />}
                                                <span class={photo.visibility === 'public' ? 'admin-badge is-public' : 'admin-badge'}>
                                                    {photo.visibility === 'public' ? '公开' : '私密'}
                                                </span>
                                            </div>
                                            <div class="admin-photo-body">
                                                <strong>{photo.title || '未命名'}</strong>
                                                <span class="admin-hint">{photo.album?.title || '未分类'} · {photo.dateTaken || '无拍摄时间'}</span>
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
                                <p class="admin-empty">这个相册还没有照片。</p>
                            </Show>
                        </section>

                        <Show when={editingPhoto()}>
                            {(photo) => (
                                <section class="admin-panel">
                                    <form class="admin-form" onSubmit={(event) => void savePhoto(event)}>
                                        <h3>编辑照片：{photo().id}</h3>
                                        <label>
                                            标题
                                            <input value={photoTitle()} onInput={(event) => setPhotoTitle(event.currentTarget.value)} />
                                        </label>
                                        <label>
                                            描述
                                            <textarea rows={3} value={photoCaption()} onInput={(event) => setPhotoCaption(event.currentTarget.value)} />
                                        </label>
                                        <label>
                                            拍摄时间
                                            <input value={photoDate()} onInput={(event) => setPhotoDate(event.currentTarget.value)} placeholder="2026-01-18T15:42:00+08:00" />
                                        </label>
                                        <label>
                                            城市
                                            <input value={photoCity()} onInput={(event) => setPhotoCity(event.currentTarget.value)} />
                                        </label>
                                        <div class="admin-form-actions">
                                            <button type="submit" class="admin-btn is-primary" disabled={busy()}>
                                                保存
                                            </button>
                                            <button type="button" class="admin-btn" onClick={() => setEditingPhoto(null)}>
                                                取消
                                            </button>
                                        </div>
                                    </form>
                                </section>
                            )}
                        </Show>

                        <section class="admin-panel">
                            <div class="admin-panel-head">
                                <h2>发布与备份</h2>
                            </div>
                            <div class="admin-actions-row">
                                <button type="button" class="admin-btn" disabled={busy()} onClick={() => void publish(false)}>
                                    保存并排队发布
                                </button>
                                <button type="button" class="admin-btn is-primary" disabled={busy()} onClick={() => void publish(true)}>
                                    立即发布
                                </button>
                                <button type="button" class="admin-btn" disabled={busy()} onClick={() => void backup()}>
                                    立即备份
                                </button>
                            </div>
                            <div class="admin-restore">
                                <h3>恢复元数据</h3>
                                <p class="admin-hint">恢复前会自动备份当前状态。确认词：RESTORE_OVERWRITE</p>
                                <label>
                                    快照 key
                                    <input value={restoreKey()} onInput={(event) => setRestoreKey(event.currentTarget.value)} />
                                </label>
                                <label>
                                    确认词
                                    <input value={restoreConfirm()} onInput={(event) => setRestoreConfirm(event.currentTarget.value)} placeholder="RESTORE_OVERWRITE" />
                                </label>
                                <button type="button" class="admin-btn is-danger" disabled={busy()} onClick={() => void restore()}>
                                    执行恢复
                                </button>
                            </div>
                        </section>
                    </main>
                </div>
            </Show>
        </div>
    );
}
