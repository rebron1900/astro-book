/**
 * 站点级配置（从 Ghost settings 快照拆出，成为站点唯一权威来源）。
 *
 * 全站组件不再直接从 ghost.json 读 settings：换博客数据源（BLOG_SOURCE=obsidian）时，
 * 站点标题、导航、统计脚本等配置保持不变。
 */
export interface SiteNavigationItem {
    url: string;
    label: string;
}

export interface SiteSettings {
    title: string;
    description: string;
    logo?: string | null;
    icon?: string | null;
    accent_color?: string | null;
    cover_image?: string | null;
    locale?: string | null;
    lang?: string | null;
    timezone?: string | null;
    navigation: SiteNavigationItem[];
    secondary_navigation: SiteNavigationItem[];
    codeinjection_head?: string | null;
    codeinjection_foot?: string | null;
}

/** 站点设置（对外组件统一读这里，而不是 Ghost store）。 */
export const settings: SiteSettings = {
    "title": "只是玩玩",
    "description": "今天该把哪颗灯泡扭进脑袋...?",
    "logo": "https://cdn.1900.live/202205/logodeng-pao-fang-an-3.png",
    "icon": "https://cdn.1900.live/20190640/ico.png",
    "accent_color": "#0b68f4",
    "cover_image": "https://cdn.1900.live/assets/2024/01/72022年10月31日.jpg",
    "locale": "zh",
    "lang": "zh",
    "timezone": "Asia/Hong_Kong",
    "navigation": [
        {
            "url": "/",
            "label": "首页 🏠"
        },
        {
            "url": "/links/",
            "label": "左邻右舍 🧑‍🤝‍🧑"
        },
        {
            "url": "/timeline/memo/",
            "label": "Now 🚩"
        },
        {
            "url": "/douban/",
            "label": "书影音游 📖"
        },
        {
            "url": "/about/",
            "label": "关于 😎"
        },
        {
            "url": "/activity/",
            "label": "运动&足迹 🧗‍♂️"
        },
        {
            "url": "/photos/",
            "label": "光影 📷"
        },
        {
            "url": "/garden/",
            "label": "好奇心花园🪴"
        },
        {
            "url": "/archives/",
            "label": "归档 📦"
        },
        {
            "url": "/tags/",
            "label": "Tags 📌"
        }
    ],
    "secondary_navigation": [],
    "codeinjection_head": "\n<script>\n  var commentinfo = { type: \"artalk\", name: \"1900'Blog\" ,server: \"https://artalk.1900.live\", el:\".at-comments\"}\n</script>\n",
    "codeinjection_foot": "<script defer data-domain=\"1900.live\" src=\"https://chart.1900.live/js/script.js\"></script>\n<script>\n    var gh_search_key = '78e1deb26260dcc3a2fbf7cf82';\n    var gh_search_migration = 'v2';\n    var umiData={id:\"a749d302-00ed-416c-bead-e5b5be397cf7\",\n                 url:\"https://chart.1900.live\",\n                 token:\"0pPboqBxZIQSKKZXTgIdXNwnfGduGyHa+sH8U76sbqh8/DB0hSq62y9e33Mw3QERZv34dFiXAQeRB3IOzcQV0eV/y7wg5mq3XPCnhkFgQV6sUdbaCY63++g8eIJhy2OFH/uAoJZaNzoLX4xhCNekWpq48/Y/BAJjmMEAJRdFU/Gcp1A2/Ohz1V0G2gzEgOxZ5wtXhWPNZ7vKfyVSBkeLc1kzgzBWmPmF4kP6JwWJggAoy61wV7ks6EcemfhuhU/MTxC38bP0u+1OC/ufsof818jvtXo8OdpzWFJufchRAw/k/08ImVJDvd4gibLE9nUIYeHM5ddUXbandV3UHN7l54aDmFc8/EF94g==\"}\n    var  memos_url = \"https://memos.1900.live\";\n</script>\n"
};

export const siteSettings = settings;

export const siteConfig = {
    title: settings.title,
    description: settings.description,
    listenbrainz: { username: 'rebron1900' },
    blogURL: 'https://1900.live',
    apiUrl: 'https://hapi.190102.xyz:4433/blog',
    memos: {
        url: 'https://m2m.996288.xyz/api/v1/memo',
        siteURL: 'https://m2m.996288.xyz',
        limit: 10,
        offset: 10
    },
    customPage: ['archives', 'memos', 'links', 'douban', 'map', 'strava', 'tags'],
    taxonomy: [
        {
            name: '节气',
            slug: 'jie-qi',
            desc: '24节气是中国劳动人民的智慧和浪漫...',
            tags: ['jie-qi']
        },
        {
            name: '工具箱',
            slug: 'tools',
            desc: '收集的小玩意儿和工具有关的经验分享...',
            tags: ['gong-ju-xiang', 'xiao-he-shuang-pin', 'chromium', 'docker', 'jamstack', 'memos', 'nginx', 'rime', 'spa']
        }
    ]
};
