import { readSeriesRemovalProof } from '@/data-engine/serverOperations.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request, context: Parameters<typeof readSeriesRemovalProof>[1]): Promise<Response> {
  return readSeriesRemovalProof(request, context);
}

export function POST(request: Request, context: Parameters<typeof readSeriesRemovalProof>[1]): Promise<Response> {
  return readSeriesRemovalProof(request, context);
}
