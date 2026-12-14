import { describe, expect, it } from 'vitest';

import {
    fallbackAlbumSlug,
    fileOf,
    formatBytes,
    formatExposure,
    fromLocalInput,
    shortDate,
    slugifyTitle,
    titleFromFilename,
    toLocalInput,
    visibilityLabel
} from '../../src/components/photos/admin/format';

describe('管理台格式化', () => {
    it('文件名转标题：去扩展名、下划线与连字符变空格', () => {
        expect(titleFromFilename('IMG_20250504_071858.JPG')).toBe('IMG 20250504 071858');
        expect(titleFromFilename('cover.webp')).toBe('cover');
        expect(titleFromFilename('.hidden')).toBe('.hidden');
    });

    it('slug 只保留 ASCII；中文标题返回空串交给回退', () => {
        expect(slugifyTitle('Spring in Chengdu')).toBe('spring-in-chengdu');
        expect(slugifyTitle('Été à Paris')).toBe('ete-a-paris');
        expect(slugifyTitle('节气 · 大雪')).toBe('');
        expect(slugifyTitle('  --  ')).toBe('');
    });

    it('回退 slug 带日期与随机尾缀', () => {
        expect(fallbackAlbumSlug()).toMatch(/^album-\d{8}-[a-z0-9]{4}$/);
    });

    it('文件大小按 KB / MB 展示，空值不显示', () => {
        expect(formatBytes(undefined)).toBe('');
        expect(formatBytes(0)).toBe('');
        expect(formatBytes(900)).toBe('900 B');
        expect(formatBytes(2048)).toBe('2 KB');
        expect(formatBytes(3.5 * 1024 * 1024)).toBe('3.5 MB');
    });

    it('日期只取到天；本地输入框与 ISO 往返一致', () => {
        expect(shortDate('2026-10-12T08:15:00.000Z')).toBe('2026-10-12');
        expect(shortDate(null)).toBe('');
        const iso = '2026-10-12T08:15:00.000Z';
        expect(toLocalInput(iso)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
        expect(fromLocalInput(toLocalInput(iso))).toBe(iso);
        expect(fromLocalInput('')).toBeNull();
    });

    it('可见性与快门值文案', () => {
        expect(visibilityLabel('public')).toBe('公开');
        expect(visibilityLabel('owner_only')).toBe('仅主人');
        expect(visibilityLabel('private')).toBe('私密');
        expect(formatExposure('1/125')).toBe('1/125');
        expect(formatExposure(0.004)).toBe('1/250s');
        expect(formatExposure(2)).toBe('2s');
        expect(formatExposure(undefined)).toBe('');
    });

    it('fileOf 取原始 key 的文件名', () => {
        expect(fileOf({ originalKey: 'photos/pub/2026/12/a.jpg' } as never)).toBe('a.jpg');
        expect(fileOf({} as never)).toBe('');
    });
});
