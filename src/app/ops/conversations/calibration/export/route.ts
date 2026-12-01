import { calibrationCsv, calibrationReport } from '@/modules/conversation';
import { opsActor } from '../../auth';

export const dynamic = 'force-dynamic';

/** The AI-versus-teachers comparison as a spreadsheet. Operations only. */
export async function GET() {
  let actor;
  try { actor = await opsActor(); } catch { return new Response('Operations access required.', { status: 403 }); }
  return new Response('﻿' + calibrationCsv(await calibrationReport(actor)), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="conversation-coach-calibration.csv"', 'Cache-Control': 'private, no-store' } });
}
