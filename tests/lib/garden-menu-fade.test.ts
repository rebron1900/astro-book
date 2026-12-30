import { describe, expect, it } from 'vitest';
import { gardenTreeFadeState } from '../../src/lib/client/garden/menu';

describe('花园目录树滚动渐隐状态', () => {
    it('桌面目录树展开内容变高后滚动 150px：顶部与底部渐隐同时开启', () => {
        expect(gardenTreeFadeState('auto', 150, 128, 4227)).toEqual({ fadedTop: true, fadedBottom: true });
    });

    it('桌面滚到顶只开底部渐隐，滚到底只留顶部渐隐', () => {
        expect(gardenTreeFadeState('auto', 0, 128, 4227)).toEqual({ fadedTop: false, fadedBottom: true });
        expect(gardenTreeFadeState('auto', 4099, 128, 4227)).toEqual({ fadedTop: true, fadedBottom: false });
    });

    it('桌面内容不足一屏时不开渐隐', () => {
        expect(gardenTreeFadeState('auto', 0, 428, 128)).toEqual({ fadedTop: false, fadedBottom: false });
    });

    it('窄屏抽屉整栏滚动（树 overflowY: visible）时不给目录树挂渐隐', () => {
        expect(gardenTreeFadeState('visible', 150, 128, 4915)).toEqual({ fadedTop: false, fadedBottom: false });
    });
});
