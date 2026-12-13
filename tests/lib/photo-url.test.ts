import { describe, expect, it } from 'vitest';

import {
    albumFromSearch,
    photoIdFromSearch,
    photosUrlWithAlbum,
    photosUrlWithPhoto
} from '../../src/lib/utils/photo-url';

describe('相册主入口 URL', () => {
    const slugs = ['leiduomanying', 'neijiang-travel'];

    it('只接受存在的 album slug', () => {
        expect(albumFromSearch('?album=leiduomanying', slugs)).toBe('leiduomanying');
        expect(albumFromSearch('?album=missing', slugs)).toBe('');
        expect(albumFromSearch('', slugs)).toBe('');
    });

    it('增删 album 时保留其它参数', () => {
        expect(photosUrlWithAlbum('/photos/?view=map&p=ph_1', 'neijiang-travel')).toBe(
            '/photos/?view=map&p=ph_1&album=neijiang-travel'
        );
        expect(photosUrlWithAlbum('/photos/?album=old&p=ph_1', '')).toBe('/photos/?p=ph_1');
        expect(photosUrlWithAlbum('/photos/', 'leiduomanying')).toBe('/photos/?album=leiduomanying');
    });

    it('照片 id 兼容 p 与 photo', () => {
        expect(photoIdFromSearch('?p=ph_1')).toBe('ph_1');
        expect(photoIdFromSearch('?photo=ph_2')).toBe('ph_2');
    });

    it('写入照片参数时保留 album', () => {
        expect(photosUrlWithPhoto('/photos/?album=leiduomanying', 'ph_9')).toBe(
            '/photos/?album=leiduomanying&p=ph_9'
        );
        expect(photosUrlWithPhoto('/photos/?album=leiduomanying&p=ph_9', '')).toBe(
            '/photos/?album=leiduomanying'
        );
    });
});
