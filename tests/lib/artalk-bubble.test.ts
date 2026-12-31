import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { compile } from 'sass';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import type Artalk from 'artalk';
import {
    ARTALK_BUBBLE_INIT_CONF,
    gravatarUrlForEmail,
    initArtalkBubbleComments,
    isAdminCommentWrap,
    isDarkSiteTheme,
    markCommentWrap,
    md5Hex,
    setupBubbleEditor
} from '../../src/lib/client/artalk-bubble';

/** linkedom 无内建 MutationObserver：用可手动触发的桩观察 DOM 装饰对观察器的幂等响应。 */
class StubMutationObserver {
    static instances: StubMutationObserver[] = [];
    cb: MutationCallback;
    disconnected = false;

    constructor(cb: MutationCallback) {
        this.cb = cb;
        StubMutationObserver.instances.push(this);
    }
    observe() {}
    disconnect() {
        this.disconnected = true;
    }
    takeRecords(): MutationRecord[] {
        return [];
    }
    fire() {
        this.cb([], this as unknown as MutationObserver);
    }

    static reset() {
        StubMutationObserver.instances = [];
    }
}

const EDITOR_HTML = `<div class="at-comments artalk">
    <div class="atk-main-editor">
        <div class="atk-header">
            <input name="name" class="atk-name" type="text" required="required" placeholder="昵称">
            <input name="email" class="atk-email" type="email" required="required" placeholder="邮箱">
            <input name="link" class="atk-link" type="url" placeholder="网址">
        </div>
        <div class="atk-textarea-wrap"><textarea class="atk-textarea" placeholder="键入内容..."></textarea></div>
        <div class="atk-plug-panel-wrap" style="display: none"></div>
        <div class="atk-bottom">
            <div class="atk-item atk-bottom-left">
                <span class="atk-state-wrap"></span>
                <span class="atk-plug-btn-wrap">
                    <span class="atk-plug-btn"><i role="img" aria-label="表情"></i></span>
                    <span class="atk-plug-btn"><i role="img" aria-label="预览"></i></span>
                </span>
            </div>
            <div class="atk-item"><button type="button" class="atk-send-btn">发送</button></div>
        </div>
        <div class="atk-notify-wrap"></div>
    </div>
    <div class="atk-list"><div class="atk-list-body"><div class="atk-list-comments-wrap"></div></div></div>
</div>`;

function setupDom(html = EDITOR_HTML) {
    const { window, document } = parseHTML(html);
    (globalThis as Record<string, unknown>).window = window;
    return { window, document };
}

