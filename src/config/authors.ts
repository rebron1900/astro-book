/**
 * 站点作者配置（从 Ghost authors 快照拆出）。
 * 组件不再依赖 Ghost store 的 authors，缺少 Ghost 数据时也能正常构建。
 */
export interface AuthorProfile {
    id: string;
    slug?: string;
    name: string;
    profile_image?: string;
    cover_image?: string;
    bio?: string;
}

export const authorList: AuthorProfile[] = [
    {
        "id": "68917e59a3d3270001c41b89",
        "slug": "me",
        "name": "1900",
        "profile_image": "https://cdn.1900.live/assets/2022/09/05snipaste_2021-11-27_15-48-52.webp",
        "cover_image": "https://cdn.1900.live/assets/2024/04/4def_desktop_wallpaper.jpg",
        "bio": "我是 1900，孤独的互联网冲浪大师。\n\n91 年生人。出生于湖南，但是大部分人生都在四川、广西渡过。在广西时学过几年开发，略懂一些编程技能。2015 年 6 月骑过一次 318，2016 年骑行环青海湖，2018 年 10 月环海南岛。\n\n喜欢互联网冲浪🏄‍♂️，旅行✈️，户外运动🧗‍♂️，折腾博客 🚧，摄影📷，看电影🎥，编程🧑‍💻，听音乐🎶。\n\n"
    }
];

export const primaryAuthor = authorList[0];

export const authors = { authors: authorList };
