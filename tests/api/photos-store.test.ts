import { describe, expect, it } from 'vitest';

import {
    albumBySlug,
    exifSummary,
    photoAspectRatio,
    photoCamera,
    photoDateLabel,
    photoFilters,
    photoYear,
    photosForAlbum,
    publicAlbums,
    publicPhotos,
    totalPhotoCount
} from '../../src/api/stores/photos';

describe('photos store：公开相册数据', () => {
    it('只暴露公开相册与公开照片', () => {
        expect(publicAlbums.length).toBeGreaterThanOrEqual(2);
        expect(publicPhotos.length).toBeGreaterThanOrEqual(4);
        expect(totalPhotoCount()).toBe(publicPhotos.length);
        for (const photo of publicPhotos) {
            expect(photo.visibility).toBe('public');
            expect(photo.albumIds.length).toBeGreaterThan(0);
        }
    });

    it('按 slug 找相册并返回其照片', () => {
        const album = albumBySlug('2026-daily');
        expect(album).toBeTruthy();
        if (!album) return;
        const photos = photosForAlbum(album);
        expect(photos.length).toBe(6);
        expect(photos.every((photo) => photo.albumIds.includes(album.id))).toBe(true);
    });

    it('年份 / 相机筛选值来自真实 EXIF', () => {
        const filters = photoFilters(publicPhotos);
        expect(filters.years).toContain('2026');
        expect(filters.cameras.some((camera) => camera.includes('iPhone'))).toBe(true);
        expect(filters.cameras.some((camera) => camera.includes('SONY'))).toBe(true);
    });

    it('日期、相机、光圈/快门摘要可读', () => {
        const photo = publicPhotos[0];
        expect(photoDateLabel(photo)).toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
        expect(photoYear(photo)).toBe('2026');
        expect(photoCamera(photo).length).toBeGreaterThan(0);
        expect(exifSummary(photo)).toMatch(/f\//);
        expect(photoAspectRatio(photo)).toBeGreaterThan(0);
    });
});
