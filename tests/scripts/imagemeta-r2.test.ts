import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runIngestSource } from '../../scripts/lib/ingest/executor.mjs';

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const quiet = { log() {}, warn() {}, error() {} };

describe('imagemeta 扫描 s3.996288.xyz', () => {
    it('Ghost 正文里的 s3 图片走 Range 头字节解析并写入尺寸缓存', async () => {
        const root = mkdtempSync(path.join(os.tmpdir(), 'imagemeta-r2-'));
        roots.push(root);
        mkdirSync(path.join(root, 'src', 'data'), { recursive: true });
        mkdirSync(path.join(root, 'public'), { recursive: true });
        const s3Url = 'https://s3.996288.xyz/blog/legacy/photo.png';
        writeFileSync(
            path.join(root, 'src/data/ghost.json'),
            JSON.stringify({ posts: [{ html: `<p><img src="${s3Url}"></p>` }], pages: [] }),
            'utf8'
        );
        const png = Buffer.alloc(33);
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
        png.writeUInt32BE(13, 8);
        png.write('IHDR', 12, 'latin1');
        png.writeUInt32BE(800, 16);
        png.writeUInt32BE(600, 20);
        const calls: Array<{ url: string; range?: string }> = [];
        const fetchImpl = async (url: string, options: { headers?: unknown } = {}) => {
            const headers = options.headers as Record<string, string> | Array<[string, string]> | undefined;
            const range = Array.isArray(headers) ? headers.find(([k]) => k.toLowerCase() === 'range')?.[1] : headers?.range ?? headers?.Range;
            calls.push({ url: String(url), range });
            return new Response(png, { status: 206 });
        };
        await runIngestSource('imagemeta', { projectRoot: root, log: quiet, fetchImpl });
        const data = JSON.parse(readFileSync(path.join(root, 'src/data/image-meta.json'), 'utf8'));
        expect(data[`size_${s3Url}`]).toEqual({ width: 800, height: 600 });
        expect(calls.some((c) => c.url === s3Url && String(c.range).startsWith('bytes=0-'))).toBe(true);
    });
});
