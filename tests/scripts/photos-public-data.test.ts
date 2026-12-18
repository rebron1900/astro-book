import { describe, expect, it } from 'vitest';

import { checkPhotosManifest, scanPhotoLeaks } from '../../scripts/check-public-data.mjs';

const PUBLIC_MANIFEST = {
    rev: 1,
    generatedAt: '2026-12-11T07:00:00.000Z',
    albums: [{ id: 'alb_1', slug: 'one', title: '一', visibility: 'public' }],
    photos: [
        {
            id: 'ph_1',
            albumIds: ['alb_1'],
            albumSlugs: ['one'],
            width: 1600,
            height: 1067,
            originalUrl: 'https://cdn.test/photos/pub/a.jpg',
            thumbUrl: 'https://cdn.test/photos/pub/a-thumb.webp',
            visibility: 'public'
        }
    ]
};

describe('check-public-data：相册隐私闸门', () => {
    it('合法公开清单通过', () => {
        const result = checkPhotosManifest(PUBLIC_MANIFEST);
        expect(result.ok).toBe(true);
        expect(result.errors).toEqual([]);
        expect(result).toMatchObject({ albums: 1, photos: 1 });
    });

    it('未归入相册的公开照片通过校验（albumIds/albumSlugs 为空）', () => {
        const manifest = structuredClone(PUBLIC_MANIFEST);
        manifest.photos[0].albumIds = [];
        manifest.photos[0].albumSlugs = [];
        const result = checkPhotosManifest(manifest);
        expect(result.ok).toBe(true);
        expect(result.errors).toEqual([]);
    });

    it('非 public 相册/照片被拒绝', () => {
        const manifest = structuredClone(PUBLIC_MANIFEST);
        manifest.albums[0].visibility = 'private';
        manifest.photos[0].visibility = 'private';
        const result = checkPhotosManifest(manifest);
        expect(result.ok).toBe(false);
        expect(result.errors.join('\n')).toMatch(/visibility=private/);
    });

    it('照片引用非公开相册被拒绝', () => {
        const manifest = structuredClone(PUBLIC_MANIFEST);
        manifest.photos[0].albumIds = ['alb_missing'];
        const result = checkPhotosManifest(manifest);
        expect(result.ok).toBe(false);
        expect(result.errors.join('\n')).toMatch(/引用了非公开相册/);
    });

    it('内部 key / 私有桶 / 签名 URL 被拒绝', () => {
        const withKey = structuredClone(PUBLIC_MANIFEST) as Record<string, any>;
        withKey.photos[0].originalKey = 'photos/priv/x/orig.jpg';
        expect(checkPhotosManifest(withKey).ok).toBe(false);

        const withVideoKey = structuredClone(PUBLIC_MANIFEST) as Record<string, any>;
        withVideoKey.photos[0].videoKey = 'photos/pub/2026/12/ph_1/video.mov';
        const videoKeyResult = checkPhotosManifest(withVideoKey);
        expect(videoKeyResult.ok).toBe(false);
        expect(videoKeyResult.errors.join('\n')).toMatch(/videoKey/);

        const withSignature = structuredClone(PUBLIC_MANIFEST);
        withSignature.photos[0].thumbUrl = 'https://r2.cloudflarestorage.com/bucket/key?X-Amz-Signature=abc';
        const result = checkPhotosManifest(withSignature);
        expect(result.ok).toBe(false);
        expect(result.errors.join('\n')).toMatch(/X-Amz-Signature|r2\.cloudflarestorage\.com/);
    });

    it('scanPhotoLeaks 能在任意文本里发现私密标记', () => {
        expect(scanPhotoLeaks('prefix photos/priv/album/x.jpg')).toContain('photos/priv/');
        expect(scanPhotoLeaks('https://r2.cloudflarestorage.com/bucket')).toContain('r2.cloudflarestorage.com');
        expect(scanPhotoLeaks('?X-Amz-Signature=deadbeef')).toContain('X-Amz-Signature');
        expect(scanPhotoLeaks('https://cdn.test/photos/pub/a.jpg')).toEqual([]);
    });
});
