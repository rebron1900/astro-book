import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

// 与书页排版令牌层一致：用真实 Sass 编译 book.scss 再解析规则，避免字符串包含式假阳性
const bookSource = readFileSync('src/styles/book.scss', 'utf8');
const radiusSource = readFileSync('src/styles/_radius.scss', 'utf8');
const compiled = compile('src/styles/book.scss', { style: 'expanded', quietDeps: true }).css;
const root = postcss.parse(compiled);

interface CornerRule {
    selectors: string[];
    value: string;
}

const cornerRules: CornerRule[] = [];
root.walkRules((rule) => {
    rule.walkDecls('corner-shape', (decl) => {
        cornerRules.push({ selectors: rule.selectors.map((s) => s.trim()), value: decl.value.trim() });
    });
});

const squircleSelectors = new Set(cornerRules.filter((r) => r.value === 'var(--corner-shape, squircle)').flatMap((r) => r.selectors));
const roundSelectors = new Set(cornerRules.filter((r) => r.value === 'round').flatMap((r) => r.selectors));

describe('全站连续圆角与圆角令牌系统', () => {
    it('在 book.scss 中于主题变量与排版令牌之后导入 radius 层', () => {
        const idxThemes = bookSource.indexOf("@import 'themes/auto';");
        const idxTypography = bookSource.indexOf("@import 'typography';");
        const idxRadius = bookSource.indexOf("@import 'radius';");
        expect(idxThemes).toBeGreaterThan(-1);
        expect(idxTypography).toBeGreaterThan(idxThemes);
        expect(idxRadius).toBeGreaterThan(idxTypography);
    });

    it('定义完整的 --radius-* 阶梯与语义别名，并提供 --corner-shape 曲率开关', () => {
        const vars = new Map<string, string>();
        root.walkRules(':root', (rule) => {
            rule.walkDecls((decl) => {
                if (decl.prop.startsWith('--')) vars.set(decl.prop, decl.value.trim());
            });
        });
        expect(vars.get('--radius-none')).toBe('0');
        expect(vars.get('--radius-2xs')).toBe('0.125rem');
        expect(vars.get('--radius-xs')).toBe('0.25rem');
        expect(vars.get('--radius-sm')).toBe('0.375rem');
        expect(vars.get('--radius-md')).toBe('0.5rem');
        expect(vars.get('--radius-lg')).toBe('0.75rem');
        expect(vars.get('--radius-xl')).toBe('1rem');
        expect(vars.get('--radius-pill')).toBe('999px');
        expect(vars.get('--radius-circle')).toBe('50%');
        expect(vars.get('--corner-shape')).toBe('squircle');
        for (const name of ['--radius-card', '--radius-control', '--radius-button', '--radius-input', '--radius-modal', '--radius-tooltip']) {
            expect(vars.get(name)).toMatch(/^var\(--radius-/);
        }
    });

    it('默认对所有元素及 ::before / ::after 应用连续圆角，且开关值接入 --corner-shape', () => {
        expect(squircleSelectors.has('*')).toBe(true);
        expect(squircleSelectors.has('*::before')).toBe(true);
        expect(squircleSelectors.has('*::after')).toBe(true);
    });

    it('圆角令牌层本身不声明任何 border-radius，保证不改存量圆角计算像素', () => {
        const tree = postcss.parse(radiusSource);
        let borderRadiusDecls = 0;
        tree.walkDecls('border-radius', () => {
            borderRadiusDecls++;
        });
        expect(borderRadiusDecls).toBe(0);
        // 同时核验最终编译产物：corner-shape 声明全部不带 !important，便于排除规则与主题覆写管理
        for (const r of cornerRules) {
            expect(r.value).not.toContain('!important');
        }
    });

    it('圆形头像 / 圆点 / spinner / 正圆图标按钮均列入 round 排除', () => {
        const requiredRound = [
            '.bk-btn',
            '.threads-avatar img',
            '.atk-avatar img',
            '.atk-loading-icon',
            '.lb-nav',
            '.lb-spinner',
            '.book-search-spinner',
            '.marker',
            '.memo-photo-nav',
            '.memo-photo-chip',
            '.canvas-filter-btn',
            '.canvas-zoom-step',
            '.canvas-credit-toggle',
            '.plb-live-btn',
            '.plb-glass',
            '.plb-nav',
            '.rx-opt',
            '.coco-msg-icon',
            ".mapboxgl-user-location-dot",
            '.rx-trigger',
            '.canvas-hud-btn',
            '.tag-count',
            '.pce-filter-count',
            '.ex-fp-filter-badge',
            '.mapboxgl-ctrl-attrib-button',
            '.atk-unread-badge',
            '[style*="border-radius:50%"]',
            '[style*="border-radius: 50%"]',
            '[style*="border-radius:100%"]',
            '[style*="border-radius: 100%"]'
        ];
        for (const sel of requiredRound) {
            expect(roundSelectors.has(sel), `缺少 round 排除: ${sel}`).toBe(true);
        }
    });

    it('圣诞装饰整棵子树、粒子彩纸、Tippy 箭头与 hint 小三角均保持 round', () => {
        for (const sel of ['.sx-layer', '.sx-layer *', '.sx-particle', '.sx-confetti', '.tippy-arrow']) {
            expect(roundSelectors.has(sel), `缺少圣诞/箭头 round 排除: ${sel}`).toBe(true);
        }
        for (const pseudo of ['.tippy-arrow::before', '.sx-layer *::before', '.sx-layer *::after', ".sx-layer::before", '[class*=hint--]::before', '.plb-live-btn::before', '.marker::before']) {
            expect(roundSelectors.has(pseudo), `缺少伪元素 round 排除: ${pseudo}`).toBe(true);
        }
    });

    it('corner-shape 规则不混入厂商私有伪元素，避免整条选择器列表被浏览器丢弃', () => {
        expect(cornerRules.length).toBeGreaterThan(0);
        for (const r of cornerRules) {
            for (const s of r.selectors) {
                expect(s).not.toMatch(/::-webkit-|::-moz-|::-ms-/);
            }
        }
    });

    it('样式组织文档已登记圆角令牌层', () => {
        const readme = readFileSync('src/styles/README.md', 'utf8');
        expect(readme).toContain('_radius.scss');
        expect(readme).toContain('corner-shape');
    });
});
