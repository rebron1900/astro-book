/**
 * 配色菜单（左栏「配色」那一块）。
 *
 * 原先是 SolidJS 岛 MenuTheme.tsx，为这一个纯 DOM 交互挂了一整份运行时；
 * 现在改回 Astro 原生：静态标记在 MenuTheme.astro 里渲染，这里只做三件事——
 * 把当前主题名写回标签、给每一行绑点击/回车、给带介绍的主题挂 tippy。
 *
 * 收起时机：点某一项先把列表收起（180ms 的高度动画，点下去就有反馈），折完再跑主题的整页裁切动画。
 * 顺序不能反——View Transition 是给整页拍快照，动画期间侧栏被快照盖住，折叠在里面看不见；
 * 先折再切，两段动画各自看得见，也不会出现「快照里列表还开着、动画结束时突然消失」的跳变。
 */
import config, { type ThemeConfig } from '../../config';
import { SEASONAL_MANUAL_SESSION_KEY } from '../../seasonal/config';
import { createTippy } from './tippy';

function currentTheme(): ThemeConfig {
    const stored = document.documentElement.dataset.theme || localStorage.theme || 'auto';
    return config.themes.find((theme) => theme.name === stored) ?? config.themes[config.themes.length - 1];
}

/** 把标签上的主题名同步成当前主题（首屏与 SPA 换页后各来一次） */
export function syncThemeLabel(): void {
    const label = document.querySelector<HTMLElement>('[data-theme-label]');
    if (label) label.textContent = currentTheme().desc;
}

function changeTheme(theme: ThemeConfig): void {
    localStorage.setItem('name', theme.desc);
    localStorage.setItem('theme', theme.name);
    localStorage.setItem('themetype', theme.type);
    // 访客手动选过主题：当次标签页会话内以手动选择为准，不再被季节默认主题盖回（新会话仍默认季节主题）
    try {
        sessionStorage.setItem(SEASONAL_MANUAL_SESSION_KEY, theme.name);
    } catch {
        // 隐私模式下 sessionStorage 不可用时忽略
    }
    localStorage.removeItem('seasonalOptOut');
    // 用 classList 替换主题类，避免 setAttribute('class') 清掉 html 上其他脚本添加的类
    const root = document.documentElement;
    root.dataset.theme = theme.name;
    root.dataset.themeType = theme.type;
    root.dataset.activeThemeLabel = theme.desc;
    root.classList.remove(...config.themes.map((item) => item.name));
    root.classList.add(theme.name);
    syncThemeLabel();
}

/**
 * 点了就先收列表：这是点击的直接反馈，不再等主题动画结束。
 * 列表的展开高度是 CSS 的 max-height: 1000px 撑出来的，直接跟 CSS 那条过渡的话，
 * 前 150ms 高度还在 255px 以上看不出变化，最后一下才眨下去；
 * 所以量出实际高度，用 Web Animations 从真实高度收到 0，折得从头到尾都可见。
 */
function collapseThemeList(instant = false): Promise<void> {
    const toggle = document.getElementById('theme') as HTMLInputElement | null;
    const list = toggle?.nextElementSibling?.nextElementSibling as HTMLElement | null;
    if (!toggle || !toggle.checked || !list) return Promise.resolve();

    const height = list.getBoundingClientRect().height;
    // 停掉 CSS 那条 max-height 过渡，改由下面的动画接管
    list.style.transition = 'none';

    if (instant || !height || typeof list.animate !== 'function') {
        toggle.checked = false;
        list.style.transition = '';
        return Promise.resolve();
    }

    const fold = list.animate([{ maxHeight: `${height}px` }, { maxHeight: '0px' }], {
        duration: 180,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
        fill: 'both'
    });
    toggle.checked = false;

    return fold.finished
        .catch(() => {})
        .then(() => {
            fold.cancel();
            list.style.transition = '';
        });
}

