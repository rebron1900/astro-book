import { describe, expect, it } from 'vitest';

import { parseImageSize } from '../../scripts/lib/image-size.mjs';

/** 最小 PNG 头：签名 + IHDR 宽高。 */
function png(width: number, height: number) {
    const buf = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
    buf.writeUInt32BE(13, 8);
    buf.write('IHDR', 12, 'latin1');
    buf.writeUInt32BE(width, 16);
    buf.writeUInt32BE(height, 20);
    return buf;
}

/** 最小 GIF 头：GIF89a + 逻辑屏幕宽高。 */
function gif(width: number, height: number) {
    const buf = Buffer.alloc(13);
    buf.write('GIF89a', 0, 'latin1');
    buf.writeUInt16LE(width, 6);
    buf.writeUInt16LE(height, 8);
    return buf;
}

/** VP8X 容器（带尺寸的 WebP）：24 位宽高减一。 */
function webp(width: number, height: number) {
    const buf = Buffer.alloc(30);
    buf.write('RIFF', 0, 'latin1');
    buf.writeUInt32LE(22, 4);
    buf.write('WEBP', 8, 'latin1');
    buf.write('VP8X', 12, 'latin1');
    buf.writeUInt32LE(10, 16);
    buf.writeUIntLE(width - 1, 24, 3);
    buf.writeUIntLE(height - 1, 27, 3);
    return buf;
}

/** 最小 JPEG：SOI + APP0 + SOF0；orientation 给定时插一段 APP1(Exif)。 */
function jpeg(width: number, height: number, orientation?: number) {
    const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];
    if (orientation) {
        const tiff = Buffer.alloc(8 + 2 + 12 + 4);
        tiff.write('II', 0, 'latin1');
        tiff.writeUInt16LE(42, 2);
        tiff.writeUInt32LE(8, 4);
        tiff.writeUInt16LE(1, 8);
        tiff.writeUInt16LE(0x0112, 10);
        tiff.writeUInt16LE(3, 12);
        tiff.writeUInt32LE(1, 14);
        tiff.writeUInt16LE(orientation, 18);
        const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
        const app1 = Buffer.alloc(4);
        app1.writeUInt8(0xff, 0);
        app1.writeUInt8(0xe1, 1);
        app1.writeUInt16BE(payload.length + 2, 2);
        parts.push(app1, payload);
    }
    const sof = Buffer.alloc(4 + 15);
    sof.writeUInt8(0xff, 0);
    sof.writeUInt8(0xc0, 1);
    sof.writeUInt16BE(2 + 15, 2);
    sof.writeUInt8(8, 4); // 精度
    sof.writeUInt16BE(height, 5);
    sof.writeUInt16BE(width, 7);
    parts.push(sof);
    parts.push(Buffer.from([0xff, 0xd9]));
    return Buffer.concat(parts);
}

describe('parseImageSize', () => {
    it('解析 PNG / GIF / WebP(VP8X) / JPEG 的尺寸', () => {
        expect(parseImageSize(png(1216, 2640))).toEqual({ width: 1216, height: 2640 });
        expect(parseImageSize(gif(320, 200))).toEqual({ width: 320, height: 200 });
        expect(parseImageSize(webp(1080, 1920))).toEqual({ width: 1080, height: 1920 });
        expect(parseImageSize(jpeg(4096, 3072))).toEqual({ width: 4096, height: 3072 });
    });

    it('JPEG 的 EXIF Orientation 5–8 交换宽高，1–4 不交换', () => {
        expect(parseImageSize(jpeg(4032, 3024, 6))).toEqual({ width: 3024, height: 4032 });
        expect(parseImageSize(jpeg(4032, 3024, 8))).toEqual({ width: 3024, height: 4032 });
        expect(parseImageSize(jpeg(4032, 3024, 1))).toEqual({ width: 4032, height: 3024 });
        expect(parseImageSize(jpeg(4032, 3024, 3))).toEqual({ width: 4032, height: 3024 });
    });

    it('头部不完整 / 不是图片时返回 null，不猜尺寸', () => {
        expect(parseImageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe1]))).toBeNull();
        expect(parseImageSize(Buffer.from('not an image at all', 'latin1'))).toBeNull();
        expect(parseImageSize(Buffer.alloc(0))).toBeNull();
        // SOF 在 64 KB 之后：只给前一小段时读不到
        const big = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(2048, 0), jpeg(100, 200)]);
        expect(parseImageSize(big)).toEqual({ width: 100, height: 200 });
        expect(parseImageSize(big.subarray(0, 512))).toBeNull();
    });
});
