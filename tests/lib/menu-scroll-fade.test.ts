import { describe, expect, it } from 'vitest';
import { menuScrollFadeState } from '../../src/lib/client/menu-scroll-fade';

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
