/**
 * 相册主入口的 URL 约定：/photos/ 是唯一入口，相册通过 ?album=<slug> 表达。
 * 这里只做纯字符串/URL 处理，方便单测与前后端复用。
 */
export const ALBUM_PARAM = 'album';
export const PHOTO_PARAM = 'p';

/** 从 query string 里取有效相册 slug；不存在或不在允许列表时返回空串。 */
export function albumFromSearch(search: string, slugs: Iterable<string>): string {
    const value = new URLSearchParams(search).get(ALBUM_PARAM) || '';
    if (!value) return '';
    return new Set(slugs).has(value) ? value : '';
}

/** 从 query string 里取照片 id；兼容历史 `p` 与语义化的 `photo`。 */
export function photoIdFromSearch(search: string): string {
    const params = new URLSearchParams(search);
    return params.get(PHOTO_PARAM) || params.get('photo') || '';
}

function withParam(href: string, name: string, value: string): string {
    const url = new URL(href, 'https://photos.local');
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    return `${url.pathname}${url.search}${url.hash}`;
}

/** 保留其它参数，只增删 album。 */
export const photosUrlWithAlbum = (href: string, slug: string): string => withParam(href, ALBUM_PARAM, slug);

/** 保留其它参数，只增删照片 id。 */
export const photosUrlWithPhoto = (href: string, id: string): string => withParam(href, PHOTO_PARAM, id);
