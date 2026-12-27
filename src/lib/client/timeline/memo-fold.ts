/**
 * 随记卡片正文折叠 / 展开控制器：
 * 先批量测量溢出状态再统一写入 class / aria，避免逐块读写触发强制同步重排。
 */

interface MemoTextEntry {
    box: HTMLElement;
    button: HTMLButtonElement;
    bar: HTMLElement | null;
    label: HTMLElement | null;
    body: HTMLElement | null;
}

type ContentVisibilityEvent = Event & { skipped?: boolean };

function applyCollapsedUi({ box, button, bar, label }: MemoTextEntry, overflow: boolean): void {
    box.classList.toggle('is-collapsed', overflow);
    button.hidden = !overflow;
    if (bar) bar.hidden = !overflow;
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', '展开全文');
    button.setAttribute('title', '展开全文');
    if (label) label.textContent = '展开全文';
}

export function setupMemoText(root: Document | Element = document, cleanups?: Array<() => void>): void {
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-memo-text]'))
        .filter((box) => box.dataset.memoReady !== 'true')
        .map<MemoTextEntry | null>((box) => {
            box.dataset.memoReady = 'true';
            const block = box.closest('.memo-block');
            const button = block?.querySelector<HTMLButtonElement>('[data-memo-more]') ?? null;
            if (!button) return null;
            const bar = block?.querySelector<HTMLElement>('[data-memo-more-bar]') ?? null;
            const label = button.querySelector<HTMLElement>('[data-memo-more-label]') ?? null;
            const body = box.querySelector<HTMLElement>('.memo-content') ?? null;
            return { box, button, bar, label, body };
        })
        .filter((entry): entry is MemoTextEntry => entry !== null);

    // 先把所有盒子的溢出状态量完（读），再统一写 class / aria（写）。
    // 逐块「量一个、改一个」会让下一块的 scrollHeight 强制重排一次，列表越长越慢。
    const overflows = items.map(({ box }) =>
        box.classList.contains('is-expanded') ? null : box.scrollHeight > box.clientHeight + 2
    );
    items.forEach((entry, index) => {
        const overflow = overflows[index];
        if (overflow === null) return;
        applyCollapsedUi(entry, overflow);
    });

    items.forEach((entry) => {
        const { box, button, bar, label, body } = entry;
        const sync = () => {
            if (box.classList.contains('is-expanded')) return;
            applyCollapsedUi(entry, box.scrollHeight > box.clientHeight + 2);
        };

        if ('ResizeObserver' in window) {
            const observer = new ResizeObserver(() => sync());
            observer.observe(box);
            if (body) observer.observe(body);
            cleanups?.push(() => observer.disconnect());
        }
        const row = box.closest('.ledger-row');
        row?.addEventListener('contentvisibilityautostatechange', (event) => {
            if (!(event as ContentVisibilityEvent).skipped) sync();
        });
        if (document.fonts?.ready) void document.fonts.ready.then(sync);
        window.addEventListener('load', sync);
        cleanups?.push(() => window.removeEventListener('load', sync));
        requestAnimationFrame(() => requestAnimationFrame(sync));

        button.addEventListener('click', () => {
            const isExpanded = box.classList.contains('is-expanded');
            if (isExpanded) {
                box.classList.remove('is-expanded');
                box.classList.add('is-collapsed');
                button.setAttribute('aria-label', '展开全文');
                button.setAttribute('title', '展开全文');
                button.setAttribute('aria-expanded', 'false');
                if (label) label.textContent = '展开全文';
                button.hidden = false;
                if (bar) bar.hidden = false;
                window.setTimeout(sync, 300);
            } else {
                box.style.setProperty('--memo-expanded-height', `${box.scrollHeight}px`);
                box.classList.add('is-expanded');
                box.classList.remove('is-collapsed');
                button.setAttribute('aria-label', '收起');
                button.setAttribute('title', '收起');
                button.setAttribute('aria-expanded', 'true');
                if (label) label.textContent = '收起';
                button.hidden = false;
                if (bar) bar.hidden = false;
            }
        });
    });
}
