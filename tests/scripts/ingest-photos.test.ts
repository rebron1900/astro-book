import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { runIngestSource } from '../../scripts/lib/ingest/executor.mjs';
import { classifyFailure } from '../../scripts/sync-data.mjs';
import { normalizeManifest } from '../../scripts/lib/sources/photos.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const tempRoots: string[] = [];

function makeProject(seed?: unknown): string {
    const root = mkdtempSync(path.join(os.tmpdir(), 'photos-'));
    tempRoots.push(root);
    mkdirSync(path.join(root, 'src', 'data'), { recursive: true });
    if (seed !== undefined) {
        writeFileSync(path.join(root, 'src', 'data', 'photos.json'), JSON.stringify(seed, null, 2) + '\n', 'utf8');
    }
    return root;
}

const MANIFEST = {
    rev: 7,
    generatedAt: '2026-12-11T07:00:00.000Z',
    albums: [
        { id: 'alb_public', slug: 'public', title: '公开', visibility: 'public', photoCount: 1 },
        { id: 'alb_private', slug: 'private', title: '私密', visibility: 'private', photoCount: 1 }
    ],
    photos: [
        {
            id: 'ph_public',
            albumIds: ['alb_public'],
            albumSlugs: ['public'],
            title: '公开照片',
            width: 1600,
            height: 1067,
            originalUrl: 'https://cdn.test/photos/pub/a.jpg',
            thumbUrl: 'https://cdn.test/photos/pub/a-thumb.webp',
            visibility: 'public',
            gps: { lat: 30.1, lng: 120.9 }
        },
        {
            id: 'ph_private',
            albumIds: ['alb_private'],
            albumSlugs: ['private'],
            title: '私密照片',
            width: 1600,
            height: 1067,
            originalUrl: 'https://r2.test/astro-photos-private/photos/priv/a.jpg',
            thumbUrl: 'https://r2.test/astro-photos-private/photos/priv/a-thumb.webp',
            visibility: 'private',
            originalKey: 'photos/priv/alb_private/ph_private/orig.jpg'
        }
    ]
};

function stubFetch(status = 200, body: unknown = MANIFEST) {
    const seen: string[] = [];
    const headers: Array<Record<string, string>> = [];
    const fetchImpl = async (url: string, init: { headers?: Record<string, string> } = {}) => {
        seen.push(String(url));
        headers.push(init.headers || {});
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    };
    return { seen, headers, fetchImpl };
}

