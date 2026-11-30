import { USD_INR } from '@/modules/ai-usage/prices';

/** Rupees first, dollars beside (owner's choice). */
export const rupees = (usd: number) => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: usd * USD_INR < 10 ? 2 : 0 }).format(usd * USD_INR);
export const dollars = (usd: number) => '$' + (usd < 1 ? usd.toFixed(4) : usd.toFixed(2));
export const int = (n: number) => new Intl.NumberFormat('en-IN').format(Math.round(n));
