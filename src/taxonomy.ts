export const THEME_LABELS = {
  'ai-tools': 'AI 工具',
  programming: '编程与开源',
  'content-creation': '内容创作',
  'creator-growth': '自媒体增长',
  learning: '学习效率',
  career: '职业赚钱',
  'personal-growth': '心理成长',
  lifestyle: '审美生活',
  'news-opinion': '观点资讯',
  unsorted: '待整理',
} as const;

export type ThemeId = keyof typeof THEME_LABELS;

interface ThemeRule {
  id: Exclude<ThemeId, 'unsorted'>;
  keywords: readonly string[];
  domains?: readonly string[];
  authors?: readonly string[];
}

// Order breaks ties between themes with the same amount of evidence.
export const THEME_RULES: readonly ThemeRule[] = [
  {
    id: 'ai-tools',
    keywords: ['ai', 'llm', 'chatgpt', 'claude', 'gemini', 'deepseek', 'midjourney', 'machine learning', 'prompt engineering',
      '大模型', '机器学习', '人工智能', '生成式', '提示词', '智能体', '文生图'],
    domains: ['openai.com', 'anthropic.com', 'huggingface.co', 'deepseek.com'],
    authors: ['openai', 'anthropicai', 'huggingface', 'deepseek_ai'],
  },
  {
    id: 'programming',
    keywords: ['programming', 'open source', 'github', 'typescript', 'javascript', 'python', 'react', 'rust', 'docker', 'api',
      '编程', '开发者', '开源', '源代码', '前端', '后端', '数据库', '代码库'],
    domains: ['github.com', 'gitlab.com', 'stackoverflow.com', 'npmjs.com', 'developer.mozilla.org'],
    authors: ['github', 'gitlab', 'freecodecamp'],
  },
  {
    id: 'content-creation',
    keywords: ['content creation', 'video editing', 'copywriting', 'screenwriting', 'podcast production', 'storytelling',
      '内容创作', '视频剪辑', '文案', '拍摄脚本', '写作', '播客制作', '分镜'],
  },
  {
    id: 'creator-growth',
    keywords: ['audience growth', 'social media growth', 'creator economy', 'personal branding', 'engagement rate', 'newsletter growth',
      '自媒体', '涨粉', '粉丝增长', '账号运营', '流量', '个人品牌'],
    authors: ['youtubecreators', 'instagramforbusiness'],
  },
  {
    id: 'learning',
    keywords: ['spaced repetition', 'active recall', 'study tips', 'study plan', 'note taking', 'productivity', 'time management',
      '间隔重复', '主动回忆', '学习效率', '学习方法', '知识管理', '时间管理', '读书笔记'],
    domains: ['ankiweb.net', 'coursera.org'],
  },
  {
    id: 'career',
    keywords: ['freelance', 'job interview', 'salary', 'side hustle', 'career development', 'monetize', 'monetization',
      '自由职业', '面试', '副业', '薪资', '简历', '职场', '变现', '赚钱'],
    domains: ['linkedin.com', 'upwork.com'],
  },
  {
    id: 'personal-growth',
    keywords: ['mindfulness', 'emotional regulation', 'meditation', 'mental health', 'personal growth', 'self reflection',
      '正念', '情绪管理', '冥想', '心理健康', '心理成长', '自我认知'],
  },
  {
    id: 'lifestyle',
    keywords: ['interior design', 'photography', 'architecture', 'aesthetics', 'fashion', 'recipes', 'travel',
      '摄影', '审美', '穿搭', '家居', '旅行', '食谱', '插画'],
    domains: ['behance.net', 'dribbble.com', 'unsplash.com'],
  },
  {
    id: 'news-opinion',
    keywords: ['industry news', 'current affairs', 'opinion piece', 'policy update', 'breaking news',
      '行业动态', '新闻', '时事', '观点', '政策解读', '评论'],
    domains: ['reuters.com', 'apnews.com', 'bbc.com', 'nytimes.com', 'ft.com'],
  },
];

export const OPPORTUNITY_LABELS = {
  tool: '工具',
  tutorial: '教程',
  openSource: '开源',
  product: '产品',
  workflow: '工作流',
  automation: '自动化',
  template: '模板',
  monetization: '变现',
  creation: '创作',
} as const;

export type OpportunityKind = keyof typeof OPPORTUNITY_LABELS;

export const OPPORTUNITY_KEYWORDS: Readonly<Record<OpportunityKind, readonly string[]>> = {
  tool: ['tool', 'tools', 'toolkit', 'chrome extension', '工具', '插件', '小程序'],
  tutorial: ['tutorial', 'tutorials', 'step by step', 'walkthrough', 'how to build', '教程', '操作指南', '实操', '手把手'],
  openSource: ['open source project', 'open source repository', 'open source tool', 'github repo', 'github repository',
    '开源项目', '开源仓库', '开源工具', '代码仓库'],
  product: ['new product', 'product idea', 'product launch', 'mvp', 'launching an app', '新产品', '产品创意', '新品上线', '产品原型'],
  workflow: ['workflow', 'workflows', 'process guide', '工作流', '工作流程', '操作流程'],
  automation: ['automation', 'automate', 'automated', '自动化', '自动运行'],
  template: ['template', 'templates', 'starter kit', '模板', '样板', '脚手架'],
  monetization: ['monetize', 'monetization', 'passive income', '变现', '收入来源', '收费模式'],
  creation: ['content brief', 'creative prompt', 'shooting script', 'writing exercise', '创作指南', '拍摄脚本', '选题清单', '写作练习'],
};
