import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const temps: string[] = [];
const originalCwd = process.cwd();
const originalSource = process.env.BLOG_SOURCE;

afterEach(() => {
    process.chdir(originalCwd);
    if (originalSource === undefined) delete process.env.BLOG_SOURCE;
    else process.env.BLOG_SOURCE = originalSource;
    vi.resetModules();
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

async function digestFor(blogSource: string | undefined, withSnapshot: boolean): Promise<string> {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'garden-meta-'));
    temps.push(dir);
    mkdirSync(path.join(dir, '.garden'), { recursive: true });
    mkdirSync(path.join(dir, 'src', 'data'), { recursive: true });
    writeFileSync(
        path.join(dir, '.garden', 'link-map.json'),
        JSON.stringify({ notes: [{ id: 'note-a', title: '笔记 A', tags: [], links: [] }] }),
        'utf8'
    );
    if (withSnapshot) {
        writeFileSync(
            path.join(dir, 'src', 'data', 'blog-obsidian.json'),
            JSON.stringify({
                posts: [{ slug: 'post-c', title: '博客 C', outbound: { garden: ['note-a'] } }],
                pages: []
            }),
            'utf8'
        );
    }
    process.chdir(dir);
    if (blogSource === undefined) delete process.env.BLOG_SOURCE;
    else process.env.BLOG_SOURCE = blogSource;
    vi.resetModules();
    const { getGardenLinkMapDigest } = await import('../../src/lib/garden/meta');
    return getGardenLinkMapDigest();
}

describe('garden/meta：缓存指纹的 BLOG_SOURCE 守卫', () => {
    it('ghost 源下残留的 blog-obsidian.json 不影响指纹', async () => {
        const without = await digestFor('ghost', false);
        const withStale = await digestFor('ghost', true);
        expect(withStale).toBe(without);
    });

    it('obsidian 源下博客→花园入链纳入指纹', async () => {
        const without = await digestFor('obsidian', false);
        const withSnapshot = await digestFor('obsidian', true);
        expect(withSnapshot).not.toBe(without);
    });
});
