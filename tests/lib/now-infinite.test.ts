import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import initNowInfinite, { extractNowPageData, isNowPath, readNextUrl } from '../../src/lib/client/now-infinite';
import { CONTENT_APPENDED_EVENT } from '../../src/lib/client/dom';

const refreshMocks = vi.hoisted(() => ({
    zoom: vi.fn(),
    gallery: vi.fn(),
    fold: vi.fn(),
    initCards: vi.fn().mockResolvedValue(undefined),
    poolCreate: vi.fn(() => []),
    poolDestroy: vi.fn()
}));

vi.mock('../../src/lib/client/zoom', () => ({ default: refreshMocks.zoom }));
vi.mock('../../src/lib/client/gallery', () => ({ default: refreshMocks.gallery }));
vi.mock('../../src/lib/client/fold', () => ({ default: refreshMocks.fold }));
vi.mock('../../src/lib/client/cards-loader', () => ({ initCards: refreshMocks.initCards }));
vi.mock('../../src/lib/client/tippy', () => ({
    createScopedTippyPool: vi.fn(() => ({ create: refreshMocks.poolCreate, destroy: refreshMocks.poolDestroy }))
}));

type Dom = ReturnType<typeof parseHTML>;

let dom: Dom;

function pageHtml(ids: string[], next: string | null): string {
    const items = ids.map((id) => `<div class="threads-item" data-id="${id}"><span class="item-info" title="tip">${id}</span></div>`).join('');
    const sentinel = next ? `<div class="btn-more" data-next-url="${next}"><a class="loader" href="${next}"></a></div>` : '';
    return `<div id="atk-memoslist">${items}${sentinel}</div>`;
}

function setupPage(pathname = '/now/', initialHtml = pageHtml(['m1', 'm2'], '/now/2')) {
    dom = parseHTML(`<!doctype html><html><body>${initialHtml}</body></html>`);
    const replaceState = vi.fn();
    const win = {
        location: { pathname },
        history: { state: { astroNav: true }, replaceState }
    } as unknown as Window;
    vi.stubGlobal('document', dom.document);
    vi.stubGlobal('window', win);
    vi.stubGlobal('CustomEvent', dom.window.CustomEvent);
    return { doc: dom.document as unknown as Document, win, replaceState };
}

function mockObserver() {
    const triggers: Array<() => void> = [];
    const observe = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    const observerFactory = (cb: IntersectionObserverCallback) => {
        triggers.push(() => cb([], {} as IntersectionObserver));
        return { observe, unobserve, disconnect };
    };
    return { triggers, observe, unobserve, disconnect, observerFactory };
}

const okResponse = (html: string) => ({ ok: true, status: 200, text: async () => html }) as unknown as Response;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('/now 原生无限加载纯函数', () => {
    it('isNowPath 精确匹配 /now 路由前缀', () => {
        expect(isNowPath('/now')).toBe(true);
        expect(isNowPath('/now/')).toBe(true);
        expect(isNowPath('/now/2/')).toBe(true);
        expect(isNowPath('/nowhere')).toBe(false);
        expect(isNowPath('/')).toBe(false);
    });

    it('readNextUrl 读取 data-next-url 或链接 href，拒绝空值与 javascript 伪协议', () => {
        const d = parseHTML('<div class="btn-more" data-next-url="/now/2"><a class="loader" href="/other"></a></div>');
        expect(readNextUrl(d.document.querySelector('.btn-more'))).toBe('/now/2');

        const js = parseHTML('<div class="btn-more"><a class="loader" href="javascript:(void)"></a></div>');
        expect(readNextUrl(js.document.querySelector('.btn-more'))).toBeNull();
        expect(readNextUrl(null)).toBeNull();
    });

    it('extractNowPageData 提取条目、过滤哨兵与 script，缺列表时返回空', () => {
        const html = `<div id="atk-memoslist">${'<div class="threads-item">a</div><script>1</script><div class="threads-item">b</div>'}<div class="btn-more" data-next-url="/now/3"></div></div>`;
        const d = parseHTML(html);
        const result = extractNowPageData(d.document);
        expect(result.items.map((el) => el.textContent)).toEqual(['a', 'b']);
        expect(result.nextUrl).toBe('/now/3');

        expect(extractNowPageData(parseHTML('<div>无列表</div>').document)).toEqual({ items: [], nextUrl: null });
    });
});

