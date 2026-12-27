import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
    PASSWORD_FIELD,
    addPhotoTag,
    albumFormFromAlbum,
    appendBatchTags,
    buildAlbumSavePayload,
    buildPhotoSavePayload,
    emptyAlbumForm,
    emptyPhotoForm,
    photoFormFromPhoto,
    removeBatchTag,
    removePhotoTagAt,
    tagBadge,
    tagsOfPhoto
} from '../../src/components/photos/admin/forms';
import {
    albumNamesOf,
    autoAlbumSlug,
    exifRowsOf,
    nextSelectionState,
    normalizeEndpoint,
    snapshotUploadAlbumId,
    sortAdminPhotos,
    uniqueAlbumSlugFromTaken
} from '../../src/components/photos/admin/view-model';
import { bindAdminKeyboard, resolveAdminKeyAction } from '../../src/components/photos/admin/keyboard';
import type { Album, Photo } from '../../src/components/photos/admin/types';

const album = (patch: Partial<Album> = {}): Album => ({
    id: 'a1',
    slug: 'travel',
    title: '旅行',
    visibility: 'private',
    ...patch
});

const photo = (patch: Partial<Photo> = {}): Photo => ({
    id: 'p1',
    visibility: 'public',
    bucket: 'public',
    albumIds: [],
    ...patch
});

describe('photo-admin forms.ts', () => {
    it('empty forms 与 photoFormFromPhoto 字段映射一致', () => {
        expect(emptyPhotoForm().tags).toEqual([]);
        expect(emptyAlbumForm().visibility).toBe('private');
        const p = photo({
            title: '山',
            caption: '雾',
            dateTaken: '2026-05-01T12:30:00.000Z',
            city: '杭州',
            albumIds: ['a2'],
            sortOrder: 0,
            exposeGps: true,
            tags: ['自然', '']
        });
        const form = photoFormFromPhoto(p);
        expect(form.title).toBe('山');
        expect(form.albumId).toBe('a2');
        expect(form.sortOrder).toBe('0');
        expect(form.exposeGps).toBe(true);
        expect(form.tags).toEqual(['自然']);
        // photo.album.id 优先于 albumIds[0]
        expect(photoFormFromPhoto(photo({ album: { id: 'a9', slug: 's', title: 't', visibility: 'private' }, albumIds: ['a2'] })).albumId).toBe('a9');
        // 无 sortOrder 时为空串而不是 '0'
        expect(photoFormFromPhoto(photo()).sortOrder).toBe('');
    });

    it('buildPhotoSavePayload 仅在相册或标签变化时附带对应字段', () => {
        const p = photo({ albumIds: ['a1'], tags: ['AI'] });
        const base = photoFormFromPhoto(p);
        base.title = '新标题';
        base.sortOrder = 'abc';
        const body = buildPhotoSavePayload(p, base);
        expect(body.title).toBe('新标题');
        expect(body.sortOrder).toBe(0);
        expect(body.dateTaken).toBeNull();
        expect('albumId' in body).toBe(false);
        expect('tags' in body).toBe(false);

        const changed = buildPhotoSavePayload(p, { ...base, albumId: 'a2', tags: ['手工'] });
        expect(changed.albumId).toBe('a2');
        expect(changed.tags).toEqual(['手工']);
    });

    it('tagBadge / tagsOfPhoto 优先级与兜底', () => {
        expect(tagsOfPhoto(photo({ tags: ['x', ''] }))).toEqual(['x']);
        expect(tagBadge(photo({ tagStatus: 'failed', tagSource: 'ai' }))).toBe('打标失败');
        expect(tagBadge(photo({ tagStatus: 'pending' }))).toBe('待打标');
        expect(tagBadge(photo({ tagStatus: 'processing' }))).toBe('待打标');
        expect(tagBadge(photo({ tagSource: 'manual' }))).toBe('手工');
        expect(tagBadge(photo({ tagSource: 'xmp' }))).toBe('XMP');
        expect(tagBadge(photo({ tagSource: 'ai' }))).toBe('AI');
        expect(tagBadge(photo())).toBe('');
    });

    it('addPhotoTag / removePhotoTagAt 归一、去重与上限', () => {
        expect(addPhotoTag([], '  山   海  ')).toEqual(['山 海']);
        expect(addPhotoTag(['Cat'], 'cat')).toEqual(['Cat']);
        expect(addPhotoTag(['a'], '   ')).toEqual(['a']);
        expect(addPhotoTag([], 'x'.repeat(40))[0]).toHaveLength(32);
        const ten = Array.from({ length: 10 }, (_, i) => `t${i}`);
        expect(addPhotoTag(ten, 't11')).toEqual(ten);
        expect(removePhotoTagAt(['a', 'b', 'c'], 1)).toEqual(['a', 'c']);
    });

    it('albumFormFromAlbum 与 buildAlbumSavePayload（口令与排序权重规则）', () => {
        const a = album({ visibility: 'public', sortOrder: 0, exposeGps: true });
        const form = albumFormFromAlbum(a);
        expect(form.sortOrder).toBe('0');
        expect(form.passphrase).toBe('');
        expect(buildAlbumSavePayload({ ...form, passphrase: '' })).not.toHaveProperty('password');
        const saved = buildAlbumSavePayload({ ...form, passphrase: 'secret', sortOrder: '' });
        expect(saved).not.toHaveProperty('sortOrder');
        expect(saved[PASSWORD_FIELD]).toBe('secret');
        expect(PASSWORD_FIELD).toBe('password');
    });

    it('appendBatchTags / removeBatchTag 支持多分隔符并去重', () => {
        const start = { mode: 'keep' as const, value: [] as string[] };
        const r1 = appendBatchTags(start, '猫, 狗、猫\n鸟');
        expect(r1.added).toBe(true);
        expect(r1.draft.mode).toBe('append');
        expect(r1.draft.value).toEqual(['猫', '狗', '鸟']);
        const r2 = appendBatchTags({ mode: 'replace', value: ['猫'] }, '猫');
        expect(r2.draft.mode).toBe('replace');
        expect(r2.draft.value).toEqual(['猫']);
        expect(appendBatchTags(start, '  ').added).toBe(false);
        expect(removeBatchTag({ mode: 'append', value: ['Cat', 'dog'] }, 'cat').value).toEqual(['dog']);
    });
});

