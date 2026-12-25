import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    buildGolinkUrl,
    decodeGolinkTarget,
    encodeGolinkTarget,
    isHttpTarget
} from '../../src/lib/golink';
import { isSameOriginReferrer } from '../../src/lib/client/safe-back';

/** 复刻旧 Link.astro 的 btoa(unescape(encodeURIComponent(str)))（等价于 UTF-8 字节直接 Base64）。 */
function legacyUtf8Base64(value: string): string {
    let binary = '';
    for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
    return btoa(binary);
}

describe('golink 编解码与协议白名单', () => {
    it('中文 URL 往返一致', () => {
        const target = 'https://example.com/中文路径/文章?标题=你好';
        const url = buildGolinkUrl(target);
        const param = new URL(url, 'https://1900.live').searchParams.get('target');
        expect(param).toBeTruthy();
        expect(decodeGolinkTarget(param)).toBe(target);
    });

    it('包含 %20 / + / & 的 URL 不会被二次解码或吃掉字符', () => {
        for (const target of [
            'https://example.com/a%20b?x=1&y=2',
            'https://example.com/search?q=a+b&lang=zh',
            'https://example.com/path/(a)/~b?ref=cms.1900.live'
        ]) {
            const param = new URL(buildGolinkUrl(target), 'https://1900.live').searchParams.get('target')!;
            expect(decodeGolinkTarget(param)).toBe(target);
        }
    });

    it('base64url 输出不含 + / =，放进查询串也安全', () => {
        const encoded = encodeGolinkTarget('https://example.com/>?q=29');
        expect(encoded).not.toMatch(/[+/=]/);
        expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    });

    it('兼容旧 btoa(encodeURIComponent(url)) 格式', () => {
        const target = 'https://example.com/中文?q=a+b';
        const legacy = btoa(encodeURIComponent(target));
        expect(decodeGolinkTarget(legacy)).toBe(target);
    });

    it('兼容旧 btoa(unescape(encodeURIComponent(url))) 格式', () => {
        const target = 'https://example.com/中文?q=a+b';
        const legacy = legacyUtf8Base64(target);
        expect(decodeGolinkTarget(legacy)).toBe(target);
    });

    it('旧标准 Base64 的 + 被 URLSearchParams 解成空格时仍能还原', () => {
        const encoded = 'aHR0cHM6Ly9leGFtcGxlLmNvbS8+P3E9Mjk=';
        const param = new URL(`/golink?target=${encoded}`, 'https://1900.live').searchParams.get('target')!;
        expect(param).toContain(' ');
        expect(decodeGolinkTarget(param)).toBe('https://example.com/>?q=29');
    });

    it('ghost.json 里现有 18 处 golink?target= 全量可解且为 http(s)', () => {
        const ghost = readFileSync(path.resolve(process.cwd(), 'src/data/ghost.json'), 'utf8');
        const targets = [...ghost.matchAll(/golink\?target=([^"'\s&]+)/g)].map((m) => m[1]);
        expect(targets.length).toBeGreaterThanOrEqual(18);
        for (const encoded of targets) {
            const decoded = decodeGolinkTarget(encoded);
            expect(decoded, encoded).toMatch(/^https?:\/\//);
        }
    });

    it('拦截 javascript: / data: 等非 http(s) 协议（新旧格式都拦）', () => {
        const bad = ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:msgbox(1)', 'file:///etc/passwd'];
        for (const target of bad) {
            expect(decodeGolinkTarget(encodeGolinkTarget(target))).toBe('');
            expect(decodeGolinkTarget(btoa(encodeURIComponent(target)))).toBe('');
            expect(decodeGolinkTarget(legacyUtf8Base64(target))).toBe('');
        }
        expect(decodeGolinkTarget('amF2YXNjcmlwdDphbGVydCgxKQ==')).toBe('');
    });

    it('非法 Base64 / 空值返回空串', () => {
        expect(decodeGolinkTarget('')).toBe('');
        expect(decodeGolinkTarget(null)).toBe('');
        expect(decodeGolinkTarget('!!!not-base64!!!')).toBe('');
        expect(decodeGolinkTarget('abcde')).toBe('');
    });

    it('isHttpTarget 只放行 http(s)', () => {
        expect(isHttpTarget('https://example.com')).toBe(true);
        expect(isHttpTarget('http://example.com')).toBe(true);
        expect(isHttpTarget('javascript:alert(1)')).toBe(false);
        expect(isHttpTarget('/golink')).toBe(false);
        expect(isHttpTarget('mailto:a@b.com')).toBe(false);
    });
});

describe('安全返回：referrer 同源判断', () => {
    it('同源 http(s) referrer 才允许 history.back()', () => {
        expect(isSameOriginReferrer('https://1900.live/a/b', 'https://1900.live')).toBe(true);
        expect(isSameOriginReferrer('http://1900.live/', 'https://1900.live')).toBe(false);
        expect(isSameOriginReferrer('https://evil.example/a', 'https://1900.live')).toBe(false);
        expect(isSameOriginReferrer('', 'https://1900.live')).toBe(false);
        expect(isSameOriginReferrer('javascript:alert(1)', 'https://1900.live')).toBe(false);
    });
});
