#!/usr/bin/env node
/**
 * 回填 src/data/neodb.json 里影视条目的题材（item.genre）。
 *
 * 用法:
 *   node scripts/fill-neodb-genres.mjs            # 补齐所有缺 genre 的影视条目
 *   node scripts/fill-neodb-genres.mjs --limit 20 # 只补前 20 条（试跑）
 *   node scripts/fill-neodb-genres.mjs --dry-run  # 只报告，不写盘
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enrichGenres, needsGenreEnrichment } from './lib/sources/neodb.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'src', 'data', 'neodb.json');
const apiBase = (process.env.NEODB_API_URL || 'https://neodb.social/api').replace(/\/$/, '');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitIndex = args.indexOf('--limit');
const limit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : 0;

const fetchJson = async (url, options = {}, timeout = 20000) => {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
    return response.json();
};

const payload = JSON.parse(readFileSync(FILE, 'utf8'));
const marks = Array.isArray(payload.data) ? payload.data : [];

const targets = marks.filter(needsGenreEnrichment);
const scoped = limit > 0 ? targets.slice(0, limit) : targets;

console.log(`缺题材的影视条目 ${targets.length} 条，本次处理 ${scoped.length} 条${dryRun ? '（dry-run）' : ''}`);

const filled = await enrichGenres(scoped, { apiBase, fetchJson, log: console.log });

if (!dryRun && filled > 0) {
    writeFileSync(FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`已写回 ${path.relative(ROOT, FILE)}（本次补上 ${filled} 条）`);
} else {
    console.log(`本次补上 ${filled} 条，未写盘`);
}