type StartViewTransition = (callback: () => void) => { finished: Promise<void> };

// 连续点两个主题时，后一个 View Transition 会中止前一个；用令牌让被中止的那个不要清理新动画的状态
let transitionToken = 0;
// 点下去到列表折完之间可能又点了另一个主题：只让最后一次生效
let applyToken = 0;

/** 整页裁切动画切主题；返回动画结束（或没有该 API 时）的 promise */
function runThemeTransition(theme: ThemeConfig): Promise<void> {
    const root = document.documentElement;
    // 侧边栏平时有自己的 view-transition-name（不跟着换页动画）；切主题时要退回整页快照，
    // 用 inline 的 none 盖掉那条 scoped 规则。不动 data-astro-transition-scope——
    // 那是 Astro 自己的作用域标记，删了再还原容易在连续点击时丢掉。
    const menuContent = document.querySelector<HTMLElement>('.book-menu-content');
    const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition;

    const change = () => {
        changeTheme(theme);
        // 切换主题时「自上而下」和「自下而上」的效果轮换着来
        const currentFrom = getComputedStyle(root).getPropertyValue('--from').trim();
        root.style.setProperty('--from', currentFrom === '100% 0 0 0' ? '0 0 100% 0' : '100% 0 0 0');
        document.dispatchEvent(new Event('theme-changed'));
    };

    const cleanup = () => {
        root.style.removeProperty('view-transition-name');
        root.removeAttribute('data-theme-changing');
        menuContent?.style.removeProperty('view-transition-name');
    };

    if (typeof start !== 'function') {
        change();
        return Promise.resolve();
    }

    const token = ++transitionToken;

    menuContent?.style.setProperty('view-transition-name', 'none');
    root.style.setProperty('view-transition-name', 'animation-theme-toggle');
    root.setAttribute('data-theme-changing', '');

    let transition: { finished: Promise<void> };
    try {
        transition = start.call(document, change);
    } catch {
        // 浏览器条件不满足（例如页面在后台）时退回直接切
        change();
        cleanup();
        return Promise.resolve();
    }

    return transition.finished
        .catch(() => {
            // 被下一次点击打断：change() 已经执行过，主题不会停在旧值
        })
        .then(() => {
            if (token === transitionToken) cleanup();
        });
}

async function applyTheme(theme: ThemeConfig): Promise<void> {
    const token = ++applyToken;
    const root = document.documentElement;
    if (root.classList.contains('reduce')) {
        await collapseThemeList(true);
        if (token !== applyToken) return;
        changeTheme(theme);
        document.dispatchEvent(new Event('theme-changed'));
        return;
    }
    await collapseThemeList();
    // 折的这 180ms 里又点了别的主题：交给后来那一次
    if (token !== applyToken) return;
    await runThemeTransition(theme);
}

function initTips(): void {
    document.querySelectorAll<HTMLElement>('.theme-item[data-themeinfo]').forEach((item) => {
        if (item.dataset.themeTip === 'true') return;
        item.dataset.themeTip = 'true';
        createTippy(item, {
            content: item.dataset.themeinfo,
            allowHTML: true,
            placement: 'right',
            interactive: true,
            appendTo: document.body,
            arrow: true
        });
    });
}

/** onPageLoad 调用：首屏与每次换页后各执行一次，DOM 换掉后重新绑 */
export default function initThemeMenu(): void {
    syncThemeLabel();

    const menu = document.querySelector<HTMLElement>('.book-theme');
    if (menu) {
        menu.querySelectorAll<HTMLElement>('[data-theme-item]').forEach((item) => {
            if (item.dataset.themeBound === 'true') return;
            const theme = config.themes.find((candidate) => candidate.name === item.dataset.themeItem);
            if (!theme) return;
            item.dataset.themeBound = 'true';
            item.addEventListener('click', () => void applyTheme(theme));
            item.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                void applyTheme(theme);
            });
        });
        initTips();
    }
}
