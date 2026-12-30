import type { TrackedReelInsight } from './automationTypes.ts';

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const ALLOWED_UPLOAD_HOSTS = new Set(['rupload.facebook.com', 'graph-video.facebook.com']);

export interface DiscoveredFacebookPage {
  id: string;
  name: string;
  category: string;
  followersCount: number;
  accessToken: string;
}

export interface PublishResult {
  videoId: string;
  fbSuccess: boolean;
  fbStatusMessage: string;
  rawFinishResponse: Record<string, unknown>;
}

function validateId(rawId: string, label = 'ID'): string {
  const clean = String(rawId || '').trim();
  if (!/^\d{5,30}$/.test(clean)) {
    throw new Error(`Invalid Facebook ${label}. It should contain only digits.`);
  }
  return clean;
}

function validateUploadUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Facebook returned an invalid upload URL.');
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_UPLOAD_HOSTS.has(parsed.hostname)) {
    throw new Error('Facebook upload URL host was rejected by security validation.');
  }
  return parsed.toString();
}

async function safeReadJson(res: Response): Promise<{
  data: Record<string, unknown>;
  rawText: string;
  isJson: boolean;
}> {
  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { data: {}, rawText: '', isJson: false };
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { data: parsed as Record<string, unknown>, rawText, isJson: true };
    }
    return { data: { value: parsed }, rawText, isJson: true };
  } catch {
    return { data: {}, rawText, isJson: false };
  }
}

async function parseGraphJson(res: Response, phase = 'Graph API'): Promise<Record<string, unknown>> {
  const { data, rawText, isJson } = await safeReadJson(res);
  if (!res.ok || data.error) {
    const errObj = data.error as { message?: string; code?: number; error_subcode?: number } | undefined;
    const codePart = errObj?.code ? ` (#${errObj.code}${errObj.error_subcode ? `/${errObj.error_subcode}` : ''})` : '';
    const snippet = !isJson && rawText ? `: ${rawText.replace(/\s+/g, ' ').trim().slice(0, 140)}` : '';
    const msg =
      (errObj?.message ? `${errObj.message}${codePart}` : '') ||
      `Facebook ${phase} returned HTTP ${res.status}${snippet}.`;
    throw new Error(msg);
  }
  if (!isJson && rawText.trim()) {
    throw new Error(
      `Facebook ${phase} returned non-JSON response (HTTP ${res.status}): ${rawText.replace(/\s+/g, ' ').trim().slice(0, 140)}`,
    );
  }
  return data;
}

/**
 * Fetches all Facebook Pages managed by a User or System User Access Token.
 */
export async function fetchPagesFromAccessToken(
  userOrSystemToken: string,
): Promise<DiscoveredFacebookPage[]> {
  const token = String(userOrSystemToken || '').trim();
  if (!token || token.length < 20) {
    throw new Error('Please enter a valid Facebook Graph API Access Token.');
  }

  const url = new URL(`${GRAPH_BASE}/me/accounts`);
  url.searchParams.set('fields', 'id,name,category,access_token,followers_count,fan_count');
  url.searchParams.set('limit', '100');
  url.searchParams.set('access_token', token);

  const res = await fetch(url.toString(), { method: 'GET' });
  const json = await parseGraphJson(res);
  const rawList = Array.isArray(json.data) ? json.data : [];

  const pages: DiscoveredFacebookPage[] = [];
  for (const item of rawList) {
    const row = item as Record<string, unknown>;
    const id = String(row.id || '').trim();
    const accessToken = String(row.access_token || '').trim();
    if (!/^\d{5,30}$/.test(id) || !accessToken) continue;

    pages.push({
      id,
      name: String(row.name || `Page ${id}`).slice(0, 120),
      category: String(row.category || 'Creator').slice(0, 80),
      followersCount: Number(row.followers_count ?? row.fan_count ?? 0) || 0,
      accessToken,
    });
  }

  if (pages.length === 0) {
    throw new Error(
      'No Facebook Pages were found for this token. Make sure it has pages_show_list and pages_manage_posts permissions.',
    );
  }
  return pages;
}