describe('Artalk 气泡评论区增强逻辑', () => {
    beforeEach(() => {
        StubMutationObserver.reset();
        vi.stubGlobal('MutationObserver', StubMutationObserver);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('MD5 与 Node 原生 crypto 一致（覆盖 UTF-8 与分组边界长度）', () => {
        const vectors = ['', 'abc', 'hi@1900.live', 'luoluo@hux.ink', '测试@例子.cn', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'b'.repeat(120)];
        for (const v of vectors) {
            expect(md5Hex(v)).toBe(createHash('md5').update(v).digest('hex'));
        }
        expect(gravatarUrlForEmail('  Hi@1900.LIVE ')).toBe(
            `https://cravatar.com/avatar/${createHash('md5').update('hi@1900.live').digest('hex')}?d=mp&s=80`
        );
    });

    it('管理员徽标识别：认 Admin/管理员 文本，不误判普通认证图标', () => {
        const { document } = setupDom(`
            <div>
                <div class="atk-comment-wrap" id="c1"><div class="atk-badge-wrap"><span class="atk-badge">Admin</span></div></div>
                <div class="atk-comment-wrap" id="c2"><div class="atk-badge-wrap"><span class="atk-badge">管理员</span></div></div>
                <div class="atk-comment-wrap" id="c3"><div class="atk-badge-wrap"><span class="atk-icon-verified"></span></div></div>
                <div class="atk-comment-wrap" id="c4"></div>
            </div>`);
        expect(isAdminCommentWrap(document.getElementById('c1') as HTMLElement)).toBe(true);
        expect(isAdminCommentWrap(document.getElementById('c2') as HTMLElement)).toBe(true);
        expect(isAdminCommentWrap(document.getElementById('c3') as HTMLElement)).toBe(false);
        expect(isAdminCommentWrap(document.getElementById('c4') as HTMLElement)).toBe(false);
        expect(isAdminCommentWrap(document.getElementById('c4') as HTMLElement, 'Admin')).toBe(true);
    });

    it('markCommentWrap：打 .is-admin、装饰引用跳转卡与代码语言标签且幂等', () => {
        const { document } = setupDom(`
            <div class="atk-comment-wrap" id="w">
                <div class="atk-body">
                    <div class="atk-reply-to"><div class="atk-meta">回复 <span class="atk-nick">@落落</span>:</div><div class="atk-content"><p>原文</p></div></div>
                    <div class="atk-content"><pre><code class="language-typescript">const a = 1;</code></pre></div>
                </div>
            </div>`);
        const wrap = document.getElementById('w') as HTMLElement;
        markCommentWrap(wrap);
        markCommentWrap(wrap);

        expect(wrap.classList.contains('is-admin')).toBe(false);
        wrap.querySelector('.atk-body')?.insertAdjacentHTML('afterbegin', '<span class="atk-badge-wrap"><span class="atk-badge">Admin</span></span>');
        markCommentWrap(wrap, 'Admin');
        expect(wrap.classList.contains('is-admin')).toBe(true);

        const card = wrap.querySelector('.atk-reply-to') as HTMLElement;
        expect(card.getAttribute('role')).toBe('button');
        expect(card.getAttribute('tabindex')).toBe('0');
        expect(wrap.querySelectorAll('.jump-hint').length).toBe(1);
        expect(wrap.querySelector('pre')?.getAttribute('data-lang')).toBe('typescript');
    });

    it('setupBubbleEditor：补齐 4 个 label 与图标包裹、保留原生属性、幂等装饰插件按钮', () => {
        const { document } = setupDom();
        const editor = document.querySelector('.atk-main-editor') as HTMLElement;
        const handle = setupBubbleEditor(editor, document);
        // 同一元素重复调用返回同一实例，不重复包裹
        expect(setupBubbleEditor(editor, document)).toBe(handle);

        for (const name of ['name', 'email', 'link']) {
            const input = editor.querySelector(`input[name="${name}"]`) as HTMLInputElement;
            const wrap = input.parentElement as HTMLElement;
            expect(wrap.classList.contains('field-wrap')).toBe(true);
            expect(input.getAttribute('placeholder')).toBe(' ');
            const label = wrap.querySelector('label.float-label') as HTMLLabelElement;
            expect(label.getAttribute('for')).toBe(input.id);
            expect(input.id).not.toBe('');
            if (name !== 'link') expect(input.hasAttribute('required')).toBe(true);
        }
        expect(editor.querySelectorAll('.field-wrap').length).toBe(3);

        const textarea = editor.querySelector('.atk-textarea') as HTMLTextAreaElement;
        expect(textarea.getAttribute('placeholder')).toBe(' ');
        expect((textarea.nextElementSibling as HTMLElement).classList.contains('textarea-float-label')).toBe(true);
        expect(textarea.getAttribute('name')).toBeNull(); // 未凭空添加 name 干扰表单序列化
        expect(textarea.closest('.field-wrap')).toBeNull(); // 正文不被塞进资料网格

        const labels = Array.from(editor.querySelectorAll('.plug-label')).map((el) => el.textContent);
        expect(labels).toEqual(['表情', '预览']);
        const plugBtns = editor.querySelectorAll('.atk-plug-btn');
        expect(plugBtns[0].querySelector('i')).not.toBeNull();
        expect(plugBtns[1].getAttribute('title')).toBe('Markdown 预览');

        // Artalk 插件后续重写 placeholder 时，MutationObserver 回调重新归一为空白
        (editor.querySelector('[name="name"]') as HTMLInputElement).setAttribute('placeholder', '昵称');
        StubMutationObserver.instances.forEach((o) => {
            if (!o.disconnected) o.fire();
        });
        expect((editor.querySelector('[name="name"]') as HTMLInputElement).getAttribute('placeholder')).toBe(' ');
        handle.destroy();
    });

    it('移动端折叠条同步头像/昵称/Admin 徽标，未填与已填文案切换正确', () => {
        const { document } = setupDom();
        const editor = document.querySelector('.atk-main-editor') as HTMLElement;
        const handle = setupBubbleEditor(editor, document);
        const toggle = editor.querySelector('.atk-meta-toggle') as HTMLButtonElement;
        const nameEl = toggle.querySelector('.meta-id-name') as HTMLElement;
        const subEl = toggle.querySelector('.meta-id-sub') as HTMLElement;

        expect(nameEl.textContent).toBe('填写昵称、邮箱（必填）');
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(toggle.classList.contains('is-filled')).toBe(false);

        toggle.click();
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(toggle.nextElementSibling?.classList.contains('is-open')).toBe(true);

        const nameInput = editor.querySelector('[name="name"]') as HTMLInputElement;
        const emailInput = editor.querySelector('[name="email"]') as HTMLInputElement;
        nameInput.value = '落落vici';
        nameInput.dispatchEvent(new (editor.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event('input'));
        emailInput.value = 'luoluo@hux.ink';
        emailInput.dispatchEvent(new (editor.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event('input'));
        handle.setAdmin(true);

        expect(nameEl.textContent).toBe('落落vici');
        expect(subEl.textContent).toBe('luoluo@hux.ink');
        expect(toggle.querySelector('.meta-admin-badge')?.classList.contains('is-shown')).toBe(true);
        expect(emailInput.closest('.field-wrap')?.classList.contains('is-valid')).toBe(true);
        expect(nameInput.closest('.field-wrap')?.classList.contains('is-valid')).toBe(true);
        expect(toggle.querySelector('.meta-mini-avatar img')?.getAttribute('src')).toBe(gravatarUrlForEmail('luoluo@hux.ink'));
        expect(toggle.classList.contains('is-filled')).toBe(true);

        nameInput.value = '';
        nameInput.dispatchEvent(new (editor.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event('input'));
        expect(toggle.classList.contains('is-filled')).toBe(false);

        const css = compile('src/styles/blocks/comments.scss', { style: 'expanded', quietDeps: true }).css.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.at-bubble > \.atk-main-editor > \.atk-meta-toggle\.is-filled\s*\{[^}]*margin-bottom:\s*6px;[^}]*border-bottom:\s*1px solid var\(--gray-200\);/);
        expect(css).toMatch(/\.at-bubble > \.atk-main-editor > \.atk-meta-toggle\s*\{[^}]*border:\s*0;/);
        handle.destroy();
    });

    it('提交捕获校验：缺项时拦截原生提交并展开资料栏+抖动提示，填全后放行', () => {
        const { document } = setupDom();
        const editor = document.querySelector('.atk-main-editor') as HTMLElement;
        const win = editor.ownerDocument.defaultView as Window;
        const handle = setupBubbleEditor(editor, document);
        const sendBtn = editor.querySelector('.atk-send-btn') as HTMLElement;
        const nativeSubmitSpy = vi.fn();
        sendBtn.addEventListener('click', nativeSubmitSpy);

        sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
        expect(nativeSubmitSpy).not.toHaveBeenCalled();
        expect(sendBtn.closest('.atk-main-editor')?.classList.contains('is-shaking')).toBe(true);
        expect(editor.querySelector('[name="name"]')?.closest('.field-wrap')?.classList.contains('is-invalid')).toBe(true);
        expect(editor.querySelector('.atk-bubble-local-notify')?.textContent).toContain('昵称');
        expect(editor.querySelector('.atk-meta-accordion')?.classList.contains('is-open')).toBe(true);

        (editor.querySelector('[name="name"]') as HTMLInputElement).value = '测试访客';
        (editor.querySelector('[name="email"]') as HTMLInputElement).value = 'guest@example.com';
        (editor.querySelector('.atk-textarea') as HTMLTextAreaElement).value = '你好，气泡！';
        sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
        expect(nativeSubmitSpy).toHaveBeenCalledTimes(1);
        handle.destroy();
    });

    it('提交捕获校验：管理员编辑态隐藏资料栏且 email 为空时跳过昵称/邮箱必填，仍可正常提交', () => {
        const { document } = setupDom();
        const editor = document.querySelector('.atk-main-editor') as HTMLElement;
        const win = editor.ownerDocument.defaultView as Window;
        const handle = setupBubbleEditor(editor, document);
        const header = editor.querySelector('.atk-header') as HTMLElement;
        const sendBtn = editor.querySelector('.atk-send-btn') as HTMLElement;
        const nativeSubmitSpy = vi.fn();
        sendBtn.addEventListener('click', nativeSubmitSpy);

        // 模拟 Artalk StateEdit.edit()：隐藏 header、写入正文，公开接口评论无 email 明文
        header.style.display = 'none';
        (editor.querySelector('.atk-textarea') as HTMLTextAreaElement).value = '编辑后的评论正文';

        sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
        expect(nativeSubmitSpy).toHaveBeenCalledTimes(1);
        expect(editor.querySelector('.atk-bubble-local-notify')).toBeNull();
        expect((editor.querySelector('[name="email"]') as HTMLInputElement).closest('.field-wrap')?.classList.contains('is-invalid')).toBe(false);

        // 编辑态正文为空仍拦截提示，但不强制展开资料栏
        (editor.querySelector('.atk-textarea') as HTMLTextAreaElement).value = '   ';
        sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
        expect(nativeSubmitSpy).toHaveBeenCalledTimes(1);
        expect(editor.querySelector('.atk-bubble-local-notify')?.textContent).toContain('评论内容不能为空');
        expect(editor.querySelector('.atk-meta-accordion')?.classList.contains('is-open')).toBe(false);

        // 退出编辑态恢复 header 后，未填资料仍恢复必填拦截
        header.style.display = '';
        sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
        expect(nativeSubmitSpy).toHaveBeenCalledTimes(1);
        expect(editor.querySelector('.atk-bubble-local-notify')?.textContent).toContain('昵称');
        handle.destroy();
    });

    it('本地错误提示：补填对应项变有效后即刻移除 DOM 并清理定时器，无需等 3.2s', () => {
        vi.useFakeTimers();
        try {
            const { document } = setupDom();
            const editor = document.querySelector('.atk-main-editor') as HTMLElement;
            const win = editor.ownerDocument.defaultView as Window;
            const handle = setupBubbleEditor(editor, document);
            const sendBtn = editor.querySelector('.atk-send-btn') as HTMLElement;
            const nameInput = editor.querySelector('[name="name"]') as HTMLInputElement;
            const emailInput = editor.querySelector('[name="email"]') as HTMLInputElement;
            const textarea = editor.querySelector('.atk-textarea') as HTMLTextAreaElement;
            const fireInput = (el: HTMLInputElement | HTMLTextAreaElement) =>
                el.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));

            textarea.value = '正文已有内容';
            sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
            expect(editor.querySelector('.atk-bubble-local-notify')?.textContent).toContain('昵称');

            // 只填昵称仍缺邮箱：资料提示仍在
            nameInput.value = '落落vici';
            fireInput(nameInput);
            expect(editor.querySelector('.atk-bubble-local-notify')).not.toBeNull();

            // 邮箱补填有效：资料提示立即消失（即便正文本就没问题/或正文清空也不影响资料提示解除）
            emailInput.value = 'luoluo@hux.ink';
            fireInput(emailInput);
            expect(editor.querySelector('.atk-bubble-local-notify')).toBeNull();
            expect(editor.querySelector('.field-wrap.is-invalid')).toBeNull();

            // 正文为空的提示在正文补填后同样立即消失
            nameInput.value = 'A';
            emailInput.value = 'a@b.co';
            textarea.value = '';
            sendBtn.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
            expect(editor.querySelector('.atk-bubble-local-notify')?.textContent).toContain('评论内容不能为空');
            textarea.value = '补写正文';
            fireInput(textarea);
            expect(editor.querySelector('.atk-bubble-local-notify')).toBeNull();
            vi.runAllTimers();
            expect(editor.querySelector('.atk-bubble-local-notify')).toBeNull();
            handle.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it('initArtalkBubbleComments：作用域 class、list-loaded 打标、引用点击委托、主题 dark 同步与清理', () => {
        const { document } = setupDom(`
            <div>${EDITOR_HTML}<div class="atk-list-comments-wrap"></div></div>`);
        // 调整结构：.at-comments 根包含 editor 与 list
        const root = document.querySelector('.at-comments') as HTMLElement;
        const listWrap = document.createElement('div');
        listWrap.className = 'atk-list-comments-wrap';
        listWrap.innerHTML = `
            <div class="atk-comment-wrap" id="atk-comment-14303">
                <div class="atk-main"><div class="atk-badge-wrap"><span class="atk-badge">Admin</span></div>
                    <div class="atk-body"><div class="atk-reply-to"><span class="atk-meta"><span class="atk-nick">@落落</span></span><div class="atk-content">原文</div></div></div>
                </div>
            </div>`;
        root.appendChild(listWrap);
        document.documentElement.setAttribute('data-theme-type', 'light');
        expect(isDarkSiteTheme(document)).toBe(false);

        const handlers = new Map<string, (...args: never[]) => void>();
        const fakeArtalk = {
            on: vi.fn((name: string, fn: (...args: never[]) => void) => handlers.set(name, fn)),
            off: vi.fn((name: string) => handlers.delete(name)),
            setDarkMode: vi.fn()
        };
        const cleanup = initArtalkBubbleComments({ artalk: fakeArtalk as unknown as Artalk, root, doc: document });

        expect(root.classList.contains('at-bubble')).toBe(true);
        handlers.get('list-loaded')?.([] as never);
        expect(document.getElementById('atk-comment-14303')?.classList.contains('is-admin')).toBe(true);

        // 点击整张引用卡（非链接区域）触发内部 .atk-nick 原生跳转
        const nickClickSpy = vi.fn();
        const nickEl = root.querySelector('.atk-reply-to .atk-nick') as HTMLElement;
        nickEl.addEventListener('click', nickClickSpy);
        const replyCard = root.querySelector('.atk-reply-to') as HTMLElement;
        replyCard.dispatchEvent(new ((document.defaultView as unknown as { Event: typeof Event }).Event)('click', { bubbles: true, cancelable: true }));
        expect(nickClickSpy).toHaveBeenCalledTimes(1);

        // user-changed 同步移动端折叠条 Admin 标识
        handlers.get('user-changed')?.({ is_admin: true } as never);
        expect(root.querySelector('.meta-admin-badge')?.classList.contains('is-shown')).toBe(true);

        // 切深色主题后触发主题观察器 → setDarkMode(true)
        document.documentElement.setAttribute('data-theme-type', 'dark');
        expect(isDarkSiteTheme(document)).toBe(true);
        StubMutationObserver.instances.forEach((o) => {
            if (!o.disconnected) o.fire();
        });
        expect(fakeArtalk.setDarkMode).toHaveBeenCalledWith(true);

        cleanup();
        expect(root.classList.contains('at-bubble')).toBe(false);
        expect(fakeArtalk.off).toHaveBeenCalledTimes(5);
        expect(handlers.size).toBe(0);
    });
});

describe('评论区样式与装配约束', () => {
    it('ARTALK_BUBBLE_INIT_CONF 强制 flatMode + 固定编辑器，且不覆写评论排序参数', () => {
        expect(ARTALK_BUBBLE_INIT_CONF).toMatchObject({ flatMode: true, editorTravel: false, preferRemoteConf: false });
        expect('listFetchParamsModifier' in ARTALK_BUBBLE_INIT_CONF).toBe(false);
        expect('sort_by' in ARTALK_BUBBLE_INIT_CONF).toBe(false);
    });

    it('Comments.astro 在 Artalk.css 之后加载自定义样式，并正确挂载/清理增强', () => {
        const astro = readFileSync('src/components/islands/Comments.astro', 'utf8');
        const idxArtalkCss = astro.indexOf("import 'artalk/dist/Artalk.css';");
        const idxCustomCss = astro.indexOf("import '../../styles/blocks/comments.scss';");
        expect(idxArtalkCss).toBeGreaterThan(-1);
        expect(idxCustomCss).toBeGreaterThan(idxArtalkCss);
        expect(astro).toContain('...ARTALK_BUBBLE_INIT_CONF');
        expect(astro).toContain('pvAdd: false');
        expect(astro).toContain('initArtalkBubbleComments({ artalk, root: commentsEl })');
        expect(astro).toContain('cleanupBubble();');
        expect(astro).toContain('buildGolinkUrl(href)');
        expect(astro).not.toContain('.atk-admin');
    });

    it('SCSS 编译零警告、8px 圆角复用 $padding-8、作用域隔离且保留验证码 color-scheme: light 修复', () => {
        const warnings: string[] = [];
        const css = compile('src/styles/blocks/comments.scss', {
            style: 'expanded',
            quietDeps: true,
            logger: { warn: (msg) => warnings.push(String(msg)) }
        }).css;

        expect(warnings).toEqual([]);
        expect(css).toContain('--bubble-radius: 0.5rem');
        expect(css).not.toContain('--at-color-bg: var(--gray-200)');
        expect(css).toContain('.at-bubble .atk-main .atk-body');
        expect(css).toContain('.at-bubble .is-admin > .atk-comment');
        expect(css).toContain('.at-bubble .atk-main .atk-body::before');
        expect(cssNoCommentsSelectorsOnly(css)).not.toMatch(/\.at-bubble \.atk-header\b/);
        function cssNoCommentsSelectorsOnly(c: string) { return c.replace(/\/\*[\s\S]*?\*\//g, ''); }
        expect(css).toContain('color-mix');
        expect(css).toContain('@media (hover: none), (max-width: 640px)');
        expect(css).toContain('@media (prefers-reduced-motion: reduce)');
        // 验证码去白底修复不回退
        expect(css).toContain('color-scheme: light');
        expect(css).toContain('data-layer-name^=');
        expect(css).toContain('background: transparent');
        // 未污染 /now/ 静态 memos 的作用域（不为 .page-memos 写任何气泡规则）
        const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(cssNoComments).not.toContain('.page-memos');
        expect(cssNoComments).not.toContain('.atk-admin');

        const nowScss = readFileSync('src/styles/pages/now.scss', 'utf8');
        expect(nowScss).toContain('.page-memos');

        const shellBase = readFileSync('src/styles/main/_shell-base.scss', 'utf8');
        expect(shellBase).not.toContain('.atk-main-editor:focus-within');
    });

    it('表单整体统一底色且无内部分隔线；限高按钮重置 left/width/transform 防压字', () => {
        const css = compile('src/styles/blocks/comments.scss', { style: 'expanded', quietDeps: true }).css.replace(/\/\*[\s\S]*?\*\//g, '');
        const ruleBody = (selectorPart: string) => {
            const re = new RegExp(`\\{[^{}]*\\}`, 'g');
            const blocks = css.match(new RegExp(`[^{}]*\\{[^{}]*\\}`, 'g')) || [];
            void re;
            return blocks.filter((b) => b.split('{')[0].split(',').some((s) => s.trim() === selectorPart)).map((b) => b.split('{')[1].slice(0, -1));
        };
        for (const sel of [
            '.at-bubble .atk-main-editor .atk-header',
            '.at-bubble > .atk-main-editor > .atk-textarea-wrap',
            '.at-bubble > .atk-main-editor > .atk-bottom',
            '.at-bubble > .atk-main-editor > .atk-plug-panel-wrap',
            '.at-bubble > .atk-main-editor > .atk-meta-toggle'
        ]) {
            const bodies = ruleBody(sel);
            expect(bodies.length, sel).toBeGreaterThan(0);
            for (const body of bodies) {
                expect(body, sel).not.toMatch(/border-(top|bottom)\s*:\s*[^0]/);
                expect(body, sel).not.toContain('var(--bubble-inset)');
                expect(body, sel).not.toMatch(/background(?:-color)?\s*:\s*(?!transparent)[a-z#]/);
            }
        }
        const limitBtn = ruleBody('.at-bubble .atk-height-limit-btn').join('\n');
        expect(limitBtn).toContain('left: auto');
        expect(limitBtn).toContain('width: auto');
        expect(limitBtn).toContain('transform: none');
    });

    it('评论排序不覆写 sort_by（恢复 Artalk 原生默认），且 footer 操作项原生右边距被重置', () => {
        expect('listFetchParamsModifier' in ARTALK_BUBBLE_INIT_CONF).toBe(false);
        const astro = readFileSync('src/components/islands/Comments.astro', 'utf8');
        expect(astro).not.toContain('listFetchParamsModifier');
        expect(astro).not.toContain('sort_by');

        const css = compile('src/styles/blocks/comments.scss', { style: 'expanded', quietDeps: true }).css.replace(/\/\*[\s\S]*?\*\//g, '');
        const footerRule = (css.match(/[^{}]*\{[^{}]*\}/g) || []).find((b) => b.split('{')[0].trim() === '.at-bubble .atk-comment > .atk-main > .atk-footer .atk-actions > span:not(:last-child):not(.atk-hide)');
        expect(footerRule).toContain('margin-right: 0');
    });

    it('评论数量栏无底线、资料框常驻无可见描边、正文框带雾面底色且占位原地隐藏', () => {
        const css = compile('src/styles/blocks/comments.scss', { style: 'expanded', quietDeps: true }).css.replace(/\/\*[\s\S]*?\*\//g, '');
        const blocks = css.match(/[^{}]*\{[^{}]*\}/g) || [];
        const ruleBody = (selector: string) =>
            blocks.filter((b) => b.split('{')[0].split(',').some((s) => s.trim() === selector)).map((b) => b.split('{')[1].slice(0, -1)).join('\n');

        expect(ruleBody('.at-bubble > .atk-list > .atk-list-header')).toContain('border-bottom: 0');

        const fieldWrap = ruleBody('.at-bubble .field-wrap');
        expect(fieldWrap).toContain('border: 1px solid transparent');
        expect(fieldWrap).not.toMatch(/border-color\s*:\s*(?!transparent)/);

        const textarea = ruleBody('.at-bubble .atk-textarea-wrap > .atk-textarea');
        expect(textarea).toContain('background-color: var(--bubble-field-bg)');
        expect(textarea).toContain('padding: 12px 14px');
        expect(textarea).toContain('min-height: 96px');

        const hideLabel = ruleBody('.at-bubble .atk-textarea:focus + .textarea-float-label') + ruleBody('.at-bubble .atk-textarea:not(:placeholder-shown) + .textarea-float-label');
        expect(hideLabel).toContain('opacity: 0');
        expect(hideLabel).toContain('visibility: hidden');
        expect(hideLabel).not.toMatch(/\btop\s*:/);
    });

    it('方案 A 原生主题令牌：评论区零硬编码 hex 色值，且覆盖 .artalk.atk-dark-mode 防冷灰回退', () => {
        const dir = 'src/styles/blocks/comments';
        for (const file of readdirSync(dir).filter((n) => n.endsWith('.scss'))) {
            const code = readFileSync(`${dir}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
            expect(code.match(/#[0-9a-fA-F]{3,8}\b/g), `${file} 不应残留写死 hex 色值`).toBeNull();
        }
        const css = compile('src/styles/blocks/comments.scss', { style: 'expanded', quietDeps: true }).css.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(css).toMatch(/\.artalk\.atk-dark-mode[^{]*\{[^}]*--at-color-bg-grey:\s*var\(--surface-card\);/);
        expect(css).toContain('--bubble-field-bg: var(--surface-card)');
        expect(css).toContain('--b-v-bg: var(--surface-card)');
        expect(css).toMatch(/pre code span\[style\]\s*\{[^}]*color:\s*inherit\s*!important/);
    });
});
