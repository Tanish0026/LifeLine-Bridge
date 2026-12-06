/**
 * The offline extractor's public surface. Callers keep importing
 * `ai/heuristic`; the implementation lives in three focused modules:
 *
 *  - `lexicon`    the vocabulary (gazetteer, category/life-threat/need patterns)
 *  - `normaliser` text sanitising, category scoring and headcount parsing
 *  - `extractor`  location, severity, title and the extraction entry point
 */
export { extractHeuristically } from './extractor';
export { extractPeopleCount, matchCategory } from './normaliser';
export { GAZETTEER, type Place } from './lexicon';
