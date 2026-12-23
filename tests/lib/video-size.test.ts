import { describe, expect, it } from 'vitest';
import { parsePixelSize, parseVideoSize } from '../../src/lib/blog/video-size';

describe('parsePixelSize：只接受正整数像素', () => {
    it('正常数值', () => {
        expect(parsePixelSize('1080')).toBe(1080);
        expect(parsePixelSize(' 720 ')).toBe(720);
        expect(parsePixelSize('926.4')).toBe(926);
    });

    it('过滤 100%、auto、NaN 等旧数据', () => {
        for (const raw of ['100%', 'auto', '', '  ', 'NaN', '0', '-100', 'width', undefined, null]) {
            expect(parsePixelSize(raw as string | undefined)).toBeUndefined();
        }
    });
});

describe('parseVideoSize：方向与比例', () => {
    it('竖屏 1080×1920', () => {
        expect(parseVideoSize('1080', '1920')).toEqual({ width: 1080, height: 1920, orientation: 'portrait' });
    });

    it('横屏 1920×926', () => {
        expect(parseVideoSize('1920', '926')).toEqual({ width: 1920, height: 926, orientation: 'landscape' });
    });

    it('正方形', () => {
        expect(parseVideoSize('720', '720')).toEqual({ width: 720, height: 720, orientation: 'square' });
    });

    it('width="100%" 不产出尺寸（组件退回铺满宽度）', () => {
        expect(parseVideoSize('100%', '480')).toBeUndefined();
        expect(parseVideoSize('640', '100%')).toBeUndefined();
        expect(parseVideoSize(undefined, undefined)).toBeUndefined();
    });
});
