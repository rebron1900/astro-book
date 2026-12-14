/**
 * 灯箱信息栏开合的纯判定（不碰 DOM，便于单测）。
 *
 * PC 端信息栏常驻展开：Tab 点击、顶部下拉都不得把内容区收起；
 * 移动端才允许底部抽屉开合，点已激活的 Tab 收起。
 */

/** 是否允许收起信息栏/抽屉：只有移动端且当前确实展开时才允许。 */
export function canCollapseSheet(input: { isDesktop: boolean; isCardOpen: boolean }): boolean {
    return !input.isDesktop && input.isCardOpen;
}

/** Tab 点击意图：PC 永远只切 Tab；移动端未展开则展开，点已激活 Tab 才收起。 */
export function resolveTabClick(input: {
    isDesktop: boolean;
    isCardOpen: boolean;
    activeTab: string;
    clickedTab: string;
}): 'switch-tab' | 'collapse-card' {
    if (input.isDesktop) return 'switch-tab';
    if (!input.isCardOpen) return 'switch-tab';
    return input.activeTab === input.clickedTab ? 'collapse-card' : 'switch-tab';
}