/**
 * Verifies a single Facebook Page ID + token pair directly.
 * If a User Access Token is passed, automatically requests the Page's own `access_token`
 * so Reels publishing uses a true Page Access Token instead of failing with #200.
 */
export async function verifySinglePageToken(
  pageId: string,
  pageOrUserToken: string,
): Promise<DiscoveredFacebookPage> {
  const safeId = validateId(pageId, 'Page ID');
  const token = String(pageOrUserToken || '').trim();
  if (!token || token.length < 20) {
    throw new Error('Please enter a valid Page or User Access Token.');
  }

  const url = new URL(`${GRAPH_BASE}/${safeId}`);
  url.searchParams.set('fields', 'id,name,category,access_token,followers_count,fan_count');
  url.searchParams.set('access_token', token);

  const res = await fetch(url.toString(), { method: 'GET' });
  const row = await parseGraphJson(res);

  // Use the Page's own access_token if Facebook returned one (when caller passed a User token)
  const resolvedPageToken =
    typeof row.access_token === 'string' && row.access_token.trim().length > 20
      ? row.access_token.trim()
      : token;

  return {
    id: String(row.id || safeId),
    name: String(row.name || `Page ${safeId}`).slice(0, 120),
    category: String(row.category || 'Creator').slice(0, 80),
    followersCount: Number(row.followers_count ?? row.fan_count ?? 0) || 0,
    accessToken: resolvedPageToken,
  };
}

export interface PagePermissionDiagnostic {
  pageId: string;
  pageName: string;
  tokenType: string;
  isValid: boolean;
  expiresAt: number;
  scopes: string[];
  missingScopes: string[];
  canPostReels: boolean;
  hint: string;
}

const REQUIRED_REEL_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];

/**
 * Inspects a stored Facebook Page token to detect exact missing permissions or wrong token type.
 */
export async function diagnosePageToken(
  pageId: string,
  pageAccessToken: string,
  pageName: string,
): Promise<PagePermissionDiagnostic> {
  const safeId = validateId(pageId, 'Page ID');
  const token = String(pageAccessToken || '').trim();

  let tokenType = 'UNKNOWN';
  let isValid = false;
  let expiresAt = 0;
  let scopes: string[] = [];

  try {
    const dbgUrl = new URL(`${GRAPH_BASE}/debug_token`);
    dbgUrl.searchParams.set('input_token', token);
    dbgUrl.searchParams.set('access_token', token);
    const dbgRes = await fetch(dbgUrl.toString(), { method: 'GET' });
    const { data: dbgRaw } = await safeReadJson(dbgRes);
    const dbgJson = dbgRaw as {
      data?: {
        type?: string;
        is_valid?: boolean;
        expires_at?: number;
        scopes?: string[];
      };
    };
    if (dbgJson.data) {
      tokenType = String(dbgJson.data.type || 'UNKNOWN');
      isValid = Boolean(dbgJson.data.is_valid);
      expiresAt = Number(dbgJson.data.expires_at || 0);
      scopes = Array.isArray(dbgJson.data.scopes) ? dbgJson.data.scopes : [];
    }
  } catch {
    // Fallback below
  }

  if (scopes.length === 0) {
    try {
      const pUrl = new URL(`${GRAPH_BASE}/me/permissions`);
      pUrl.searchParams.set('access_token', token);
      const pRes = await fetch(pUrl.toString(), { method: 'GET' });
      const { data: pRaw } = await safeReadJson(pRes);
      const pJson = pRaw as {
        data?: Array<{ permission?: string; status?: string }>;
      };
      if (Array.isArray(pJson.data)) {
        scopes = pJson.data
          .filter((x) => x.status === 'granted' && x.permission)
          .map((x) => String(x.permission));
        isValid = true;
      }
    } catch {
      // ignore
    }
  }

  const missingScopes = REQUIRED_REEL_SCOPES.filter((s) => !scopes.includes(s));
  const isUserToken = tokenType.toUpperCase() === 'USER';
  const canPostReels = isValid && !isUserToken && missingScopes.length === 0;

  let hint = 'Ready to publish Reels.';
  if (!isValid) {
    hint = 'Token expired or invalid. Generate a fresh token and reconnect.';
  } else if (isUserToken) {
    hint =
      'You saved a USER token instead of a PAGE token. Reconnect using "All Pages Token" with pages_manage_posts checked.';
  } else if (missingScopes.length > 0) {
    hint = `Missing permission(s): ${missingScopes.join(', ')}. Generate a new token with these permissions enabled.`;
  }

  return {
    pageId: safeId,
    pageName,
    tokenType,
    isValid,
    expiresAt,
    scopes,
    missingScopes,
    canPostReels,
    hint,
  };
}

