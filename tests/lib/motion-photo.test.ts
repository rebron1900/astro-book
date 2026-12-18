import { describe, expect, it } from 'vitest';

import { detectMotionVideo } from '../../src/components/photos/admin/image-pipeline';
import {
    hasFtyp,
    isValidMotionSegment,
    motionCandidatesFromRaw,
    mp4BoxEnd
} from '../../src/lib/photos/motion-photo';
import { looksLikeMovUrl, retagMovToMp4 } from '../../src/lib/photos/video-transmux';

function concatBytes(...parts: Uint8Array[]): Uint8Array {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

function u32(value: number): Uint8Array {
    return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function box(type: string, payload: Uint8Array): Uint8Array {
    const size = 8 + payload.length;
    const head = concatBytes(u32(size), new TextEncoder().encode(type));
    return concatBytes(head, payload);
}

const FTYP = box('ftyp', new TextEncoder().encode('isom\x00\x00\x00\x00isommp42'));
const SAMPLE_MP4 = concatBytes(
    FTYP,
    box('mdat', new Uint8Array(9000).fill(1)),
    box('moov', new Uint8Array(40).fill(2))
);

describe('Motion Photo：XMP 候选解析', () => {
    it('标准 ContainerDirectory 取 Semantic=MotionPhoto 的 Length，offset = 文件尾 − Length（不假设主图紧邻）', () => {
        const raw = {
            MotionPhoto: 1,
            MotionPhotoPresentationTimestampUs: 1166704,
            Directory: [
                { parseType: 'Resource', Item: { Semantic: 'Primary', Mime: 'image/jpeg' } },
                { parseType: 'Resource', Item: { Length: 20890, Mime: 'image/jpeg', Semantic: 'GainMap' } },
                { parseType: 'Resource', Item: { Mime: 'video/mp4', Semantic: 'MotionPhoto', Length: 3022367, Padding: 0 } }
            ]
        };
        expect(motionCandidatesFromRaw(raw, 4776912)).toEqual([
            { offset: 1754545, size: 3022367, presentationTimestamp: 1166704 }
        ]);
    });

    it('旧 MicroVideo + MicroVideoOffset 兼容距文件尾与绝对偏移两种解读', () => {
        const raw = { MicroVideo: 1, MicroVideoOffset: 9000, MicroVideoPresentationTimestampUs: 250 };
        expect(motionCandidatesFromRaw(raw, 12000)).toEqual([
            { offset: 3000, size: 9000, presentationTimestamp: 250 },
            { offset: 9000, size: 3000, presentationTimestamp: 250 }
        ]);
    });

    it('缺字段、非法或越界的候选一律丢弃', () => {
        expect(motionCandidatesFromRaw(null, 12000)).toEqual([]);
        expect(motionCandidatesFromRaw({ MotionPhoto: 1 }, 12000)).toEqual([]);
        expect(
            motionCandidatesFromRaw(
                {
                    Directory: [{ Item: { Semantic: 'MotionPhoto', Length: 999999 } }]
                },
                12000
            )
        ).toEqual([]);
        expect(motionCandidatesFromRaw({ MicroVideoOffset: 0 }, 12000)).toEqual([]);
    });
});

describe('Motion Photo：ftyp 与 MP4 盒裁尾', () => {
    it('前 32 字节内出现 ftyp 才算有效，且片段至少 8KB', () => {
        expect(hasFtyp(FTYP)).toBe(true);
        expect(hasFtyp(concatBytes(new Uint8Array(24).fill(0), FTYP))).toBe(true);
        expect(hasFtyp(concatBytes(new Uint8Array(33).fill(0), FTYP))).toBe(false);
        expect(isValidMotionSegment(concatBytes(new Uint8Array(4096), FTYP))).toBe(false);
        expect(isValidMotionSegment(concatBytes(FTYP, new Uint8Array(8192)))).toBe(true);
    });

    it('mp4BoxEnd 按顶层盒停在最后一个完整盒，裁掉尾部 SEFT 垃圾', () => {
        const clean = concatBytes(SAMPLE_MP4, new Uint8Array(80).fill(0x53));
        expect(mp4BoxEnd(clean)).toBe(SAMPLE_MP4.length);
        expect(mp4BoxEnd(SAMPLE_MP4)).toBe(SAMPLE_MP4.length);
    });

    it('首盒不是 ftyp 或截断数据时不裁尾（原样返回）', () => {
        const junk = new Uint8Array(120).fill(9);
        expect(mp4BoxEnd(junk)).toBe(junk.length);
        const truncated = concatBytes(FTYP, u32(9999), new TextEncoder().encode('mdat'));
        expect(mp4BoxEnd(truncated)).toBe(FTYP.length);
    });
});

describe('Motion Photo：上传时检测', () => {
    it('从合成 JPEG 字节检测出 offset/size 并验过 ftyp', async () => {
        const offset = 3000;
        const size = SAMPLE_MP4.length;
        const bytes = new Uint8Array(offset + size);
        bytes.set(SAMPLE_MP4, offset);
        const blob = new Blob([bytes]);
        const video = await detectMotionVideo(blob, {
            Directory: [{ Item: { Semantic: 'MotionPhoto', Length: size, Padding: 0 } }]
        });
        expect(video).toMatchObject({ type: 'motion-photo', offset, size });
    });

    it('候选没有 ftyp 时按普通静态图返回 null，不拦截上传', async () => {
        const bytes = new Uint8Array(12000).fill(7);
        const blob = new Blob([bytes]);
        const video = await detectMotionVideo(blob, {
            Directory: [{ Item: { Semantic: 'MotionPhoto', Length: 9000 } }]
        });
        expect(video).toBeNull();
    });

    it('旧 MicroVideo 第一个解读失败时继续试第二个', async () => {
        const bytes = new Uint8Array(20000);
        bytes.set(SAMPLE_MP4, 4000);
        const blob = new Blob([bytes]);
        const video = await detectMotionVideo(blob, { MicroVideo: 1, MicroVideoOffset: 4000 });
        expect(video).toMatchObject({ type: 'motion-photo', offset: 4000, size: 16000 });
    });
});

describe('MOV→MP4 容器品牌重写（不重新编码）', () => {
    it('把 qt 主品牌改写为 isom，其余字节不动', () => {
        const mov = box('ftyp', new TextEncoder().encode('qt  \x00\x00\x00\x00qt  '));
        const out = retagMovToMp4(mov);
        expect(new TextDecoder().decode(out.slice(8, 12))).toBe('isom');
        expect(out.slice(12)).toEqual(mov.slice(12));
        expect(out).not.toBe(mov);
    });

    it('非 qt / 非 ftyp 数据原样返回副本', () => {
        expect(retagMovToMp4(FTYP)).toEqual(FTYP);
        const short = new Uint8Array([1, 2, 3]);
        expect(retagMovToMp4(short)).toEqual(short);
    });

    it('URL 判定大小写不敏感且忽略查询串', () => {
        expect(looksLikeMovUrl('https://cdn.test/a/IMG_1.MOV?x=1')).toBe(true);
        expect(looksLikeMovUrl('https://cdn.test/a/video.mp4')).toBe(false);
    });
});
