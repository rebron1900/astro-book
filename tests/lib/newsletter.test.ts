import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';

import { NEWSLETTER_ENDPOINT, initNewsletter, submitNewsletter } from '../../src/lib/client/newsletter';

type FetchCall = { url: string; init: RequestInit };
type FetchResult = { ok: boolean; status?: number; json: () => Promise<unknown> };

function fakeFetch(result: FetchResult | Error) {
    const calls: FetchCall[] = [];
    const fn = vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        if (result instanceof Error) throw result;
        return result as unknown as Response;
    });
    return { fn: fn as unknown as typeof fetch, calls };
}

describe('submitNewsletter 接口契约', () => {
    it('按契约 POST JSON（含蜜罐字段），成功取 data.message 并清空', async () => {
        const { fn, calls } = fakeFetch({ ok: true, json: async () => ({ message: '收到，请查收确认邮件' }) });
        const result = await submitNewsletter('reader@example.com', 'hp-value', fn);
        expect(result).toEqual({ ok: true, message: '收到，请查收确认邮件' });
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe(NEWSLETTER_ENDPOINT);
        expect(calls[0].init.method).toBe('POST');
        expect(calls[0].init.headers).toEqual({ 'Content-Type': 'application/json' });
        expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: 'reader@example.com', website: 'hp-value' });
    });

    it('成功但无非 JSON body 时用「订阅成功」兜底', async () => {
        const { fn } = fakeFetch({
            ok: true,
            json: async () => {
                throw new SyntaxError('Unexpected token');
            }
        });
        await expect(submitNewsletter('a@b.c', '', fn)).resolves.toEqual({ ok: true, message: '订阅成功' });
    });

    it('失败时优先返回 data.error，否则「订阅失败」', async () => {
        const withError = fakeFetch({ ok: false, status: 400, json: async () => ({ error: '邮箱格式不正确' }) });
        await expect(submitNewsletter('a@b.c', '', withError.fn)).resolves.toEqual({ ok: false, message: '邮箱格式不正确' });

        const withoutError = fakeFetch({ ok: false, status: 500, json: async () => ({}) });
        await expect(submitNewsletter('a@b.c', '', withoutError.fn)).resolves.toEqual({ ok: false, message: '订阅失败' });

        const nonJson = fakeFetch({
            ok: false,
            status: 502,
            json: async () => {
                throw new SyntaxError('bad gateway');
            }
        });
        await expect(submitNewsletter('a@b.c', '', nonJson.fn)).resolves.toEqual({ ok: false, message: '订阅失败' });
    });

    it('网络异常时兜底且不抛出', async () => {
        const { fn } = fakeFetch(new TypeError('Failed to fetch'));
        await expect(submitNewsletter('a@b.c', '', fn)).resolves.toEqual({ ok: false, message: '网络异常，请稍后再试' });
    });
});

