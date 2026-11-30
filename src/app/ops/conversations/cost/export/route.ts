import { costCsv, costSummary } from '@/modules/conversation';
import { opsActor } from '../../auth';

export const dynamic = 'force-dynamic';

/** The weekly or monthly cost table as a spreadsheet. Operations only. */
export async function GET(req: Request) {
  let actor;
  try { actor = await opsActor(); } catch { return new Response('Operations access required.', { status: 403 }); }
  const by = new URL(req.url).searchParams.get('by') === 'month' ? 'month' : 'week';
  const csv = costCsv(await costSummary(actor, { granularity: by, periods: by === 'month' ? 12 : 26 }));
  return new Response('﻿' + csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="conversation-coach-cost-${by}ly.csv"`, 'Cache-Control': 'private, no-store' } });
}