afterEach(() => {
    for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('photos 源：公开清单落盘', () => {
    it('是可选源：NAS 离线只告警，不拖垮整轮', () => {
        expect(classifyFailure('photos')).toBe('warn');
    });

    it('按 public 过滤，并剔除 key / 私有桶 / 私有相册', async () => {
        const root = makeProject();
        const { seen, fetchImpl } = stubFetch();
        const result = await runIngestSource('photos', {
            projectRoot: root,
            env: { PHOTOS_API_BASE: 'https://api.test/api/photos' },
            fetchImpl,
            log: quiet,
            lock: false
        });
        expect(seen).toEqual(['https://api.test/api/photos/public-manifest']);
        expect(result.outputs[0].data.albums).toHaveLength(1);
        expect(result.outputs[0].data.photos).toHaveLength(1);
        const photo = result.outputs[0].data.photos[0];
        expect(photo.id).toBe('ph_public');
        expect(photo.visibility).toBe('public');
        expect(photo).not.toHaveProperty('originalKey');
        expect(JSON.stringify(result.outputs[0].data)).not.toContain('photos/priv/');
        expect(JSON.stringify(result.outputs[0].data)).not.toContain('r2.cloudflarestorage.com');
        expect(JSON.parse(readFileSync(path.join(root, 'src/data/photos.json'), 'utf8')).photos).toHaveLength(1);
    });

    it('把 PHOTOS_SYNC_TOKEN 放进 X-Sync-Token 请求头', async () => {
        const root = makeProject();
        const { headers, fetchImpl } = stubFetch();
        await runIngestSource('photos', {
            projectRoot: root,
            env: { PHOTOS_API_BASE: 'https://api.test/api/photos', PHOTOS_SYNC_TOKEN: 'sync-token' },
            fetchImpl,
            log: quiet,
            lock: false
        });
        const raw = JSON.stringify(headers[0]).toLowerCase();
        expect(raw).toContain('x-sync-token');
        expect(raw).toContain('sync-token');
    });

    it('上游 5xx 且已有旧快照时保留旧文件，不写盘', async () => {
        const root = makeProject(MANIFEST);
        const before = readFileSync(path.join(root, 'src/data/photos.json'), 'utf8');
        const { fetchImpl } = stubFetch(503, { error: 'offline' });
        const result = await runIngestSource('photos', {
            projectRoot: root,
            env: { PHOTOS_API_BASE: 'https://api.test/api/photos' },
            fetchImpl,
            log: quiet,
            lock: false
        });
        expect(result.outputs[0].data).toEqual(MANIFEST);
        expect(readFileSync(path.join(root, 'src/data/photos.json'), 'utf8')).toBe(before);
    });

    it('上游 5xx 且没有旧快照时抛错（交给 optional 分类告警）', async () => {
        const root = makeProject();
        const { fetchImpl } = stubFetch(503, { error: 'offline' });
        await expect(
            runIngestSource('photos', {
                projectRoot: root,
                env: { PHOTOS_API_BASE: 'https://api.test/api/photos' },
                fetchImpl,
                log: quiet,
                lock: false
            })
        ).rejects.toThrow(/拉取失败且没有可复用的旧数据/);
        expect(existsSync(path.join(root, 'src/data/photos.json'))).toBe(false);
    });

    it('normalizeManifest 保留未归入相册的公开照片', () => {
        const normalized = normalizeManifest({
            rev: 1,
            generatedAt: '2026-12-13T00:00:00.000Z',
            albums: [{ id: 'alb_public', slug: 'public', title: '公开', visibility: 'public' }],
            photos: [
                {
                    id: 'ph_loose',
                    albumIds: [],
                    albumSlugs: [],
                    title: '未归类',
                    width: 1600,
                    height: 1067,
                    originalUrl: 'https://cdn.test/photos/pub/a.jpg',
                    thumbUrl: 'https://cdn.test/photos/pub/a-thumb.webp',
                    visibility: 'public'
                }
            ]
        });
        expect(normalized.photos).toHaveLength(1);
        expect(normalized.photos[0]).toMatchObject({ id: 'ph_loose', albumIds: [], albumSlugs: [] });
    });

    it('normalizeManifest 丢弃只属于非公开相册的公开照片', () => {
        const normalized = normalizeManifest({
            rev: 1,
            generatedAt: '2026-12-13T00:00:00.000Z',
            albums: [
                { id: 'alb_public', slug: 'public', title: '公开', visibility: 'public' },
                { id: 'alb_private', slug: 'private', title: '私密', visibility: 'private' }
            ],
            photos: [
                {
                    id: 'ph_private_only',
                    albumIds: ['alb_private'],
                    title: '只在私密相册',
                    width: 1600,
                    height: 1067,
                    originalUrl: 'https://cdn.test/photos/pub/priv.jpg',
                    thumbUrl: 'https://cdn.test/photos/pub/priv-thumb.webp',
                    visibility: 'public'
                },
                {
                    id: 'ph_loose',
                    albumIds: [],
                    title: '未归类',
                    width: 1600,
                    height: 1067,
                    originalUrl: 'https://cdn.test/photos/pub/loose.jpg',
                    thumbUrl: 'https://cdn.test/photos/pub/loose-thumb.webp',
                    visibility: 'public'
                },
                {
                    id: 'ph_public',
                    albumIds: ['alb_public', 'alb_private'],
                    title: '同时属于公开与私密',
                    width: 1600,
                    height: 1067,
                    originalUrl: 'https://cdn.test/photos/pub/ok.jpg',
                    thumbUrl: 'https://cdn.test/photos/pub/ok-thumb.webp',
                    visibility: 'public'
                }
            ]
        });
        expect(normalized.photos.map((photo: { id: string }) => photo.id)).toEqual(['ph_loose', 'ph_public']);
        // 同时属于公开与私密的照片只保留公开相册 id，不暴露私密相册
        expect(normalized.photos[1].albumIds).toEqual(['alb_public']);
    });

    it('normalizeManifest 丢弃缺 albums/photos 的非法载荷', () => {
        expect(() => normalizeManifest({})).toThrow(/缺少 albums/);
        expect(() => normalizeManifest(null)).toThrow(/不是对象/);
    });
});
