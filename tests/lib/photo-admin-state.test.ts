import { describe, expect, it } from 'vitest';

import { createAdminFilters } from '../../src/components/photos/admin/filter';
import {
    ADMIN_UI_STORAGE_KEY,
    defaultAdminUiState,
    parseAdminUiState,
    reconcileAdminUiState,
    serializeAdminUiState,
    type AdminUiState
} from '../../src/components/photos/admin/state';

const stateWith = (patch: Partial<AdminUiState> = {}): AdminUiState => ({ ...defaultAdminUiState(), ...patch });

describe('管理台 UI 状态记忆：存储键与默认值', () => {
    it('键名带 v1 版本', () => {
        expect(ADMIN_UI_STORAGE_KEY).toBe('photo-admin-ui-v1');
    });

    it('空值、坏 JSON、非对象、版本不符一律回默认', () => {
        const fallback = defaultAdminUiState();
        expect(parseAdminUiState(null)).toEqual(fallback);
        expect(parseAdminUiState(undefined)).toEqual(fallback);
        expect(parseAdminUiState('')).toEqual(fallback);
        expect(parseAdminUiState('{坏掉的json')).toEqual(fallback);
        expect(parseAdminUiState('"just a string"')).toEqual(fallback);
        expect(parseAdminUiState('[1,2,3]')).toEqual(fallback);
        expect(parseAdminUiState(JSON.stringify({ v: 2, sortKey: 'dateTaken' }))).toEqual(fallback);
    });

    it('序列化后解析可往返，且带 v:1', () => {
        const state = stateWith({
            view: { kind: 'album', albumId: 'a1' },
            filters: { ...createAdminFilters(), search: '海边', tags: ['日落'], tagMode: 'and', untagged: true },
            sortKey: 'dateTaken',
            sortDir: 'asc',
            layout: 'list',
            pageSize: 180,
            sidebarOpen: true,
            uploadAlbumId: 'a2',
            uploadVisibility: 'private'
        });
        const text = serializeAdminUiState(state);
        expect(JSON.parse(text).v).toBe(1);
        expect(parseAdminUiState(text)).toEqual(state);
    });
});

