import { describe, expect, test } from 'bun:test';
import { bandForScore, computePriority, scalePoints } from '../src/shared/priority';

describe('priority engine', () => {
  test('bands map to score thresholds with inclusive lower bounds', () => {
    expect(bandForScore(100)).toBe('S1');
    expect(bandForScore(80)).toBe('S1');
    expect(bandForScore(79)).toBe('S2');
    expect(bandForScore(60)).toBe('S2');
    expect(bandForScore(59)).toBe('S3');
    expect(bandForScore(40)).toBe('S3');
    expect(bandForScore(39)).toBe('S4');
    expect(bandForScore(0)).toBe('S4');
  });

  test('scale grows logarithmically and is capped at 20', () => {
    expect(scalePoints(null)).toBe(0);
    expect(scalePoints(0)).toBe(0);
    expect(scalePoints(1)).toBe(6);
    expect(scalePoints(10)).toBe(20);
    expect(scalePoints(100_000)).toBe(20);
    expect(scalePoints(3)).toBeLessThan(scalePoints(10));
  });

  test('a critical life-threat with many vulnerable people reaches S1', () => {
    const result = computePriority({
      severity: 'critical',
      peopleAffected: 25,
      vulnerableGroups: 3,
      lifeThreat: true,
      verificationStatus: 'corroborated',
    });

    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.band).toBe('S1');
    expect(result.factors.map((factor) => factor.label)).toContain('Immediate danger to life');
    expect(result.factors.some((factor) => factor.points < 0)).toBe(false);
  });

  test('conflicting evidence lowers the score but never below zero', () => {
    const verified = computePriority({
      severity: 'low',
      peopleAffected: null,
      vulnerableGroups: 0,
      lifeThreat: false,
      verificationStatus: 'corroborated',
    });
    const conflicting = computePriority({
      severity: 'low',
      peopleAffected: null,
      vulnerableGroups: 0,
      lifeThreat: false,
      verificationStatus: 'conflicting',
    });

    expect(conflicting.score).toBeLessThan(verified.score);
    expect(conflicting.score).toBeGreaterThanOrEqual(0);
    expect(conflicting.factors.some((factor) => factor.points === -12)).toBe(true);
  });

  test('factors always sum to the clamped score', () => {
    const result = computePriority({
      severity: 'moderate',
      peopleAffected: 4,
      vulnerableGroups: 2,
      lifeThreat: false,
      verificationStatus: 'unverified',
    });
    const sum = result.factors.reduce((total, factor) => total + factor.points, 0);
    expect(result.score).toBe(Math.min(100, Math.max(0, sum)));
  });

  test('unknown people count contributes no scale factor', () => {
    const result = computePriority({
      severity: 'moderate',
      peopleAffected: null,
      vulnerableGroups: 0,
      lifeThreat: false,
      verificationStatus: 'unverified',
    });
    expect(result.factors).toHaveLength(1);
    expect(result.score).toBe(18);
  });
});
