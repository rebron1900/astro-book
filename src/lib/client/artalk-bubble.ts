/**
 * Artalk 气泡评论区增强（仅在挂载 Comments.astro 的 `.at-comments` 根节点内生效）。
 *
 * 设计约束：
 * - 不改动 Artalk 输入项 name/type、原生校验/提交/表情/Markdown 预览/草稿逻辑；
 * - 所有 DOM 装饰幂等，MutationObserver 只写必要差异且不把 `class` 作为监听属性，避免自触发死循环；
 * - 所有事件与观察器在返回的 cleanup 中释放，适配 `astro:page-load` / View Transitions 重复挂载。
 */
import type Artalk from 'artalk';

export interface ArtalkBubbleOptions {
    artalk: Artalk;
    /** `.at-comments` 容器（Artalk 会在其上附加 `.artalk` 类） */
    root: HTMLElement;
    doc?: Document;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GRAVATAR_MIRROR = 'https://cravatar.com/avatar/';
const GRAVATAR_PARAMS = 'd=mp&s=80';

export const ARTALK_BUBBLE_INIT_CONF = {
    flatMode: true,
    editorTravel: false,
    preferRemoteConf: false,
    // 默认按发布时间正序（先发布的在上面）；用户仍可点右上角原生下拉切换「最新/最热/最早」
    listFetchParamsModifier: (params: { sort_by?: 'date_asc' | 'date_desc' | 'vote' }) => {
        params.sort_by = 'date_asc';
    }
} as const;

const ICON_USER =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="5.5" r="2.7"/><path d="M2.8 13.5c.6-2.5 2.7-4 5.2-4s4.6 1.5 5.2 4"/></svg>';
const ICON_EMAIL =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="2" y="3.5" width="12" height="9" rx="1.6"/><path d="M2.4 4.2L8 8.6l5.6-4.4"/></svg>';
const ICON_LINK =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.8 9.2l2.4-2.4M5.4 10.6l-1.1 1.1a2.2 2.2 0 1 1-3.1-3.1l2.1-2.1a2.2 2.2 0 0 1 3.1 0M10.6 5.4l1.1-1.1a2.2 2.2 0 1 1 3.1 3.1l-2.1 2.1a2.2 2.2 0 0 1-3.1 0"/></svg>';
const ICON_CHECK =
    '<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4l3 3 6.6-6.6"/></svg>';
const ICON_CHEVRON =
    '<svg class="meta-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

/** RFC 1321 MD5（小写 hex），用于 cravatar 邮箱头像哈希（cravatar 不支持 SHA-256）。 */
export function md5Hex(input: string): string {
    const bytes = new TextEncoder().encode(input);
    const bitLen = bytes.length * 8;
    const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, bitLen >>> 0, true);
    view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);

    const s = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
        16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];
    const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;

    for (let offset = 0; offset < paddedLen; offset += 64) {
        const m = Array.from({ length: 16 }, (_, j) => view.getUint32(offset + j * 4, true));
        let a = a0;
        let b = b0;
        let c = c0;
        let d = d0;
        for (let i = 0; i < 64; i++) {
            let f: number;
            let g: number;
            if (i < 16) {
                f = (b & c) | (~b & d);
                g = i;
            } else if (i < 32) {
                f = (d & b) | (~d & c);
                g = (5 * i + 1) % 16;
            } else if (i < 48) {
                f = b ^ c ^ d;
                g = (3 * i + 5) % 16;
            } else {
                f = c ^ (b | ~d);
                g = (7 * i) % 16;
            }
            const sum = (a + (f >>> 0) + k[i] + m[g]) >>> 0;
            const rotated = ((sum << s[i]) | (sum >>> (32 - s[i]))) >>> 0;
            a = d;
            d = c;
            c = b;
            b = (b + rotated) >>> 0;
        }
        a0 = (a0 + a) >>> 0;
        b0 = (b0 + b) >>> 0;
        c0 = (c0 + c) >>> 0;
        d0 = (d0 + d) >>> 0;
    }

    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    [a0, b0, c0, d0].forEach((word, i) => outView.setUint32(i * 4, word, true));
    return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function gravatarUrlForEmail(email: string): string {
    const hash = md5Hex(email.trim().toLowerCase());
    return `${GRAVATAR_MIRROR}${hash}?${GRAVATAR_PARAMS}`;
}

