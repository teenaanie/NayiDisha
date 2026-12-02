/**
 * Importing this module gives a caller the whole conversation coach and makes
 * sure the assessment job handler is loaded, so any process that drains the job
 * queue (an API route, the worker script) can run it.
 */
export * from './service';
export * from './assess';
export { PROMPT_VERSION } from './partner';
export { ASSESS_PROMPT_VERSION } from './evaluator';
export * from './oversight';
export * from './cost';
export * from './content';
export * from './controls';
export * from './public';
export * from './grading';
export { generateTips, TIPS_PROMPT_VERSION } from './tips';
