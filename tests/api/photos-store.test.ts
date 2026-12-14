import { describe, expect, it } from 'vitest';

import {
    albumBySlug,
    albumScopeAllowed,
    exifSummary,
    photoAspectRatio,
    photoCamera,
    photoDateLabel,
    photoFilters,
    photoYear,
    photosForAlbum,
    publicAlbums,
    publicPhotos,
    totalPhotoCount,
} from '../../src/api/stores/photos';
import type { PhotoItem } from '../../src/lib/photos/types';

const FIXTURE_PHOTOS: PhotoItem[] = [
    {
        id: 'ph_fixture_1',
        albumIds: ['alb_daily'],
        albumSlugs: ['daily'],
        title: '晨光',
        width: 4032,
        height: 3024,
        dateTaken: '2026-10-12T08:15:00.000Z',
        exif: {
            make: 'Apple',
            model: 'iPhone 16 Pro',
            fNumber: 1.78,
            exposureTime: '1/1250',
            iso: 64,
            focalLength: '24mm'
        },
        originalUrl: 'https://photos.example.com/1.jpg',
        thumbUrl: 'https://photos.example.com/1-thumb.webp',
        visibility: 'public'
    },
    {
        id: 'ph_fixture_2',
        albumIds: [],
        albumSlugs: [],
        title: '街角',
        width: 6000,
        height: 4000,
        dateTaken: '2025-11-03T17:30:00.000Z',
        exif: {
            make: 'SONY',
            model: 'ILCE-7M4',
            fNumber: 2.8,
            exposureTime: '1/250',
            iso: 400,
            focalLength: '35mm'
        },
        originalUrl: 'https://photos.example.com/2.jpg',
        thumbUrl: 'https://photos.example.com/2-thumb.webp',
        visibility: 'public'
    }
];

describe('photos store：公开相册数据', () => {
    it('只暴露公开相册与公开照片', () => {
        expect(Array.isArray(publicAlbums)).toBe(true);
        expect(Array.isArray(publicPhotos)).toBe(true);
        expect(totalPhotoCount()).toBe(publicPhotos.length);
        for (const photo of publicPhotos) {
            expect(photo.visibility).toBe('public');
            expect(Array.isArray(photo.albumIds)).toBe(true);
        }
    });

    it('按 slug 找相册并返回其照片', () => {
        expect(albumBySlug('__nonexistent_album_slug__')).toBeUndefined();
        for (const album of publicAlbums) {
            const found = albumBySlug(album.slug);
            expect(found?.id).toBe(album.id);
            const photos = photosForAlbum(album);
            expect(photos.every((photo) => photo.albumIds.includes(album.id))).toBe(true);
        }
    });

    it('相册闸门：未归类放行，只属于非公开相册的丢弃', () => {
        const allowed = new Set(['alb_public']);
        expect(albumScopeAllowed([], allowed)).toBe(true);
        expect(albumScopeAllowed(['alb_public'], allowed)).toBe(true);
        expect(albumScopeAllowed(['alb_public', 'alb_private'], allowed)).toBe(true);
        expect(albumScopeAllowed(['alb_private'], allowed)).toBe(false);
    });

    it('年份 / 相机筛选值来自真实 EXIF', () => {
        const filters = photoFilters(FIXTURE_PHOTOS);
        expect(filters.years).toEqual(['2026', '2025']);
        expect(filters.cameras.some((camera) => camera.includes('iPhone'))).toBe(true);
        expect(filters.cameras.some((camera) => camera.includes('SONY'))).toBe(true);
    });

    it('日期、相机、光圈/快门摘要可读', () => {
        const photo = FIXTURE_PHOTOS[0];
        expect(photoDateLabel(photo)).toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
        expect(photoYear(photo)).toBe('2026');
        expect(photoCamera(photo)).toContain('iPhone');
        expect(exifSummary(photo)).toMatch(/f\//);
        expect(photoAspectRatio(photo)).toBeGreaterThan(0);
    });
});