export function isAdminBadgeText(text?: string | null): boolean {
    const normalized = (text || '').trim().toLowerCase();
    return normalized === 'admin' || normalized === '管理员';
}

/** Artalk 2.10.1 不输出 `.atk-admin`；管理员以 `badge_name`（Admin/管理员）标识。 */
export function isAdminCommentWrap(wrap: HTMLElement, badgeName?: string): boolean {
    if (isAdminBadgeText(badgeName)) return true;
    const badges = wrap.querySelectorAll('.atk-badge-wrap .atk-badge');
    return Array.from(badges).some((b) => isAdminBadgeText(b.textContent));
}

export function isDarkSiteTheme(doc: Document): boolean {
    const root = doc.documentElement;
    const themeType = root.getAttribute('data-theme-type') || root.dataset?.themeType;
    if (themeType) return themeType === 'dark';
    if (root.classList.contains('dark')) return true;
    return ['yayu', 'yuhang', 'herblue', 'dbushell'].some((name) => root.classList.contains(name));
}

function readStoredUser(): { name?: string; email?: string; is_admin?: boolean } {
    if (typeof window === 'undefined') return {};
    try {
        const raw = window.localStorage.getItem('ArtalkUser');
        return raw ? JSON.parse(raw) || {} : {};
    } catch {
        return {};
    }
}

function elementFromHtml(doc: Document, html: string): HTMLElement {
    const host = doc.createElement('div');
    host.innerHTML = html.trim();
    return host.firstElementChild as HTMLElement;
}

/** `:placeholder-shown` 浮动标签依赖空白占位符；Artalk 的 HeaderUser/Textarea 会写入中文 placeholder，这里幂等归一。 */
function ensureSpacePlaceholder(input: HTMLInputElement | HTMLTextAreaElement): void {
    if (input.getAttribute('placeholder') !== ' ') input.setAttribute('placeholder', ' ');
}

function jumpFromReplyCard(card: HTMLElement): void {
    // 交给 Artalk 原生 `$nick.onclick` → goToReplyComment()（改 hash 触发 list-goto，跨页自动拉取并闪烁高亮）
    const nick = card.querySelector<HTMLElement>('.atk-nick');
    if (nick) nick.click();
}

export function markCommentWrap(wrap: HTMLElement, badgeName?: string): void {
    wrap.classList.toggle('is-admin', isAdminCommentWrap(wrap, badgeName));
    wrap.dataset.bubbleReady = '1';

    wrap.querySelectorAll<HTMLElement>('.atk-reply-to').forEach((card) => {
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        const meta = card.querySelector('.atk-meta');
        if (meta && !meta.querySelector('.jump-hint')) {
            const hint = wrap.ownerDocument.createElement('span');
            hint.className = 'jump-hint';
            hint.textContent = '跳转 ↗';
            meta.appendChild(hint);
        }
    });

    wrap.querySelectorAll<HTMLElement>('.atk-content pre > code').forEach((code) => {
        const match = code.className.match(/language-([\w-]+)/);
        const pre = code.parentElement;
        if (match && pre && pre.getAttribute('data-lang') !== match[1]) {
            pre.setAttribute('data-lang', match[1]);
        }
    });
}

let editorUid = 0;

export interface BubbleEditorHandle {
    el: HTMLElement;
    notifySubmitted: () => void;
    setAdmin: (isAdmin: boolean) => void;
    destroy: () => void;
}

