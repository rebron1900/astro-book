import { describe, expect, it } from 'vitest';

import { parseFlags, parseSourceArgs } from '../../scripts/sync-data.mjs';

/**
 * parseSourceArgs 是纯函数：逗号/空白分隔、去重保序、忽略空串、
 * `--` 开头的开关不算源；传入 known 时过滤未知源。
 */
const KNOWN = ['ghost', 'emby', 'garden', 'memos', 'reading', 'neodb', 'intervals', 'flux', 'map', 'health', 'rank', 'imagemeta'];

describe('parseSourceArgs 参数解析', () => {
    it('逗号分隔', () => {
        expect(parseSourceArgs(['memos,ghost'])).toEqual(['memos', 'ghost']);
    });

    it('空格分隔（多个参数）', () => {
        expect(parseSourceArgs(['ghost', 'emby'])).toEqual(['ghost', 'emby']);
    });

    it('混合分隔与多余空格', () => {
        expect(parseSourceArgs(['ghost, emby'])).toEqual(['ghost', 'emby']);
        expect(parseSourceArgs([' ghost ,  emby ,memos '])).toEqual(['ghost', 'emby', 'memos']);
        expect(parseSourceArgs(['ghost emby,memos'])).toEqual(['ghost', 'emby', 'memos']);
    });

    it('去重且保序（先出现的在前）', () => {
        expect(parseSourceArgs(['ghost,emby,ghost'])).toEqual(['ghost', 'emby']);
        expect(parseSourceArgs(['emby', 'ghost', 'emby,memos,ghost'])).toEqual(['emby', 'ghost', 'memos']);
    });

    it('忽略前导开关：--dry-run / --full / --full=x', () => {
        expect(parseSourceArgs(['--dry-run', 'ghost,emby'])).toEqual(['ghost', 'emby']);
        expect(parseSourceArgs(['--full', 'ghost'])).toEqual(['ghost']);
        expect(parseSourceArgs(['--full=a?', 'ghost'])).toEqual(['ghost']);
        expect(parseSourceArgs(['--dry-run', 'ghost', '--full'])).toEqual(['ghost']);
    });

    it('无位置参数 = 空数组（main 据此走全量）', () => {
        expect(parseSourceArgs([])).toEqual([]);
        expect(parseSourceArgs(['--dry-run', '--full'])).toEqual([]);
        expect(parseSourceArgs(['', ' , ', '--dry-run'])).toEqual([]);
        expect(parseSourceArgs([] as string[], KNOWN)).toEqual([]);
    });

    it('未知源被过滤，已知源保持原顺序', () => {
        expect(parseSourceArgs(['ghost,bogus,emby'], KNOWN)).toEqual(['ghost', 'emby']);
        expect(parseSourceArgs(['unknown', 'ghost'], KNOWN)).toEqual(['ghost']);
        // 全部未知 → 空数组（不能退化成全量）
        expect(parseSourceArgs(['bogus'], KNOWN)).toEqual([]);
        // 只去重、不过滤时未知项仍在
        expect(parseSourceArgs(['ghost,bogus,ghost'])).toEqual(['ghost', 'bogus']);
    });

    it('garden 是已知源，由调用方决定是否当作强制构建标志', () => {
        expect(parseSourceArgs(['garden,ghost'], KNOWN)).toEqual(['garden', 'ghost']);
    });
});

/**
 * parseFlags：`--dry-run` 与 `--full[=1|true|yes|0|false|no]`。
 * 以前所有 `--` 开关都被静默忽略，`--full=xxx` 实际跑增量但日志看不出来；
 * 现在非法值与未知开关直接报错（main 以 64 退出，不跑同步）。
 */
describe('parseFlags 开关解析', () => {
    it('--dry-run 只认裸开关', () => {
        expect(parseFlags(['--dry-run'])).toEqual({ dryRun: true, full: false, unknown: [], errors: [] });
        expect(parseFlags(['ghost'])).toEqual({ dryRun: false, full: false, unknown: [], errors: [] });
    });

    it('--full 支持裸开关与显式真值', () => {
        for (const arg of ['--full', '--full=1', '--full=true', '--full=TRUE', '--full=yes']) {
            const flags = parseFlags([arg]);
            expect(flags.full, arg).toBe(true);
            expect(flags.errors, arg).toEqual([]);
        }
    });

    it('--full 的显式假值不开启全量', () => {
        for (const arg of ['--full=0', '--full=false', '--full=no']) {
            const flags = parseFlags([arg]);
            expect(flags.full, arg).toBe(false);
            expect(flags.errors, arg).toEqual([]);
        }
    });

    it('--full=xxx 这类非法值直接报错', () => {
        const flags = parseFlags(['--full=maybe']);
        expect(flags.full).toBe(false);
        expect(flags.errors[0]).toContain('--full 的值无效');
    });

    it('未知开关报错', () => {
        const flags = parseFlags(['--dry-run', '--resume']);
        expect(flags.dryRun).toBe(true);
        expect(flags.unknown).toEqual(['--resume']);
        expect(flags.errors[0]).toContain('未知开关');
    });

    it('位置参数与开关混用', () => {
        const argv = ['ghost,emby', '--dry-run', '--full=1'];
        expect(parseFlags(argv)).toEqual({ dryRun: true, full: true, unknown: [], errors: [] });
        expect(parseSourceArgs(argv)).toEqual(['ghost', 'emby']);
    });
});