describe('photo-admin view-model.ts', () => {
    it('normalizeEndpoint 生产仅同源，开发额外允许本机 http', () => {
        expect(normalizeEndpoint('/photos-api/', false)).toBe('/photos-api');
        expect(normalizeEndpoint('//evil.example', true)).toBeNull();
        expect(normalizeEndpoint(String.raw`/\example.com`, true)).toBeNull();
        expect(normalizeEndpoint(String.raw`https://evil.example\@127.0.0.1`, true)).toBeNull();
        expect(normalizeEndpoint('javascript:alert(1)', true)).toBeNull();
        expect(normalizeEndpoint('http://127.0.0.1:8787/api', false)).toBeNull();
        expect(normalizeEndpoint('http://127.0.0.1:8787/api', true)).toBe('http://127.0.0.1:8787/api');
        expect(normalizeEndpoint('https://localhost/api/', true)).toBe('https://localhost/api');
        expect(normalizeEndpoint('https://evil.example/api', true)).toBeNull();
        expect(normalizeEndpoint('   ', true)).toBeNull();
    });

    it('uniqueAlbumSlugFromTaken 与 autoAlbumSlug 冲突递增和中文回退', () => {
        expect(uniqueAlbumSlugFromTaken('trip', ['other'])).toBe('trip');
        expect(uniqueAlbumSlugFromTaken('trip', ['trip', 'trip-2'])).toBe('trip-3');
        const full = Array.from({ length: 100 }, (_, i) => (i === 0 ? 'trip' : `trip-${i + 1}`));
        expect(uniqueAlbumSlugFromTaken('trip', full, 'zz99')).toBe('trip-zz99');
        expect(uniqueAlbumSlugFromTaken('a'.repeat(63), ['a'.repeat(63), `${'a'.repeat(60)}-2`])).toBe(`${'a'.repeat(60)}-3`);

        expect(autoAlbumSlug('My Trip!', [], '', () => 'fb')).toEqual({ slug: 'my-trip', fallbackBase: '' });
        const zh1 = autoAlbumSlug('杭州游', [], '', () => 'album-20261227-abcd');
        expect(zh1).toEqual({ slug: 'album-20261227-abcd', fallbackBase: 'album-20261227-abcd' });
        const zh2 = autoAlbumSlug('上海游', [zh1.slug], zh1.fallbackBase, () => 'should-not-use');
        expect(zh2.fallbackBase).toBe('album-20261227-abcd');
        expect(zh2.slug).toBe('album-20261227-abcd-2');
    });

    it('sortAdminPhotos 三种排序键与升降序且不修改原数组', () => {
        const list = [
            photo({ id: 'b', sortOrder: 2, dateTaken: '2026-02-01' }),
            photo({ id: 'a', sortOrder: 10, dateTaken: 'invalid' }),
            photo({ id: 'c', sortOrder: undefined, dateTaken: '2026-01-01' })
        ];
        expect(sortAdminPhotos(list, 'sortOrder', 'desc').map((p) => p.id)).toEqual(['a', 'b', 'c']);
        expect(sortAdminPhotos(list, 'sortOrder', 'asc').map((p) => p.id)).toEqual(['c', 'b', 'a']);
        expect(sortAdminPhotos(list, 'dateTaken', 'desc').map((p) => p.id)).toEqual(['b', 'c', 'a']);
        expect(list[0].id).toBe('b');
    });

    it('nextSelectionState 普通点选与 Shift 双向范围选择', () => {
        const ids = ['p1', 'p2', 'p3', 'p4'];
        expect(nextSelectionState([], ids, 'p2', false, -1)).toEqual({ selected: ['p2'], lastClicked: 1 });
        expect(nextSelectionState(['p2'], ids, 'p2', false, 1)).toEqual({ selected: [], lastClicked: 1 });
        // 正向 shift 追加且不改变锚点
        expect(nextSelectionState(['p2'], ids, 'p4', true, 1)).toEqual({ selected: ['p2', 'p3', 'p4'], lastClicked: 1 });
        // 反向 shift
        expect(nextSelectionState([], ids, 'p1', true, 2)).toEqual({ selected: ['p1', 'p2', 'p3'], lastClicked: 2 });
        // 无有效锚点时按普通点选并更新锚点
        expect(nextSelectionState(['p1'], ids, 'p3', true, -1)).toEqual({ selected: ['p1', 'p3'], lastClicked: 2 });
        // 未知 id 不报错
        expect(nextSelectionState(['p1'], ids, 'missing', false, 0).lastClicked).toBe(-1);
    });

    it('snapshotUploadAlbumId 与 albumNamesOf', () => {
        const known = new Set(['a1']);
        expect(snapshotUploadAlbumId('album', 'a1', 'other', known)).toBe('a1');
        expect(snapshotUploadAlbumId('all', '', 'a1', known)).toBe('a1');
        expect(snapshotUploadAlbumId('all', '', 'deleted', known)).toBe('');
        expect(snapshotUploadAlbumId('all', '', '', known)).toBe('');
        expect(albumNamesOf(photo({ albumIds: ['a1'] }), new Map([['a1', album()]]))).toBe('旅行');
        expect(albumNamesOf(photo({ albumIds: ['missing'] }), new Map())).toBe('未归类');
    });

    it('exifRowsOf 汇总相机参数、尺寸、日期与脱敏 GPS', () => {
        const rows = exifRowsOf(
            photo({
                id: 'ph1',
                width: 4000,
                height: 3000,
                size: 2048,
                dateTaken: '2026-03-04T10:00:00Z',
                createdAt: '2026-03-05T10:00:00Z',
                exposeGps: false,
                gps: { lat: 30.123456, lng: 120.654321 },
                exif: { make: 'FUJIFILM', model: 'X-T5', lens: 'XF35', fNumber: 2, exposureTime: '1/125', iso: 400, focalLength: '35mm' }
            })
        );
        const map = new Map(rows);
        expect(map.get('相机')).toBe('FUJIFILM X-T5');
        expect(map.get('光圈')).toBe('f/2');
        expect(map.get('分辨率')).toBe('4000 × 3000');
        expect(map.get('文件大小')).toBe('2 KB');
        expect(map.get('GPS')).toBe('30.1235, 120.6543（不公开）');
        expect(map.get('照片 ID')).toBe('ph1');
        expect(exifRowsOf(photo({ gps: { lat: 1, lng: 2 }, exposeGps: true })).some(([k, v]) => k === 'GPS' && v.includes('（公开）'))).toBe(true);
        expect(exifRowsOf(null)).toEqual([]);
    });
});

