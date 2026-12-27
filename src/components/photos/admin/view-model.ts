/**
 * 管理台列表/视图派生数据与端点、选择、slug 纯逻辑（零 DOM / 零 Solid 依赖）。
 */
import { formatBytes, shortDate, slugifyTitle } from './format';
import type { Album, Photo, SortKey } from './types';

export const DEFAULT_LOCAL_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost']);

/**
 * 端点白名单：同源路径（以 / 开头且非 //），或开发环境的本机 http(s) 服务。
 * 返回 null 表示不可用。
 */
export function normalizeEndpoint(
    next: string,
    allowLocalHttp: boolean,
    localHosts: ReadonlySet<string> = DEFAULT_LOCAL_HOSTS
): string | null {
    const clean = next.trim().replace(/\/+$/, '');
    if (!clean || clean.startsWith('//') || clean.includes('\\')) return null;
    if (clean.startsWith('/')) return clean;
    let url: URL;
    try {
        url = new URL(clean);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!allowLocalHttp || !localHosts.has(url.hostname)) return null;
    return clean;
}

/** 在已占用 slug 集合里挑选不冲突的 slug（最多尝试 -2..-99，再退随机后缀）。 */
export function uniqueAlbumSlugFromTaken(
    base: string,
    takenSlugs: Iterable<string>,
    randomSuffix: string = Math.random().toString(36).slice(2, 6)
): string {
    const taken = takenSlugs instanceof Set ? takenSlugs : new Set(takenSlugs);
    if (!taken.has(base)) return base;
    for (let i = 2; i < 100; i += 1) {
        const candidate = `${base.slice(0, 60)}-${i}`;
        if (!taken.has(candidate)) return candidate;
    }
    return `${base.slice(0, 55)}-${randomSuffix}`;
}

/**
 * 标题自动推导 slug；标题无 ASCII 可转字符时用 fallbackBase（首次生成，后续复用避免连击换随机尾）。
 * 返回新的 fallbackBase 供调用方保存。
 */
export function autoAlbumSlug(
    title: string,
    takenSlugs: Iterable<string>,
    fallbackBase: string,
    makeFallback: () => string
): { slug: string; fallbackBase: string } {
    const base = slugifyTitle(title);
    if (base) {
        return { slug: uniqueAlbumSlugFromTaken(base, takenSlugs), fallbackBase: '' };
    }
    const nextBase = fallbackBase || makeFallback();
    return { slug: uniqueAlbumSlugFromTaken(nextBase, takenSlugs), fallbackBase: nextBase };
}

/** 列表排序纯函数：sortOrder 取数值，日期字段非法/空值归 0。 */
export function sortAdminPhotos(list: Photo[], key: SortKey, dir: 'asc' | 'desc'): Photo[] {
    const sign = dir === 'asc' ? 1 : -1;
    const valueOf = (photo: Photo): number => {
        if (key === 'sortOrder') return Number(photo.sortOrder) || 0;
        const raw = key === 'dateTaken' ? photo.dateTaken : photo.createdAt;
        if (!raw) return 0;
        const time = Date.parse(raw);
        return Number.isNaN(time) ? 0 : time;
    };
    return [...list].sort((a, b) => (valueOf(a) - valueOf(b)) * sign);
}

/** Shift 范围选择与普通点选切换；返回新选中数组与锚点下标。 */
export function nextSelectionState(
    current: string[],
    sortedIds: string[],
    id: string,
    shiftKey: boolean,
    anchorIndex: number
): { selected: string[]; lastClicked: number } {
    const index = sortedIds.indexOf(id);
    if (shiftKey && anchorIndex >= 0 && index >= 0) {
        const [from, to] = anchorIndex < index ? [anchorIndex, index] : [index, anchorIndex];
        const range = sortedIds.slice(from, to + 1);
        return { selected: Array.from(new Set([...current, ...range])), lastClicked: anchorIndex };
    }
    return {
        selected: current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
        lastClicked: index
    };
}

export function albumNamesOf(photo: Photo, albumById: ReadonlyMap<string, Album>): string {
    const names = (photo.albumIds || []).map((id) => albumById.get(id)?.title).filter(Boolean);
    return names.length ? names.join('、') : '未归类';
}

/** 入队相册快照：当前在某相册视图时强制归该相册，否则取上传面板所选目标；无效 id 回空串。 */
export function snapshotUploadAlbumId(
    viewKind: string,
    selectedAlbumId: string,
    currentUploadAlbumId: string,
    knownAlbumIds: ReadonlySet<string>
): string {
    const target = viewKind === 'album' ? selectedAlbumId : currentUploadAlbumId;
    if (target && !knownAlbumIds.has(target)) return '';
    return target || '';
}

/** 检视器 EXIF / 技术参数表行。 */
export function exifRowsOf(photo: Photo | null): Array<[string, string]> {
    if (!photo) return [];
    const exif = photo.exif || {};
    const textOf = (key: string) => {
        const value = exif[key];
        return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
    };
    const camera = [textOf('make'), textOf('model')].filter(Boolean).join(' ');
    const rows: Array<[string, string]> = [];
    if (camera) rows.push(['相机', camera]);
    if (textOf('lens')) rows.push(['镜头', textOf('lens')]);
    if (exif.fNumber) rows.push(['光圈', `f/${exif.fNumber}`]);
    if (textOf('exposureTime')) rows.push(['快门', textOf('exposureTime')]);
    if (exif.iso) rows.push(['ISO', String(exif.iso)]);
    if (textOf('focalLength')) rows.push(['焦距', textOf('focalLength')]);
    if (photo.width && photo.height) rows.push(['分辨率', `${photo.width} × ${photo.height}`]);
    if (photo.size) rows.push(['文件大小', formatBytes(photo.size)]);
    if (photo.dateTaken) rows.push(['拍摄时间', shortDate(photo.dateTaken)]);
    if (photo.createdAt) rows.push(['上传时间', shortDate(photo.createdAt)]);
    const gps = photo.gps;
    if (gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)) {
        rows.push(['GPS', `${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}${photo.exposeGps ? '（公开）' : '（不公开）'}`]);
    }
    rows.push(['照片 ID', photo.id]);
    return rows;
}
