import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initCopyButton } from '../../src/lib/client/code';
import limitHight from '../../src/lib/client/fold';
import cocoMessage from '../../src/lib/coco-message';

vi.mock('../../src/lib/coco-message', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn()
    }
}));

type Dom = ReturnType<typeof parseHTML>;

let dom: Dom;

function setupPage(html: string, backgroundColor = 'rgb(18, 18, 18)') {
    dom = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
    vi.stubGlobal('document', dom.document);
    vi.stubGlobal('MutationObserver', undefined);
    vi.stubGlobal('getComputedStyle', vi.fn(() => ({ backgroundColor })));
    vi.stubGlobal('navigator', {});
    return dom;
}

function setScrollHeight(el: Element, height: number) {
    Object.defineProperty(el, 'scrollHeight', { value: height, configurable: true });
}

describe('initCopyButton 代码块外框与折叠控制', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('用独立 .code-block 外框包裹 <pre>，按钮挂在外框而非滚动 <pre> 内', () => {
        setupPage('<pre class="astro-code" data-sh="600"><code>line1\nline2</code></pre>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        setScrollHeight(pre, 600);

        initCopyButton();

        const wrapper = pre.parentElement as HTMLElement;
        expect(wrapper.classList.contains('code-block')).toBe(true);
        expect(pre.parentElement).toBe(wrapper);
        expect(wrapper.parentElement?.tagName).toBe('BODY');
        expect(pre.querySelector('.copy-button')).toBeNull();
        expect(pre.querySelector('.code-fold-button')).toBeNull();
        const copyBtn = wrapper.querySelector('.copy-button') as HTMLElement;
        expect(copyBtn?.parentElement).toBe(wrapper);
        const foldBtn = wrapper.querySelector('.code-fold-button') as HTMLElement;
        expect(foldBtn?.parentElement).toBe(wrapper);
        // 与随记折叠 .fold-button / .limit-hight 完全隔离
        expect(wrapper.querySelector('.fold-button')).toBeNull();
        expect(wrapper.classList.contains('limit-hight')).toBe(false);
        expect(wrapper.classList.contains('is-collapsed')).toBe(true);
        expect(wrapper.classList.contains('is-foldable')).toBe(true);
    });

    it('幂等包裹：重复执行 initCopyButton 不重复包外框也不重复插按钮', () => {
        setupPage('<pre data-sh="500"><code>x</code></pre>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        setScrollHeight(pre, 500);

        initCopyButton();
        initCopyButton();
        initCopyButton();

        expect(dom.document.querySelectorAll('.code-block').length).toBe(1);
        expect(pre.parentElement?.classList.contains('code-block')).toBe(true);
        expect(dom.document.querySelectorAll('.copy-button').length).toBe(1);
        expect(dom.document.querySelectorAll('.code-fold-button').length).toBe(1);
    });

    it('折叠阈值 400px 按 <pre> 的 scrollHeight 判断；短代码块不生成折叠按钮', () => {
        setupPage('<div><pre id="tall" data-sh="401"><code>tall</code></pre><pre id="short" data-sh="200"><code>short</code></pre></div>');
        const tall = dom.document.getElementById('tall') as unknown as HTMLElement;
        const short = dom.document.getElementById('short') as unknown as HTMLElement;
        setScrollHeight(tall, 401);
        setScrollHeight(short, 200);

        initCopyButton();

        const tallWrap = tall.parentElement as HTMLElement;
        const shortWrap = short.parentElement as HTMLElement;
        expect(tallWrap.classList.contains('is-collapsed')).toBe(true);
        expect(tallWrap.querySelector('.code-fold-button')).not.toBeNull();
        expect(shortWrap.classList.contains('code-block')).toBe(true);
        expect(shortWrap.classList.contains('is-collapsed')).toBe(false);
        expect(shortWrap.classList.contains('is-foldable')).toBe(false);
        expect(shortWrap.querySelector('.code-fold-button')).toBeNull();
        expect(shortWrap.querySelector('.copy-button')).not.toBeNull();
    });

    it('点击折叠按钮切换 .is-collapsed、图标、文案与 aria-expanded', () => {
        setupPage('<pre><code>x</code></pre>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        setScrollHeight(pre, 800);

        initCopyButton();
        const wrapper = pre.parentElement as HTMLElement;
        const btn = wrapper.querySelector('.code-fold-button') as HTMLButtonElement;
        expect(wrapper.classList.contains('is-collapsed')).toBe(true);
        expect(btn.getAttribute('aria-expanded')).toBe('false');
        expect(btn.querySelector('small')?.textContent).toBe('展开');
        expect(btn.querySelector('use')?.getAttribute('xlink:href')).toBe('/icons.svg#fold');

        btn.click();
        expect(wrapper.classList.contains('is-collapsed')).toBe(false);
        expect(wrapper.classList.contains('limit-hight')).toBe(false);
        expect(btn.getAttribute('aria-expanded')).toBe('true');
        expect(btn.querySelector('small')?.textContent).toBe('折叠');
        expect(btn.querySelector('use')?.getAttribute('xlink:href')).toBe('/icons.svg#collapse');

        btn.click();
        expect(wrapper.classList.contains('is-collapsed')).toBe(true);
        expect(btn.getAttribute('aria-expanded')).toBe('false');
        expect(btn.querySelector('small')?.textContent).toBe('展开');
    });

    it('位于 .kg-code-card 内时，.code-block 包在 figure 内部且保持在 <figcaption> 之前', () => {
        setupPage('<figure class="kg-card kg-code-card kg-card-hascaption"><pre><code>yaml</code></pre><figcaption><p>我的图注</p></figcaption></figure>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        setScrollHeight(pre, 500);

        initCopyButton();

        const figure = dom.document.querySelector('figure') as HTMLElement;
        const wrapper = pre.parentElement as HTMLElement;
        expect(wrapper.classList.contains('code-block')).toBe(true);
        expect(wrapper.parentElement).toBe(figure);
        const figcaption = figure.querySelector('figcaption') as HTMLElement;
        expect(figcaption.parentElement).toBe(figure);
        expect(wrapper.nextElementSibling).toBe(figcaption);
        expect(figcaption.textContent).toContain('我的图注');
    });

    it('普通非 Shiki 的 <pre><code> 也拥有独立定位外框与复制按钮', () => {
        setupPage('<pre><code>plain</code></pre>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        setScrollHeight(pre, 100);

        initCopyButton();

        const wrapper = pre.parentElement as HTMLElement;
        expect(wrapper.classList.contains('code-block')).toBe(true);
        expect(pre.classList.contains('astro-code')).toBe(false);
        expect(wrapper.querySelector('.copy-button')?.parentElement).toBe(wrapper);
    });

    it('将 pre 的计算背景色写入 --code-block-bg，透明背景回退到页面底色变量', () => {
        setupPage('<pre><code>x</code></pre>', 'rgb(10, 22, 18)');
        initCopyButton();
        const wrapper = dom.document.querySelector('.code-block') as HTMLElement;
        expect(wrapper.style.getPropertyValue('--code-block-bg')).toBe('rgb(10, 22, 18)');

        vi.stubGlobal('getComputedStyle', vi.fn(() => ({ backgroundColor: 'rgba(0, 0, 0, 0)' })));
        const pre2 = dom.document.createElement('pre');
        const code2 = dom.document.createElement('code');
        pre2.appendChild(code2);
        dom.document.body.appendChild(pre2);
        initCopyButton();
        expect((pre2.parentElement as HTMLElement).style.getPropertyValue('--code-block-bg')).toBeFalsy();
    });

    it('保留复制代码交互：读取 <code> 内容并反馈中文成功提示', async () => {
        setupPage('<pre><code>const a = 1;</code></pre>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        const code = pre.querySelector('code') as HTMLElement;
        Object.defineProperty(code, 'innerText', { value: 'const a = 1;\n', configurable: true });
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { clipboard: { writeText } });

        initCopyButton();
        const btn = dom.document.querySelector('.copy-button') as HTMLButtonElement;
        btn.click();
        await vi.waitFor(() => expect(cocoMessage.success).toHaveBeenCalledWith('代码已复制 😊'));
        expect(writeText).toHaveBeenCalledWith('const a = 1;\n');
        expect(cocoMessage.error).not.toHaveBeenCalled();
    });

    it('复制失败（剪贴板与 execCommand 均不可用）时给出中文失败提示', async () => {
        setupPage('<pre><code>fallback</code></pre>');
        const pre = dom.document.querySelector('pre') as unknown as HTMLElement;
        const code = pre.querySelector('code') as HTMLElement;
        Object.defineProperty(code, 'innerText', { value: 'fallback', configurable: true });
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
        (dom.document as unknown as { execCommand: (cmd: string) => boolean }).execCommand = () => {
            throw new Error('unsupported');
        };

        initCopyButton();
        (dom.document.querySelector('.copy-button') as HTMLButtonElement).click();

        await vi.waitFor(() => expect(cocoMessage.error).toHaveBeenCalledWith('复制失败，请手动复制'));
        expect(cocoMessage.success).not.toHaveBeenCalled();
    });

    it('与 fold.ts 随记折叠互不干扰：同处 .atk-content 内各自折叠', () => {
        setupPage('<div class="atk-content"><p>随记正文</p><pre><code>memo code</code></pre></div>');
        const atk = dom.document.querySelector('.atk-content') as HTMLElement;
        const pre = atk.querySelector('pre') as unknown as HTMLElement;
        setScrollHeight(pre, 700);
        setScrollHeight(atk, 900);

        initCopyButton();
        limitHight(atk);

        const wrapper = pre.parentElement as HTMLElement;
        expect(wrapper.classList.contains('is-collapsed')).toBe(true);
        // .atk-content 仍能生成自己的 .fold-button（不被代码块按钮冒充）
        expect(atk.querySelector('.fold-button')?.parentElement).toBe(atk);
        expect(atk.classList.contains('limit-hight')).toBe(true);
        // 点击代码块折叠按钮只影响代码块，不影响 .atk-content 的 limit-hight
        (wrapper.querySelector('.code-fold-button') as HTMLButtonElement).click();
        expect(wrapper.classList.contains('is-collapsed')).toBe(false);
        expect(atk.classList.contains('limit-hight')).toBe(true);
    });
});