export function setupBubbleEditor(editorEl: HTMLElement, doc: Document = document): BubbleEditorHandle {
    const existing = (editorEl as HTMLElement & { __atkBubbleHandle?: BubbleEditorHandle }).__atkBubbleHandle;
    if (existing) return existing;

    editorUid += 1;
    const uid = editorUid;
    const abort = new AbortController();
    const { signal } = abort;
    editorEl.dataset.bubbleReady = '1';

    const headerEl = editorEl.querySelector<HTMLElement>('.atk-header');
    const nameInput = editorEl.querySelector<HTMLInputElement>('.atk-header input[name="name"]');
    const emailInput = editorEl.querySelector<HTMLInputElement>('.atk-header input[name="email"]');
    const linkInput = editorEl.querySelector<HTMLInputElement>('.atk-header input[name="link"]');
    const textarea = editorEl.querySelector<HTMLTextAreaElement>('.atk-textarea');
    const plugBtnWrap = editorEl.querySelector<HTMLElement>('.atk-plug-btn-wrap');
    const submitBtn = editorEl.querySelector<HTMLElement>('.atk-send-btn');
    const notifyWrap = editorEl.querySelector<HTMLElement>('.atk-notify-wrap');

    let isAdmin = Boolean(readStoredUser().is_admin);
    let metaOpen = false;
    let localNotifyKind: 'meta' | 'text' | null = null;
    let notifyTimer: ReturnType<typeof setTimeout> | undefined;
    let shakeTimer: ReturnType<typeof setTimeout> | undefined;
    let doneTimer: ReturnType<typeof setTimeout> | undefined;

    // 1. 移动端资料折叠条 + 折叠容器（包裹原生 .atk-header，保留 ui.$header 引用与 edit 隐藏逻辑）
    const metaAccordion = doc.createElement('div');
    metaAccordion.className = 'atk-meta-accordion';
    const metaInner = doc.createElement('div');
    metaInner.className = 'atk-accordion-inner';

    let metaToggle: HTMLButtonElement | null = null;
    if (headerEl?.parentNode) {
        headerEl.parentNode.insertBefore(metaAccordion, headerEl);
        metaInner.appendChild(headerEl);
        metaAccordion.appendChild(metaInner);

        metaToggle = elementFromHtml(
            doc,
            `<button type="button" class="atk-meta-toggle" aria-expanded="false">
                <span class="meta-toggle-left">
                    <span class="meta-mini-avatar"></span>
                    <span class="meta-id-stack">
                        <span class="meta-id-row"><span class="meta-id-name"></span><span class="atk-badge meta-admin-badge">Admin</span></span>
                        <span class="meta-id-sub"></span>
                    </span>
                </span>
                <span class="meta-toggle-right"><span class="meta-action-text">展开</span>${ICON_CHEVRON}</span>
            </button>`
        ) as HTMLButtonElement;
        editorEl.insertBefore(metaToggle, metaAccordion);

        metaToggle.addEventListener(
            'click',
            () => setMetaOpen(!metaOpen),
            { signal }
        );
    }

    function setMetaOpen(open: boolean): void {
        metaOpen = open;
        metaAccordion.classList.toggle('is-open', open);
        metaToggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
        updateMetaSummary();
    }

    // 2. 3 个资料输入项：图标 + 原生 input + 浮动 label + 绿勾
    const fields = [
        { input: nameInput, key: 'name', cls: 'field-name', icon: ICON_USER, label: '昵称<span class="req">*</span>', autocomplete: 'name' },
        { input: emailInput, key: 'email', cls: 'field-email', icon: ICON_EMAIL, label: '邮箱<span class="req">*</span>', autocomplete: 'email' },
        { input: linkInput, key: 'link', cls: 'field-link', icon: ICON_LINK, label: '网址（选填）', autocomplete: 'url' }
    ];

    const fieldWraps = new Map<HTMLInputElement, HTMLElement>();
    for (const item of fields) {
        const { input } = item;
        if (!input || !input.parentNode) continue;
        const wrap = doc.createElement('div');
        wrap.className = `field-wrap ${item.cls}`;
        input.parentNode.insertBefore(wrap, input);

        const iconSpan = doc.createElement('span');
        iconSpan.className = 'field-icon';
        iconSpan.innerHTML = item.icon;

        const label = doc.createElement('label');
        label.className = 'float-label';
        if (!input.id) input.id = `atk-bubble-${item.key}-${uid}`;
        label.setAttribute('for', input.id);
        label.innerHTML = item.label;

        const check = doc.createElement('span');
        check.className = 'field-check';
        check.innerHTML = ICON_CHECK;

        wrap.append(iconSpan, input, label, check);
        input.setAttribute('autocomplete', item.autocomplete);
        ensureSpacePlaceholder(input);
        fieldWraps.set(input, wrap);

        const onFieldChange = () => {
            wrap.classList.remove('is-invalid');
            updateFieldValidity(input);
            updateMetaSummary();
            clearLocalNotifyIfResolved();
        };
        input.addEventListener('input', onFieldChange, { signal });
        input.addEventListener('change', onFieldChange, { signal });
    }

    function updateFieldValidity(input: HTMLInputElement): boolean {
        const value = input.value.trim();
        const valid =
            input === nameInput
                ? value.length > 0
                : input === emailInput
                  ? EMAIL_RE.test(value)
                  : /^https?:\/\/.+\..+/.test(value);
        fieldWraps.get(input)?.classList.toggle('is-valid', valid);
        return valid;
    }

    // 3. 正文浮动标签（紧邻 textarea 之后，供 `textarea + .textarea-float-label` 纯 CSS 驱动）
    let textareaWrap = editorEl.querySelector<HTMLElement>('.atk-textarea-wrap');
    if (textarea && textarea.parentNode) {
        if (!textarea.id) textarea.id = `atk-bubble-content-${uid}`;
        const label = doc.createElement('label');
        label.className = 'textarea-float-label';
        label.setAttribute('for', textarea.id);
        label.textContent = '说点什么…（支持 Markdown）';
        textarea.parentNode.insertBefore(label, textarea.nextSibling);
        ensureSpacePlaceholder(textarea);
        textareaWrap = textarea.closest<HTMLElement>('.atk-textarea-wrap') || textareaWrap;
        textarea.addEventListener(
            'input',
            () => {
                textareaWrap?.classList.remove('is-invalid');
                updateCharHint();
                clearLocalNotifyIfResolved();
            },
            { signal }
        );
    }

    // 4. 字数提示（放在发送按钮同级，不改动按钮 innerText 以免与 Artalk 状态文本互相覆盖）
    const charHint = doc.createElement('span');
    charHint.className = 'char-hint';
    if (submitBtn?.parentNode) {
        submitBtn.parentNode.insertBefore(charHint, submitBtn);
    }

    function updateCharHint(): void {
        const len = textarea?.value.length || 0;
        charHint.textContent = len > 0 ? `${len} 字` : '';
        charHint.classList.toggle('has-text', len > 0);
    }

    function updateMetaSummary(): void {
        if (!metaToggle) return;
        const n = nameInput?.value.trim() || '';
        const e = emailInput?.value.trim() || '';
        const miniAvatar = metaToggle.querySelector<HTMLElement>('.meta-mini-avatar');
        const nameEl = metaToggle.querySelector<HTMLElement>('.meta-id-name');
        const subEl = metaToggle.querySelector<HTMLElement>('.meta-id-sub');
        const badge = metaToggle.querySelector<HTMLElement>('.meta-admin-badge');
        const actionText = metaToggle.querySelector<HTMLElement>('.meta-action-text');

        if (nameEl) nameEl.textContent = n || '填写昵称、邮箱（必填）';
        if (subEl) subEl.textContent = n ? e || '待填写邮箱' : '点此展开填写资料';
        badge?.classList.toggle('is-shown', isAdmin);
        if (actionText) actionText.textContent = metaOpen ? '收起' : n ? '编辑' : '展开';
        metaToggle.setAttribute('aria-expanded', metaOpen ? 'true' : 'false');
        metaToggle.classList.toggle('is-filled', Boolean(n));

        if (miniAvatar) {
            miniAvatar.classList.toggle('is-filled', Boolean(n));
            miniAvatar.classList.toggle('is-admin-ring', isAdmin);
            const hash = e && EMAIL_RE.test(e) ? md5Hex(e.toLowerCase()) : '';
            const sig = `${hash}|${n ? n.slice(0, 1).toUpperCase() : ''}`;
            if (miniAvatar.dataset.sig !== sig) {
                miniAvatar.dataset.sig = sig;
                miniAvatar.replaceChildren();
                if (hash) {
                    const img = doc.createElement('img');
                    img.src = gravatarUrlForEmail(e);
                    img.alt = n || '';
                    img.addEventListener('error', () => {
                        if (miniAvatar.dataset.sig === sig) miniAvatar.textContent = n ? n.slice(0, 1).toUpperCase() : '?';
                    });
                    miniAvatar.appendChild(img);
                } else {
                    miniAvatar.textContent = n ? n.slice(0, 1).toUpperCase() : '?';
                }
            }
        }
    }

    function decoratePlugButtons(): void {
        if (!plugBtnWrap) return;
        plugBtnWrap.querySelectorAll<HTMLElement>('.atk-plug-btn').forEach((btn) => {
            if (btn.querySelector('.plug-label')) return;
            const iconLabel = btn.querySelector('i')?.getAttribute('aria-label') || btn.getAttribute('aria-label') || '';
            const labelText = iconLabel.includes('预览') ? '预览' : iconLabel.includes('表情') ? '表情' : iconLabel;
            if (!btn.getAttribute('title')) btn.setAttribute('title', labelText === '预览' ? 'Markdown 预览' : labelText || '插件');
            if (!btn.getAttribute('role')) btn.setAttribute('role', 'button');
            if (!btn.getAttribute('tabindex')) btn.setAttribute('tabindex', '0');
            if (labelText) {
                const span = doc.createElement('span');
                span.className = 'plug-label';
                span.textContent = labelText;
                btn.appendChild(span);
            }
        });
    }

    function syncLoadingAndHeader(): void {
        const loading = Array.from(editorEl.children).find((child) => child.classList.contains('atk-loading')) as HTMLElement | undefined;
        const sending = Boolean(loading && loading.style.display !== 'none');
        editorEl.classList.toggle('is-sending', sending);
        editorEl.classList.toggle('is-header-hidden', headerEl?.style.display === 'none');
    }

    /** Artalk 编辑评论时隐藏 $header（style.display='none'），且公开评论数据无 email 明文，必须跳过资料必填校验 */
    function isEditMode(): boolean {
        return Boolean(editorEl.classList.contains('is-header-hidden') || (headerEl && headerEl.style.display === 'none'));
    }

    function clearLocalNotify(): void {
        localNotifyKind = null;
        if (notifyTimer) {
            clearTimeout(notifyTimer);
            notifyTimer = undefined;
        }
        notifyWrap?.querySelectorAll('.atk-bubble-local-notify').forEach((el) => el.remove());
    }

    /** 补填有效值后即刻清除对应的本地错误提示（不等 3.2s 自动消失） */
    function clearLocalNotifyIfResolved(): void {
        if (!localNotifyKind) return;
        const infoOk = isEditMode() || (Boolean(nameInput?.value.trim()) && EMAIL_RE.test(emailInput?.value.trim() || ''));
        const textOk = Boolean(textarea?.value.trim());
        if ((localNotifyKind === 'meta' && infoOk) || (localNotifyKind === 'text' && textOk)) {
            clearLocalNotify();
        }
    }

    function showLocalNotify(message: string, kind: 'meta' | 'text'): void {
        if (!notifyWrap) return;
        clearLocalNotify();
        localNotifyKind = kind;
        const item = doc.createElement('div');
        item.className = 'atk-notify atk-bubble-local-notify';
        const content = doc.createElement('span');
        content.className = 'atk-notify-content';
        content.textContent = message;
        item.appendChild(content);
        notifyWrap.appendChild(item);
        notifyTimer = setTimeout(() => {
            item.remove();
            if (localNotifyKind === kind) localNotifyKind = null;
            notifyTimer = undefined;
        }, 3200);
    }

    function shake(): void {
        editorEl.classList.remove('is-shaking');
        // 强制回流重启动画（offsetWidth 在测试环境可能为 undefined，不影响 class 切换）
        void editorEl.offsetWidth;
        editorEl.classList.add('is-shaking');
        if (shakeTimer) clearTimeout(shakeTimer);
        shakeTimer = setTimeout(() => editorEl.classList.remove('is-shaking'), 460);
    }

    // 捕获阶段拦截基础缺项：避免空昵称/空邮箱触发一次无效 POST / 验证码弹层，并展开移动端折叠资料栏
    const onSubmitClickCapture = (event: MouseEvent) => {
        if (!textarea) return;
        const editing = isEditMode();
        const badName = !editing && Boolean(nameInput && !nameInput.value.trim());
        const badEmail = !editing && Boolean(emailInput && !EMAIL_RE.test(emailInput.value.trim()));
        const badText = !textarea.value.trim();

        if (nameInput) fieldWraps.get(nameInput)?.classList.toggle('is-invalid', badName);
        if (emailInput) fieldWraps.get(emailInput)?.classList.toggle('is-invalid', badEmail);
        textareaWrap?.classList.toggle('is-invalid', badText);

        if (!badName && !badEmail && !badText) {
            clearLocalNotify();
            return;
        }

        event.preventDefault();
        event.stopImmediatePropagation();
        if (badName || badEmail) setMetaOpen(true);
        shake();
        showLocalNotify(badName || badEmail ? '请先填写昵称和有效的邮箱' : '评论内容不能为空', badName || badEmail ? 'meta' : 'text');
        const target = badName && nameInput ? nameInput : badEmail && emailInput ? emailInput : textarea;
        target.focus?.();
    };
    submitBtn?.addEventListener('click', onSubmitClickCapture, { capture: true, signal });

    // 表情按钮键盘可访问（Artalk 原生是 span + click）
    plugBtnWrap?.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            const btn = (event.target as HTMLElement).closest<HTMLElement>('.atk-plug-btn');
            if (btn) {
                event.preventDefault();
                btn.click();
            }
        },
        { signal }
    );

    // 初始同步：HeaderUser 在插件 mounted 时才从 localStorage 回填 input.value，因此延迟一帧再读一次
    updateMetaSummary();
    decoratePlugButtons();
    const initSyncTimer = setTimeout(() => {
        updateMetaSummary();
        [nameInput, emailInput, linkInput].forEach((input) => input && updateFieldValidity(input));
        updateCharHint();
    }, 0);

    const observer = new MutationObserver(() => {
        [nameInput, emailInput, linkInput].forEach((input) => input && ensureSpacePlaceholder(input));
        if (textarea) ensureSpacePlaceholder(textarea);
        decoratePlugButtons();
        syncLoadingAndHeader();
    });
    observer.observe(editorEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'placeholder']
    });
    syncLoadingAndHeader();

    const handle: BubbleEditorHandle = {
        el: editorEl,
        notifySubmitted() {
            if (!submitBtn) return;
            editorEl.classList.add('is-sent-flash');
            if (doneTimer) clearTimeout(doneTimer);
            doneTimer = setTimeout(() => editorEl.classList.remove('is-sent-flash'), 1100);
        },
        setAdmin(value: boolean) {
            isAdmin = value;
            updateMetaSummary();
        },
        destroy() {
            abort.abort();
            observer.disconnect();
            clearTimeout(initSyncTimer);
            if (notifyTimer) clearTimeout(notifyTimer);
            localNotifyKind = null;
            if (shakeTimer) clearTimeout(shakeTimer);
            if (doneTimer) clearTimeout(doneTimer);
            delete (editorEl as HTMLElement & { __atkBubbleHandle?: BubbleEditorHandle }).__atkBubbleHandle;
        }
    };
    (editorEl as HTMLElement & { __atkBubbleHandle?: BubbleEditorHandle }).__atkBubbleHandle = handle;
    return handle;
}

