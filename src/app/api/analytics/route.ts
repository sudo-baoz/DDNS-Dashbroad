import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAnalytics, resolveWindow } from '@/lib/analytics';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const q = new URL(req.url).searchParams;
  const settings = await prisma.applicationSettings.findUnique({ where: { id: 'default' } });

  let window;
  try {
    window = resolveWindow(
      { range: q.get('range'), from: q.get('from'), to: q.get('to') },
      Date.now(),
      settings?.timezone
    );
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }

  return NextResponse.json(
    await getAnalytics(window, {
      jobId: q.get('jobId') || undefined,
      zoneId: q.get('zoneId') || undefined,
      ipVersion: q.get('ipVersion') || undefined,
    })
  );
}
