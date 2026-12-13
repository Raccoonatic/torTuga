/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   server.js                                      ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/12 18:15:18 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/13 12:03:51 by Mapache            ▒ ░██  ██░ ▒          */
/*                                                         ██████             */
/*                                                                            */
/* ************************************************************************** */

import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '12mb' }));

const PORT = Number(process.env.PORT || 8080);
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const N8N_INTERNAL_URL = (process.env.N8N_INTERNAL_URL || 'http://n8n:5678').replace(/\/+$/, '');
const SATORI_INTERNAL_URL = (process.env.SATORI_INTERNAL_URL || 'http://satori:3000').replace(/\/+$/, '');
const WEBHOOK_SECRET = process.env.NEWSROOM_WEBHOOK_SECRET || '';
const PUBLIC_SITE_URL = (process.env.PUBLIC_SITE_URL || 'https://tortugademente.pages.dev').replace(/\/+$/, '');
const NEWSROOM_PUBLIC_URL = (process.env.NEWSROOM_PUBLIC_URL || '').replace(/\/+$/, '');
const N8N_PUBLIC_URL = (process.env.N8N_PUBLIC_URL || 'http://localhost:5678').replace(/\/+$/, '');
const TIKTOK_VERIFY_FILENAME = (process.env.TIKTOK_VERIFY_FILENAME || '').trim();
const TIKTOK_VERIFY_CONTENT = (process.env.TIKTOK_VERIFY_CONTENT || '').trim();
const MODEL_IMAGE = process.env.OPENROUTER_IMAGE_MODEL || 'black-forest-labs/flux.2-pro';
const MODEL_IMAGE_FB = process.env.OPENROUTER_IMAGE_FALLBACK || 'google/gemini-2.5-flash-image-preview';

// Whitelist of n8n webhook actions + real production pipeline stage definitions
const N8N_ACTIONS = {
  'trigger-factory': {
    path: '/webhook/tortuga/trigger-factory',
    async: true,
    stages: [
      { key: 'feeds',   label: 'RSS Feeds & Diversity Filter' },
      { key: 'gate1',   label: 'Gate 1: Topic & Trend Selection' },
      { key: 'writers', label: 'Writers\' Room + Few-Shot Memory' },
      { key: 'image',   label: 'OpenRouter Artwork Generation' },
      { key: 'satori',  label: 'Satori 4:5 Card Render & Upload' },
      { key: 'done',    label: 'Drafts Ready in Newsroom' }
    ]
  },
  'create': {
    path: '/webhook/tortuga/create',
    async: true,
    stages: [
      { key: 'source',  label: 'Read Source / Prompt' },
      { key: 'writers', label: 'Writers\' Room Pitch' },
      { key: 'image',   label: 'OpenRouter Artwork Generation' },
      { key: 'satori',  label: 'Satori 4:5 Card Render & Upload' },
      { key: 'done',    label: 'Manual Draft Ready' }
    ]
  },
  'edit-headline': {
    path: '/webhook/tortuga/edit-headline',
    async: true,
    stages: [
      { key: 'save',    label: 'Save Text Edits to Supabase' },
      { key: 'satori',  label: 'Re-Render Satori 4:5 Card' },
      { key: 'done',    label: 'Card Updated' }
    ]
  },
  'reroll': {
    path: '/webhook/tortuga/reroll',
    async: true,
    stages: [
      { key: 'load',    label: 'Load Draft & Source Context' },
      { key: 'writers', label: 'Writers\' Room Reroll' },
      { key: 'image',   label: 'Artwork Generation' },
      { key: 'satori',  label: 'Satori 4:5 Card Render & Upload' },
      { key: 'done',    label: 'Reroll Complete' }
    ]
  },
  'retry-platform': {
    path: '/webhook/tortuga/retry-platform',
    async: true,
    stages: [
      { key: 'load',    label: 'Load Published Edition & Card' },
      { key: 'publish', label: 'Retry Platform API Publish' },
      { key: 'done',    label: 'Result Recorded' }
    ]
  },
  'harvest-metrics': {
    path: '/webhook/tortuga/harvest-metrics',
    async: true,
    stages: [
      { key: 'fetch',   label: 'Fetch Social Account Insights' },
      { key: 'done',    label: 'Metrics Synced' }
    ]
  },
  'run-reflexion': {
    path: '/webhook/tortuga/run-reflexion',
    async: true,
    stages: [
      { key: 'analyze', label: 'Analyze Hits, Rejections & Edits' },
      { key: 'propose', label: 'Draft Playbook Proposal' },
      { key: 'done',    label: 'Proposal Ready for Review' }
    ]
  }
};

