import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** 0.1.x 回归守卫：构建期把轻量卡片索引写到 public/，供 OB 插件远程读取；生成物不入库。 */
const script = readFileSync(fileURLToPath(new URL('../../scripts/build-cards-index.mjs', import.meta.url)), 'utf8');
const gitignore = readFileSync(fileURLToPath(new URL('../../.gitignore', import.meta.url)), 'utf8');
const gate = readFileSync(fileURLToPath(new URL('../../scripts/check-public-data.mjs', import.meta.url)), 'utf8');

describe('cards-picker-index 公开产物（供 OB 插件远程读取）', () => {
    it('构建脚本同步写出 public/cards-picker-index.json（与 cache 内容同源）', () => {
        expect(script).toContain("path.join(ROOT, 'public')");
        expect(script).toContain("path.join(publicDir, 'cards-picker-index.json')");
        expect(script).toContain('writeFileSync(publicPickerFile, pickerJson');
    });

    it('.gitignore 忽略生成物，避免 2MB 索引进仓库', () => {
        expect(gitignore).toMatch(/^public\/cards-picker-index\.json$/m);
    });

    it('隐私闸门会扫描 dist 下所有 .json（含 cards-picker-index.json）', () => {
        expect(gate).toContain("'.json'");
        expect(gate).toContain('function listTextFiles');
    });
});