/**
 * Official 3-phase Facebook Graph API Reels Publisher:
 * 1) start  -> POST /{page-id}/video_reels?upload_phase=start
 * 2) upload -> POST {upload_url} with binary MP4 buffer
 * 3) finish -> POST /{page-id}/video_reels?upload_phase=finish&video_state=PUBLISHED
 */
export async function publishReelToPage(
  pageId: string,
  pageAccessToken: string,
  mp4Buffer: Buffer,
  description: string,
): Promise<PublishResult> {
  const safeId = validateId(pageId, 'Page ID');
  const token = String(pageAccessToken || '').trim();

  const startParams = new URLSearchParams({
    upload_phase: 'start',
    access_token: token,
  });
  const startRes = await fetch(`${GRAPH_BASE}/${safeId}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: startParams.toString(),
  });
  let startJson: Record<string, unknown>;
  try {
    startJson = await parseGraphJson(startRes, 'Reels start phase');
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (rawMsg.includes('#200') || rawMsg.toLowerCase().includes('permission')) {
      throw new Error(
        `${rawMsg} — Fix: Reconnect using a PAGE Access Token with pages_show_list, pages_read_engagement, and pages_manage_posts permissions enabled (via "Fetch All Pages").`,
      );
    }
    throw err;
  }
  const videoId = String(startJson.video_id || '').trim();
  const uploadUrl = validateUploadUrl(String(startJson.upload_url || ''));
  if (!videoId) {
    throw new Error('Facebook Reels API did not return a video_id.');
  }

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${token}`,
      offset: '0',
      file_size: String(mp4Buffer.byteLength),
      'Content-Type': 'application/octet-stream',
    },
    body: new Uint8Array(mp4Buffer),
  });
  await parseGraphJson(uploadRes, 'Reels upload phase');

  const finishParams = new URLSearchParams({
    upload_phase: 'finish',
    video_id: videoId,
    video_state: 'PUBLISHED',
    description: description.slice(0, 2000),
    access_token: token,
  });
  const finishRes = await fetch(`${GRAPH_BASE}/${safeId}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: finishParams.toString(),
  });
  const finishJson = await parseGraphJson(finishRes, 'Reels publish phase');
  const fbSuccess = finishJson.success !== false;
  if (!fbSuccess) {
    throw new Error(
      `Facebook did not confirm Reel publication for video_id ${videoId}: ${JSON.stringify(finishJson).slice(0, 160)}`,
    );
  }

  return {
    videoId,
    fbSuccess,
    fbStatusMessage:
      typeof finishJson.message === 'string' && finishJson.message.trim()
        ? finishJson.message.trim()
        : `Facebook Graph API confirmed PUBLISHED (video_id: ${videoId})`,
    rawFinishResponse: finishJson,
  };
}

/**
 * Fetches recent Reels & real ranking metrics (plays, reach, likes, comments) from Facebook Graph API.
 * Gracefully degrades if an insight metric is unavailable for a brand-new reel.
 */
export async function fetchPageReelInsights(
  pageId: string,
  pageAccessToken: string,
  pageName: string,
): Promise<TrackedReelInsight[]> {
  const safeId = validateId(pageId, 'Page ID');
  const token = String(pageAccessToken || '').trim();

  const reelsUrl = new URL(`${GRAPH_BASE}/${safeId}/video_reels`);
  reelsUrl.searchParams.set(
    'fields',
    'id,description,created_time,permalink_url,views,likes.summary(true),comments.summary(true)',
  );
  reelsUrl.searchParams.set('limit', '15');
  reelsUrl.searchParams.set('access_token', token);

  let rawList: Array<Record<string, unknown>> = [];
  const res = await fetch(reelsUrl.toString(), { method: 'GET' });
  if (res.ok) {
    const { data: json } = await safeReadJson(res);
    if (Array.isArray(json.data)) {
      rawList = json.data as Array<Record<string, unknown>>;
    }
  } else {
    // Fallback to /{page-id}/videos if video_reels listing requires extra scope
    const vUrl = new URL(`${GRAPH_BASE}/${safeId}/videos`);
    vUrl.searchParams.set(
      'fields',
      'id,description,created_time,permalink_url,views,likes.summary(true),comments.summary(true)',
    );
    vUrl.searchParams.set('limit', '15');
    vUrl.searchParams.set('access_token', token);
    const vRes = await fetch(vUrl.toString(), { method: 'GET' });
    const vJson = await parseGraphJson(vRes, 'videos listing');
    if (Array.isArray(vJson.data)) {
      rawList = vJson.data as Array<Record<string, unknown>>;
    }
  }

  const results: TrackedReelInsight[] = [];

  for (const row of rawList.slice(0, 12)) {
    const videoId = String(row.id || '').trim();
    if (!/^\d{5,30}$/.test(videoId)) continue;

    const description = String(row.description || '').trim();
    const firstLine = description.split('\n')[0]?.trim() || 'Untitled Reel';
    const likesObj = row.likes as { summary?: { total_count?: number } } | undefined;
    const commentsObj = row.comments as { summary?: { total_count?: number } } | undefined;

    let plays = Number(row.views || 0) || 0;
    let reach = 0;
    const likes = Number(likesObj?.summary?.total_count || 0) || 0;
    const comments = Number(commentsObj?.summary?.total_count || 0) || 0;

    // Try reading official lifetime video_insights for real Reels play/reach counts
    try {
      const insUrl = new URL(`${GRAPH_BASE}/${videoId}/video_insights`);
      insUrl.searchParams.set(
        'metric',
        'total_video_views,fb_reels_total_plays,post_impressions_unique',
      );
      insUrl.searchParams.set('period', 'lifetime');
      insUrl.searchParams.set('access_token', token);
      const insRes = await fetch(insUrl.toString(), { method: 'GET' });
      if (insRes.ok) {
        const { data: insRaw } = await safeReadJson(insRes);
        const insJson = insRaw as {
          data?: Array<{ name?: string; values?: Array<{ value?: number }> }>;
        };
        for (const m of insJson.data || []) {
          const val = Number(m.values?.[0]?.value || 0) || 0;
          if (m.name === 'fb_reels_total_plays' && val > plays) plays = val;
          if (m.name === 'total_video_views' && val > plays) plays = val;
          if (m.name === 'post_impressions_unique' && val > reach) reach = val;
        }
      }
    } catch {
      // Keep base views/likes/comments if insight metric unavailable
    }

    const permalinkRaw = String(row.permalink_url || '').trim();
    const permalinkUrl = permalinkRaw.startsWith('http')
      ? permalinkRaw
      : permalinkRaw.startsWith('/')
        ? `https://www.facebook.com${permalinkRaw}`
        : null;

    // Weighted ranking score emphasizing views + meaningful engagement
    const rankScore = plays + likes * 8 + comments * 15;

    results.push({
      videoId,
      pageId: safeId,
      pageName,
      title: firstLine.slice(0, 72),
      description: description.slice(0, 260),
      createdTime: String(row.created_time || new Date().toISOString()),
      permalinkUrl,
      plays,
      reach,
      likes,
      comments,
      rankScore,
    });
  }

  return results.sort((a, b) => b.rankScore - a.rankScore);
}
