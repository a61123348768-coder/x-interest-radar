import { describe, expect, it } from 'vitest';
import { scoreOpportunity } from '../src/scoring';

const tutorial = {
  kind: 'tutorial',
  label: '教程',
  evidence: [{ source: 'text', value: '教程', bookmarkId: '1' }],
} as const;

describe('scoreOpportunity', () => {
  it('averages five dimensions equally and cites the evidence behind each one', () => {
    const result = scoreOpportunity({
      matches: [tutorial],
      interest: {
        label: '编程与开源',
        bookmarkCount: 2,
        totalBookmarks: 10,
        evidence: [{ source: 'text', value: 'python', bookmarkId: '1' }],
      },
    });
    expect(result.total).toBe(69);
    expect(result.dimensions).toMatchObject({
      interestMatch: { value: 60, evidence: [{ value: 'python' }], edited: false },
      startupCost: { value: 80, evidence: [{ value: '教程' }], edited: false },
      technicalDifficulty: { value: 75, evidence: [{ value: '教程' }], edited: false },
      estimatedTime: { value: 70, evidence: [{ value: '教程' }], edited: false },
      showcasePotential: { value: 60, evidence: [{ value: '教程' }], edited: false },
    });
    expect(result.dimensions.interestMatch.reason).toContain('2');
    for (const { reason } of Object.values(result.dimensions)) expect(reason).toMatch(/\p{Script=Han}/u);
  });

  it('scores easier starting points higher for cost, difficulty, and time', () => {
    const easy = scoreOpportunity({ matches: [tutorial] });
    const demanding = scoreOpportunity({
      matches: [{ kind: 'product', label: '产品', evidence: [{ source: 'text', value: '新产品' }] }],
    });
    for (const dimension of ['startupCost', 'technicalDifficulty', 'estimatedTime'] as const) {
      expect(easy.dimensions[dimension].value).toBeGreaterThan(demanding.dimensions[dimension].value);
    }
  });

  it('recalculates with clamped edits, including zero, and preserves the estimated scores', () => {
    const result = scoreOpportunity({
      matches: [tutorial],
      overrides: { startupCost: -5, technicalDifficulty: 500, estimatedTime: 0, showcasePotential: NaN },
    });
    expect(result.total).toBe(40);
    expect(result.dimensions).toMatchObject({
      interestMatch: { value: 40, edited: false },
      startupCost: { value: 0, estimatedValue: 80, edited: true },
      technicalDifficulty: { value: 100, estimatedValue: 75, edited: true },
      estimatedTime: { value: 0, estimatedValue: 70, edited: true },
      showcasePotential: { value: 60, edited: false },
    });
    expect(result.dimensions.startupCost.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'text', value: '教程' }),
      expect.objectContaining({ source: 'manual' }),
    ]));
  });

  it('uses explained baseline values when optional signals are missing', () => {
    const result = scoreOpportunity({});
    expect(result.total).toBe(48);
    for (const { value, reason, evidence } of Object.values(result.dimensions)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
      expect(reason).toMatch(/\p{Script=Han}/u);
      expect(evidence).toEqual([expect.objectContaining({ source: 'none' })]);
    }
  });

  it('explains missing evidence for otherwise supplied signals and theme counts', () => {
    const result = scoreOpportunity({
      matches: [{ kind: 'tutorial', label: '教程', evidence: [] }],
      interest: { label: '编程与开源', bookmarkCount: 1, totalBookmarks: 5, evidence: [] },
    });
    expect(result.dimensions.interestMatch).toMatchObject({ value: 40, evidence: [{ source: 'none' }] });
    expect(result.dimensions.startupCost).toMatchObject({ value: 50, evidence: [{ source: 'none' }] });
  });

  it('does not reward duplicate instances of the same opportunity signal', () => {
    const product = { kind: 'product', label: '产品', evidence: [{ source: 'text', value: '新产品' }] } as const;
    const result = scoreOpportunity({ matches: [tutorial, tutorial, product] });
    expect(result.dimensions.startupCost).toMatchObject({
      value: 63,
      evidence: [{ value: '教程' }, { value: '新产品' }],
    });
  });
});
