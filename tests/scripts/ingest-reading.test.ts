import { describe, expect, it, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runIngestSource } from '../../scripts/lib/ingest/executor.mjs';
import { syncReading } from '../../scripts/sync-reading.mjs';
import { validateDataset } from '../../scripts/lib/ingest/validate.mjs';
import { classifyFailure } from '../../scripts/sync-data.mjs';

/**
 * reading 源迁移验收（可选源）。
 *
 * 数据源是 WebDAV 分片库；用 `MODU_WEBDAV_URL=file://…` 的本地调试模式喂固定分片，
 * 分片由 tests/fixtures/ingest/reading/seed.sql 现场造（不提交二进制）。
 * golden 是迁移前同一份 syncReading 在同一分片上的产物（只有 generatedAt 是运行时值，比较时剔除）。
 * 该源必须保持 optional:true —— WebDAV 打盹只告警、退出码 0。
 */

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'ingest', 'reading');
const quiet = { log() {}, warn() {}, error() {} };
const tempRoots: string[] = [];

const expected = JSON.parse(readFileSync(path.join(FIXTURES, 'expected.json'), 'utf8'));

/** 造一个「WebDAV 根」：<root>/modu/record-log-v1/a/shard1.db。 */
function makeWebdavRoot(sql?: string): string {
    const root = mkdtempSync(path.join(os.tmpdir(), 'modu-'));
    tempRoots.push(root);
    const dir = path.join(root, 'modu', 'record-log-v1', 'a');
    mkdirSync(dir, { recursive: true });
    const db = path.join(dir, 'shard1.db');
    // sql 落成临时文件再喂给 node:sqlite（避免把多行 SQL 塞进 -e 的字符串）
    const sqlFile = path.join(root, 'seed.sql');
    writeFileSync(sqlFile, sql ?? readFileSync(path.join(FIXTURES, 'seed.sql'), 'utf8'), 'utf8');
    const script = [
        "const { DatabaseSync } = require('node:sqlite');",
        "const { readFileSync } = require('node:fs');",
        'const db = new DatabaseSync(process.argv[1]);',
        "db.exec(readFileSync(process.argv[2], 'utf8'));",
        'db.close();'
    ].join('\n');
    execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '-e', script, db, sqlFile], { stdio: 'pipe' });
    return root;
}

function makeProject(): string {
    const root = mkdtempSync(path.join(os.tmpdir(), 'reading-'));
    tempRoots.push(root);
    mkdirSync(path.join(root, 'src', 'data'), { recursive: true });
    return root;
}

afterEach(() => {
    vi.unstubAllGlobals();
    for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('reading：冻结输入等价（file:// 本地分片）', () => {
    it('输出与 golden 深比较相等（generatedAt 除外），并原样写入 reading.json', async () => {
        const webdav = makeWebdavRoot();
        const root = makeProject();
        const result = await runIngestSource('reading', { projectRoot: root, env: { MODU_WEBDAV_URL: `file://${webdav}` }, log: quiet });
        const { generatedAt, ...rest } = result.outputs[0].data;
        expect(rest).toEqual(expected);
        expect(generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        const written = JSON.parse(readFileSync(path.join(root, 'src/data/reading.json'), 'utf8'));
        expect(written.totals).toEqual(expected.totals);
        expect(written.books).toEqual(expected.books);
        expect(result.outputs[0]).toMatchObject({ dataset: 'reading.digest', file: 'reading.json', count: expected.days.length });
    });

    it('日志走执行器注入的 log（ctx.log 是函数，不是 ctx.log.log）', async () => {
        const webdav = makeWebdavRoot();
        const root = makeProject();
        const lines: string[] = [];
        const logger = {
            log: (message: unknown) => lines.push(String(message)),
            warn: (message: unknown) => lines.push(String(message)),
            error: (message: unknown) => lines.push(String(message))
        };
        await runIngestSource('reading', { projectRoot: root, env: { MODU_WEBDAV_URL: `file://${webdav}` }, log: logger });
        // 回归：reading.mjs 以前传 ctx.log.log（undefined），syncReading 会退回裸 console.log，注入的日志器收不到。
        expect(lines.some((line) => line.startsWith('[reading]'))).toBe(true);
    });

    it('语义点：已删除的 book 与其 time 不计入、position 走 sync_id 关联成 progress、days 倒序', () => {
        expect(expected.totals).toEqual({ seconds: 2700, days: 2, books: 2 });
        expect(expected.books[0]).toMatchObject({ title: '夜航西飞', progress: 55 });
        expect(expected.books.map((b: { title: string }) => b.title)).not.toContain('已删除的书');
        expect(expected.days.map((d: { date: string }) => d.date)).toEqual(['2026-11-21', '2026-11-20']);
    });

    it('真实 src/data/reading.json 过契约校验：0 错误，count=days(54)', () => {
        const real = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'src', 'data', 'reading.json'), 'utf8'));
        const result = validateDataset('reading.digest', real);
        expect(result.errors).toEqual([]);
        expect(result.count).toBe(real.days.length);
        expect(real.days.length).toBeGreaterThan(30);
        expect(real.books.length).toBeGreaterThan(10);
    });
});

