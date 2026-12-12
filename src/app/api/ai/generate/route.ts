import { NextRequest, NextResponse } from 'next/server';
import { PDF2CBT_AI_SYSTEM_PROMPT, PDF2CBT_SCHEMA_SUMMARY } from '@/lib/pdf2cbt/schema';

type GenerateBody = {
  mode: 'json-assist' | 'answer-key';
  projectSummaryJson: string;
  rawTextInput?: string;
  selectedQuestionNumbers?: number[];
  imagesBase64?: Array<{ label: string; dataUrl: string }>;
  clientConfig?: {
    useServerEnv?: boolean;
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  };
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as GenerateBody;
    const useServer = body.clientConfig?.useServerEnv;
    const apiKey = useServer ? process.env.OPENAI_API_KEY : body.clientConfig?.apiKey?.trim();
    const baseUrl = (
      useServer
        ? process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'
        : body.clientConfig?.baseUrl?.trim() || 'https://api.openai.com/v1'
    ).replace(/\/+$/, '');
    const model = useServer
      ? process.env.OPENAI_MODEL || 'gpt-4o-mini'
      : body.clientConfig?.model?.trim() || 'gpt-4o-mini';

    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            'No AI API key configured. Configure an optional OpenAI-compatible key in Settings, or use the 100% offline prompt copy / manual JSON & answer-key tools.',
        },
        { status: 400 },
      );
    }

    // Validate base URL protocol safely (prevent SSRF to non-http/https schemes)
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(baseUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      return NextResponse.json({ error: 'Invalid AI API base URL.' }, { status: 400 });
    }

    const userInstruction =
      body.mode === 'answer-key'
        ? [
            'Extract answer keys mapped strictly to the provided pdf2cbt project questions.',
            'Return ONLY raw parseable JSON without Markdown code fences using this shape:',
            '{ "pdf2cbtJson": <full valid data.json with testAnswerKey>, "manualReview": [{ "que": number, "subject": string, "section": string, "reason": string }], "conflicts": [string] }',
            'Never guess missing or ambiguous answers; set correctAnswer to null and list them in manualReview.',
            'Reference schema summary:',
            JSON.stringify(PDF2CBT_SCHEMA_SUMMARY),
            'Current project data.json:',
            body.projectSummaryJson,
            body.rawTextInput ? `Answer-key text input:\n${body.rawTextInput}` : '',
          ]
            .filter(Boolean)
            .join('\n\n')
        : [
            'Inspect the provided project structure, optional text/images, and produce strict TheMoonVyy/pdf2cbt v2.6.0 compatible output.',
            body.selectedQuestionNumbers?.length
              ? `Focus regeneration ONLY on question numbers: ${body.selectedQuestionNumbers.join(', ')}. Leave all other questions unchanged.`
              : 'Preserve all existing question coordinates and numbering.',
            'Return ONLY raw parseable JSON without Markdown wrappers using this shape:',
            '{ "pdf2cbtJson": <strict data.json object>, "manualReview": [{ "que": number, "subject": string, "section": string, "reason": string }], "notes": [string] }',
            'Never invent properties inside pdf2cbtJson. Never assume missing answers (use null). Never fabricate explanations.',
            'Reference schema summary:',
            JSON.stringify(PDF2CBT_SCHEMA_SUMMARY),
            'Current project data.json:',
            body.projectSummaryJson,
            body.rawTextInput ? `Additional user notes / raw extracted text:\n${body.rawTextInput}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');

    const contentParts: Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string; detail: 'high' | 'low' } }
    > = [{ type: 'text', text: userInstruction }];

    if (Array.isArray(body.imagesBase64) && body.imagesBase64.length > 0) {
      for (const img of body.imagesBase64.slice(0, 6)) {
        if (img.dataUrl.startsWith('data:image/')) {
          contentParts.push({ type: 'text', text: `Image asset: ${img.label}` });
          contentParts.push({
            type: 'image_url',
            image_url: { url: img.dataUrl, detail: 'high' },
          });
        }
      }
    }

    const upstream = await fetch(`${parsedUrl.toString()}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: PDF2CBT_AI_SYSTEM_PROMPT },
          { role: 'user', content: contentParts },
        ],
      }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      return NextResponse.json(
        { error: `AI provider returned HTTP ${upstream.status}: ${errText.slice(0, 300)}` },
        { status: upstream.status },
      );
    }

    const data = (await upstream.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content ?? '';
    const cleaned = rawContent
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed: unknown;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return NextResponse.json(
        { error: 'AI response was not valid JSON.', raw: cleaned },
        { status: 502 },
      );
    }

    return NextResponse.json({ ok: true, result: parsed });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unexpected AI proxy error.' },
      { status: 500 },
    );
  }
}
