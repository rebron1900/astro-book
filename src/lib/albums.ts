import { postsAll } from '../api/stores/ghost-store';
import type { Post, Tag } from '@ts-ghost/content-api';

// 模块级缓存：extractAlbumsFromPosts 遍历 854 篇做正则提取，构建期多次调用时避免重复计算
let albumsCache: Album[] | null = null;

export interface AlbumImage {
    url: string;
    alt?: string;
    caption?: string;
}

export interface Album {
    name: string;
    slug: string;
    images: AlbumImage[];
    coverImages: AlbumImage[];
    postCount: number;
    posts: Post[];
    tag: Tag;
    createdAt: Date;
    updatedAt: Date;
}

export function extractAlbumsFromPosts() {
    if (albumsCache) return albumsCache;

    const albums: Map<string, Album> = new Map();

    // 遍历所有文章，查找带有相册标签的文章
    postsAll.forEach((post) => {
        if (!post.tags) return;

        // 查找相册标签（格式：#相册-相册名称）
        const albumTags = post.tags.filter((tag) => tag.name.startsWith('相册-') || tag.name.startsWith('#相册-'));

        albumTags.forEach((tag) => {
            // 提取相册名称
            const albumName = tag.name.replace(/^#?相册-/, '');
            const albumSlug = albumName.toLowerCase().replace(/\s+/g, '-');

            if (!albums.has(albumSlug)) {
                albums.set(albumSlug, {
                    name: albumName,
                    slug: albumSlug,
                    images: [],
                    coverImages: [],
                    postCount: 0,
                    posts: [],
                    tag: tag,
                    createdAt: new Date(post.created_at),
                    updatedAt: new Date(post.updated_at ?? post.created_at)
                });
            }

            const album = albums.get(albumSlug)!;

            // 提取文章中的图片
            const images = extractImagesFromPost(post);
            album.images.push(...images);

            // 更新相册信息
            album.postCount++;
            album.posts.push(post);
            album.updatedAt = new Date(post.updated_at ?? post.created_at);

            // 如果创建时间更早，更新创建时间
            const postCreated = new Date(post.created_at);
            if (postCreated < album.createdAt) {
                album.createdAt = postCreated;
            }
        });
    });

    // 为每个相册选择封面图片（最多3张）
    albums.forEach((album) => {
        album.coverImages = album.images.slice(0, 3);
    });

    // 按创建时间排序
    albumsCache = Array.from(albums.values()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return albumsCache;
}

function extractImagesFromPost(post: Post): AlbumImage[] {
    const images: AlbumImage[] = [];

    // 从文章内容中提取图片
    if (post.html) {
        // 匹配 <img> 标签
        const imgRegex = /<img[^>]*src="([^"]*)"[^>]*(?:alt="([^"]*)"[^>]*)?(?:caption="([^"]*)"[^>]*)?[^>]*>/gi;
        let match;

        while ((match = imgRegex.exec(post.html)) !== null) {
            images.push({
                url: match[1],
                alt: match[2] || undefined,
                caption: match[3] || undefined
            });
        }

        // 匹配 Markdown 图片语法 ![alt](url "caption")
        const mdRegex = /!\[([^\]]*)\]\(([^"\)]*)(?:\s+"([^"]*)")?\)/gi;
        while ((match = mdRegex.exec(post.html)) !== null) {
            images.push({
                url: match[2],
                alt: match[1] || undefined,
                caption: match[3] || undefined
            });
        }
    }

    // 从 feature_image 提取
    if (post.feature_image) {
        images.unshift({
            url: post.feature_image,
            alt: post.feature_image_alt || undefined,
            caption: post.feature_image_caption || undefined
        });
    }

    return images;
}

export function getSolarTermGroups(album: Album) {
    // 1. 24 节气的固定顺序
    const SOLAR_TERMS = [
        '立春',
        '雨水',
        '惊蛰',
        '春分',
        '清明',
        '谷雨',
        '立夏',
        '小满',
        '芒种',
        '夏至',
        '小暑',
        '大暑',
        '立秋',
        '处暑',
        '白露',
        '秋分',
        '寒露',
        '霜降',
        '立冬',
        '小雪',
        '大雪',
        '冬至',
        '小寒',
        '大寒'
    ];

    // 2. 先按年份分组，再在每个年份内按节气分组
    const yearlyGroups: Record<string, Record<string, { term: string; images: AlbumImage[]; posts: Post[] }>> = {};
    const processedUrls = new Set<string>(); // 用于去重图片URL

    // 3. 遍历相册中的所有文章，按年份和节气分组
    album.posts.forEach((post) => {
        const year = new Date(post.created_at).getFullYear();

        // 找到文章标题中包含的所有节气
        const matchedTerms = SOLAR_TERMS.filter((term) => post.title && post.title.includes(term));

        // 如果匹配到多个节气，选择第一个匹配的
        const matchedTerm = matchedTerms.length > 0 ? matchedTerms[0] : null;

        if (matchedTerm) {
            // 初始化年份分组
            if (!yearlyGroups[year]) {
                yearlyGroups[year] = {};
            }

            // 找到这篇文章中的所有图片
            const postImages = extractImagesFromPost(post);

            // 过滤掉重复的图片URL
            const uniqueImages = postImages.filter((image: AlbumImage) => {
                if (processedUrls.has(image.url)) {
                    return false;
                }
                processedUrls.add(image.url);
                return true;
            });

            // 如果有新的不重复图片，才添加到分组
            if (uniqueImages.length > 0) {
                if (!yearlyGroups[year][matchedTerm]) {
                    yearlyGroups[year][matchedTerm] = {
                        term: matchedTerm,
                        images: [],
                        posts: []
                    };
                }

                yearlyGroups[year][matchedTerm].images.push(uniqueImages[0]);
                yearlyGroups[year][matchedTerm].posts.push(post);
            }
        }
    });

    // 4. 为每个年份生成完整的24节气数据，包括缺失的节气
    const yearlySolarTermGroups: Array<{ year: number; terms: Array<{ term: string; images: AlbumImage[]; posts: Post[]; count: number; hasContent: boolean }> }> = [];

    // 按年份降序排序
    const sortedYears = Object.keys(yearlyGroups).sort((a, b) => Number(b) - Number(a));

    sortedYears.forEach((year) => {
        const yearData = {
            year: Number(year),
            terms: SOLAR_TERMS.map((term) => ({
                term,
                images: yearlyGroups[year][term]?.images || [],
                posts: yearlyGroups[year][term]?.posts || [],
                count: yearlyGroups[year][term]?.images.length || 0,
                hasContent: yearlyGroups[year][term]?.images.length > 0 || false
            }))
        };
        yearlySolarTermGroups.push(yearData);
    });

    return yearlySolarTermGroups;
}
