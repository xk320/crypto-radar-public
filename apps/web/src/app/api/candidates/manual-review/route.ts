import { NextRequest, NextResponse } from 'next/server';

function apiBaseUrl(): string {
  return (process.env.CRYPTO_RADAR_API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://YOUR_SERVER_IP:8010').replace(/\/$/, '');
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const candidateId = Number(body?.candidate_id || 0);
  if (!Number.isInteger(candidateId) || candidateId <= 0) {
    return NextResponse.json({ ok: false, error: '候选 ID 无效' }, { status: 400 });
  }
  const token = process.env.DISCOVERY_INGEST_TOKEN;
  if (!token) {
    return NextResponse.json({ ok: false, error: '服务端未配置核验写入令牌' }, { status: 503 });
  }

  const response = await fetch(`${apiBaseUrl()}/api/projects/candidates/${candidateId}/codex-review`, {
    method: 'POST',
    headers: { 'X-Discovery-Ingest-Token': token },
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({ ok: false, error: `后端返回 HTTP ${response.status}` }));
  return NextResponse.json(payload, { status: response.status });
}
