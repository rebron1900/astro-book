/**
 * 管理台的状态形状：登录态、当前视图、相册弹窗与危险确认都是判别联合，
 * 不再是多个互相牵制的布尔/字符串信号。
 */
import type { Album } from './types';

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
