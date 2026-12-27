/**
 * 本地精简 Ghost Content API 类型（替代已卸载的外部 Ghost Content API 包纯类型导入）。
 *
 * 字段与 `strictNullChecks` 下的可空性对齐原包推断结果，覆盖站内 `Post` / `Page` /
 * `Tag` / `Settings` 全部实际使用面；纯类型定义，运行时 0 字节产物。
 */
export type GhostVisibility = 'public' | 'members' | 'none' | 'internal' | 'paid' | 'tiers';

export type GhostAuthorProfile = {
    id: string;
    slug: string;
    name: string;
    meta_title: string | null;
    meta_description: string | null;
    profile_image: string | null;
    cover_image: string | null;
    bio: string | null;
    website: string | null;
    location: string | null;
    facebook: string | null;
    twitter: string | null;
    url?: string | null;
    count?: { posts: number };
}

export type Tag = {
    url: string;
    id: string;
    slug: string;
    name: string;
    codeinjection_head: string | null;
    codeinjection_foot: string | null;
    og_image: string | null;
    og_title: string | null;
    og_description: string | null;
    twitter_image: string | null;
    twitter_title: string | null;
    twitter_description: string | null;
    meta_title: string | null;
    meta_description: string | null;
    description: string | null;
    feature_image: string | null;
    visibility: GhostVisibility;
    canonical_url: string | null;
    accent_color: string | null;
    count?: { posts: number };
}

export type Post = {
    url: string;
    id: string;
    slug: string;
    title: string;
    excerpt: string;
    custom_excerpt: string | null;
    html: string;
    codeinjection_head: string | null;
    codeinjection_foot: string | null;
    og_image: string | null;
    og_title: string | null;
    og_description: string | null;
    twitter_image: string | null;
    twitter_title: string | null;
    twitter_description: string | null;
    meta_title: string | null;
    meta_description: string | null;
    feature_image: string | null;
    feature_image_alt: string | null;
    feature_image_caption: string | null;
    visibility: GhostVisibility;
    canonical_url: string | null;
    created_at: string;
    published_at?: string | null;
    updated_at?: string | null;
    comment_id: string | null;
    featured: boolean;
    custom_template: string | null;
    reading_time: number;
    access: boolean;
    comments: boolean;
    plaintext?: string | null;
    email_subject?: string | null;
    authors?: GhostAuthorProfile[];
    tags?: Tag[];
    primary_author?: GhostAuthorProfile | null;
    primary_tag?: Tag | null;
}

export type Page = Omit<Post, 'published_at' | 'updated_at'> & {
    published_at: string;
    updated_at: string;
}

export type Settings = {
    url: string;
    title: string;
    description: string;
    logo: string | null;
    icon: string | null;
    cover_image: string | null;
    accent_color: string | null;
    lang: string;
    timezone: string;
    codeinjection_head: string | null;
    codeinjection_foot: string | null;
    og_image: string | null;
    og_title: string | null;
    og_description: string | null;
    twitter_image: string | null;
    twitter_title: string | null;
    twitter_description: string | null;
    meta_title: string | null;
    meta_description: string | null;
    facebook: string | null;
    twitter: string | null;
    members_support_address: string;
    navigation: Array<{ url: string; label: string }>;
    secondary_navigation: Array<{ url: string; label: string }>;
}
