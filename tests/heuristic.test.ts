import { describe, expect, test } from 'bun:test';
import { extractionSchema } from '../src/shared/schemas';
import { normalizeExtraction } from '../src/server/ai/extractor';
import { extractHeuristically, extractPeopleCount } from '../src/server/ai/heuristic';

describe('offline extractor', () => {
  test('turns a messy flood report into a valid, schema-conformant extraction', () => {
    const extraction = extractHeuristically({
      language: 'en',
      text: 'URGENT pls help my uncle and 3 kids are stuck on the first floor near Adyar bridge Chennai, water is rising fast. We need a boat and drinking water.',
    });

    expect(extractionSchema.safeParse(extraction).success).toBe(true);
    expect(extraction.category).toBe('flood');
    expect(extraction.severity).toBe('critical');
    expect(extraction.lifeThreat).toBe(true);
    expect(extraction.peopleAffected).toBe(3);
    expect(extraction.vulnerableGroups).toContain('children');
    expect(extraction.needs).toContain('rescue');
    expect(extraction.location.region).toBe('Tamil Nadu, India');
    expect(extraction.location.latitude).toBeCloseTo(13.08, 1);
  });

  test('recognises a medical emergency and extracts a family count', () => {
    const extraction = extractHeuristically({
      language: 'en',
      text: 'My mother is unconscious and bleeding after a fall, we are a family of five in Kolkata. Need an ambulance urgently.',
    });

    expect(extraction.category).toBe('medical');
    expect(extraction.severity).toBe('critical');
    expect(extraction.peopleAffected).toBe(5);
    expect(extraction.vulnerableGroups).toContain('injured');
    expect(extraction.needs).toContain('medical aid');
  });

  test('keeps unknown facts unknown instead of guessing', () => {
    const extraction = extractHeuristically({ language: 'en', text: 'There is a bad smell from the drain.' });

    expect(extraction.peopleAffected).toBeNull();
    expect(extraction.location.text).toBe('Location not specified');
    expect(extraction.missingInfo).toContain('Exact location or landmark');
    expect(extraction.category).toBe('other');
  });

  test('classifies traffic, fire and utility reports', () => {
    expect(
      extractHeuristically({ language: 'en', text: 'A tree has fallen and the road is blocked near Guwahati.' })
        .category,
    ).toBe('traffic');
    expect(
      extractHeuristically({ language: 'en', text: 'Smoke and fire from a gas cylinder in the market.' }).category,
    ).toBe('fire');
    expect(
      extractHeuristically({ language: 'en', text: 'No electricity since morning, the transformer is sparking.' })
        .category,
    ).toBe('utility');
  });

  test('parses numeric, word and family-of counts', () => {
    expect(extractPeopleCount('12 people are on the roof')).toBe(12);
    expect(extractPeopleCount('two elderly people need help')).toBe(2);
    expect(extractPeopleCount('family of 6 stranded')).toBe(6);
    expect(extractPeopleCount('nobody is hurt')).toBeNull();
    expect(extractPeopleCount('0 people')).toBeNull();
  });

  test('strips markup and control characters from reported text', () => {
    const extraction = extractHeuristically({
      language: 'en',
      text: '<script>alert(1)</script> Flooding near Chennai\u0000 right now',
    });
    expect(extraction.title).not.toContain('<script>');
    expect(extraction.summary).not.toContain('<script>');
    expect(extraction.summary).not.toContain('\u0000');
  });

  test('photo-only input produces an honest placeholder report', () => {
    const extraction = extractHeuristically({ language: 'en', text: '' });
    expect(extractionSchema.safeParse(extraction).success).toBe(true);
    expect(extraction.title).toContain('Photo report');
    expect(extraction.missingInfo.length).toBeGreaterThan(0);
  });
});

describe('life-critical mobility and medical dependence', () => {
  test('a bedridden person who cannot be moved in a flood is a life threat and a flood', () => {
    const extraction = extractHeuristically({
      text: 'Calling from Guwahati ward 12, the whole lane is flooded, my mother is bedridden and we cannot move her. Need medical help and a wheelchair accessible vehicle.',
      language: 'en',
    });

    expect(extraction.lifeThreat).toBe(true);
    expect(extraction.severity).toBe('critical');
    // A hazard wins the tie against the "medical help" need in the same report.
    expect(extraction.category).toBe('flood');
    expect(extraction.vulnerableGroups).toContain('persons with disability');
  });

  test('dependence on oxygen or dialysis is treated as life-threatening', () => {
    for (const text of [
      'Power is out and my father is on oxygen, the concentrator battery is almost empty.',
      'The clinic cannot reach us because of the flood and he needs dialysis today.',
    ]) {
      expect(extractHeuristically({ text, language: 'en' }).lifeThreat).toBe(true);
    }
  });
});

describe('extraction normalisation', () => {
  test('deduplicates, trims and caps model output', () => {
    const extraction = normalizeExtraction({
      title: '  Flooding  ',
      summary: 'Water is rising quickly near the bridge and people are trapped.',
      category: 'flood',
      severity: 'high',
      location: { text: ' Chennai ' },
      peopleAffected: 4.6,
      vulnerableGroups: ['children', ' children ', 'elderly'],
      needs: ['water', 'water', 'rescue'],
      hazards: ['rising water'],
      missingInfo: [],
      lifeThreat: true,
    });

    expect(extraction.title).toBe('Flooding');
    expect(extraction.location.text).toBe('Chennai');
    expect(extraction.peopleAffected).toBe(5);
    expect(extraction.vulnerableGroups).toEqual(['children', 'elderly']);
    expect(extraction.needs).toEqual(['water', 'rescue']);
  });
});
