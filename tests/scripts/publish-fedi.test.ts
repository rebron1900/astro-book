import { describe, expect, it, vi } from 'vitest';

import {
    DEFAULT_CUTOFF_ISO,
    buildPublishPayload,
    buildPublishUrl,
    loadGhostPosts,
    runPublishFedi,
    selectPostsToPublish
} from '../../scripts/publish-fedi.mjs';

const freshPost = {
    slug: 'brand-new',
    title: '新文章',
    excerpt: '摘要',
    published_at: '2026-12-12T00:00:00.000Z',
    tags: [{ name: '随笔' }, { name: '摄影' }]
};

const olderPost = {
    slug: '296-da-xue',
    title: '296、大雪',
    excerpt: '旧文',
    published_at: '2026-12-07T10:07:00.000+08:00',
    tags: [{ name: '节气' }]
};

function logger() {
    return { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function fetchOk() {
    return vi.fn(async () => ({ ok: true, status: 200, text: async () => '{"ok":true}' }));
}

describe('部署后发嘟（scripts/publish-fedi.mjs）', () => {
    it('cutoff 过滤：上线前旧文一律跳过，仅保留之后的新文', () => {
        const selected = selectPostsToPublish([freshPost, olderPost], DEFAULT_CUTOFF_ISO);
        expect(selected.map((post) => post.slug)).toEqual(['brand-new']);

        // 当前仓库里的 296-da-xue / 294-li-dong / 293-shuang-jiang 都不应命中
        expect(selectPostsToPublish([olderPost], DEFAULT_CUTOFF_ISO)).toHaveLength(0);
    });

    it('ghost.json 含旧文；未来 cutoff 下 0 篇命中（不依赖线上持续变化的数据）', async () => {
        const posts = await loadGhostPosts();
        const slugs = posts.map((post: { slug?: string }) => post.slug);
        expect(slugs).toContain('296-da-xue');
        expect(selectPostsToPublish(posts, '9999-01-01T00:00:00.000Z')).toHaveLength(0);
    });

    it('多篇新文按 published_at 升序组装请求', async () => {
        const later = { ...freshPost, slug: 'later', published_at: '2026-12-13T00:00:00.000Z' };
        const fetchImpl = fetchOk();
        const log = logger();

        const result = await runPublishFedi({
            posts: [later, freshPost, olderPost],
            secret: 'test-secret',
            dryRun: false,
            fetchImpl,
            logger: log
        });

        expect(result.total).toBe(2);
        expect(result.sent).toBe(2);
        expect(result.failed).toBe(0);
        expect(fetchImpl.mock.calls.map((call) => JSON.parse(String((call as any)[1].body)).slug)).toEqual([
            'brand-new',
            'later'
        ]);
    });

    it('payload 字段与 URL 拼接符合契约', () => {
        expect(buildPublishPayload(freshPost)).toEqual({
            slug: 'brand-new',
            title: '新文章',
            url: 'https://1900.live/brand-new',
            excerpt: '摘要',
            tags: ['随笔', '摄影'],
            published_at: '2026-12-12T00:00:00.000Z'
        });
        expect(buildPublishUrl('https://less.example/api/fedi/publish', true)).toBe(
            'https://less.example/api/fedi/publish?dry_run=1'
        );
        expect(buildPublishUrl('https://less.example/api/fedi/publish?x=1', true)).toBe(
            'https://less.example/api/fedi/publish?x=1&dry_run=1'
        );
    });

    it('dry-run：URL 带 dry_run=1，body 带 dry_run:true', async () => {
        const fetchImpl = fetchOk();
        const result = await runPublishFedi({
            posts: [freshPost],
            secret: '',
            dryRun: true,
            fetchImpl,
            logger: logger()
        });

        expect(result.skipped).toBe(false);
        expect(result.dryRun).toBe(true);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }];
        expect(url).toBe('https://less.190102.xyz:4433/api/fedi/publish?dry_run=1');
        const body = JSON.parse(init.body);
        expect(body.dry_run).toBe(true);
        expect(body.slug).toBe('brand-new');
        expect(init.headers['X-Trigger-Secret']).toBeUndefined();
    });

    it('缺少 FEDI_PUBLISH_SECRET 且非 dry-run：安全跳过，不发请求', async () => {
        const fetchImpl = fetchOk();
        const log = logger();
        const result = await runPublishFedi({
            posts: [freshPost],
            secret: '',
            dryRun: false,
            fetchImpl,
            logger: log
        });

        expect(result.skipped).toBe(true);
        expect(result.reason).toBe('missing-secret');
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(log.warn).toHaveBeenCalled();
    });

    it('配置 secret 时带上 X-Trigger-Secret', async () => {
        const fetchImpl = fetchOk();
        await runPublishFedi({
            posts: [freshPost],
            secret: 's3cr3t',
            dryRun: false,
            fetchImpl,
            logger: logger()
        });

        const headers = (fetchImpl.mock.calls[0] as any)[1].headers;
        expect(headers['X-Trigger-Secret']).toBe('s3cr3t');
        expect(headers['Content-Type']).toBe('application/json');
    });

    it('单篇网络异常只记录错误摘要，不阻断后续文章', async () => {
        const fetchImpl = vi
            .fn()
            .mockRejectedValueOnce(new Error('socket hang up'))
            .mockResolvedValueOnce({ ok: true, status: 200, text: async () => 'ok' });
        const log = logger();

        const result = await runPublishFedi({
            posts: [
                { ...freshPost, slug: 'first', published_at: '2026-12-12T00:00:00.000Z' },
                { ...freshPost, slug: 'second', published_at: '2026-12-13T00:00:00.000Z' }
            ],
            secret: 's3cr3t',
            dryRun: false,
            fetchImpl,
            logger: log
        });

        expect(result.failed).toBe(1);
        expect(result.sent).toBe(1);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(log.error).toHaveBeenCalled();
        // 错误日志里不能出现 secret
        expect(JSON.stringify(log.error.mock.calls)).not.toContain('s3cr3t');
    });

    it('非法 cutoff 明确报错', () => {
        expect(() => selectPostsToPublish([freshPost], 'not-a-date')).toThrow(/FEDI_CUTOFF_ISO/);
    });
});
