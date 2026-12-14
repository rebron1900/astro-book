/**
 * 相册元信息口径（纯函数，零依赖，客户端与服务端共用）。
 *
 * 筛选面板、漫游画布、灯箱、构建期列表都从这里取同一份口径：
 * 年份取 `dateTaken` 前四位，相机按 `make + model` 归一（`Apple Apple iPhone`
 * 这类重复品牌只保留一次），镜头取 EXIF `lens`，焦段按毫米数分桶。
 */
import type { PhotoItem } from './types';

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function yearOf(photo: PhotoItem): string {
    return (/^(\d{4})/.exec(photo.dateTaken || '') || [])[1] || '';
}

export function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
}

export function lensOf(photo: PhotoItem): string {
    return String(photo.exif?.lens || '');
}

/** 焦段分桶：筛选面板只给几个区间，避免几十个精确毫米值把下拉撑爆。 */
export function focalBucket(photo: PhotoItem): string {
    const match = /(\d+(?:\.\d+)?)/.exec(String(photo.exif?.focalLength || ''));
    if (!match) return '';
    const mm = Number(match[1]);
    if (!Number.isFinite(mm)) return '';
    if (mm < 24) return '<24mm';
    if (mm < 35) return '24–35mm';
    if (mm < 70) return '35–70mm';
    if (mm < 135) return '70–135mm';
    return '≥135mm';
}

/** 短日期标签，如 `2026.10.12`；无日期返回空串。 */
export function dateLabel(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
}
