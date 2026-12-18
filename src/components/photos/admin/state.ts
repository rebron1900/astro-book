/**
 * 管理台的状态形状：登录态、当前视图、相册弹窗与危险确认都是判别联合，
 * 不再是多个互相牵制的布尔/字符串信号。
 */
import { UNASSIGNED_ALBUM, createAdminFilters, type AdminFilters } from './filter';
import type { Album, AlbumVisibility, SortKey } from './types';

export type AuthState =
    | { phase: 'checking' }
    | { phase: 'guest' }
    | { phase: 'authed' };

export type AdminView =
    | { kind: 'all' }
    | { kind: 'unassigned' }
    | { kind: 'album'; albumId: string }
    | { kind: 'maintenance' };

export type AlbumModalState = { kind: 'closed' } | { kind: 'create' } | { kind: 'edit'; albumId: string };

export type ConfirmState =
    | { kind: 'album'; album: Album; mode: 'detach' | 'purge' }
    | { kind: 'photos'; ids: string[]; title: string };

export const INITIAL_AUTH: AuthState = { phase: 'checking' };
export const INITIAL_VIEW: AdminView = { kind: 'all' };
export const INITIAL_ALBUM_MODAL: AlbumModalState = { kind: 'closed' };

/* ---------------- 管理台 UI 状态记忆（sessionStorage，纯函数） ----------------
 *
 * 只存「视图型」状态：view / filters / sortKey / sortDir / layout / pageSize /
 * sidebarOpen / uploadAlbumId / uploadVisibility。
 * 刻意不存：token（仍只走原 TOKEN_KEY、不进 localStorage）、passphrase、
 * selected / inspector / photoForm 草稿（id 可能已过期，恢复会指向不存在的照片）。
 */

export const ADMIN_UI_STORAGE_KEY = 'photo-admin-ui-v1';
export const ADMIN_UI_STATE_VERSION = 1;
/** pageSize 是「已加载条数」，以 60 为步进累加；恢复时必须是 60 的正整数倍。 */
export const ADMIN_UI_PAGE_SIZE_STEP = 60;
export const ADMIN_UI_PAGE_SIZE_MAX = 12000;

export type AdminLayout = 'grid' | 'list';
export type AdminSortDir = 'asc' | 'desc';

export interface AdminUiState {
    view: AdminView;
    filters: AdminFilters;
    sortKey: SortKey;
    sortDir: AdminSortDir;
    layout: AdminLayout;
    pageSize: number;
    sidebarOpen: boolean;
    uploadAlbumId: string;
    uploadVisibility: 'public' | 'private';
}

export function defaultAdminUiState(): AdminUiState {
    return {
        view: { kind: 'all' },
        filters: createAdminFilters(),
        sortKey: 'createdAt',
        sortDir: 'desc',
        layout: 'grid',
        pageSize: ADMIN_UI_PAGE_SIZE_STEP,
        sidebarOpen: false,
        uploadAlbumId: '',
        uploadVisibility: 'public'
    };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const strOf = (value: unknown, max = 128): string => (typeof value === 'string' ? value.slice(0, max) : '');
const boolOf = (value: unknown): boolean => value === true;
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

function sanitizeView(value: unknown): AdminView {
    if (!isPlainObject(value)) return { kind: 'all' };
    if (value.kind === 'album') {
        const albumId = strOf(value.albumId);
        return albumId ? { kind: 'album', albumId } : { kind: 'all' };
    }
    if (value.kind === 'unassigned' || value.kind === 'maintenance') return { kind: value.kind };
    return { kind: 'all' };
}

function sanitizeTags(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of value) {
        if (typeof item !== 'string') continue;
        const tag = item.trim().slice(0, 64);
        if (!tag) continue;
        const key = tag.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(tag);
        if (out.length >= 50) break;
    }
    return out;
}