// Public health check
app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'tortuga-newsroom' });
});

// TikTok URL-prefix ownership verification file + clean JPEG proxy
app.get('/tiktok-media/:file', async (req, res) => {
  const file = String(req.params.file || '');
  if (TIKTOK_VERIFY_FILENAME && file === TIKTOK_VERIFY_FILENAME) {
    return res.type('text/plain').send(TIKTOK_VERIFY_CONTENT);
  }
  if (!/^ed_\d{4}\.jpg$/.test(file)) return res.status(404).end();
  try {
    const upstream = await fetch(`${SUPABASE_URL}/storage/v1/object/public/cards/published/${file}`);
    if (!upstream.ok) return res.status(upstream.status).end();
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.type('image/jpeg').send(buf);
  } catch (_e) {
    res.status(502).end();
  }
});

// Public client config (safe anon key & public URLs only)
app.get('/config.js', (_req, res) => {
  res.type('application/javascript');
  res.send(
    `window.__TORTUGA_CONFIG__ = ${JSON.stringify({
      supabaseUrl: SUPABASE_URL,
      supabaseAnonKey: SUPABASE_ANON_KEY,
      publicSiteUrl: PUBLIC_SITE_URL,
      n8nUiUrl: N8N_PUBLIC_URL
    })};`
  );
});

// ============================================================================
// AUTH MIDDLEWARES
// ============================================================================
function requireInternalSecret(req, res, next) {
  if (!WEBHOOK_SECRET) return next();
  if (req.headers['x-tortuga-secret'] !== WEBHOOK_SECRET) {
    return res.status(401).json({ error: 'Invalid internal secret' });
  }
  next();
}

async function requireAdmin(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Missing bearer token' });

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }
    });
    if (!userRes.ok) return res.status(401).json({ error: 'Invalid or expired session' });

    const user = await userRes.json();
    const email = String(user?.email || '').toLowerCase().trim();
    if (!email) return res.status(401).json({ error: 'User email missing' });

    const allowRes = await fetch(
      `${SUPABASE_URL}/rest/v1/admin_users?email=eq.${encodeURIComponent(email)}&select=email,role`,
      {
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );
    if (!allowRes.ok) return res.status(500).json({ error: 'Admin allowlist check failed' });
    const rows = await allowRes.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(403).json({ error: 'Access denied: email is not on the TorTuga allowlist' });
    }

    req.adminUser = rows[0];
    next();
  } catch (err) {
    res.status(500).json({ error: `Auth check error: ${err.message}` });
  }
}

// ============================================================================
// NATIVE NODE 20 BINARY-SAFE IMAGE & STORAGE HELPERS (BYPASSES N8N #45614)
// ============================================================================
function assertValidImageBuffer(buf, label = 'image') {
  if (!Buffer.isBuffer(buf) || buf.length < 500) {
    throw new Error(`${label} buffer is empty or too small (${buf?.length || 0} bytes)`);
  }
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp = buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) {
    const preview = buf.slice(0, 140).toString('utf8').replace(/\s+/g, ' ');
    throw new Error(`${label} is not a valid JPEG/PNG/WebP image. First bytes: ${preview}`);
  }
}

