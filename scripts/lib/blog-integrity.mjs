/**
 * 构建期 fail-closed 隐私校验：文章里的 ```photos / ```card 短代码只能引用公开数据。
 * - photos ids：必须存在于 photos.json 且 visibility=public；缺失/非公开一律报错
 * - card kind/id：必须存在于公开卡片索引（cards-index，8 类只含公开条目）
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCardsIndex } from './cards-index.mjs';
import { findBlockTags } from './block-tags.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function validateBlogIntegrity(snapshot, options = {}) {
    const root = options.rootDir || ROOT;
    const dataDir = path.join(root, 'src', 'data');
    const errors = [];
    const publicPhotoIds = new Set();
    const allPhotoIds = new Set();
    try {
        const photos = JSON.parse(readFileSync(path.join(dataDir, 'photos.json'), 'utf8'));
        for (const photo of photos.photos || []) {
            allPhotoIds.add(photo.id);
            if (photo.visibility === 'public') publicPhotoIds.add(photo.id);
        }
    } catch {
        /* photos.json 缺失时下面遇到照片引用会报错 */
    }

    let cards = options.cards || null;
    const cardsFile = path.join(root, 'cache', 'cards-index.json');
    if (!cards && existsSync(cardsFile)) {
        try {
            cards = JSON.parse(readFileSync(cardsFile, 'utf8')).cards || null;
        } catch {
            cards = null;
        }
    }
    if (!cards) {
        try {
            const readData = (name) => JSON.parse(readFileSync(path.join(dataDir, name), 'utf8'));
            cards = buildCardsIndex({
                posts: snapshot.posts,
                memos: readData('memos.json'),
                neodb: readData('neodb.json'),
                activities: readData('activities.json'),
                reading: readData('reading.json'),
                emby: readData('emby.json'),
                health: readData('health.json'),
                music: readData('music.json')
            }).cards;
        } catch {
            cards = null;
        }
    }

    for (const entry of [...(snapshot.posts || []), ...(snapshot.pages || [])]) {
        const html = String(entry.html || '');
        for (const { attrs } of findBlockTags(html, 'blog-photos')) {
            if (attrs['data-params'] === undefined) continue;
            let params;
            try {
                params = JSON.parse(attrs['data-params']);
            } catch {
                errors.push(`${entry.slug}: photos 短代码参数无法解析`);
                continue;
            }
            for (const id of params?.ids || []) {
                if (!allPhotoIds.has(id)) {
                    errors.push(`${entry.slug}: photos 短代码引用了不存在或非公开的照片 ${id}`);
                } else if (!publicPhotoIds.has(id)) {
                    errors.push(`${entry.slug}: photos 短代码引用了非公开照片 ${id}`);
                }
            }
        }
        for (const { attrs } of findBlockTags(html, 'blog-card')) {
            const kind = attrs.kind;
            const id = attrs.id;
            if (!kind || !id) {
                errors.push(`${entry.slug}: card 短代码缺少 kind/id（kind=${kind ?? '∅'} id=${id ?? '∅'}）`);
                continue;
            }
            if (!cards || !cards[kind] || !cards[kind][id]) {
                errors.push(`${entry.slug}: card 短代码引用了不存在或非公开的 ${kind} 条目 ${id}`);
            }
        }
    }
    return { ok: errors.length === 0, errors, checkedPhotos: publicPhotoIds.size, cardsIndexLoaded: Boolean(cards) };
}