describe('reading：可选源语义与失败', () => {
    it('optional:true 且失败只告警（classifyFailure=warn）', () => {
        expect(classifyFailure('reading')).toBe('warn');
    });

    it('缺 MODU_WEBDAV_URL → auth，不写盘', async () => {
        const root = makeProject();
        await expect(runIngestSource('reading', { projectRoot: root, env: {}, log: quiet })).rejects.toMatchObject({ code: 'auth' });
        expect(existsSync(path.join(root, 'src/data/reading.json'))).toBe(false);
    });

    it('分片目录为空 → 报错且不覆盖已有 reading.json', async () => {
        const webdav = mkdtempSync(path.join(os.tmpdir(), 'modu-empty-'));
        tempRoots.push(webdav);
        mkdirSync(path.join(webdav, 'modu', 'record-log-v1', 'a'), { recursive: true });
        const root = makeProject();
        const file = path.join(root, 'src/data/reading.json');
        writeFileSync(file, '{"kept":true}\n', 'utf8');
        await expect(runIngestSource('reading', { projectRoot: root, env: { MODU_WEBDAV_URL: `file://${webdav}` }, log: quiet })).rejects.toThrow(/没有 \.db 分片/);
        expect(readFileSync(file, 'utf8')).toBe('{"kept":true}\n');
    });

    it('分片里没有 time/book 记录 → 拒绝写空阅读数据', async () => {
        const webdav = makeWebdavRoot(`CREATE TABLE modu_sync_records (kind TEXT NOT NULL, sync_id TEXT NOT NULL, clock INTEGER, revision INTEGER, deleted INTEGER NOT NULL DEFAULT 0, payload TEXT, narration TEXT, PRIMARY KEY (kind, sync_id));`);
        const root = makeProject();
        await expect(runIngestSource('reading', { projectRoot: root, env: { MODU_WEBDAV_URL: `file://${webdav}` }, log: quiet })).rejects.toThrow(/拒绝写入空阅读数据/);
        expect(existsSync(path.join(root, 'src/data/reading.json'))).toBe(false);
    });
});

describe('reading：兼容导出', () => {
    it('scripts/sync-reading.mjs 仍导出 syncReading', async () => {
        const mod = await import('../../scripts/sync-reading.mjs');
        expect(typeof mod.syncReading).toBe('function');
        expect(typeof mod.cleanAppliedData).toBe('function');
    });
});

/**
 * 封面写盘副作用回归。
 *
 * 封面是 syncReading 自己写到 src/assets/reading-cover 的，绕过执行器的写盘闸门，
 * 所以 --dry-run 和取消都必须由 syncReading 自己拦住。这里用可控的假 WebDAV
 * （PROPFIND + GET 内存响应，无需真实凭据）驱动真实代码路径。
 */
const MODU_ROOT = 'https://dav.example.test/dav';
// 由 sharp 现造的 2×3 PNG（1×1 的常见 base64 在本机 libpng 上解不开）
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWM4IadxQk6DAYUCAEZHBlUI5Zn7AAAAAElFTkSuQmCC', 'base64');

/** 有封面记录的分片：b1 带 cover_path，其余沿用 golden 的冻结输入。 */
function makeCoverShard(): Buffer {
    const seed = readFileSync(path.join(FIXTURES, 'seed.sql'), 'utf8').replace('"cover_path":""', '"cover_path":"cover/a.png"');
    const webdav = makeWebdavRoot(seed);
    return readFileSync(path.join(webdav, 'modu', 'record-log-v1', 'a', 'shard1.db'));
}

function multistatus(hrefs: string[]): string {
    return `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">${hrefs
        .map((href) => `<D:response><D:href>${href}</D:href></D:response>`)
        .join('')}</D:multistatus>`;
}