async function uploadToSupabaseCards(objectPath, buf, contentType = 'image/jpeg') {
  assertValidImageBuffer(buf, objectPath);
  const cleanPath = String(objectPath).replace(/^\/+/, '');
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/cards/${cleanPath}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': contentType,
      'x-upsert': 'true'
    },
    body: buf
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Supabase Storage upload (${cleanPath}) HTTP ${res.status}: ${txt}`);
  }
  return `${SUPABASE_URL}/storage/v1/object/public/cards/${cleanPath}`;
}

async function generateOpenRouterArtwork(prompt) {
  if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set');
  const models = [MODEL_IMAGE, MODEL_IMAGE_FB].filter(Boolean);
  const errs = [];

  for (const model of models) {
    try {
      const isFlux = model.startsWith('black-forest-labs/');
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': PUBLIC_SITE_URL,
          'X-Title': 'A TorTuga Demente'
        },
        body: JSON.stringify({
          model,
          modalities: isFlux ? ['image'] : ['image', 'text'],
          image_config: { aspect_ratio: '4:5', image_size: '1K' },
          messages: [{ role: 'user', content: prompt }]
        }),
        signal: AbortSignal.timeout(90000)
      });

      const rawText = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawText.slice(0, 300)}`);
      const data = JSON.parse(rawText);
      const msg = data?.choices?.[0]?.message || {};

      // Handle both OpenRouter `message.images` and inline content image_url parts
      let imgUrl =
        msg?.images?.[0]?.image_url?.url ||
        msg?.images?.[0]?.url ||
        (Array.isArray(msg.content) ? msg.content.find(p => p?.type === 'image_url')?.image_url?.url : '') ||
        '';

      let buf;
      if (imgUrl.startsWith('data:image/')) {
        const b64 = imgUrl.split(',')[1];
        buf = Buffer.from(b64, 'base64');
      } else if (/^https?:\/\//i.test(imgUrl)) {
        const dl = await fetch(imgUrl, { signal: AbortSignal.timeout(45000) });
        if (!dl.ok) throw new Error(`Download image URL HTTP ${dl.status}`);
        buf = Buffer.from(await dl.arrayBuffer());
      } else {
        throw new Error(`Model ${model} returned no image payload`);
      }

      assertValidImageBuffer(buf, `OpenRouter ${model}`);
      return { buf, model };
    } catch (e) {
      errs.push(`${model}: ${e.message}`);
    }
  }
  throw new Error(`All OpenRouter image models failed -> ${errs.join(' | ')}`);
}

async function renderSatoriCardNative({ headline, category, editionNumber, imageBase64, imageUrl }) {
  let b64 = imageBase64 || '';
  if (!b64 && imageUrl) {
    const srcRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30000) });
    if (!srcRes.ok) throw new Error(`Failed to fetch raw artwork (${imageUrl}): HTTP ${srcRes.status}`);
    const srcBuf = Buffer.from(await srcRes.arrayBuffer());
    assertValidImageBuffer(srcBuf, 'raw artwork');
    b64 = srcBuf.toString('base64');
  }
  if (!b64) throw new Error('Missing imageBase64 or imageUrl for Satori render');

  const res = await fetch(`${SATORI_INTERNAL_URL}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      headline,
      category,
      editionNumber: editionNumber ?? null,
      imageBase64: b64
    }),
    signal: AbortSignal.timeout(45000)
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Satori /render HTTP ${res.status}: ${txt.slice(0, 300)}`);
  }
  const cardBuf = Buffer.from(await res.arrayBuffer());
  assertValidImageBuffer(cardBuf, 'Satori output');
  return cardBuf;
}

