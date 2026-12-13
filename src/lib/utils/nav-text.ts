/**
 * Ghost 后台 navigation 的文案工具：去掉末尾 emoji，并按路径取菜单名。
 * 页面标题、面包屑和移动端底栏共用，保证和后台配置一致。
 */
import { normalizePath } from './active-url';

/** 末尾 emoji 序列：支持 ZWJ 组合与肤色修饰符（与左栏菜单同一套规则）。 */
const EMOJI_SEQ = /(\p{RI}\p{RI}|\p{Emoji}[\uFE0F\uFE0E]?(\p{Emoji_Modifier}|\u200D\p{Emoji}[\uFE0F\uFE0E]?)*)$/u;

export const stripNavEmoji = (label: string): string => label.replace(EMOJI_SEQ, '').trim();

/** 按路径从 Ghost navigation 取菜单名（去 emoji），找不到则回退。 */
export function navLabelFor(
    navigation: Array<{ url?: string; label?: string }> | undefined,
    path: string,
    fallback: string
): string {
    const target = normalizePath(path);
    const item = (navigation ?? []).find(
        (entry) => typeof entry?.url === 'string' && normalizePath(entry.url) === target
    );
    return (item && typeof item.label === 'string' ? stripNavEmoji(item.label) : '') || fallback;
}
