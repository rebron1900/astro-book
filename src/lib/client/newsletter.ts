/**
 * 电子报订阅（amber.pub）客户端逻辑。
 *
 * 接口契约由站点主理人给定，地址与字段不要改动：
 * - POST https://amber.pub/api/newsletter/subscribe/rebron1900
 * - Header: Content-Type: application/json
 * - Body: { email, website }（website 为隐藏蜜罐字段）
 */

export type NewsletterResult = { ok: boolean; message: string };

export const NEWSLETTER_ENDPOINT = 'https://amber.pub/api/newsletter/subscribe/rebron1900';

async function notifyToast(kind: 'success' | 'error' | 'info', text: string) {
    if (!text) return;
    try {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
        const mod = await import('../coco-message');
        const cocoMessage = mod.default;
        if (!cocoMessage || typeof cocoMessage.insertCSS !== 'function') return;
        cocoMessage.insertCSS();
        cocoMessage[kind](text);
    } catch {
        // 测试或受限环境下跳过浮层提示
    }
}

type NewsletterFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function submitNewsletter(
    email: string,
    website: string,
    fetchImpl: NewsletterFetch = fetch
): Promise<NewsletterResult> {
    try {
        const res = await fetchImpl(NEWSLETTER_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, website })
        });
        let data: unknown = null;
        try {
            data = await res.json();
        } catch {
            data = null;
        }
        const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
        if (res.ok) {
            const message = typeof record?.message === 'string' && record.message.trim() ? record.message : '订阅成功';
            return { ok: true, message };
        }
        const error = typeof record?.error === 'string' && record.error.trim() ? record.error : '订阅失败';
        return { ok: false, message: error };
    } catch {
        return { ok: false, message: '网络异常，请稍后再试' };
    }
}

/**
 * 初始化页面上所有订阅组件（内联表单 + 侧栏弹窗）。
 * 返回清理函数，交给 onPageLoad 在换页前释放监听并关闭仍打开的弹窗。
 */
export function initNewsletter(root: ParentNode = document): () => void {
    const cleanups: Array<() => void> = [];
    const sections = Array.from(root.querySelectorAll<HTMLElement>('[data-newsletter]'));

    for (const section of sections) {
        if (section.dataset.nlInit === '1') continue;
        section.dataset.nlInit = '1';

        const form = section.querySelector<HTMLFormElement>('[data-newsletter-form]');
        const msg = section.querySelector<HTMLElement>('[data-msg]');
        const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
        const dialog = section.querySelector<HTMLDialogElement>('dialog');

        const setMsg = (text: string, state: '' | 'ok' | 'error' = '') => {
            if (!msg) return;
            msg.textContent = text;
            if (state) msg.dataset.state = state;
            else delete msg.dataset.state;
        };

        if (form) {
            const onSubmit = async (event: Event) => {
                event.preventDefault();
                if (!button || button.disabled) return;
                const emailEl = form.querySelector<HTMLInputElement>('input[name="email"]');
                const websiteEl = form.querySelector<HTMLInputElement>('input[name="website"]');
                const emailValue = emailEl ? emailEl.value.trim() : '';
                const websiteValue = websiteEl ? websiteEl.value : '';
                if (!emailValue) {
                    setMsg('请输入邮箱地址', 'error');
                    if (!dialog?.open) void notifyToast('error', '请输入邮箱地址');
                    emailEl?.focus();
                    return;
                }
                button.disabled = true;
                setMsg('提交中...');
                const result = await submitNewsletter(emailValue, websiteValue);
                setMsg(result.message, result.ok ? 'ok' : 'error');
                if (result.ok) {
                    if (typeof form.reset === 'function') form.reset();
                    if (dialog?.open) {
                        try {
                            dialog.close();
                        } catch {
                            dialog.removeAttribute('open');
                        }
                    }
                    void notifyToast('success', result.message);
                } else if (!dialog?.open) {
                    void notifyToast('error', result.message);
                }
                button.disabled = false;
            };
            form.addEventListener('submit', onSubmit);
            cleanups.push(() => form.removeEventListener('submit', onSubmit));
        }

        if (dialog) {
            const trigger = section.querySelector<HTMLButtonElement>('[data-nl-open]');
            const closeButton = dialog.querySelector<HTMLButtonElement>('[data-nl-close]');

            const onTrigger = (event: Event) => {
                event.preventDefault();
                if (dialog.open) return;
                try {
                    dialog.showModal();
                } catch {
                    dialog.setAttribute('open', '');
                }
                setMsg('');
                const input = dialog.querySelector<HTMLInputElement>('input[type="email"]');
                input?.focus();
            };
            const onClose = () => {
                try {
                    dialog.close();
                } catch {
                    dialog.removeAttribute('open');
                }
            };
            const onBackdrop = (event: MouseEvent) => {
                if (event.target === dialog) onClose();
            };
            const onDialogClose = () => setMsg('');

            trigger?.addEventListener('click', onTrigger);
            closeButton?.addEventListener('click', onClose);
            dialog.addEventListener('click', onBackdrop);
            dialog.addEventListener('close', onDialogClose);
            cleanups.push(() => {
                trigger?.removeEventListener('click', onTrigger);
                closeButton?.removeEventListener('click', onClose);
                dialog.removeEventListener('click', onBackdrop);
                dialog.removeEventListener('close', onDialogClose);
                if (dialog.open) onClose();
            });
        }
    }

    return () => {
        for (const fn of cleanups) fn();
        for (const section of sections) delete section.dataset.nlInit;
    };
}
