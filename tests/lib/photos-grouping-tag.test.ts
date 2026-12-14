import { describe, expect, it } from 'vitest';
import { groupPhotos } from '../../src/lib/vendor/photo-canvas/layouts/grouping';
import type { CanvasPhoto } from '../../src/lib/vendor/photo-canvas/types';

const canvasPhoto = (id: string, tags: string[], aspectRatio = 1.5): CanvasPhoto => ({
    id,
    aspectRatio,
    thumbnailUrl: `https://cdn.test/${id}.jpg`,
    thumbHash: null,
    dateTaken: '2026-03-01T10:00:00+08:00',
    camera: null,
    tags,
    place: null,
    album: null
});

describe('漫游画布按标签归组', () => {
    it('多标签照片同时进入各自标签群岛，并按照片数降序', () => {
        const photos = [canvasPhoto('a', ['海边', '日落']), canvasPhoto('b', ['海边']), canvasPhoto('c', ['城市'])];
        const groups = groupPhotos(photos, 'tag');
        expect(groups.map((group) => group.label)).toEqual(['海边', '日落', '城市']);
        expect(groups[0].photoIndexes).toEqual([0, 1]);
        expect(groups[1].photoIndexes).toEqual([0]);
        expect(groups[2].photoIndexes).toEqual([2]);
    });

    it('无标签照片归入「无标签」组', () => {
        const groups = groupPhotos([canvasPhoto('a', []), canvasPhoto('b', ['海边'])], 'tag');
        expect(groups.map((group) => group.label)).toContain('无标签');
        const missing = groups.find((group) => group.label === '无标签');
        expect(missing?.photoIndexes).toEqual([0]);
    });

    it('标签超过 60 组时保留高频组，其余并入「其他」', () => {
        const many = Array.from({ length: 61 }, (_, i) => canvasPhoto(`p${i}`, [`标签${i}`]));
        many.push(canvasPhoto('none', []));
        const groups = groupPhotos(many, 'tag');
        expect(groups).toHaveLength(60);
        expect(groups.some((group) => group.label === '其他')).toBe(true);
        expect(groups.some((group) => group.label === '无标签')).toBe(true);
    });
});
