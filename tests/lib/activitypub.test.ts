import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';

import initActivityPubInteractions, {
    buildInteractionItems,
    cleanupActivityPubInteractions,
    isSafeAvatarUrl,
    resolveTootUrl,
    type FediInteractionsResponse,
    type InitActivityPubOptions
} from '../../src/lib/activitypub';

/**
 * 头像墙只在浏览器里跑；这里用 linkedom 提供 DOM，
 * 并把 tippy / fetch 打桩，验证「请求契约、渲染、清理、降级」这一层。
 */

const PAGE = (slug: string | null) => `<!doctype html><html><body>
    <div id="activitypub" ${slug === null ? '' : `data-slug="${slug}"`} hidden>
        <h3 class="card-title">来自联邦宇宙的回应</h3>
        <ol class="discussion-avatar-list"></ol>
        <div class="social-note"><code></code></div>
    </div>
</body></html>`;

type TippyCall = {
    target: Element;
    options: Record<string, unknown>;
    destroyed: boolean;
    destroy: () => void;
};
type TippyFactory = NonNullable<InitActivityPubOptions['tippyFactory']>;
type FetchResult = { ok: boolean; status?: number; json: () => Promise<unknown> };
type TestFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<FetchResult>;

function setup(slug: string | null = 'hello-world') {
    const { window, document } = parseHTML(PAGE(slug));
    (globalThis as any).window = window;
    (globalThis as any).document = document;
    const container = document.querySelector<HTMLElement>('#activitypub');
    if (!container) throw new Error('fixture 缺少 #activitypub');
    return { document, container };
}

function fakeTippy() {
    const created: TippyCall[] = [];
    const factory: TippyFactory = (target, options) => {
        const call: TippyCall = {
            target,
            options,
            destroyed: false,
            destroy() {
                call.destroyed = true;
            }
        };
        created.push(call);
        return [call];
    };
    return { created, factory };
}

function response(data: unknown, status = 200): FetchResult {
    return { ok: status >= 200 && status < 300, status, json: async () => data };
}

function fakeFetch(data: unknown) {
    return vi.fn<TestFetch>(async () => response(data));
}

function baseData(overrides: Partial<FediInteractionsResponse> = {}): FediInteractionsResponse {
    return {
        ok: true,
        mapped: true,
        toot_id: '123',
        toot_url: 'https://social.1900.live/@1900/statuses/123',
        stats: { replies_count: 1, favourites_count: 1 },
        favourites: [{ id: 'f1', name: 'Liker', avatar: 'https://cdn.example.com/liker.png' }],
        replies: [
            {
                id: 'r1',
                content: 'Hi <script>alert(1)</script>',
                created_at: '2026-12-11T01:00:00.000Z',
                author: { name: 'Replier <b>', avatar: 'https://cdn.example.com/replier.png' }
            }
        ],
        ...overrides
    };
}

beforeEach(() => {
    cleanupActivityPubInteractions();
    vi.restoreAllMocks();
});

