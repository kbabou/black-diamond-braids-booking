// CHANGED: AI requests now go through server-side proxy to keep GEMINI_API_KEY secret.
// Previously, the API key was bundled into client JS via vite.config.ts define.

export async function getStyleAdvice(prompt: string, hairType?: string): Promise<string> {
  const res = await fetch('/api/ai/style-advice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, hairType }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: 'Unknown error' }));
    throw new Error(data.error || 'Failed to get style advice');
  }

  const data = await res.json();
  return data.advice;
}