// Internal endpoint called by n8n: Generate artwork (optional) + Render Satori + Upload real binary JPEGs
app.post('/internal/generate-and-render', requireInternalSecret, async (req, res) => {
  try {
    const {
      draftId,
      prompt,
      headline,
      category,
      editionNumber = null,
      generateImage = false,
      rawImageUrl = null,
      cardUploadPath = null
    } = req.body || {};

    let rawBuf = null;
    let rawUrl = rawImageUrl || (draftId ? `${SUPABASE_URL}/storage/v1/object/public/cards/raw_${draftId}.jpg` : null);
    let modelUsed = null;

    if (generateImage) {
      if (!prompt) return res.status(400).json({ ok: false, error: 'prompt required when generateImage=true' });
      const gen = await generateOpenRouterArtwork(prompt);
      rawBuf = gen.buf;
      modelUsed = gen.model;
      if (draftId) {
        rawUrl = await uploadToSupabaseCards(`raw_${draftId}.jpg`, rawBuf, 'image/jpeg');
      }
    }

    const cardBuf = await renderSatoriCardNative({
      headline,
      category,
      editionNumber,
      imageBase64: rawBuf ? rawBuf.toString('base64') : null,
      imageUrl: rawBuf ? null : rawUrl
    });

    const targetPath = cardUploadPath || `card_${draftId}.jpg`;
    const cardUrl = await uploadToSupabaseCards(targetPath, cardBuf, 'image/jpeg');

    res.json({
      ok: true,
      raw_url: rawUrl,
      card_url: cardUrl,
      model_used: modelUsed,
      bytes: cardBuf.length
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Internal endpoint called by n8n: Binary-safe PUT upload to LinkedIn uploadUrl
app.post('/internal/linkedin-upload', requireInternalSecret, async (req, res) => {
  try {
    const { uploadUrl, accessToken, imageUrl } = req.body || {};
    if (!uploadUrl || !accessToken || !imageUrl) {
      return res.status(400).json({ ok: false, error: 'uploadUrl, accessToken, and imageUrl are required' });
    }
    const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30000) });
    if (!imgRes.ok) throw new Error(`Fetch card JPEG failed: HTTP ${imgRes.status}`);
    const buf = Buffer.from(await imgRes.arrayBuffer());
    assertValidImageBuffer(buf, 'LinkedIn card JPEG');

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'image/jpeg'
      },
      body: buf,
      signal: AbortSignal.timeout(45000)
    });
    if (!putRes.ok) {
      const txt = await putRes.text();
      throw new Error(`LinkedIn PUT HTTP ${putRes.status}: ${txt.slice(0, 300)}`);
    }
    res.json({ ok: true, status: putRes.status, bytes: buf.length });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ============================================================================
// TELEMETRY & LIVE JOB PROXY
// ============================================================================
function readHostDisk() {
  for (const target of ['/hostfs', '/']) {
    try {
      const s = fs.statfsSync(target);
      const total = Number(s.blocks) * Number(s.bsize);
      const free = Number(s.bavail) * Number(s.bsize);
      return { total_bytes: total, used_bytes: Math.max(0, total - free), free_bytes: free, mount: target };
    } catch (_e) {}
  }
  return { total_bytes: 0, used_bytes: 0, free_bytes: 0, mount: 'unavailable' };
}

function readHostRam() {
  for (const memPath of ['/hostfs/proc/meminfo', '/proc/meminfo']) {
    try {
      const raw = fs.readFileSync(memPath, 'utf8');
      const totalKb = Number((raw.match(/^MemTotal:\s+(\d+)/m) || [])[1] || 0);
      const availKb = Number((raw.match(/^MemAvailable:\s+(\d+)/m) || [])[1] || 0);
      if (totalKb > 0) {
        const total = totalKb * 1024;
        const free = availKb * 1024;
        return { total_bytes: total, used_bytes: Math.max(0, total - free), free_bytes: free };
      }
    } catch (_e) {}
  }
  const total = os.totalmem();
  const free = os.freemem();
  return { total_bytes: total, used_bytes: Math.max(0, total - free), free_bytes: free };
}

async function fetchOpenRouterCredits() {
  if (!OPENROUTER_API_KEY) return { configured: false };
  try {
    const res = await fetch('https://openrouter.ai/api/v1/credits', {
      headers: { Authorization: `Bearer ${OPENROUTER_API_KEY}` },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const body = await res.json();
      const total = Number(body?.data?.total_credits || 0);
      const usage = Number(body?.data?.total_usage || 0);
      return { configured: true, total_credits: total, total_usage: usage, remaining_credits: Math.max(0, total - usage) };
    }
  } catch (_e) {}
  return { configured: true, error: 'Could not reach OpenRouter credits API' };
}

async function pingService(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch (_e) {
    return false;
  }
}

app.get('/api/telemetry', requireAdmin, async (_req, res) => {
  try {
    const [dbRes, openrouter, n8nOk, satoriOk] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/rpc/get_db_storage_usage`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json'
        },
        body: '{}'
      }).then(r => (r.ok ? r.json() : { error: `HTTP ${r.status}` })).catch(e => ({ error: e.message })),
      fetchOpenRouterCredits(),
      pingService(`${N8N_INTERNAL_URL}/healthz`),
      pingService(`${SATORI_INTERNAL_URL}/health`)
    ]);

    res.json({
      captured_at: new Date().toISOString(),
      vps: { disk: readHostDisk(), ram: readHostRam(), loadavg: os.loadavg(), uptime_seconds: os.uptime() },
      supabase: dbRes,
      openrouter,
      tiktok_verify_configured: Boolean(TIKTOK_VERIFY_FILENAME && NEWSROOM_PUBLIC_URL),
      services: { n8n: n8nOk, satori: satoriOk, newsroom: true }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function createPipelineJob(action, body) {
  const spec = N8N_ACTIONS[action];
  const stages = (spec?.stages || []).map((s, i) => ({
    key: s.key,
    label: s.label,
    status: i === 0 ? 'running' : 'pending',
    detail: i === 0 ? 'Dispatched to n8n...' : ''
  }));
  const res = await fetch(`${SUPABASE_URL}/rest/v1/pipeline_jobs`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: JSON.stringify({
      job_type: action,
      status: 'running',
      current_stage: 0,
      stages,
      draft_id: body?.draft_id || null,
      summary: `Started ${action}`
    })
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return rows?.[0] || null;
}

async function markJobFailed(jobId, msg, details) {
  if (!jobId) return;
  await fetch(`${SUPABASE_URL}/rest/v1/pipeline_jobs?id=eq.${jobId}`, {
    method: 'PATCH',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      status: 'failed',
      updated_at: new Date().toISOString(),
      error_message: msg,
      error_details: details || msg
    })
  }).catch(() => {});

  await fetch(`${SUPABASE_URL}/rest/v1/system_notifications`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      level: 'error',
      source: 'newsroom_proxy',
      title: msg,
      details: details || msg
    })
  }).catch(() => {});
}

// Authenticated Async Proxy to n8n Webhooks (prevents 504 timeouts & feeds Live Progress Bar)
app.post('/api/n8n/:action', requireAdmin, async (req, res) => {
  const action = req.params.action;
  const spec = N8N_ACTIONS[action];
  if (!spec) return res.status(404).json({ error: 'Unknown action' });

  try {
    const job = await createPipelineJob(action, req.body);
    const payload = { ...(req.body || {}), job_id: job?.id || null, triggered_by: req.adminUser.email };

    // Fire n8n webhook asynchronously so UI immediately renders live stage progress
    fetch(`${N8N_INTERNAL_URL}${spec.path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TorTuga-Secret': WEBHOOK_SECRET,
        'X-Admin-Email': req.adminUser.email
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(240000)
    })
      .then(async (upstream) => {
        const text = await upstream.text();
        let parsed = null;
        try { parsed = JSON.parse(text); } catch (_e) {}
        if (!upstream.ok || parsed?.ok === false) {
          const errStr = parsed?.error || parsed?.message || `n8n HTTP ${upstream.status}`;
          await markJobFailed(job?.id, `${action} failed: ${errStr}`, text.slice(0, 2000));
        }
      })
      .catch(async (err) => {
        await markJobFailed(job?.id, `${action} unreachable: ${err.message}`, String(err.stack || err.message));
      });

    res.json({ ok: true, job_id: job?.id || null, job });
  } catch (err) {
    res.status(502).json({ error: `Dispatch failed: ${err.message}` });
  }
});

// Owner-only Team Access Management
app.post('/api/admin/users', requireAdmin, async (req, res) => {
  if (req.adminUser.role !== 'owner') {
    return res.status(403).json({ error: 'Only the owner can grant newsroom access' });
  }
  const email = String(req.body?.email || '').toLowerCase().trim();
  const password = String(req.body?.password || '').trim();
  const role = req.body?.role === 'owner' ? 'owner' : 'editor';

  if (!email || !email.includes('@')) return res.status(400).json({ error: 'Valid email is required' });
  if (password && password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  try {
    if (password) {
      const createRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email, password, email_confirm: true })
      });
      if (!createRes.ok) {
        const errBody = await createRes.text();
        if (!errBody.toLowerCase().includes('already')) {
          return res.status(createRes.status).json({ error: `Auth user error: ${errBody}` });
        }
      }
    }

    const upsertRes = await fetch(`${SUPABASE_URL}/rest/v1/admin_users`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=representation'
      },
      body: JSON.stringify({ email, role })
    });
    if (!upsertRes.ok) return res.status(upsertRes.status).json({ error: await upsertRes.text() });
    res.json({ ok: true, email, role });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/users/:email', requireAdmin, async (req, res) => {
  if (req.adminUser.role !== 'owner') {
    return res.status(403).json({ error: 'Only the owner can revoke access' });
  }
  const target = decodeURIComponent(req.params.email || '').toLowerCase().trim();
  if (!target || target === req.adminUser.email.toLowerCase()) {
    return res.status(400).json({ error: 'You cannot revoke your own owner access' });
  }

  try {
    const delRes = await fetch(
      `${SUPABASE_URL}/rest/v1/admin_users?email=eq.${encodeURIComponent(target)}`,
      {
        method: 'DELETE',
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );
    if (!delRes.ok) return res.status(delRes.status).json({ error: await delRes.text() });
    res.json({ ok: true, removed: target });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Static PWA files & SPA fallback
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`TorTuga Newsroom v2.1 listening on :${PORT}`);
});