describe('管理台 UI 状态记忆：防御解析', () => {
    it('枚举越界回对应默认，不影响其余字段', () => {
        const parsed = parseAdminUiState(
            JSON.stringify({
                v: 1,
                view: { kind: 'nope' },
                sortKey: 'hacked',
                sortDir: 'sideways',
                layout: 'masonry',
                uploadVisibility: 'owner_only',
                filters: { visibility: 'friends', tagMode: 'xor', tagStatus: 'archived', tagSource: 'crystal' }
            })
        );
        expect(parsed.view).toEqual({ kind: 'all' });
        expect(parsed.sortKey).toBe('createdAt');
        expect(parsed.sortDir).toBe('desc');
        expect(parsed.layout).toBe('grid');
        expect(parsed.uploadVisibility).toBe('public');
        expect(parsed.filters.visibility).toBe('all');
        expect(parsed.filters.tagMode).toBe('or');
        expect(parsed.filters.tagStatus).toBe('');
        expect(parsed.filters.tagSource).toBe('');
    });

    it('view：album 缺 albumId 回全部；unassigned/maintenance 保留', () => {
        expect(parseAdminUiState(JSON.stringify({ v: 1, view: { kind: 'album' } })).view).toEqual({ kind: 'all' });
        expect(parseAdminUiState(JSON.stringify({ v: 1, view: { kind: 'album', albumId: 42 } })).view).toEqual({
            kind: 'all'
        });
        expect(parseAdminUiState(JSON.stringify({ v: 1, view: { kind: 'unassigned' } })).view).toEqual({
            kind: 'unassigned'
        });
        expect(parseAdminUiState(JSON.stringify({ v: 1, view: { kind: 'maintenance' } })).view).toEqual({
            kind: 'maintenance'
        });
    });

    it('filters.tags 只接受字符串数组，空串与大小写重复被清掉', () => {
        const parsed = parseAdminUiState(
            JSON.stringify({
                v: 1,
                filters: { tags: ['海边', 42, '', '  ', '海边', 'SUNSET', 'sunset', null] }
            })
        );
        expect(parsed.filters.tags).toEqual(['海边', 'SUNSET']);
        expect(parseAdminUiState(JSON.stringify({ v: 1, filters: { tags: '海边' } })).filters.tags).toEqual([]);
    });

    it('pageSize 必须是 60 的正整数倍（且不超上限），其余回 60', () => {
        for (const ok of [60, 120, 300, 12000]) {
            expect(parseAdminUiState(JSON.stringify({ v: 1, pageSize: ok })).pageSize).toBe(ok);
        }
        for (const bad of [0, -60, 59, 61, 120.5, '120', 12060, null, true]) {
            expect(parseAdminUiState(JSON.stringify({ v: 1, pageSize: bad })).pageSize, String(bad)).toBe(60);
        }
    });

    it('未知字段（含 token/passphrase）不进解析结果', () => {
        const parsed = parseAdminUiState(
            JSON.stringify({
                v: 1,
                token: 'should-not-survive',
                passphrase: 'nope',
                selected: ['p1'],
                inspectorId: 'p2',
                filters: { search: 'x', evilField: true }
            })
        );
        expect('token' in parsed).toBe(false);
        expect('passphrase' in parsed).toBe(false);
        expect('selected' in parsed).toBe(false);
        expect('inspectorId' in parsed).toBe(false);
        expect(parsed.filters.search).toBe('x');
        expect('evilField' in parsed.filters).toBe(false);
    });

    it('布尔与字符串字段类型不符时回默认', () => {
        const parsed = parseAdminUiState(
            JSON.stringify({ v: 1, sidebarOpen: 'yes', uploadAlbumId: 7, filters: { search: 9, untagged: 1 } })
        );
        expect(parsed.sidebarOpen).toBe(false);
        expect(parsed.uploadAlbumId).toBe('');
        expect(parsed.filters.search).toBe('');
        expect(parsed.filters.untagged).toBe(false);
    });
});

describe('管理台 UI 状态记忆：已删相册兜底', () => {
    const albumIds = ['a1', 'a2'];

    it('view 指向已删相册回全部；存在的原样保留（同引用）', () => {
        const kept = stateWith({ view: { kind: 'album', albumId: 'a1' } });
        expect(reconcileAdminUiState(kept, albumIds)).toBe(kept);

        const gone = stateWith({ view: { kind: 'album', albumId: 'gone' } });
        const next = reconcileAdminUiState(gone, albumIds);
        expect(next).not.toBe(gone);
        expect(next.view).toEqual({ kind: 'all' });
    });

    it('filters.albumId 指向已删相册清该维度；__unassigned__ 与空值保留', () => {
        const gone = stateWith({ filters: { ...createAdminFilters(), albumId: 'gone', search: '海' } });
        const next = reconcileAdminUiState(gone, albumIds);
        expect(next.filters.albumId).toBe('');
        expect(next.filters.search).toBe('海');

        const unassigned = stateWith({ filters: { ...createAdminFilters(), albumId: '__unassigned__' } });
        expect(reconcileAdminUiState(unassigned, albumIds)).toBe(unassigned);

        const empty = stateWith({ filters: { ...createAdminFilters(), albumId: '' } });
        expect(reconcileAdminUiState(empty, albumIds)).toBe(empty);
    });

    it('uploadAlbumId 指向已删相册清空；有效值保留', () => {
        expect(reconcileAdminUiState(stateWith({ uploadAlbumId: 'gone' }), albumIds).uploadAlbumId).toBe('');
        const kept = stateWith({ uploadAlbumId: 'a2' });
        expect(reconcileAdminUiState(kept, albumIds)).toBe(kept);
    });

    it('无相册时非相册 view 原样（同引用），接收 Set 亦可', () => {
        const state = stateWith({ view: { kind: 'unassigned' } });
        expect(reconcileAdminUiState(state, new Set<string>())).toBe(state);
    });
});