/** 假 WebDAV：只认 /dav 下的分片目录、分片和封面；所有请求记入 calls。 */
function stubWebdav(db: Buffer, onCover?: (init: { signal?: AbortSignal | null }) => void | Promise<void>) {
    const calls: string[] = [];
    const impl = async (input: any, init: any = {}) => {
        const url = String(typeof input === 'string' ? input : input?.url);
        const method = String(init?.method ?? 'GET').toUpperCase();
        calls.push(`${method} ${url}`);
        if (method === 'PROPFIND') {
            const hrefs = url.endsWith('/a/')
                ? ['/dav/modu/record-log-v1/a/', '/dav/modu/record-log-v1/a/shard1.db']
                : [];
            return new Response(multistatus(hrefs), { status: 207, headers: { 'content-type': 'application/xml' } });
        }
        if (url === `${MODU_ROOT}/modu/record-log-v1/a/shard1.db`) return new Response(db, { status: 200 });
        if (url.includes('/modu/data/cover/')) {
            await onCover?.(init);
            return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } });
        }
        return new Response('', { status: 404 });
    };
    vi.stubGlobal('fetch', impl);
    return { calls };
}

const coverDirOf = (root: string) => path.join(root, 'src', 'assets', 'reading-cover');

function coverFiles(root: string): string[] {
    const dir = coverDirOf(root);
    return existsSync(dir) ? readdirSync(dir) : [];
}

describe('reading：dry-run 与取消不写封面', () => {
    it('dry-run：数据完整，但不建 reading-cover、不发封面请求、不写 reading.json', async () => {
        const db = makeCoverShard();
        const { calls } = stubWebdav(db);
        const root = makeProject();
        const lines: string[] = [];
        const logger = { log: (m: unknown) => lines.push(String(m)), warn: (m: unknown) => lines.push(String(m)), error: (m: unknown) => lines.push(String(m)) };

        const result = await runIngestSource('reading', {
            projectRoot: root,
            env: { MODU_WEBDAV_URL: MODU_ROOT },
            log: logger,
            dryRun: true
        });
        const { generatedAt, ...dryRest } = result.outputs[0].data;

        expect(generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(dryRest.totals).toEqual(expected.totals);
        expect(dryRest.books.map((b: { title: string }) => b.title)).toEqual(['夜航西飞', '人类简史']);
        // 有封面记录的书写出 cover 键（数据照常），但磁盘上不落封面
        expect(dryRest.books[0].cover).toMatch(/^[0-9a-f]{12}$/);
        expect(existsSync(coverDirOf(root))).toBe(false);
        expect(coverFiles(root)).toEqual([]);
        expect(existsSync(path.join(root, 'src/data/reading.json'))).toBe(false);
        expect(calls.some((call) => call.includes('/modu/data/cover/'))).toBe(false);
        expect(lines.some((line) => line.includes('dry-run：跳过封面写盘'))).toBe(true);
    });

    it('同一分片：常规流程写 1 张封面，data 与 dry-run 完全一致', async () => {
        const db = makeCoverShard();
        stubWebdav(db);
        const dryRoot = makeProject();
        const dry = await runIngestSource('reading', { projectRoot: dryRoot, env: { MODU_WEBDAV_URL: MODU_ROOT }, log: quiet, dryRun: true });
        const { generatedAt: _dryAt, ...dryRest } = dry.outputs[0].data;

        const realRoot = makeProject();
        const real = await runIngestSource('reading', { projectRoot: realRoot, env: { MODU_WEBDAV_URL: MODU_ROOT }, log: quiet });
        const { generatedAt: _realAt, ...realRest } = real.outputs[0].data;

        expect(realRest).toEqual(dryRest);
        expect(coverFiles(realRoot)).toHaveLength(1);
        expect(coverFiles(realRoot)[0]).toMatch(/^[0-9a-f]{12}\.webp$/);
        expect(coverFiles(dryRoot)).toEqual([]);
    });

    it('取封面途中取消：不写封面，并抛 AbortError（不当成普通封面跳过吞掉）', async () => {
        const db = makeCoverShard();
        const controller = new AbortController();
        stubWebdav(db, () => {
            controller.abort();
            throw Object.assign(new Error('aborted by test'), { name: 'AbortError' });
        });
        const root = makeProject();
        const lines: string[] = [];

        await expect(
            syncReading({ MODU_WEBDAV_URL: MODU_ROOT }, { projectRoot: root, log: (line: string) => lines.push(line), signal: controller.signal })
        ).rejects.toThrow(/abort/i);

        expect(coverFiles(root)).toEqual([]);
        expect(lines.some((line) => line.includes('封面跳过'))).toBe(false);
    });

    it('已取消的信号：直接抛 AbortError，不建目录、不读分片', async () => {
        const db = makeCoverShard();
        const { calls } = stubWebdav(db);
        const root = makeProject();
        const controller = new AbortController();
        controller.abort();

        await expect(
            syncReading({ MODU_WEBDAV_URL: MODU_ROOT }, { projectRoot: root, log: quiet.log, signal: controller.signal })
        ).rejects.toThrow(/abort/i);
        expect(existsSync(coverDirOf(root))).toBe(false);
        expect(calls).toEqual([]);
    });
});