function sanitizeFilters(value: unknown): AdminFilters {
    const fallback = createAdminFilters();
    if (!isPlainObject(value)) return fallback;
    return {
        search: strOf(value.search, 200),
        albumId: strOf(value.albumId),
        visibility: oneOf(value.visibility, ['all', 'public', 'private'] as const, 'all'),
        year: strOf(value.year, 32),
        camera: strOf(value.camera),
        lens: strOf(value.lens),
        focal: strOf(value.focal, 32),
        rating: strOf(value.rating, 8),
        tags: sanitizeTags(value.tags),
        tagMode: oneOf(value.tagMode, ['or', 'and'] as const, 'or'),
        untagged: boolOf(value.untagged),
        tagStatus: oneOf(value.tagStatus, ['', 'done', 'pending', 'processing', 'failed'] as const, ''),
        tagSource: oneOf(value.tagSource, ['', 'ai', 'manual', 'xmp', 'none'] as const, '')
    };
}

function sanitizePageSize(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return ADMIN_UI_PAGE_SIZE_STEP;
    if (value <= 0 || value % ADMIN_UI_PAGE_SIZE_STEP !== 0 || value > ADMIN_UI_PAGE_SIZE_MAX) return ADMIN_UI_PAGE_SIZE_STEP;
    return value;
}

/** 防御性解析任意旧/坏存储值；解析失败一律回默认，未知字段忽略。 */
export function sanitizeAdminUiState(raw: unknown): AdminUiState {
    const fallback = defaultAdminUiState();
    if (!isPlainObject(raw)) return fallback;
    if ('v' in raw && raw.v !== ADMIN_UI_STATE_VERSION) return fallback;
    return {
        view: sanitizeView(raw.view),
        filters: sanitizeFilters(raw.filters),
        sortKey: oneOf(raw.sortKey, ['dateTaken', 'createdAt', 'sortOrder'] as const, 'createdAt'),
        sortDir: oneOf(raw.sortDir, ['asc', 'desc'] as const, 'desc'),
        layout: oneOf(raw.layout, ['grid', 'list'] as const, 'grid'),
        pageSize: sanitizePageSize(raw.pageSize),
        sidebarOpen: boolOf(raw.sidebarOpen),
        uploadAlbumId: strOf(raw.uploadAlbumId),
        uploadVisibility: oneOf(raw.uploadVisibility, ['public', 'private'] as const, 'public')
    };
}

export function parseAdminUiState(raw: string | null | undefined): AdminUiState {
    if (!raw) return defaultAdminUiState();
    try {
        return sanitizeAdminUiState(JSON.parse(raw) as unknown);
    } catch {
        return defaultAdminUiState();
    }
}

export function serializeAdminUiState(state: AdminUiState): string {
    return JSON.stringify({ v: ADMIN_UI_STATE_VERSION, ...sanitizeAdminUiState(state) });
}

/**
 * 与真实相册列表对齐：已删相册的 view 回「全部」，filters.albumId 指向已删相册
 * （UNASSIGNED_ALBUM 除外）则清该维度，uploadAlbumId 指向已删相册则清空目标。
 * 无变化时返回原引用，方便调用方避免无谓 set。
 */
export function reconcileAdminUiState(state: AdminUiState, albumIds: Iterable<string>): AdminUiState {
    const ids = albumIds instanceof Set ? albumIds : new Set(albumIds);
    const viewMissing = state.view.kind === 'album' && !ids.has(state.view.albumId);
    const filterAlbumId = state.filters.albumId;
    const filterMissing = Boolean(filterAlbumId) && filterAlbumId !== UNASSIGNED_ALBUM && !ids.has(filterAlbumId);
    const uploadMissing = Boolean(state.uploadAlbumId) && !ids.has(state.uploadAlbumId);
    if (!viewMissing && !filterMissing && !uploadMissing) return state;
    return {
        ...state,
        view: viewMissing ? { kind: 'all' } : state.view,
        filters: filterMissing ? { ...state.filters, albumId: '' } : state.filters,
        uploadAlbumId: uploadMissing ? '' : state.uploadAlbumId
    };
}

export type { AlbumVisibility };

/** 选中 id 集合化，列表渲染时不再逐项 includes（O(n²) → O(n)）。 */
export const selectedSetOf = (ids: string[]): Set<string> => new Set(ids);

/** 每个相册的照片数只遍历一次照片列表。 */
export function albumCountMapOf(photos: Array<{ albumIds?: string[] }>): Map<string, number> {
    const counts = new Map<string, number>();
    for (const photo of photos) {
        for (const id of photo.albumIds || []) counts.set(id, (counts.get(id) || 0) + 1);
    }
    return counts;
}
