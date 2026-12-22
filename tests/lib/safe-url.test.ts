import { describe, expect, it } from 'vitest';
import { isSafeExternalUrl, sanitizeExternalUrl } from '../../src/lib/blog/safe-url';

describe('外部 URL 协议白名单（防 XSS）', () => {
    it('放行 http(s) 与站内相对路径', () => {
        expect(sanitizeExternalUrl('https://player.bilibili.com/x')).toBe('https://player.bilibili.com/x');
        expect(sanitizeExternalUrl('http://example.com/a')).toBe('http://example.com/a');
        expect(sanitizeExternalUrl('/photos/?album=jieqi')).toBe('/photos/?album=jieqi');
        expect(sanitizeExternalUrl('//cdn.example/a.jpg')).toBe('https://cdn.example/a.jpg');
    });

    it('拦截 javascript:/data:/vbscript: 等可执行协议', () => {
        for (const bad of [
            'javascript:alert(1)',
            'JavaScript:alert(1)',
            'data:text/html;base64,PHNjcmlwdD4=',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            ''
        ]) {
            expect(sanitizeExternalUrl(bad)).toBe('');
            expect(isSafeExternalUrl(bad)).toBe(false);
        }
    });

    it('非 URL 的随机字符串返回空', () => {
        expect(sanitizeExternalUrl('not a url')).toBe('');
        expect(sanitizeExternalUrl(null)).toBe('');
        expect(sanitizeExternalUrl(undefined)).toBe('');
    });
});