export function initArtalkBubbleComments({ artalk, root, doc = document }: ArtalkBubbleOptions): () => void {
    root.classList.add('at-bubble');

    let editorHandle: BubbleEditorHandle | null = null;
    const trySetupEditor = () => {
        if (editorHandle) return;
        const editorEl = root.querySelector<HTMLElement>('.atk-main-editor');
        if (editorEl) {
            editorHandle = setupBubbleEditor(editorEl, doc);
            editorSearchObserver.disconnect();
        }
    };

    const scanComments = () => {
        root.querySelectorAll<HTMLElement>('.atk-comment-wrap').forEach((wrap) => {
            if (wrap.dataset.bubbleReady !== '1') markCommentWrap(wrap);
        });
    };

    const onListLoaded = () => scanComments();
    const onCommentRendered = (comment: { getEl?: () => HTMLElement | undefined; getData?: () => { badge_name?: string } }) => {
        const el = comment?.getEl?.();
        if (el && el.classList.contains('atk-comment-wrap')) markCommentWrap(el, comment.getData?.()?.badge_name);
    };
    const onCommentInserted = () => {
        queueMicrotask(() => scanComments());
    };
    const onUserChanged = (user: { is_admin?: boolean }) => {
        editorHandle?.setAdmin(Boolean(user?.is_admin));
    };
    const onEditorSubmitted = () => {
        editorHandle?.notifySubmitted();
    };

    artalk.on('list-loaded', onListLoaded);
    artalk.on('comment-rendered', onCommentRendered);
    artalk.on('comment-inserted', onCommentInserted);
    artalk.on('user-changed', onUserChanged);
    artalk.on('editor-submitted', onEditorSubmitted);

    const abort = new AbortController();
    const { signal } = abort;
    root.addEventListener(
        'click',
        (event) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            const card = target.closest<HTMLElement>('.atk-reply-to');
            // 链接与 .atk-nick 本身已有原生跳转/链接行为，不重复触发避免冒泡递归
            if (!card || target.closest('a') || target.closest('.atk-nick')) return;
            event.preventDefault();
            jumpFromReplyCard(card);
        },
        { signal }
    );
    root.addEventListener(
        'keydown',
        (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            const target = event.target as HTMLElement | null;
            const card = target?.closest?.<HTMLElement>('.atk-reply-to');
            if (!card) return;
            event.preventDefault();
            jumpFromReplyCard(card);
        },
        { signal }
    );

    const editorSearchObserver = new MutationObserver(() => trySetupEditor());
    const listObserver = new MutationObserver((records) => {
        trySetupEditor();
        for (const record of records) {
            record.addedNodes.forEach((node) => {
                if (node.nodeType !== 1) return;
                const el = node as HTMLElement;
                if (el.classList.contains('atk-comment-wrap')) {
                    if (el.dataset.bubbleReady !== '1') markCommentWrap(el);
                } else {
                    el.querySelectorAll?.<HTMLElement>('.atk-comment-wrap').forEach((wrap) => {
                        if (wrap.dataset.bubbleReady !== '1') markCommentWrap(wrap);
                    });
                }
            });
        }
    });
    listObserver.observe(root, { childList: true, subtree: true });
    editorSearchObserver.observe(root, { childList: true, subtree: true });
    trySetupEditor();
    scanComments();

    // 深色模式跟随站点主题切换（`.atk-dark-mode` 同步给验证码弹层与侧边栏 layer）
    let lastDark = isDarkSiteTheme(doc);
    const themeObserver = new MutationObserver(() => {
        const dark = isDarkSiteTheme(doc);
        if (dark !== lastDark) {
            lastDark = dark;
            artalk.setDarkMode(dark);
        }
    });
    themeObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'data-theme', 'data-theme-type']
    });

    return () => {
        abort.abort();
        editorSearchObserver.disconnect();
        listObserver.disconnect();
        themeObserver.disconnect();
        editorHandle?.destroy();
        editorHandle = null;
        artalk.off('list-loaded', onListLoaded);
        artalk.off('comment-rendered', onCommentRendered);
        artalk.off('comment-inserted', onCommentInserted);
        artalk.off('user-changed', onUserChanged);
        artalk.off('editor-submitted', onEditorSubmitted);
        root.classList.remove('at-bubble');
    };
}
