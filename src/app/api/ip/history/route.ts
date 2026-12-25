import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const q = new URL(req.url).searchParams;
  const limit = Math.min(100, Math.max(1, parseInt(q.get('limit') || '50', 10) || 50));

  const history = await prisma.ipHistory.findMany({
    where: { recordId: q.get('recordId') || undefined, source: q.get('source') || undefined },
    include: { record: { select: { id: true, name: true, type: true } } },
    orderBy: { changedAt: 'desc' },
    take: limit,
  });
  return NextResponse.json({ history });
}