describe('photo-admin keyboard.ts', () => {
    const baseState = {
        confirmOpen: false,
        albumModalOpen: false,
        batchEditOpen: false,
        uploadOpen: false,
        inspectorOpen: false
    };

    it('Esc 按确认 → 相册 → 批量编辑 → 上传 → 检视器顺序分层关闭', () => {
        const allOpen = {
            confirmOpen: true,
            albumModalOpen: true,
            batchEditOpen: true,
            uploadOpen: true,
            inspectorOpen: true
        };
        expect(resolveAdminKeyAction({ key: 'Escape' }, allOpen)).toBe('close-confirm');
        expect(resolveAdminKeyAction({ key: 'Escape' }, { ...allOpen, confirmOpen: false })).toBe('close-album-modal');
        expect(resolveAdminKeyAction({ key: 'Escape' }, { ...allOpen, confirmOpen: false, albumModalOpen: false })).toBe('close-batch-edit');
        expect(
            resolveAdminKeyAction({ key: 'Escape' }, { ...allOpen, confirmOpen: false, albumModalOpen: false, batchEditOpen: false })
        ).toBe('close-upload');
        expect(resolveAdminKeyAction({ key: 'Escape' }, { ...baseState, inspectorOpen: true })).toBe('close-inspector');
        expect(resolveAdminKeyAction({ key: 'Escape' }, baseState)).toBeNull();
    });

    it('方向键仅在检视器打开且非输入态时生效', () => {
        expect(resolveAdminKeyAction({ key: 'ArrowLeft' }, { ...baseState, inspectorOpen: true })).toBe('inspector-prev');
        expect(resolveAdminKeyAction({ key: 'ArrowRight' }, { ...baseState, inspectorOpen: true })).toBe('inspector-next');
        expect(resolveAdminKeyAction({ key: 'ArrowRight' }, baseState)).toBeNull();
        for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
            expect(resolveAdminKeyAction({ key: 'ArrowRight', target: { tagName } }, { ...baseState, inspectorOpen: true })).toBeNull();
        }
        expect(
            resolveAdminKeyAction({ key: 'ArrowLeft', target: { tagName: 'DIV', isContentEditable: true } }, { ...baseState, inspectorOpen: true })
        ).toBeNull();
    });

    it('bindAdminKeyboard 解绑后不再触发', () => {
        const listeners = new Set<(e: unknown) => void>();
        const fakeDoc = {
            addEventListener: (_type: string, fn: (e: unknown) => void) => {
                listeners.add(fn);
            },
            removeEventListener: (_type: string, fn: (e: unknown) => void) => {
                listeners.delete(fn);
            }
        };
        const handler = vi.fn();
        const unbind = bindAdminKeyboard(fakeDoc as unknown as Pick<Document, 'addEventListener' | 'removeEventListener'>, handler);
        expect(listeners.size).toBe(1);
        for (const fn of listeners) fn({ key: 'Escape' });
        expect(handler).toHaveBeenCalledTimes(1);
        unbind();
        expect(listeners.size).toBe(0);
    });
});

describe('photo-admin 安全与结构契约', () => {
    it('后台源码零 localStorage、零 as any / @ts-nocheck，AdminApp 保持轻量主壳', () => {
        const root = join(process.cwd(), 'src/components/photos');
        const adminFiles = [
            join(root, 'AdminApp.tsx'),
            ...readdirSync(join(root, 'admin'))
                .filter((name) => /\.(ts|tsx)$/.test(name))
                .map((name) => join(root, 'admin', name))
        ];
        for (const file of adminFiles) {
            const text = readFileSync(file, 'utf8');
            expect(/localStorage\s*[.[\s]/.test(text) || /\blocalStorage\b\s*\./.test(text), `${file} 不得调用 localStorage API`).toBe(false);
            expect(text.includes('as any'), `${file} 不得含 as any`).toBe(false);
            expect(text.includes('@ts-nocheck'), `${file} 不得含 @ts-nocheck`).toBe(false);
        }
        const shell = readFileSync(join(root, 'AdminApp.tsx'), 'utf8').split('\n').length;
        expect(shell).toBeLessThanOrEqual(600);
    });
});