describe('initNewsletter 表单交互', () => {
    const PAGE = `<!doctype html><html><body>
        <section data-newsletter>
            <form data-newsletter-form>
                <input name="email" type="email" />
                <input name="website" type="text" />
                <button type="submit">订阅</button>
            </form>
            <p data-msg role="status"></p>
        </section>
    </body></html>`;

    it('提交成功后清空表单并恢复按钮，重复提交不重复绑定', async () => {
        const { window, document } = parseHTML(PAGE) as any;
        (globalThis as any).document = document;
        (globalThis as any).window = window;

        const { fn, calls } = fakeFetch({ ok: true, json: async () => ({ message: '订阅成功' }) });
        (globalThis as any).fetch = fn;

        const cleanup = initNewsletter(document);
        const section = document.querySelector('[data-newsletter]') as any;
        const form = section.querySelector('[data-newsletter-form]') as any;
        const input = section.querySelector('input[name="email"]') as any;
        const msg = section.querySelector('[data-msg]') as any;
        const button = section.querySelector('button[type="submit"]') as any;
        const hp = section.querySelector('input[name="website"]') as any;
        form.reset = () => {
            input.value = '';
            hp.value = '';
        };

        input.value = 'reader@example.com';
        hp.value = 'bot';
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(msg.textContent).toBe('订阅成功'));
        expect(calls).toHaveLength(1);
        expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: 'reader@example.com', website: 'bot' });
        expect(input.value).toBe('');
        expect(button.disabled).toBe(false);
        expect(msg.dataset.state).toBe('ok');

        // 同一表单再次提交仍只绑定一次，不会产生双请求
        input.value = 'again@example.com';
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(calls).toHaveLength(2));
        await vi.waitFor(() => expect(button.disabled).toBe(false));

        // 未重新 init 前重复调用不会重复绑定
        initNewsletter(document);
        input.value = 'third@example.com';
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(calls).toHaveLength(3));

        cleanup();
    });

    it('空邮箱不发起请求，失败时展示错误状态', async () => {
        const { window, document } = parseHTML(PAGE) as any;
        (globalThis as any).document = document;
        (globalThis as any).window = window;

        const { fn, calls } = fakeFetch({ ok: false, json: async () => ({ error: '订阅失败' }) });
        (globalThis as any).fetch = fn;

        const cleanup = initNewsletter(document);
        const section = document.querySelector('[data-newsletter]') as any;
        const form = section.querySelector('[data-newsletter-form]') as any;
        const msg = section.querySelector('[data-msg]') as any;
        const input = section.querySelector('input[name="email"]') as any;

        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        expect(calls).toHaveLength(0);
        expect(msg.dataset.state).toBe('error');

        input.value = 'reader@example.com';
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(msg.dataset.state).toBe('error'));
        expect(msg.textContent).toBe('订阅失败');
        cleanup();
    });

    it('侧栏弹窗：打开聚焦邮箱、点遮罩与关闭按钮均关闭、清理时关闭残留', () => {
        const DIALOG_PAGE = `<!doctype html><html><body>
            <section data-newsletter>
                <button type="button" data-nl-open>订阅</button>
                <dialog>
                    <button type="button" data-nl-close>×</button>
                    <form data-newsletter-form>
                        <input name="email" type="email" />
                        <input name="website" type="text" />
                        <button type="submit">订阅</button>
                    </form>
                    <p data-msg role="status"></p>
                </dialog>
            </section>
        </body></html>`;
        const { window, document } = parseHTML(DIALOG_PAGE) as any;
        (globalThis as any).document = document;
        (globalThis as any).window = window;

        const section = document.querySelector('[data-newsletter]') as any;
        const dialog = section.querySelector('dialog') as any;
        const trigger = section.querySelector('[data-nl-open]') as any;
        const closeBtn = section.querySelector('[data-nl-close]') as any;
        const input = section.querySelector('input[name="email"]') as any;

        let focused = false;
        input.focus = () => {
            focused = true;
        };
        let open = false;
        dialog.showModal = () => {
            open = true;
            dialog.setAttribute('open', '');
        };
        dialog.close = () => {
            open = false;
            dialog.removeAttribute('open');
        };
        Object.defineProperty(dialog, 'open', { get: () => open });

        const cleanup = initNewsletter(document);

        trigger.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
        expect(open).toBe(true);
        expect(focused).toBe(true);

        // 点击遮罩（target 即 dialog 本身）关闭
        const backdropClick = new window.Event('click', { bubbles: true });
        Object.defineProperty(backdropClick, 'target', { value: dialog });
        dialog.dispatchEvent(backdropClick);
        expect(open).toBe(false);

        trigger.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
        expect(open).toBe(true);
        closeBtn.dispatchEvent(new window.Event('click', { bubbles: true }));
        expect(open).toBe(false);

        // 清理函数保证残留打开的弹窗被关上
        trigger.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
        expect(open).toBe(true);
        cleanup();
        expect(open).toBe(false);
    });

    it('弹窗底部 amber.pub 署名链接保持单行不被移动端抽屉链接规则覆盖为块级', () => {
        const component = readFileSync('src/components/ui/NewsletterSubscribe.astro', 'utf8');
        const mainScss = readFileSync('src/styles/main/_shell-base.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_layout-search.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_drawer-responsive.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_brand-status.scss', 'utf8');
        const nlScss = readFileSync('src/styles/blocks/newsletter/_base-tokens.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/newsletter/_mixins.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/newsletter/_inline-sidebar.scss', 'utf8') +
        '\n' + readFileSync('src/styles/blocks/newsletter/_dialog-credit.scss', 'utf8');

        expect(component).toContain('class="nl-credit-link"');
        expect(mainScss).toContain('a:not(.toc-cat-link):not(.nl-credit-link)');
        expect(nlScss).toMatch(/\.nl-credit--dialog[\s\S]*display:\s*inline-flex;[\s\S]*flex-wrap:\s*nowrap;[\s\S]*white-space:\s*nowrap;/);
    });
});
