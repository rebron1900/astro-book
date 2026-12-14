import { describe, expect, it } from 'vitest';
import { canCollapseSheet, resolveTabClick } from '../../src/lib/client/lightbox/sheet';
import { canApplyLoadedImage, planSlideSwap } from '../../src/lib/client/lightbox/swap';

describe('planSlideSwap', () => {
    it('切图且开启动画时，旧层反方向滑出、新层同向滑入', () => {
        const plan = planSlideSwap({ changed: true, animate: true, direction: 1, placeholder: 'data:image/png;base64,abc' });
        expect(plan.animateSwap).toBe(true);
        expect(plan.incomingX).toBe('48px');
        expect(plan.outgoingX).toBe('-48px');
        expect(plan.placeholder).toBe('data:image/png;base64,abc');
    });

    it('向左切图时位移方向相反，非动画切换不位移', () => {
        const prev = planSlideSwap({ changed: true, animate: true, direction: -1 });
        expect(prev.animateSwap).toBe(true);
        expect(prev.incomingX).toBe('-48px');
        expect(prev.outgoingX).toBe('48px');

        const staticSwap = planSlideSwap({ changed: true, animate: false, direction: 1 });
        expect(staticSwap.animateSwap).toBe(false);
        expect(staticSwap.incomingX).toBe('0px');
        expect(staticSwap.outgoingX).toBe('0px');
    });

    it('同一张照片重开时不触发切图动画', () => {
        const plan = planSlideSwap({ changed: false, animate: true, direction: 1, placeholder: 'ph' });
        expect(plan.animateSwap).toBe(false);
        expect(plan.incomingX).toBe('0px');
        expect(plan.outgoingX).toBe('0px');
        expect(plan.placeholder).toBe('ph');
    });
});

describe('canCollapseSheet / resolveTabClick', () => {
    it('PC 端任何情况下都不允许收起信息栏（Tab 点击、顶部下拉都不行）', () => {
        expect(canCollapseSheet({ isDesktop: true, isCardOpen: true })).toBe(false);
        expect(canCollapseSheet({ isDesktop: true, isCardOpen: false })).toBe(false);
        const intents = [
            resolveTabClick({ isDesktop: true, isCardOpen: true, activeTab: 'info', clickedTab: 'info' }),
            resolveTabClick({ isDesktop: true, isCardOpen: true, activeTab: 'info', clickedTab: 'comments' }),
            resolveTabClick({ isDesktop: true, isCardOpen: false, activeTab: 'info', clickedTab: 'info' })
        ];
        expect(intents).toEqual(['switch-tab', 'switch-tab', 'switch-tab']);
    });

    it('移动端：展开时点当前 Tab 才收起，点另一个 Tab 只切换', () => {
        expect(canCollapseSheet({ isDesktop: false, isCardOpen: true })).toBe(true);
        expect(canCollapseSheet({ isDesktop: false, isCardOpen: false })).toBe(false);
        expect(resolveTabClick({ isDesktop: false, isCardOpen: true, activeTab: 'info', clickedTab: 'info' })).toBe('collapse-card');
        expect(resolveTabClick({ isDesktop: false, isCardOpen: true, activeTab: 'info', clickedTab: 'comments' })).toBe('switch-tab');
        expect(resolveTabClick({ isDesktop: false, isCardOpen: false, activeTab: 'info', clickedTab: 'info' })).toBe('switch-tab');
    });
});

describe('canApplyLoadedImage', () => {
    const img = {} as HTMLImageElement;
    const other = {} as HTMLImageElement;

    it('token 有效且目标层仍是同一张图时写入', () => {
        expect(canApplyLoadedImage({ token: 3, activeToken: 3, target: img, currentImg: img, isOpen: true })).toBe(true);
    });

    it('快速连切后旧请求目标层已不是当前层时拒绝写入', () => {
        expect(canApplyLoadedImage({ token: 3, activeToken: 3, target: img, currentImg: other, isOpen: true })).toBe(false);
    });

    it('请求已被 cancel/新请求顶替（token 失效）时拒绝写入', () => {
        expect(canApplyLoadedImage({ token: 2, activeToken: 3, target: img, currentImg: img, isOpen: true })).toBe(false);
    });

    it('灯箱已关闭或没有目标层时不写入', () => {
        expect(canApplyLoadedImage({ token: 3, activeToken: 3, target: img, currentImg: img, isOpen: false })).toBe(false);
        expect(canApplyLoadedImage({ token: 3, activeToken: 3, target: null, currentImg: null, isOpen: true })).toBe(false);
    });
});
