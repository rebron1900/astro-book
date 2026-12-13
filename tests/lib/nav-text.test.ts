import { describe, expect, it } from 'vitest';

import { navLabelFor, stripNavEmoji } from '../../src/lib/utils/nav-text';

describe('Ghost navigation 文案', () => {
    it('去掉末尾 emoji 与空白', () => {
        expect(stripNavEmoji('相册 📷')).toBe('相册');
        expect(stripNavEmoji('运动&足迹 🧗‍♂️')).toBe('运动&足迹');
        expect(stripNavEmoji('相册')).toBe('相册');
    });

    it('按 /photos/ 取后台名称，带不带尾斜杠都命中', () => {
        const nav = [
            { url: '/', label: '首页 🏠' },
            { url: '/photos/', label: '相册 📷' }
        ];
        expect(navLabelFor(nav, '/photos/', '相册')).toBe('相册');
        expect(navLabelFor(nav, '/photos', '相册')).toBe('相册');
    });

    it('后台改名后返回新名称', () => {
        const nav = [{ url: '/photos', label: '影像集 📷' }];
        expect(navLabelFor(nav, '/photos/', '相册')).toBe('影像集');
    });

    it('导航缺失时回退', () => {
        expect(navLabelFor(undefined, '/photos/', '相册')).toBe('相册');
        expect(navLabelFor([{ url: '/about/', label: '关于' }], '/photos/', '相册')).toBe('相册');
    });
});
