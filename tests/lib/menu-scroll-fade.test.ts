import { describe, expect, it } from 'vitest';
import { menuScrollFadeState, themeListFadeState } from '../../src/lib/client/menu-scroll-fade';

describe('普通侧栏中间导航滚动渐隐状态', () => {
    it('未滚动且底部还有内容时只开底部渐隐', () => {
        expect(menuScrollFadeState(0, 200, 600)).toEqual({ fadedTop: false, fadedBottom: true });
    });

    it('滚到中段时两侧同时渐隐', () => {
        expect(menuScrollFadeState(150, 200, 600)).toEqual({ fadedTop: true, fadedBottom: true });
    });

    it('滚到底部时只保留顶部渐隐，剩余 1px 以内不判为未到底', () => {
        expect(menuScrollFadeState(400, 200, 600)).toEqual({ fadedTop: true, fadedBottom: false });
        expect(menuScrollFadeState(399.5, 200, 600)).toEqual({ fadedTop: true, fadedBottom: false });
    });

    it('内容不足一屏时不显示任何渐隐', () => {
        expect(menuScrollFadeState(0, 400, 300)).toEqual({ fadedTop: false, fadedBottom: false });
    });
});

describe('矮屏配色主题选项列表渐隐状态', () => {
    it('收起配色（未勾选）时即使 overflowY 为 auto 也不开渐隐', () => {
        expect(themeListFadeState(false, 'auto', 0, 78, 255)).toEqual({ fadedTop: false, fadedBottom: false });
    });

    it('非内部滚动状态（overflowY 非 auto，如桌面未限高或移动端 hidden）不开渐隐', () => {
        expect(themeListFadeState(true, 'hidden', 0, 255, 255)).toEqual({ fadedTop: false, fadedBottom: false });
        expect(themeListFadeState(true, 'visible', 0, 255, 255)).toEqual({ fadedTop: false, fadedBottom: false });
    });

    it('展开且限高溢出时：未滚动只开底部渐隐，滚动中段两侧开，滚到底只留顶部', () => {
        expect(themeListFadeState(true, 'auto', 0, 78, 255)).toEqual({ fadedTop: false, fadedBottom: true });
        expect(themeListFadeState(true, 'auto', 80, 78, 255)).toEqual({ fadedTop: true, fadedBottom: true });
        expect(themeListFadeState(true, 'auto', 177, 78, 255)).toEqual({ fadedTop: true, fadedBottom: false });
    });
});
