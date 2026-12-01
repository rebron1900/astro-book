import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 多输出 rename 中途失败：执行器必须把已替换的文件按旧内容回滚，
 * 不能留下「一半新一半旧」的数据（规范 §4 / §7「多输出一致性」）。
 *
 * 故障注入：把 node:fs 的 renameSync 换掉，遇到第二个目标文件时抛 EIO；
 * 其余函数走真实实现，所以仍在临时目录里跑真实读写。
 */
const injected = vi.hoisted(() => ({ renameFailSuffixes: ['second.json'], writeFailIncludes: [] as string[] }));

vi.mock('node:fs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs')>();
    return {
        ...actual,
        renameSync: (from: string, to: string) => {
            if (injected.renameFailSuffixes.some((suffix) => String(to).endsWith(suffix))) {
                const error = new Error('injected rename failure') as NodeJS.ErrnoException;
                error.code = 'EIO';
                throw error;
            }
            return actual.renameSync(from, to);
        },
        writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
            const file = String(args[0]);
            if (injected.writeFailIncludes.length > 0 && injected.writeFailIncludes.every((part) => file.includes(part))) {
                const error = new Error('injected write failure') as NodeJS.ErrnoException;
                error.code = 'ENOSPC';
                throw error;
            }
            return actual.writeFileSync(...args);
        }
    };
});

const tempRoots: string[] = [];
const quiet = { log() {}, warn() {}, error() {} };

function makeProject(): string {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ingest-rollback-'));
    tempRoots.push(root);
    mkdirSync(path.join(root, 'src', 'data'), { recursive: true });
    return root;
}

function writeModule(root: string, name: string): string {
    const file = path.join(root, `${name}.mjs`);
    writeFileSync(
        file,
        `export const meta = ${JSON.stringify({ id: 'fake', optional: false, credentials: [], datasets: ['fake.one', 'fake.two'] })};\n` +
            "export async function collect() {\n  return { outputs: [\n    { dataset: 'fake.one', data: [{ id: 'a', name: 'new-1' }], complete: true },\n    { dataset: 'fake.two', data: [{ id: 'b', name: 'new-2' }], complete: true }\n  ] };\n}\n",
        'utf8'
    );
    return pathToFileURL(file).href;
}

const contracts = {
    'fake.one': { version: 1, file: 'out.json', writeMode: 'replace', key: 'id', allowEmpty: false, item: { id: 'string', name: 'string' } },
    'fake.two': { version: 1, file: 'second.json', writeMode: 'replace', key: 'id', allowEmpty: false, item: { id: 'string', name: 'string' } }
};

