// 脚本来自 https://blowfish.page/（已迁入浏览器客户端层并补齐复制失败反馈）

import cocoMessage from '../coco-message';

function getCopyText(): string {
    const scriptBundle = document.getElementById('script-bundle');
    return (scriptBundle && scriptBundle.getAttribute('data-copy')) || '复制';
}

function createCopyButton(highlightDiv: HTMLElement): void {
    const button = document.createElement('button');
    button.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" class="book-icon"><use xlink:href="/icons.svg#copy"></use></svg>
    `;
    button.className = 'copy-button';
    button.type = 'button';
    button.ariaLabel = getCopyText();
    button.addEventListener('click', () => void copyCodeToClipboard(button, highlightDiv));
    prependControl(button, highlightDiv);
}

function createFoldButton(highlightDiv: HTMLElement): void {
    const button = document.createElement('button');
    button.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" class="book-icon"><use xlink:href="/icons.svg#fold"></use></svg><small>展开</small>
    `;
    button.className = 'fold-button';
    button.type = 'button';
    button.ariaLabel = '展开';
    button.addEventListener('click', function (evn) {
        highlightDiv.classList.toggle('limit-hight');
        const icons = highlightDiv.classList.contains('limit-hight') ? ['/icons.svg#fold', '展开'] : ['/icons.svg#collapse', '折叠'];
        const target = evn.currentTarget as HTMLElement;
        target.querySelector('svg use')?.setAttribute('xlink:href', icons[0]);
        const label = target.querySelector<HTMLElement>('small');
        if (label) label.innerText = icons[1];
    });
    if (highlightDiv.scrollHeight > 400) {
        highlightDiv.classList.add('limit-hight');
        prependControl(button, highlightDiv);
    }
}

async function copyCodeToClipboard(button: HTMLElement, highlightDiv: HTMLElement): Promise<void> {
    const codeEl = highlightDiv.querySelector('code');
    const codeToCopy = (codeEl as HTMLElement | null)?.innerText ?? '';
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
    button.blur();
}

function copyCodeBlockExecCommand(codeToCopy: string): boolean {
    const textArea = document.createElement('textarea');
    textArea.style.position = 'fixed'; // 防止滚动
    textArea.style.opacity = '0';
    textArea.value = codeToCopy;
    document.body.appendChild(textArea);
    textArea.select();

    try {
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        document.body.removeChild(textArea);
    }
}

function prependControl(button: HTMLElement, highlightDiv: HTMLElement): void {
    highlightDiv.insertBefore(button, highlightDiv.firstChild);
}

export function initCopyButton(): void {
    document.querySelectorAll<HTMLElement>('pre').forEach(function (highlightDiv) {
        if (!highlightDiv.querySelector('code') || highlightDiv.dataset.codeControlsInitialized === 'true') return;
        highlightDiv.dataset.codeControlsInitialized = 'true';
        createCopyButton(highlightDiv);
        createFoldButton(highlightDiv);
    });
}
