import { describe, expect, it } from 'vitest';

import { parseSourceArgs } from '../../scripts/sync-data.mjs';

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
