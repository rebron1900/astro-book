// 脚本来自 https://blowfish.page/（已迁入浏览器客户端层并补齐复制失败反馈）
// 代码块外框与按钮定位：按钮/遮罩挂在 .code-block 上，<pre> 只负责代码横滚；
// 折叠类与按钮类（.is-collapsed / .code-fold-button）与随记折叠（fold.ts 的 .limit-hight / .fold-button）隔离。

import cocoMessage from '../coco-message';

const FOLD_THRESHOLD_PX = 400;

function getCopyText(): string {
    const scriptBundle = document.getElementById('script-bundle');
    return (scriptBundle && scriptBundle.getAttribute('data-copy')) || '复制';
}

function getDirectPre(wrapper: HTMLElement): HTMLElement | null {
    for (const child of Array.from(wrapper.children)) {
        if (child.tagName === 'PRE') return child as HTMLElement;
    }
    return null;
}

function syncCodeBlockBackground(wrapper: HTMLElement): void {
    const pre = getDirectPre(wrapper);
    if (!pre || typeof getComputedStyle !== 'function') return;
    try {
        const bg = getComputedStyle(pre).backgroundColor;
        if (!bg || bg === 'transparent') return;
        const rgba = bg.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/i);
        if (rgba && Number.parseFloat(rgba[1]) === 0) return;
        wrapper.style.setProperty('--code-block-bg', bg);
    } catch {
        // 计算样式不可用时保留 CSS 回退变量（--body-background）
    }
}

let themeObserver: MutationObserver | null = null;
function ensureThemeObserver(): void {
    if (themeObserver || typeof MutationObserver === 'undefined' || !document.documentElement) return;
    themeObserver = new MutationObserver(() => {
        document.querySelectorAll<HTMLElement>('.code-block').forEach(syncCodeBlockBackground);
    });
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'data-theme', 'data-theme-type']
    });
}

function updateFoldButtonUi(wrapper: HTMLElement, button: HTMLElement): void {
    const collapsed = wrapper.classList.contains('is-collapsed');
    const [icon, labelText] = collapsed ? ['/icons.svg#fold', '展开'] : ['/icons.svg#collapse', '折叠'];
    button.querySelector('svg use')?.setAttribute('xlink:href', icon);
    const label = button.querySelector<HTMLElement>('small');
    if (label) label.textContent = labelText;
    button.setAttribute('aria-label', labelText);
    button.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}

function createCopyButton(wrapper: HTMLElement, pre: HTMLElement): void {
    const button = document.createElement('button');
    button.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" class="book-icon"><use xlink:href="/icons.svg#copy"></use></svg>
    `;
    button.className = 'copy-button';
    button.type = 'button';
    button.setAttribute('aria-label', getCopyText());
    button.addEventListener('click', () => void copyCodeToClipboard(button, pre));
    wrapper.appendChild(button);
}

function createCodeFoldButton(wrapper: HTMLElement, pre: HTMLElement): void {
    if (pre.scrollHeight <= FOLD_THRESHOLD_PX) return;

    const button = document.createElement('button');
    button.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" class="book-icon"><use xlink:href="/icons.svg#fold"></use></svg><small>展开</small>
    `;
    button.className = 'code-fold-button';
    button.type = 'button';
    button.addEventListener('click', () => {
        wrapper.classList.toggle('is-collapsed');
        updateFoldButtonUi(wrapper, button);
    });

    wrapper.classList.add('is-foldable', 'is-collapsed');
    updateFoldButtonUi(wrapper, button);
    wrapper.appendChild(button);
}

async function copyCodeToClipboard(button: HTMLElement, pre: HTMLElement): Promise<void> {
    const codeEl = pre.querySelector('code');
    const codeToCopy = (codeEl as HTMLElement | null)?.innerText ?? codeEl?.textContent ?? '';
    let copied = false;

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
            await navigator.clipboard.writeText(codeToCopy);
            copied = true;
        } catch {
            copied = copyCodeBlockExecCommand(codeToCopy);
        }
    } else {
        copied = copyCodeBlockExecCommand(codeToCopy);
    }

    if (copied) {
        cocoMessage.success('代码已复制 😊');
    } else {
        cocoMessage.error('复制失败，请手动复制');
    }
    button.blur?.();
}

function copyCodeBlockExecCommand(codeToCopy: string): boolean {
    const textArea = document.createElement('textarea');
    textArea.style.position = 'fixed'; // 防止滚动
    textArea.style.opacity = '0';
    textArea.value = codeToCopy;
    document.body.appendChild(textArea);

    try {
        textArea.select();
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        document.body.removeChild(textArea);
    }
}

export function initCopyButton(): void {
    document.querySelectorAll<HTMLElement>('pre').forEach((pre) => {
        if (!pre.querySelector('code')) return;

        let wrapper = pre.parentElement?.classList.contains('code-block') ? pre.parentElement : null;
        if (!wrapper) {
            wrapper = document.createElement('div');
            wrapper.className = 'code-block';
            pre.parentNode?.insertBefore(wrapper, pre);
            wrapper.appendChild(pre);
        }

        syncCodeBlockBackground(wrapper);
        if (wrapper.dataset.codeControlsInitialized === 'true') return;
        wrapper.dataset.codeControlsInitialized = 'true';

        createCopyButton(wrapper, pre);
        createCodeFoldButton(wrapper, pre);
    });
    ensureThemeObserver();
}