describe('联邦互动头像墙', () => {
    it('按 slug 请求并正常渲染点赞 + 回复', async () => {
        const { document, container } = setup();
        const fetchImpl = fakeFetch(baseData());
        const tippy = fakeTippy();

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const url = String(fetchImpl.mock.calls[0][0]);
        expect(url).toBe('https://less.190102.xyz:4433/api/fedi/interactions?slug=hello-world');
        expect(url).not.toContain('post_id');

        expect(container.hidden).toBe(false);
        expect(container.classList.contains('loaded')).toBe(true);
        expect(container.querySelectorAll('.discussion-avatar-list li')).toHaveLength(2);
        expect(container.querySelectorAll('.comment-user-avatar.reply')).toHaveLength(1);
        expect(container.querySelectorAll('.comment-user-avatar.like')).toHaveLength(1);
        expect(container.querySelector('.social-note code')?.textContent).toBe('https://social.1900.live/@1900/statuses/123');
        expect(tippy.created).toHaveLength(2);
    });

    it('未映射时静默隐藏，不渲染头像', async () => {
        const { document, container } = setup();
        const tippy = fakeTippy();
        const fetchImpl = fakeFetch(baseData({ mapped: false }));

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        expect(container.hidden).toBe(true);
        expect(container.classList.contains('loaded')).toBe(false);
        expect(container.querySelectorAll('.discussion-avatar-list li')).toHaveLength(0);
        expect(tippy.created).toHaveLength(0);
    });

    it('无互动时隐藏，不创建 Tippy', async () => {
        const { document, container } = setup();
        const tippy = fakeTippy();
        const fetchImpl = fakeFetch(baseData({ stats: { replies_count: 0, favourites_count: 0 }, replies: [], favourites: [] }));

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        expect(container.hidden).toBe(true);
        expect(tippy.created).toHaveLength(0);
    });

    it('没有 slug 时不发请求，直接隐藏', async () => {
        const { document, container } = setup(null);
        const fetchImpl = fakeFetch(baseData());

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: fakeTippy().factory });

        expect(fetchImpl).not.toHaveBeenCalled();
        expect(container.hidden).toBe(true);
    });

    it('网络异常时降级隐藏，不抛错、不打 console.error', async () => {
        const { document, container } = setup();
        const fetchImpl = vi.fn<TestFetch>(async () => {
            throw new Error('network down');
        });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});

        await expect(
            initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: fakeTippy().factory })
        ).resolves.toBeUndefined();

        expect(container.hidden).toBe(true);
        expect(errorSpy).not.toHaveBeenCalled();
        expect(debugSpy).toHaveBeenCalled();
    });

    it('导航清理会 abort 在途请求，AbortError 静默忽略', async () => {
        const { document } = setup();
        let rejectFetch: ((reason: Error) => void) | null = null;
        const fetchImpl = vi.fn<TestFetch>((_url, init) => {
            return new Promise<FetchResult>((_resolve, reject) => {
                rejectFetch = reject;
                init?.signal?.addEventListener('abort', () => {
                    const error = new Error('aborted');
                    error.name = 'AbortError';
                    reject(error);
                });
            });
        });

        const pending = initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: fakeTippy().factory });
        cleanupActivityPubInteractions();
        expect(rejectFetch).toBeTypeOf('function');

        await expect(pending).resolves.toBeUndefined();
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('重新初始化会销毁上一轮 Tippy 实例', async () => {
        const { document } = setup();
        const tippy = fakeTippy();
        const fetchImpl = fakeFetch(baseData());

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });
        expect(tippy.created).toHaveLength(2);
        expect(tippy.created.every((item) => !item.destroyed)).toBe(true);

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        expect(tippy.created).toHaveLength(4);
        expect(tippy.created.slice(0, 2).every((item) => item.destroyed)).toBe(true);
        expect(tippy.created.slice(2).every((item) => !item.destroyed)).toBe(true);
    });

    it('远端评论与作者名按文本转义，不注入 HTML', async () => {
        const { document } = setup();
        const tippy = fakeTippy();
        const fetchImpl = fakeFetch(baseData());

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        const reply = tippy.created.find((item) => String(item.options.content).includes('fedi-reply-content'));
        expect(reply).toBeTruthy();
        const content = String(reply?.options.content);
        expect(content).not.toContain('<script>');
        expect(content).toContain('&lt;script&gt;');
        expect(content).toContain('Replier &lt;b&gt;');
    });

    it('非法头像 URL 走内联 SVG 兜底，http(s) 正常保留', async () => {
        const { document, container } = setup();
        const tippy = fakeTippy();
        const fetchImpl = fakeFetch(
            baseData({
                favourites: [
                    { id: 'bad', name: 'Bad', avatar: 'javascript:alert(1)' },
                    { id: 'ok', name: 'Ok', avatar: 'http://cdn.example.com/ok.png' }
                ],
                replies: []
            })
        );

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        const images = Array.from(container.querySelectorAll<HTMLImageElement>('.discussion-avatar-list img'));
        expect(images).toHaveLength(2);
        expect(images[0].getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
        expect(images[1].getAttribute('src')).toBe('http://cdn.example.com/ok.png');
        expect(isSafeAvatarUrl('https://x/y.png')).toBe(true);
        expect(isSafeAvatarUrl('javascript:alert(1)')).toBe(false);
        expect(isSafeAvatarUrl('ftp://x/y.png')).toBe(false);
    });

    it('重复初始化不会重复拼接 toot URL', async () => {
        const { document, container } = setup();
        const fetchImpl = fakeFetch(baseData());
        const tippy = fakeTippy();

        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });
        await initActivityPubInteractions({ root: document, fetchImpl, tippyFactory: tippy.factory });

        expect(container.querySelector('.social-note code')?.textContent).toBe('https://social.1900.live/@1900/statuses/123');
    });

    it('toot_url 缺失时按 toot_id 兜底，非法 toot_url 不采用', () => {
        expect(resolveTootUrl({ toot_id: '999', toot_url: null })).toBe('https://social.1900.live/@1900/statuses/999');
        expect(resolveTootUrl({ toot_id: '999', toot_url: 'javascript:alert(1)' })).toBe(
            'https://social.1900.live/@1900/statuses/999'
        );
        expect(resolveTootUrl({ toot_id: null, toot_url: null })).toBe('');
    });

    it('回复按时间倒序，点赞（无 created_at）稳定排在回复之后', () => {
        const items = buildInteractionItems(
            baseData({
                stats: { replies_count: 2, favourites_count: 2 },
                replies: [
                    { id: 'old', content: 'old', created_at: '2026-12-10T00:00:00Z' },
                    { id: 'new', content: 'new', created_at: '2026-12-12T00:00:00Z' },
                    { id: 'bad', content: 'bad', created_at: 'not-a-date' }
                ],
                favourites: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
            })
        );

        expect(items.map((item) => item.reply?.id ?? item.author.id)).toEqual(['new', 'old', 'bad', 'a', 'b']);
        expect(items.slice(3).every((item) => item.kind === 'like')).toBe(true);
    });
});
