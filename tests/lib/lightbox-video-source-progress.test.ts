import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearVideoCache, preparePhotoVideo } from '../../src/lib/client/lightbox/video-source';
import type { PhotoItem } from '../../src/lib/photos/types';

const encoder = new TextEncoder();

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
    return concatBytes(u32(8 + payload.length), encoder.encode(type), payload);
}

const FTYP = box('ftyp', encoder.encode('isom\u0000\u0000\u0000\u0000isommp42'));
const MP4 = concatBytes(FTYP, box('mdat', new Uint8Array(1024).fill(1)));

function streamResponse(chunks: Uint8Array[], init: { status?: number; headers?: Record<string, string> } = {}): Response {
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
        }
    });
    return new Response(body, {
        status: init.status ?? 200,
        ...(init.headers ? { headers: init.headers } : {})
    });
}

function splitBytes(bytes: Uint8Array, chunkSize: number): Uint8Array[] {
    const out: Uint8Array[] = [];
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        out.push(bytes.slice(offset, offset + chunkSize));
    }
    return out;
}

const photo = (id: string, video: PhotoItem['video']): PhotoItem =>
    ({
        id,
        albumIds: [],
        albumSlugs: [],
        width: 1200,
        height: 1600,
        title: '测试照片',
        originalUrl: `https://cdn.test/${id}/orig.jpg`,
        thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
        ...(video ? { video } : {})
    }) as PhotoItem;

const fetchMock = vi.fn();

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    clearVideoCache();
});

afterEach(() => {
    clearVideoCache();
    vi.unstubAllGlobals();
});

describe('preparePhotoVideo：流式进度回调', () => {
    it('Motion Photo Range 请求：分块上报已读字节，total 用请求的 size', async () => {
        const size = MP4.length;
        const offset = 4096;
        fetchMock.mockResolvedValueOnce(streamResponse(splitBytes(MP4, 200), { status: 206 }));

        const events: Array<[number, number | null]> = [];
        const prepared = await preparePhotoVideo(
            photo('motion-range', { type: 'motion-photo', offset, size }),
            { onProgress: (loaded, total) => events.push([loaded, total]) }
        );

        expect(prepared.direct).toBe(false);
        expect(prepared.url.startsWith('blob:')).toBe(true);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://cdn.test/motion-range/orig.jpg');
        expect((init.headers as Record<string, string>).Range).toBe(`bytes=${offset}-${offset + size - 1}`);

        expect(events.length).toBeGreaterThan(2);
        expect(events[0]).toEqual([0, size]);
        expect(events.at(-1)).toEqual([size, size]);
        // 分块递增，总量不变
        for (let i = 1; i < events.length; i += 1) {
            expect(events[i][0]).toBeGreaterThanOrEqual(events[i - 1][0]);
            expect(events[i][1]).toBe(size);
        }
        // 实际读到过中间分块，证明走了流式读取而非一次性 arrayBuffer
        expect(events.some(([loaded]) => loaded > 0 && loaded < size)).toBe(true);
    });

    it('整图降级下载：有 content-length 时给 total，分块上报', async () => {
        const offset = 128;
        const whole = concatBytes(new Uint8Array(offset).fill(7), MP4);
        // Range 返回 200（非 206）触发整图降级
        fetchMock
            .mockResolvedValueOnce(streamResponse(splitBytes(MP4, 100), { status: 200 }))
            .mockResolvedValueOnce(
                streamResponse(splitBytes(whole, 120), {
                    status: 200,
                    headers: { 'content-length': String(whole.length), 'content-type': 'image/jpeg' }
                })
            );

        const events: Array<[number, number | null]> = [];
        const prepared = await preparePhotoVideo(
            photo('motion-whole', { type: 'motion-photo', offset, size: MP4.length }),
            { onProgress: (loaded, total) => events.push([loaded, total]) }
        );

        expect(prepared.url.startsWith('blob:')).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(events.at(-1)).toEqual([whole.length, whole.length]);
        expect(events.every(([, total]) => total === whole.length)).toBe(true);
        expect(events.some(([loaded]) => loaded > 0 && loaded < whole.length)).toBe(true);
    });

    it('整图降级下载：没有 content-length 时 total 为 null', async () => {
        const offset = 64;
        const whole = concatBytes(new Uint8Array(offset).fill(3), MP4);
        fetchMock
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce(streamResponse(splitBytes(whole, 150), { status: 200 }));

        const events: Array<[number, number | null]> = [];
        await preparePhotoVideo(photo('motion-unknown', { type: 'motion-photo', offset, size: MP4.length }), {
            onProgress: (loaded, total) => events.push([loaded, total])
        });

        expect(events.length).toBeGreaterThan(1);
        expect(events.every(([, total]) => total === null)).toBe(true);
        expect(events.at(-1)).toEqual([whole.length, null]);
    });

    it('Live Photo MOV 取回字节：流式上报进度（有 content-length）', async () => {
        const mov = concatBytes(
            u32(12),
            encoder.encode('ftypqt  '),
            new Uint8Array(600).fill(5)
        );
        fetchMock.mockResolvedValueOnce(
            streamResponse(splitBytes(mov, 128), {
                status: 200,
                headers: { 'content-length': String(mov.length) }
            })
        );

        const events: Array<[number, number | null]> = [];
        const prepared = await preparePhotoVideo(
            photo('live-mov', { type: 'live-photo', videoUrl: 'https://cdn.test/live/a.mov' }),
            { onProgress: (loaded, total) => events.push([loaded, total]) }
        );

        expect(prepared.direct).toBe(false);
        expect(prepared.url.startsWith('blob:')).toBe(true);
        expect(fetchMock).toHaveBeenCalledWith('https://cdn.test/live/a.mov', { mode: 'cors' });
        expect(events.at(-1)).toEqual([mov.length, mov.length]);
        expect(events.some(([loaded]) => loaded > 0 && loaded < mov.length)).toBe(true);
    });

    it('Live Photo 非 MOV 或缓存命中时不发起请求、不误报进度', async () => {
        const events: Array<[number, number | null]> = [];
        const direct = await preparePhotoVideo(
            photo('live-direct', { type: 'live-photo', videoUrl: 'https://cdn.test/live/a.mp4' }),
            { onProgress: (loaded, total) => events.push([loaded, total]) }
        );
        expect(direct).toEqual({ url: 'https://cdn.test/live/a.mp4', direct: true });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(events).toEqual([]);
    });
});
