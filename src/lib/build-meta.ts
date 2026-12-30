import { execFileSync } from 'node:child_process';
import { cnDateKey } from './utils/help';

export interface BuildMeta {
    /** 北京时间日期 YYYY-MM-DD */
    date: string;
    /** git 短哈希；无 git 环境且取不到 GITHUB_SHA 时为空串 */
    shortSha: string;
    /** 侧栏展示文案：有哈希时为「构建于 YYYY-MM-DD · #<shortSha>」，否则仅「构建于 YYYY-MM-DD」 */
    label: string;
}

/** 纯格式化函数：与 git/系统时间解耦，便于单测覆盖有/无短哈希两种回退形态。 */
export function formatBuildMeta(nowMs: number, shortSha: string | null | undefined): BuildMeta {
    const date = cnDateKey(nowMs);
    const sha = (shortSha ?? '').trim();
    return {
        date,
        shortSha: sha,
        label: sha ? `构建于 ${date} · #${sha}` : `构建于 ${date}`
    };
}

let cachedBuildMeta: BuildMeta | null = null;

/**
 * 构建期读取一次构建时间与短哈希（模块级缓存，避免每个静态页面重复 fork git）。
 * 无 git 二进制、非 git 工作区或命令超时均安全回退，不阻断构建。
 */
export function getBuildMeta(): BuildMeta {
    if (cachedBuildMeta) return cachedBuildMeta;

    let shortSha = (process.env.GITHUB_SHA ?? '').trim().slice(0, 7);
    try {
        const out = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 3000
        }).trim();
        if (out) shortSha = out;
    } catch {
        // 忽略 git 执行异常，沿用 GITHUB_SHA 或纯日期回退
    }

    cachedBuildMeta = formatBuildMeta(Date.now(), shortSha);
    return cachedBuildMeta;
}
