/**
 * Importing this module gives a caller the whole Hindi Tutor and makes sure the report job handler is loaded, so any process that
 * drains the job queue (an API route, the worker script) can run it.
 */
export * from './service';
export * from './access';
export { COACH_PROMPT_VERSION, ENGINE_VERSION } from './coach';
export { REPORT_PROMPT_VERSION } from './report';
export { validateDayPack } from './pack';
export * from './quiz';
export * from './cost';
