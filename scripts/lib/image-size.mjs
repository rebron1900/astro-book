/**
 * 从图片文件头部字节里读出像素尺寸（不依赖任何图像库）。
 *
 * 用途：给同步期取尺寸的来源（imagemeta）解析远端图片，构建期把 width/height 写进
 * HTML，图片未加载完时布局就已经是对的，不会再「先横后竖」地跳一下。
 *
 * 支持 JPEG / PNG / GIF / WebP；JPEG 会读 EXIF Orientation（5–8 视为旋转 90°，
 * 交换宽高），与浏览器 naturalWidth/naturalHeight 的口径一致。读不到就返回 null，
 * 调用方自行决定重试或记为失败，绝不猜一个尺寸。
 */

/** @typedef {{ width: number, height: number }} ImageSize */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param {Buffer|Uint8Array} input
 * @returns {ImageSize|null}
 */
export function parseImageSize(input) {
    if (!input || typeof input.length !== 'number') return null;
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
    if (buf.length < 12) return null;

    const jpeg = parseJpeg(buf);
    if (jpeg) return jpeg;
    if (buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
        return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    const gif = parseGif(buf);
    if (gif) return gif;
    return parseWebp(buf);
}

function parseGif(buf) {
    const signature = buf.subarray(0, 6).toString('latin1');
    if (signature !== 'GIF87a' && signature !== 'GIF89a') return null;
    if (buf.length < 10) return null;
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function parseWebp(buf) {
    if (buf.length < 30) return null;
    if (buf.subarray(0, 4).toString('latin1') !== 'RIFF') return null;
    if (buf.subarray(8, 12).toString('latin1') !== 'WEBP') return null;
    const chunk = buf.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8X') {
        return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (chunk === 'VP8 ') {
        // 关键帧起始码 0x9d 0x01 0x2a 之后是 14 位宽高
        if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L') {
        if (buf[20] !== 0x2f) return null;
        const bits = buf.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
}

function parseJpeg(buf) {
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    let offset = 2;
    let orientation = 1;
    while (offset + 4 <= buf.length) {
        if (buf[offset] !== 0xff) {
            offset += 1;
            continue;
        }
        const marker = buf[offset + 1];
        // 填充字节 0xFF
        if (marker === 0xff) {
            offset += 1;
            continue;
        }
        // 无长度字段的标记
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            offset += 2;
            continue;
        }
        if (marker === 0xd9 || marker === 0xda) return null; // 到了图像数据还没见到 SOF
        if (offset + 4 > buf.length) return null;
        const length = buf.readUInt16BE(offset + 2);
        if (length < 2) return null;
        if (marker === 0xe1) {
            const exifOrientation = readExifOrientation(buf, offset + 4, Math.min(offset + 2 + length, buf.length));
            if (exifOrientation) orientation = exifOrientation;
        }
        // SOF0–SOF15（去掉 DHT=C4、JPG=C8、DAC=CC）
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            if (offset + 9 > buf.length) return null;
            const height = buf.readUInt16BE(offset + 5);
            const width = buf.readUInt16BE(offset + 7);
            if (!width || !height) return null;
            const rotated = orientation >= 5 && orientation <= 8;
            return rotated ? { width: height, height: width } : { width, height };
        }
        offset += 2 + length;
    }
    return null;
}

/** 在 APP1 段里找 Exif IFD0 的 Orientation(0x0112)。 */
function readExifOrientation(buf, start, end) {
    if (start + 6 > end) return null;
    if (buf.subarray(start, start + 6).toString('latin1') !== 'Exif\0\0') return null;
    const tiff = start + 6;
    if (tiff + 8 > end) return null;
    const byteOrder = buf.subarray(tiff, tiff + 2).toString('latin1');
    const little = byteOrder === 'II';
    if (!little && byteOrder !== 'MM') return null;
    const read16 = (offset) => (little ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset));
    const read32 = (offset) => (little ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset));
    if (read16(tiff + 2) !== 42) return null;
    const ifd0 = tiff + read32(tiff + 4);
    if (ifd0 + 2 > end) return null;
    const count = read16(ifd0);
    for (let i = 0; i < count; i += 1) {
        const entry = ifd0 + 2 + i * 12;
        if (entry + 12 > end) return null;
        if (read16(entry) !== 0x0112) continue;
        const value = read16(entry + 8);
        return value >= 1 && value <= 8 ? value : null;
    }
    return null;
}
