import { describe, expect, it } from 'vitest';

import { normalizeManifest } from '../../scripts/lib/sources/photos.mjs';

const baseAlbum = { id: 'alb_public', slug: 'public', title: '公开', visibility: 'public' };

function manifestWith(video: unknown) {
    return {
        rev: 1,
        generatedAt: '2026-12-18T00:00:00.000Z',
        albums: [baseAlbum],
        photos: [
            {
                id: 'ph_1',
                albumIds: ['alb_public'],
                albumSlugs: ['public'],
                width: 1000,
                height: 1000,
                originalUrl: 'https://cdn.test/photos/pub/a.jpg',
                thumbUrl: 'https://cdn.test/photos/pub/a-thumb.webp',
                visibility: 'public',
                video
            }
        ]
    };
}

describe('photos 源：动态照片 video 字段白名单', () => {
    it('合法 Motion Photo 保留整数 offset/size 与可选时间戳', () => {
        const out = normalizeManifest(manifestWith({ type: 'motion-photo', offset: 3000, size: 9000, presentationTimestamp: 1200 }));
        expect(out.photos[0].video).toEqual({ type: 'motion-photo', offset: 3000, size: 9000, presentationTimestamp: 1200 });
    });

    it('合法 Live Photo 保留 http(s) videoUrl', () => {
        const out = normalizeManifest(manifestWith({ type: 'live-photo', videoUrl: 'https://cdn.test/photos/pub/video.mov' }));
        expect(out.photos[0].video).toEqual({ type: 'live-photo', videoUrl: 'https://cdn.test/photos/pub/video.mov' });
    });

    it('枚举非法、非整数、负偏移、空 size、非 http URL 一律丢弃', () => {
        for (const bad of [
            null,
            {},
            { type: 'other' },
            { type: 'motion-photo', offset: -1, size: 9000 },
            { type: 'motion-photo', offset: 1.5, size: 9000 },
            { type: 'motion-photo', offset: 0, size: 0 },
            { type: 'motion-photo', offset: 0, size: '9000' },
            { type: 'live-photo', videoUrl: 'javascript:alert(1)' },
            { type: 'live-photo', videoUrl: 'photos/priv/x.mov' }
        ]) {
            const out = normalizeManifest(manifestWith(bad));
            expect(out.photos[0]).not.toHaveProperty('video');
        }
    });
});
