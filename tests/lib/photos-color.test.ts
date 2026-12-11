import { describe, expect, it } from 'vitest';

import { colorFieldsFromThumbHash, rgbToHsl, toHex, withColorFields, withManifestColors } from '../../scripts/lib/photos-color.mjs';

describe('相册主色计算', () => {
    it('rgbToHsl 覆盖红/绿/蓝/灰', () => {
        expect(rgbToHsl(1, 0, 0)).toEqual({ hue: 0, sat: 1, light: 0.5 });
        expect(rgbToHsl(0, 1, 0)).toEqual({ hue: 120, sat: 1, light: 0.5 });
        expect(rgbToHsl(0, 0, 1)).toEqual({ hue: 240, sat: 1, light: 0.5 });
        expect(rgbToHsl(0.5, 0.5, 0.5)).toEqual({ hue: 0, sat: 0, light: 0.5 });
    });

    it('toHex 输出小写 #rrggbb', () => {
        expect(toHex(1, 0, 0)).toBe('#ff0000');
        expect(toHex(0.5, 0.5, 0.5)).toBe('#808080');
    });

    it('从真实 ThumbHash 推出主色与合法 HSL', () => {
        const color = colorFieldsFromThumbHash('HQgOFASFVndnlm9Id4dpip+3+A==');
        expect(color).toBeTruthy();
        expect(color!.dominantColor).toMatch(/^#[0-9a-f]{6}$/);
        expect(color!.hue).toBeGreaterThanOrEqual(0);
        expect(color!.hue).toBeLessThan(360);
        expect(color!.sat).toBeGreaterThanOrEqual(0);
        expect(color!.sat).toBeLessThanOrEqual(1);
        expect(color!.light).toBeGreaterThan(0);
        expect(color!.light).toBeLessThan(1);
    });

    it('非法/空 ThumbHash 返回 null，不抛异常', () => {
        expect(colorFieldsFromThumbHash('')).toBeNull();
        expect(colorFieldsFromThumbHash('not-base64!!')).toBeNull();
        expect(colorFieldsFromThumbHash(undefined as unknown as string)).toBeNull();
    });

    it('已有合法主色不覆盖，缺失时补算', () => {
        const existing = { id: 'p1', dominantColor: '#123456', hue: 210, sat: 0.4, light: 0.3, thumbHash: 'HQgOFASFVndnlm9Id4dpip+3+A==' };
        expect(withColorFields(existing)).toBe(existing);

        const missing = { id: 'p2', thumbHash: 'HQgOFASFVndnlm9Id4dpip+3+A==' };
        const filled = withColorFields(missing) as Record<string, unknown>;
        expect(filled.dominantColor).toMatch(/^#[0-9a-f]{6}$/);
        expect(filled.hue).toBeTypeOf('number');

        const noHash = { id: 'p3' };
        expect(withColorFields(noHash)).toBe(noHash);
    });

    it('清单补色保持不可变且不动相册', () => {
        const manifest = {
            rev: 1,
            albums: [{ id: 'a', slug: 'a', title: 'A' }],
            photos: [
                { id: 'p1', thumbHash: 'HQgOFASFVndnlm9Id4dpip+3+A==' },
                { id: 'p2' }
            ]
        };
        const next = withManifestColors(manifest) as typeof manifest;
        expect(next).not.toBe(manifest);
        expect(next.albums).toBe(manifest.albums);
        expect(manifest.photos[0]).not.toHaveProperty('dominantColor');
        expect(next.photos[0]).toHaveProperty('dominantColor');
        expect(next.photos[1]).toEqual({ id: 'p2' });
    });
});
