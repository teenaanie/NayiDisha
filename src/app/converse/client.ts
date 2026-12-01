'use client';
import { api, ApiFailure, newKey } from '../roleplay/api';

/** The conversation coach API: same envelope and error type as the practice coach, under /api/converse. */
export const BASE = 'api/converse';
export const call = <T = any>(method: string, path: string, body?: unknown) => api<T>(method, path, body, { base: BASE });
export { ApiFailure, newKey };