describe('initNowInfinite 生命周期与加载状态', () => {
    it('非 /now 路由或缺列表时不挂载', () => {
        const { doc, win } = setupPage('/timeline/');
        const factory = vi.fn();
        expect(initNowInfinite({ doc, win, observerFactory: factory })).toBeUndefined();
        expect(factory).not.toHaveBeenCalled();
    });

    it('初始无 nextUrl 时移除空哨兵', () => {
        const { doc, win } = setupPage(
            '/now/',
            '<div id="atk-memoslist"><div class="threads-item">m1</div><div class="btn-more"><a class="loader" href="javascript:(void)"></a></div></div>'
        );
        initNowInfinite({ doc, win });
        expect(doc.querySelector('.btn-more')).toBeNull();
        expect(refreshMocks.fold).toHaveBeenCalled();
    });

    it('进入视口自动拉取下一页：原列表追加不嵌套、更新 nextUrl 与地址栏、触发交互补挂与事件广播', async () => {
        const { doc, win, replaceState } = setupPage();
        const obs = mockObserver();
        const fetchImpl = vi.fn().mockResolvedValue(okResponse(pageHtml(['m3', 'm4'], '/now/3')));
        const events: unknown[] = [];
        doc.addEventListener(CONTENT_APPENDED_EVENT, (e) => events.push((e as CustomEvent).detail));

        const cleanup = initNowInfinite({ doc, win, fetchImpl, parseHtml: (h) => parseHTML(h).document as unknown as Document, observerFactory: obs.observerFactory })!;
        expect(obs.observe).toHaveBeenCalledTimes(1);

        obs.triggers[0]();
        await vi.waitFor(() => expect(doc.querySelectorAll('.threads-item')).toHaveLength(4));

        const list = doc.querySelector('#atk-memoslist')!;
        expect(list.querySelectorAll('#atk-memoslist')).toHaveLength(0);
        expect(Array.from(list.querySelectorAll('.threads-item')).map((el) => el.getAttribute('data-id'))).toEqual(['m1', 'm2', 'm3', 'm4']);
        // 哨兵保持在末尾
        expect(list.lastElementChild?.classList.contains('btn-more')).toBe(true);
        expect(doc.querySelector('.btn-more')?.getAttribute('data-next-url')).toBe('/now/3');
        expect(doc.querySelector('a.loader')?.getAttribute('href')).toBe('/now/3');
        expect(replaceState).toHaveBeenCalledWith(win.history.state, '', '/now/2');
        expect(fetchImpl).toHaveBeenCalledWith('/now/2', expect.objectContaining({ headers: { Accept: 'text/html' } }));
        expect(refreshMocks.zoom).toHaveBeenCalled();
        expect(refreshMocks.gallery).toHaveBeenCalled();
        expect(refreshMocks.fold).toHaveBeenCalledTimes(2);
        expect(refreshMocks.poolCreate).toHaveBeenCalled();
        expect(events).toHaveLength(1);
        expect((events[0] as { root: HTMLElement }).root).toBe(list);

        cleanup();
        expect(refreshMocks.poolDestroy).toHaveBeenCalled();
    });

    it('并发锁拦截重复触发，末页自动移除哨兵并断开观察器', async () => {
        const { doc, win } = setupPage();
        const obs = mockObserver();
        let resolveFetch: ((r: Response) => void) | undefined;
        const fetchImpl = vi
            .fn()
            .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }))
            .mockResolvedValueOnce(okResponse(pageHtml(['m9'], null)));

        const cleanup = initNowInfinite({ doc, win, fetchImpl, parseHtml: (h) => parseHTML(h).document as unknown as Document, observerFactory: obs.observerFactory })!;
        obs.triggers[0]();
        obs.triggers[0]();
        obs.triggers[0]();
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        resolveFetch!(okResponse(pageHtml(['m3'], '/now/3')));
        await vi.waitFor(() => expect(doc.querySelectorAll('.threads-item')).toHaveLength(3));
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        obs.triggers[0]();
        await vi.waitFor(() => expect(doc.querySelector('.btn-more')).toBeNull());
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(obs.disconnect).toHaveBeenCalled();
        expect(doc.querySelectorAll('.threads-item')).toHaveLength(4);

        cleanup();
    });

    it('点击兜底加载与 cleanup 中止在途请求：迟到响应不再写 DOM、解绑点击', async () => {
        const { doc, win } = setupPage();
        let resolveFetch: ((r: Response) => void) | undefined;
        let capturedSignal: AbortSignal | undefined;
        const fetchImpl = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
            capturedSignal = init?.signal as AbortSignal;
            return new Promise<Response>((resolve) => { resolveFetch = resolve; });
        });

        const cleanup = initNowInfinite({ doc, win, fetchImpl, parseHtml: (h) => parseHTML(h).document as unknown as Document })!;
        const link = doc.querySelector<HTMLAnchorElement>('a.loader')!;
        const clickEvent = new (dom.window as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }) as MouseEvent;
        link.dispatchEvent(clickEvent);
        expect(clickEvent.defaultPrevented).toBe(true);
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        cleanup();
        expect(capturedSignal?.aborted).toBe(true);
        resolveFetch!(okResponse(pageHtml(['late'], '/now/3')));
        await flush();
        expect(doc.querySelectorAll('.threads-item')).toHaveLength(2);
        expect(refreshMocks.poolDestroy).toHaveBeenCalled();

        // cleanup 后再点击不会重新发起请求
        link.dispatchEvent(new (dom.window as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('HTTP 失败优雅降级不崩、不打断哨兵，并允许重试恢复', async () => {
        const { doc, win } = setupPage();
        const obs = mockObserver();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const fetchImpl = vi
            .fn()
            .mockResolvedValueOnce({ ok: false, status: 500 } as Response)
            .mockResolvedValueOnce(okResponse(pageHtml(['ok'], null)));

        const cleanup = initNowInfinite({ doc, win, fetchImpl, parseHtml: (h) => parseHTML(h).document as unknown as Document, observerFactory: obs.observerFactory })!;
        obs.triggers[0]();
        await vi.waitFor(() => expect(warnSpy).toHaveBeenCalledTimes(1));
        expect(doc.querySelector('.btn-more')).not.toBeNull();
        expect(doc.querySelector('.btn-more')?.classList.contains('is-loading')).toBe(false);

        obs.triggers[0]();
        await vi.waitFor(() => expect(doc.querySelectorAll('.threads-item')).toHaveLength(3));
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        cleanup();
    });
});
