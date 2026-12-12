import { PDF2CBT_AI_SYSTEM_PROMPT, PDF2CBT_SCHEMA_SUMMARY } from '@/lib/pdf2cbt/schema';

type Request = {
  mode: 'json-assist' | 'answer-key';
  projectSummaryJson: string;
  rawTextInput?: string;
  selectedQuestionNumbers?: number[];
  imagesBase64?: Array<{ label: string; dataUrl: string }>;
  clientConfig: { baseUrl?: string; model?: string; apiKey?: string };
};

export async function generateWithAI(body: Request) {
  const apiKey = body.clientConfig.apiKey?.trim();
  if (!apiKey) throw new Error('Add your API key in Settings to use AI.');
  const base = (body.clientConfig.baseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
  let url: URL;
  try { url = new URL(base); } catch { throw new Error('Invalid AI API base URL.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid AI API base URL.');

  const answer = body.mode === 'answer-key';
  const instruction = [
    answer ? 'Extract answer keys mapped strictly to the provided pdf2cbt project questions.' : 'Inspect the provided project structure, optional text/images, and produce strict TheMoonVyy/pdf2cbt v2.6.0 compatible output.',
    answer
      ? 'Return ONLY raw parseable JSON without Markdown code fences using this shape: { "pdf2cbtJson": <full valid data.json with testAnswerKey>, "manualReview": [{ "que": number, "subject": string, "section": string, "reason": string }], "conflicts": [string] }'
      : 'Return ONLY raw parseable JSON without Markdown wrappers using this shape: { "pdf2cbtJson": <strict data.json object>, "manualReview": [{ "que": number, "subject": string, "section": string, "reason": string }], "notes": [string] }',
    answer ? 'Never guess missing or ambiguous answers; set correctAnswer to null and list them in manualReview.' : 'Never invent properties inside pdf2cbtJson. Never assume missing answers (use null). Never fabricate explanations.',
    ...(!answer ? [body.selectedQuestionNumbers?.length ? `Focus regeneration ONLY on question numbers: ${body.selectedQuestionNumbers.join(', ')}. Leave all other questions unchanged.` : 'Preserve all existing question coordinates and numbering.'] : []),
    'Reference schema summary:', JSON.stringify(PDF2CBT_SCHEMA_SUMMARY), 'Current project data.json:', body.projectSummaryJson,
    body.rawTextInput ? `${answer ? 'Answer-key text input' : 'Additional user notes / raw extracted text'}:\n${body.rawTextInput}` : '',
  ].filter(Boolean).join('\n\n');
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: instruction }];
  for (const image of (body.imagesBase64 ?? []).slice(0, 6)) {
    if (image.dataUrl.startsWith('data:image/')) content.push({ type: 'image_url', image_url: { url: image.dataUrl, detail: 'high' } });
  }
  const response = await fetch(`${url.toString().replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: body.clientConfig.model?.trim() || 'gpt-4o-mini', temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: PDF2CBT_AI_SYSTEM_PROMPT }, { role: 'user', content }] }),
  });
  if (!response.ok) throw new Error(`AI provider returned HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const result = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const raw = (result.choices?.[0]?.message?.content ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(raw) as unknown; } catch { throw new Error('AI response was not valid JSON.'); }
}