afterEach(() => {
    injected.renameFailSuffixes = ['second.json'];
    injected.writeFailIncludes = [];
    for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 附属产物专用：只声明一个 dataset（out.json），collect 写两个封面。 */
function writeArtifactModule(root: string, name: string): string {
    const file = path.join(root, `${name}.mjs`);
    writeFileSync(
        file,
        `export const meta = ${JSON.stringify({
            id: 'fake',
            optional: false,
            credentials: [],
            datasets: ['fake.data'],
            artifacts: [{ dir: 'public/covers' }]
        })};\n` +
            "export async function collect(ctx) {\n" +
            "  ctx.writeArtifact('covers/a.jpg', Buffer.from('new-a'));\n" +
            "  ctx.writeArtifact('covers/b.jpg', Buffer.from('new-b'));\n" +
            "  return { outputs: [{ dataset: 'fake.data', data: [{ id: 'a', name: 'new' }], complete: true }] };\n" +
            '}\n',
        'utf8'
    );
    return pathToFileURL(file).href;
}

const artifactContracts = {
    'fake.data': { version: 1, file: 'out.json', writeMode: 'replace', key: 'id', allowEmpty: false, item: { id: 'string', name: 'string' } }
};

/** public/ 下真实存在的文件（目录不算；mkdir 提前建目录是允许的）。 */
function listPublicFiles(root: string): string[] {
    const base = path.join(root, 'public');
    if (!existsSync(base)) return [];
    return readdirSync(base, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath ?? base, entry.name));
}

function listTemps(root: string, rel: string): string[] {
    const dir = path.join(root, rel);
    return existsSync(dir) ? readdirSync(dir).filter((name) => name.includes('.tmp-')) : [];
}

describe('执行器：多输出 rename 失败回滚（批次 2）', () => {
    it('第二个文件 rename 失败 → 已替换的第一个文件还原成旧内容，不留临时文件', async () => {
        const { runIngestSource } = await import('../../scripts/lib/ingest/executor.mjs');
        const root = makeProject();
        writeFileSync(path.join(root, 'src/data/out.json'), '[{"id":"old","name":"旧-1"}]\n', 'utf8');
        writeFileSync(path.join(root, 'src/data/second.json'), '[{"id":"old","name":"旧-2"}]\n', 'utf8');
        const moduleUrl = writeModule(root, 'rollback');

        await expect(
            runIngestSource('fake', { projectRoot: root, registry: { fake: { module: moduleUrl, optional: false } }, contracts, log: quiet })
        ).rejects.toMatchObject({ code: 'write' });

        expect(readFileSync(path.join(root, 'src/data/out.json'), 'utf8')).toBe('[{"id":"old","name":"旧-1"}]\n');
        expect(readFileSync(path.join(root, 'src/data/second.json'), 'utf8')).toBe('[{"id":"old","name":"旧-2"}]\n');
        // 临时文件全部清掉、状态不推进
        expect(readdirSync(path.join(root, 'src/data')).filter((name) => name.includes('.tmp-'))).toEqual([]);
        expect(existsSync(path.join(root, '.cache/sync-state.json'))).toBe(false);
    });

    it('回滚时把「本次新建」的文件删掉（旧文件不存在 → 不能留下半套数据）', async () => {
        const { runIngestSource } = await import('../../scripts/lib/ingest/executor.mjs');
        const root = makeProject();
        writeFileSync(path.join(root, 'src/data/second.json'), '[{"id":"old","name":"旧-2"}]\n', 'utf8');
        const moduleUrl = writeModule(root, 'rollback-new');

        await expect(
            runIngestSource('fake', { projectRoot: root, registry: { fake: { module: moduleUrl, optional: false } }, contracts, log: quiet })
        ).rejects.toMatchObject({ code: 'write' });

        expect(existsSync(path.join(root, 'src/data/out.json'))).toBe(false);
        expect(readFileSync(path.join(root, 'src/data/second.json'), 'utf8')).toBe('[{"id":"old","name":"旧-2"}]\n');
    });

    it('A：数据 rename 失败 → public/ 下没有任何本次产物，数据仍为旧内容，sync-state 未推进', async () => {
        const { runIngestSource } = await import('../../scripts/lib/ingest/executor.mjs');
        const root = makeProject();
        writeFileSync(path.join(root, 'src/data/out.json'), '[{"id":"old","name":"旧"}]\n', 'utf8');
        const moduleUrl = writeArtifactModule(root, 'art-data-fail');
        injected.renameFailSuffixes = ['out.json'];

        await expect(
            runIngestSource('fake', { projectRoot: root, registry: { fake: { module: moduleUrl, optional: false } }, contracts: artifactContracts, log: quiet })
        ).rejects.toMatchObject({ code: 'write' });

        // 回归：缺陷 1 —— 以前 flushArtifacts 先跑，cover 会留在 public/ 里配旧数据
        expect(listPublicFiles(root)).toEqual([]);
        expect(readFileSync(path.join(root, 'src/data/out.json'), 'utf8')).toBe('[{"id":"old","name":"旧"}]\n');
        expect(listTemps(root, 'src/data')).toEqual([]);
        expect(existsSync(path.join(root, '.cache/sync-state.json'))).toBe(false);
    });

    it('B：第二个产物写入失败 → 第一个产物也不残留、数据未写、无 .tmp- 残留', async () => {
        const { runIngestSource } = await import('../../scripts/lib/ingest/executor.mjs');
        const root = makeProject();
        writeFileSync(path.join(root, 'src/data/out.json'), '[{"id":"old","name":"旧"}]\n', 'utf8');
        const moduleUrl = writeArtifactModule(root, 'art-write-fail');
        injected.writeFailIncludes = ['.tmp-', 'b.jpg'];

        await expect(
            runIngestSource('fake', { projectRoot: root, registry: { fake: { module: moduleUrl, optional: false } }, contracts: artifactContracts, log: quiet })
        ).rejects.toMatchObject({ code: 'write' });

        // 回归：缺陷 2 —— 以前 first.jpg 会留在 public/covers/ 里
        expect(listPublicFiles(root)).toEqual([]);
        expect(readFileSync(path.join(root, 'src/data/out.json'), 'utf8')).toBe('[{"id":"old","name":"旧"}]\n');
        expect(listTemps(root, 'src/data')).toEqual([]);
        expect(existsSync(path.join(root, '.cache/sync-state.json'))).toBe(false);
    });

    it('C：产物 rename 失败且已覆盖旧封面 → 旧字节被还原、数据回滚、无残留', async () => {
        const { runIngestSource } = await import('../../scripts/lib/ingest/executor.mjs');
        const root = makeProject();
        writeFileSync(path.join(root, 'src/data/out.json'), '[{"id":"old","name":"旧"}]\n', 'utf8');
        mkdirSync(path.join(root, 'public/covers'), { recursive: true });
        writeFileSync(path.join(root, 'public/covers/a.jpg'), 'old-a');
        writeFileSync(path.join(root, 'public/covers/b.jpg'), 'old-b');
        const moduleUrl = writeArtifactModule(root, 'art-rename-fail');
        injected.renameFailSuffixes = ['covers/b.jpg'];

        await expect(
            runIngestSource('fake', { projectRoot: root, registry: { fake: { module: moduleUrl, optional: false } }, contracts: artifactContracts, log: quiet })
        ).rejects.toMatchObject({ code: 'write' });

        // a.jpg 已被 rename 覆盖过，必须还原旧字节；b.jpg 未 rename，保持旧字节
        expect(readFileSync(path.join(root, 'public/covers/a.jpg'), 'utf8')).toBe('old-a');
        expect(readFileSync(path.join(root, 'public/covers/b.jpg'), 'utf8')).toBe('old-b');
        expect(listPublicFiles(root).map((file) => path.basename(file)).sort()).toEqual(['a.jpg', 'b.jpg']);
        expect(readFileSync(path.join(root, 'src/data/out.json'), 'utf8')).toBe('[{"id":"old","name":"旧"}]\n');
        expect(listTemps(root, 'public/covers')).toEqual([]);
        expect(existsSync(path.join(root, '.cache/sync-state.json'))).toBe(false);
    });
});
