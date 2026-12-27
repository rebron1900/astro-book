/**
 * 分享图样式元信息、EXIF/日期文案口径、尺寸倍率与文本折行（纯函数）。
 */
import type { PhotoItem } from '../../../photos/types';

export type ShareCardStyleId = 'v1' | 'v2' | 'v3' | 'v4';

export interface ShareCardStyleMeta {
    id: ShareCardStyleId;
    name: string;
}

export const SHARE_CARD_STYLES: ShareCardStyleMeta[] = [
    { id: 'v1', name: '极简白底' },
    { id: 'v2', name: '暗调毛玻璃' },
    { id: 'v3', name: '杂志画报' },
    { id: 'v4', name: '全幅沉浸' }
];

const MODEL_MAP: Record<string, string> = {
    '2203121C': 'Xiaomi 12S Ultra'
};

export function shareCameraModel(photo: PhotoItem): string {
    const model = String(photo.exif?.model || '').trim();
    if (!model) return '';
    return MODEL_MAP[model] || model;
}

/** 与样张一致：Asia/Shanghai 的 YYYY.MM.DD；无日期返回空串。 */
export function shareDateLabel(photo: PhotoItem): string {
    const iso = photo.dateTaken;
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
        return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
    }
    const parts = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);
    const pick = (type: string) => parts.find((part) => part.type === type)?.value || '';
    const y = pick('year');
    const m = pick('month');
    const d = pick('day');
    return y && m && d ? `${y}.${m}.${d}` : '';
}

/** V1 第一行：机型 · 焦段 · 光圈 */
export function shareMetaLine(photo: PhotoItem): string {
    const parts: string[] = [];
    const model = shareCameraModel(photo);
    if (model) parts.push(model);
    const exif = photo.exif || {};
    if (exif.focalLength) parts.push(String(exif.focalLength));
    if (exif.fNumber) parts.push(`f/${exif.fNumber}`);
    return parts.join(' · ');
}

/** V1 第二行：快门 · ISO */
export function shareExpoLine(photo: PhotoItem): string {
    const exif = photo.exif || {};
    const parts: string[] = [];
    if (exif.exposureTime) parts.push(String(exif.exposureTime));
    if (exif.iso) parts.push(`ISO ${exif.iso}`);
    return parts.join(' · ');
}

/** V4 参数行：焦段 · 光圈 · 快门 · ISO（返回分段，绘制时用 &nbsp;·&nbsp; 间距） */
export function shareFullExifParts(photo: PhotoItem): string[] {
    const exif = photo.exif || {};
    const parts: string[] = [];
    if (exif.focalLength) parts.push(String(exif.focalLength));
    if (exif.fNumber) parts.push(`f/${exif.fNumber}`);
    if (exif.exposureTime) parts.push(String(exif.exposureTime));
    if (exif.iso) parts.push(`ISO ${exif.iso}`);
    return parts;
}

export function shareCardDimensions(style: ShareCardStyleId, width: number, height: number): { width: number; height: number } {
    const w = Number(width) > 0 ? Number(width) : 3;
    const h = Number(height) > 0 ? Number(height) : 2;
    if (style === 'v4') {
        return { width: 1200, height: Math.max(1, Math.round((1200 * h) / w)) };
    }
    return { width: 1200, height: 630 };
}

/** 输出倍率：2× 上限，总像素封顶 ~6MP，避免 9:16 长图在移动端爆内存。 */
export function shareCardOutputScale(width: number, height: number): number {
    const pixels = Math.max(1, width * height);
    return Math.min(2, Math.sqrt(6_000_000 / pixels));
}

function tokenizeShareText(text: string): string[] {
    const tokens: string[] = [];
    let buffer = '';
    const flush = () => {
        if (buffer) {
            tokens.push(buffer);
            buffer = '';
        }
    };
    for (const ch of Array.from(text)) {
        if (/\s/.test(ch)) {
            flush();
            tokens.push(' ');
        } else if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch)) {
            flush();
            tokens.push(ch);
        } else if (/[A-Za-z0-9]/.test(ch)) {
            buffer += ch;
        } else {
            flush();
            tokens.push(ch);
        }
    }
    flush();
    return tokens;
}

function appendEllipsis(line: string, maxWidth: number, measure: (text: string) => number): string {
    let trimmed = line.trimEnd();
    const ellipsis = '…';
    if (measure(trimmed + ellipsis) <= maxWidth) return trimmed + ellipsis;
    const chars = Array.from(trimmed);
    while (chars.length > 0 && measure(chars.join('') + ellipsis) > maxWidth) {
        chars.pop();
    }
    return chars.join('').trimEnd() + ellipsis;
}

/**
 * 按 maxWidth 折行并限制 maxLines；超出时最后一行加省略号。
 * measure 由调用方注入（浏览器用 ctx.measureText，单测用等宽/按字数估算）。
 */
export function wrapShareText(text: string, maxWidth: number, maxLines: number, measure: (text: string) => number): string[] {
    const raw = String(text ?? '').trim();
    if (!raw || maxLines <= 0 || maxWidth <= 0) return [];
    const lines: string[] = [];
    for (const paragraph of raw.split(/\r?\n/)) {
        const tokens = tokenizeShareText(paragraph.trim());
        let line = '';
        let i = 0;
        while (i < tokens.length) {
            let token = tokens[i];
            if (!line && token === ' ') {
                i += 1;
                continue;
            }
            if (measure(line + token) <= maxWidth) {
                line += token;
                i += 1;
                continue;
            }
            if (line) {
                lines.push(line.trimEnd());
                line = '';
                continue;
            }
            // 单个 token 比整行还宽：按字符硬断
            const chars = Array.from(token);
            let chunk = '';
            for (const ch of chars) {
                if (chunk && measure(chunk + ch) > maxWidth) {
                    lines.push(chunk);
                    chunk = ch;
                } else {
                    chunk += ch;
                }
            }
            line = chunk;
            i += 1;
        }
        if (line) lines.push(line.trimEnd());
    }
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = appendEllipsis(kept[maxLines - 1], maxWidth, measure);
    return kept;
}
