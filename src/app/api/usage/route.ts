import { NextResponse, type NextRequest } from 'next/server';
import { requireBffSession } from '@/lib/bff-session';
import { fetchDailyUsage, GatewayModelsError } from '@/lib/gateway-chat';

export async function GET(req: NextRequest) {
  const auth = await requireBffSession(req);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json(await fetchDailyUsage(auth.gateway), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof GatewayModelsError)
      return NextResponse.json({ error: { code: error.code, message: error.message } },
        { status: error.status, headers: { 'Cache-Control': 'private, no-store' } });
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Usage status is unavailable' } },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
