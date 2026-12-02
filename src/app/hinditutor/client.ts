'use client';
import { api, ApiFailure, newKey } from '../roleplay/api';

/** The Hindi Tutor API, under /api/hinditutor: same envelope and error type as the other coaches. */
export const BASE = 'api/hinditutor';
export const call = <T = any>(method: string, path: string, body?: unknown) => api<T>(method, path, body, { base: BASE });
export { ApiFailure, newKey };
