/**
 * 管理台的展示格式化（纯函数，可在 Node 里单测）。
 */
import type { Photo } from './types';

export function titleFromFilename(name: string): string {
    return name.replace(/\.[a-z0-9]{2,6}$/i, '').replace(/[_-]+/g, ' ').trim() || name;
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** 英文/数字标题转 slug；中文等无 ASCII 时返回空串，由调用方回退。 */
export function slugifyTitle(value: string): string {
    return value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '');
}

export function fallbackAlbumSlug(): string {
    const now = new Date();
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
    const random = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
    return `album-${stamp}-${random}`;
}

export function fileOf(photo: Photo): string {
    const key = photo.originalKey || '';
    return key.split('/').pop() || '';
}

export function formatBytes(value: number | undefined): string {
    if (!value || !Number.isFinite(value)) return '';
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
}

export function shortDate(value: string | null | undefined): string {
    if (!value) return '';
    return value.slice(0, 10);
}

export function toLocalInput(value: string | null | undefined): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value.slice(0, 16);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

export function visibilityLabel(value: string): string {
    if (value === 'public') return '公开';
    if (value === 'owner_only') return '仅主人';
    return '私密';
}

/** EXIF 快门值：数字（秒）转 `1/125s` 形式，字符串原样保留。 */
export function formatExposure(value: unknown): string {
    if (typeof value === 'string' && value.trim()) return value.trim();
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1) return `${Math.round(n * 10) / 10}s`;
    return `1/${Math.round(1 / n)}s`;
}
