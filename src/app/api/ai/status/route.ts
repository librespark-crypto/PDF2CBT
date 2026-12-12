import { NextResponse } from 'next/server';

export async function GET() {
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY);
  const hasCustomBase = Boolean(process.env.OPENAI_BASE_URL);
  return NextResponse.json({
    serverConfigured: hasOpenAi,
    provider: hasOpenAi ? (hasCustomBase ? 'openai-compatible-env' : 'openai-env') : null,
    defaultModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  });
}
