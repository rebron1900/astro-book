import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gardenConfig } from '../../src/config/garden';
import published from '../../src/config/garden-published.json';

describe('Garden 下线 55-Blog 与 albums 下线', () => {
    it("garden include 不再包含 55-Blog，exclude 覆盖大小写 Archive", () => {
        expect(gardenConfig.include).not.toContain('55-Blog');
        expect(gardenConfig.exclude).toContain('99-Rsources/Archive/**');
        expect(gardenConfig.exclude).toContain('99-Rsources/archive/**');
    });

    it('garden-published 清单中已无 /garden/55-blog 条目', () => {
        const all = [...(published as any).notes, ...(published as any).folders, ...(published as any).pages, ...(published as any).tags];
        expect(all.filter((item: string) => item.startsWith('/garden/55-blog/'))).toEqual([]);
    });

    it('老 /albums/ 页面、实现与 redirect 均已删除', () => {
        expect(existsSync('src/pages/albums')).toBe(false);
        expect(existsSync('src/lib/albums.ts')).toBe(false);
        expect(existsSync('src/styles/pages/albums.scss')).toBe(false);
        const config = readFileSync('astro.config.mjs', 'utf8');
        // bae09e9 把旧 /albums/ 重定向也去掉了，线上现在直接 404
        expect(config).not.toContain("'/albums/': '/photos/'");
    });

    it('zoom 排除卡片与 photos 块图片，RemotePicture R2 gif 跳过图片转换', () => {
        const zoom = readFileSync('src/lib/client/zoom.ts', 'utf8');
        expect(zoom).toContain(':not([data-embed-card] img)');
        expect(zoom).toContain(':not([data-blog-photos] img)');
        const picture = readFileSync('src/components/ui/RemotePicture.astro', 'utf8');
        expect(picture).toContain('!/\\.gif$/i.test');
    });
});
