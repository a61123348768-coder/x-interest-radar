import { OPPORTUNITY_LABELS, type OpportunityKind } from './taxonomy';

export interface Evidence {
  bookmarkId?: string;
  source: 'text' | 'hashtag' | 'quotedTweet' | 'card' | 'domain' | 'url' | 'author' | 'manual' | 'none';
  value: string;
}

export const EVIDENCE_SOURCE_LABELS: Record<Evidence['source'], string> = {
  text: '正文', hashtag: '标签', quotedTweet: '引用', card: '链接卡片', domain: '域名',
  url: '链接', author: '作者', manual: '人工调整', none: '缺少信号',
};

export interface OpportunityMatch {
  kind: OpportunityKind;
  label: string;
  evidence: readonly Evidence[];
}

export const SCORE_DIMENSION_LABELS = {
  interestMatch: '兴趣匹配',
  startupCost: '启动成本',
  technicalDifficulty: '技术难度',
  estimatedTime: '预计耗时',
  showcasePotential: '成果可展示性',
} as const;

export type ScoreDimension = keyof typeof SCORE_DIMENSION_LABELS;
export type ScoreOverrides = Partial<Record<ScoreDimension, number>>;

export interface OpportunitySignals {
  bookmarkId?: string;
  matches?: readonly OpportunityMatch[];
  interest?: {
    label: string;
    bookmarkCount: number;
    totalBookmarks: number;
    evidence: readonly Evidence[];
  };
  overrides?: ScoreOverrides;
}

export interface DimensionScore {
  value: number;
  estimatedValue: number;
  reason: string;
  evidence: Evidence[];
  edited: boolean;
}

export interface OpportunityScore {
  total: number;
  dimensions: Record<ScoreDimension, DimensionScore>;
}

type SignalDimension = Exclude<ScoreDimension, 'interestMatch'>;

// Higher values indicate lower cost, difficulty, and time for the first three columns.
const signalScores: Record<OpportunityKind, Record<SignalDimension, number>> = {
  tool:         { startupCost: 75, technicalDifficulty: 75, estimatedTime: 80, showcasePotential: 65 },
  tutorial:     { startupCost: 80, technicalDifficulty: 75, estimatedTime: 70, showcasePotential: 60 },
  openSource:   { startupCost: 70, technicalDifficulty: 55, estimatedTime: 55, showcasePotential: 85 },
  product:      { startupCost: 45, technicalDifficulty: 40, estimatedTime: 35, showcasePotential: 90 },
  workflow:     { startupCost: 65, technicalDifficulty: 65, estimatedTime: 65, showcasePotential: 75 },
  automation:   { startupCost: 55, technicalDifficulty: 45, estimatedTime: 50, showcasePotential: 80 },
  template:     { startupCost: 90, technicalDifficulty: 85, estimatedTime: 90, showcasePotential: 65 },
  monetization: { startupCost: 45, technicalDifficulty: 55, estimatedTime: 35, showcasePotential: 75 },
  creation:     { startupCost: 60, technicalDifficulty: 65, estimatedTime: 55, showcasePotential: 85 },
};

const dimensionCriteria: Record<SignalDimension, string> = {
  startupCost: '分数越高，所需的启动资源越少。',
  technicalDifficulty: '分数越高，技术门槛越低。',
  estimatedTime: '分数越高，预计越快做出第一个成果。',
  showcasePotential: '分数越高，成果越容易展示。',
};

function scoreEvidence(signals: OpportunitySignals, source: 'manual' | 'none', value: string): Evidence {
  return { bookmarkId: signals.bookmarkId, source, value };
}

function estimateInterest(signals: OpportunitySignals) {
  const interest = signals.interest;
  if (!interest?.evidence.length || !Number.isFinite(interest.totalBookmarks) || interest.totalBookmarks <= 0
    || !Number.isFinite(interest.bookmarkCount) || interest.bookmarkCount <= 0) {
    return {
      value: 40,
      reason: '当前收藏没有可用于比较的已知主题，兴趣匹配采用基准分。',
      evidence: [scoreEvidence(signals, 'none', '缺少已知主题')],
    };
  }

  const share = Math.min(1, interest.bookmarkCount / interest.totalBookmarks);
  return {
    value: 50 + Math.round(50 * share),
    reason: `主题「${interest.label}」是 ${interest.bookmarkCount} / ${interest.totalBookmarks} 条收藏的主分类。占比越高，兴趣匹配分越高。`,
    evidence: [...interest.evidence],
  };
}

export function scoreOpportunity(signals: OpportunitySignals): OpportunityScore {
  const matches = signals.matches?.filter(({ evidence }) => evidence.length > 0) ?? [];
  const kinds = [...new Set(matches.map(({ kind }) => kind))];
  const evidence = [...new Map(matches.flatMap((match) => match.evidence)
    .map((item) => [JSON.stringify([item.bookmarkId, item.source, item.value]), item])).values()];

  function estimateFromSignals(dimension: SignalDimension) {
    if (!kinds.length) {
      return {
        value: 50,
        reason: `缺少可执行信号，采用基准分。${dimensionCriteria[dimension]}`,
        evidence: [scoreEvidence(signals, 'none', '缺少可执行信号')],
      };
    }

    const values = kinds.map((kind) => signalScores[kind][dimension]);
    const labels = kinds.map((kind, index) => `${OPPORTUNITY_LABELS[kind]}（${values[index]}）`);
    return {
      value: Math.round(values.reduce((sum, value) => sum + value, 0) / values.length),
      reason: `按识别出的信号取平均分：${labels.join('、')}。${dimensionCriteria[dimension]}`,
      evidence,
    };
  }

  const dimensions = {
    interestMatch: applyOverride('interestMatch', estimateInterest(signals)),
    startupCost: applyOverride('startupCost', estimateFromSignals('startupCost')),
    technicalDifficulty: applyOverride('technicalDifficulty', estimateFromSignals('technicalDifficulty')),
    estimatedTime: applyOverride('estimatedTime', estimateFromSignals('estimatedTime')),
    showcasePotential: applyOverride('showcasePotential', estimateFromSignals('showcasePotential')),
  };
  const values = Object.values(dimensions);
  return { total: values.reduce((sum, dimension) => sum + dimension.value, 0) / values.length, dimensions };

  function applyOverride(dimension: ScoreDimension, estimate: {
    value: number;
    reason: string;
    evidence: Evidence[];
  }): DimensionScore {
    const override = signals.overrides?.[dimension];
    if (typeof override !== 'number' || !Number.isFinite(override)) {
      return { ...estimate, estimatedValue: estimate.value, edited: false };
    }
    const value = Math.max(0, Math.min(100, override));
    return {
      value,
      estimatedValue: estimate.value,
      reason: `手动调整为 ${value} 分。原估分 ${estimate.value} 分。${estimate.reason}`,
      evidence: [...estimate.evidence, scoreEvidence(signals, 'manual', `手动调整为 ${value} 分`)],
      edited: true,
    };
  }
}
