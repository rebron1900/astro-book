module.exports = {
    extends: ['stylelint-config-standard-scss'],
    ignoreFiles: [
        'src/styles/animate-icons.css', // 由 scripts/build-anim-icons.mjs 生成
        'src/styles/normalize.css', // 第三方 reset
        'src/styles/plugins/**', // 第三方 CSS 与历史禁动区 _map.scss、@import 白名单 _vendor-tippy.scss
        'src/styles/seasonal/_christmas.scss', // 约定保留的已下线季节主题代码
        'dist/**',
        'node_modules/**'
    ],
    rules: {
        // --- 纯排版/空行/注释风格：交由 Prettier 与人工评审，不在样式门禁里卡格式 ---
        'rule-empty-line-before': null,
        'comment-empty-line-before': null,
        'custom-property-empty-line-before': null,
        'declaration-empty-line-before': null,
        'at-rule-empty-line-before': null,
        'scss/dollar-variable-empty-line-before': null,
        'scss/double-slash-comment-empty-line-before': null,
        'scss/double-slash-comment-whitespace-inside': null,
        'scss/comment-no-empty': null,

        // --- 颜色与数值记法：现有值禁止顺手改写，保持与基线一致 ---
        'alpha-value-notation': null,
        'color-function-notation': null,
        'color-hex-length': null,
        'value-keyword-case': null,
        'length-zero-no-unit': null,
        'shorthand-property-no-redundant-values': null,
        'number-max-precision': null,
        'function-url-quotes': null,

        // --- 命名与选择器写法：历史类名与伪元素写法保持兼容 ---
        'selector-class-pattern': null,
        'keyframes-name-pattern': null,
        'selector-pseudo-element-colon-notation': null,
        'selector-not-notation': null,
        'media-feature-range-notation': null,
        'declaration-block-single-line-max-declarations': null,

        // --- 层叠顺序敏感：本项目以零错位为先，禁止机械调整规则顺序或合并跨段选择器 ---
        'no-descending-specificity': null,
        'no-duplicate-selectors': null,
        'declaration-block-no-redundant-longhand-properties': null,

        // --- iOS/Safari 必需的 -webkit- 前缀保留 ---
        'property-no-vendor-prefix': null,

        // --- 保留并强化的结构性规则 ---
        'block-no-empty': true,
        'property-no-unknown': [true, { ignoreProperties: ['corner-shape'] }],
        'declaration-block-no-duplicate-properties': [true, { ignore: ['consecutive-duplicates-with-different-values'] }]
    }
};
