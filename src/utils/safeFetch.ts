export interface SafeFetchResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  statusText: string;
  data: T | null;
  rawText: string;
  error: string | null;
  isJson: boolean;
}

/**
 * Safely executes fetch() without ever blindly calling response.json().
 * Reads response.text() first, parses JSON only when non-empty and valid,
 * and surfaces exact HTTP, empty-body, invalid-JSON, or network errors.
 */
export async function safeFetchJson<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit,
  timeoutMs = 120_000,
): Promise<SafeFetchResult<T>> {
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(url, {
      ...init,
      signal: init?.signal ?? controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    const rawText = await res.text();
    const trimmed = rawText.trim();

    if (!trimmed) {
      return {
        ok: false,
        status: res.status,
        statusText: res.statusText,
        data: null,
        rawText: '',
        isJson: false,
        error: `Server returned an empty response (HTTP ${res.status || 0}${res.statusText ? ` ${res.statusText}` : ''}).`,
      };
    }

    let parsed: T | null = null;
    let isJson = false;
    try {
      parsed = JSON.parse(trimmed) as T;
      isJson = true;
    } catch {
      const preview = trimmed.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
      return {
        ok: false,
        status: res.status,
        statusText: res.statusText,
        data: null,
        rawText,
        isJson: false,
        error: `Invalid JSON response from server (HTTP ${res.status}): ${preview || 'non-JSON body'}`,
      };
    }

    if (!res.ok) {
      const obj = parsed as Record<string, unknown> | null;
      const resultObj = obj?.result as Record<string, unknown> | undefined;
      const serverErr =
        (typeof obj?.error === 'string' && obj.error.trim()) ||
        (typeof resultObj?.error === 'string' && resultObj.error.trim()) ||
        (typeof obj?.message === 'string' && obj.message.trim()) ||
        `Request failed with HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}.`;

      return {
        ok: false,
        status: res.status,
        statusText: res.statusText,
        data: parsed,
        rawText,
        isJson,
        error: serverErr,
      };
    }

    return {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      data: parsed,
      rawText,
      isJson,
      error: null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 0,
        statusText: 'Timeout',
        data: null,
        rawText: '',
        isJson: false,
        error: 'Request timed out before the server responded. Please check Activity Log.',
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 0,
      statusText: 'Network Error',
      data: null,
      rawText: '',
      isJson: false,
      error: msg || 'Network failure while contacting server.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Safely reads an error message from a failed binary fetch (e.g. MP4 preview endpoint).
 */
export async function readErrorFromResponse(res: Response, fallback: string): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text) return `${fallback} (empty response, HTTP ${res.status}).`;
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error;
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message;
    } catch {
      const clean = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (clean) return `${fallback} (HTTP ${res.status}): ${clean}`;
    }
    return `${fallback} (HTTP ${res.status}).`;
  } catch {
    return `${fallback} (HTTP ${res.status}).`;
  }
}
