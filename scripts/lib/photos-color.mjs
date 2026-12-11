/**
 * 相册主色计算：从 ThumbHash 的平均色推出主色与 HSL，供画布「按颜色」色谱和灯箱主色条使用。
 *
 * - 只读 ThumbHash，不下载、不解码原图，构建/同步期零外网请求；
 * - 输出字段刻意保持扁平：dominantColor（#rrggbb）、hue（0–359）、sat / light（0–1），
 *   全部可选，旧清单没有这些字段时前端按中性色处理，完全向后兼容。
 */
import { thumbHashToAverageRGBA } from 'thumbhash';

const clamp01 = (value) => Math.min(1, Math.max(0, value));

export function rgbToHsl(r, g, b) {
    const rn = clamp01(r);
    const gn = clamp01(g);
    const bn = clamp01(b);
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const light = (max + min) / 2;
    const delta = max - min;
    if (delta === 0) return { hue: 0, sat: 0, light };
    const sat = delta / (1 - Math.abs(2 * light - 1));
    let hue;
    if (max === rn) hue = ((gn - bn) / delta) % 6;
    else if (max === gn) hue = (bn - rn) / delta + 2;
    else hue = (rn - gn) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
    return { hue: Math.round(hue) % 360, sat: Math.round(clamp01(sat) * 100) / 100, light: Math.round(light * 100) / 100 };
}

export function toHex(r, g, b) {
    const channel = (value) => Math.round(clamp01(value) * 255).toString(16).padStart(2, '0');
    return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** @returns {{dominantColor: string, hue: number, sat: number, light: number} | null} */
export function colorFieldsFromThumbHash(base64) {
    if (typeof base64 !== 'string') return null;
    const trimmed = base64.trim();
    if (trimmed.length < 8 || trimmed.length > 512 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null;
    try {
        const bytes = new Uint8Array(Buffer.from(trimmed, 'base64'));
        if (bytes.length < 5) return null;
        const { r, g, b, a } = thumbHashToAverageRGBA(bytes);
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
        if (Number.isFinite(a) && a <= 0) return null;
        const hsl = rgbToHsl(r, g, b);
        return { dominantColor: toHex(r, g, b), ...hsl };
    } catch {
        return null;
    }
}

/** 给单张照片补主色字段；已有合法字段时原样保留（同步侧手填的颜色不会被覆盖）。 */
export function withColorFields(photo) {
    if (!photo || typeof photo !== 'object') return photo;
    const hasColor = typeof photo.dominantColor === 'string' && /^#[0-9a-f]{6}$/i.test(photo.dominantColor);
    const hasHsl = Number.isFinite(photo.hue) && Number.isFinite(photo.sat) && Number.isFinite(photo.light);
    if (hasColor && hasHsl) return photo;
    const color = colorFieldsFromThumbHash(photo.thumbHash);
    if (!color) return photo;
    return { ...photo, ...color };
}

/** 不可变地给一份清单补色，供同步管线与独立补色脚本共用。 */
export function withManifestColors(manifest) {
    if (!manifest || !Array.isArray(manifest.photos)) return manifest;
    return { ...manifest, photos: manifest.photos.map(withColorFields) };
}
