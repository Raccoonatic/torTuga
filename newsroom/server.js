/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   server.js                                      ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/12 18:15:18 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/13 01:15:06 by Mapache            ▒ ░██  ██░ ▒          */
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
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT || 8080);
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const N8N_INTERNAL_URL = (process.env.N8N_INTERNAL_URL || 'http://n8n:5678').replace(/\/+$/, '');
const SATORI_INTERNAL_URL = (process.env.SATORI_INTERNAL_URL || 'http://satori:3000').replace(/\/+$/, '');
const WEBHOOK_SECRET = process.env.NEWSROOM_WEBHOOK_SECRET || '';
const PUBLIC_SITE_URL = (process.env.PUBLIC_SITE_URL || 'https://tortugademente.pages.dev').replace(/\/+$/, '');
const TIKTOK_VERIFY_FILENAME = (process.env.TIKTOK_VERIFY_FILENAME || '').trim();
const TIKTOK_VERIFY_CONTENT = (process.env.TIKTOK_VERIFY_CONTENT || '').trim();

// Strict whitelist of n8n webhook endpoints the Control Webapp can invoke
const N8N_ACTIONS = {
  'trigger-factory': '/webhook/tortuga/trigger-factory',
  'create': '/webhook/tortuga/create',
  'edit-headline': '/webhook/tortuga/edit-headline',
  'reroll': '/webhook/tortuga/reroll',
  'harvest-metrics': '/webhook/tortuga/harvest-metrics',
  'run-reflexion': '/webhook/tortuga/run-reflexion'
};

// Public health check for Docker / `make status`
app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'tortuga-newsroom' });
});

// TikTok URL-prefix ownership verification file + clean proxy for published edition JPEGs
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

// Public client config (only safe anon key & public URLs)
app.get('/config.js', (_req, res) => {
  res.type('application/javascript');
  res.send(
    `window.__TORTUGA_CONFIG__ = ${JSON.stringify({
      supabaseUrl: SUPABASE_URL,
      supabaseAnonKey: SUPABASE_ANON_KEY,
      publicSiteUrl: PUBLIC_SITE_URL
    })};`
  );
});

// Verify Supabase Auth JWT + `admin_users` allowlist on every /api/* route
async function requireAdmin(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Missing bearer token' });

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`
      }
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

function readHostDisk() {
  for (const target of ['/hostfs', '/']) {
    try {
      const s = fs.statfsSync(target);
      const total = Number(s.blocks) * Number(s.bsize);
      const free = Number(s.bavail) * Number(s.bsize);
      const used = Math.max(0, total - free);
      return { total_bytes: total, used_bytes: used, free_bytes: free, mount: target };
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
      return {
        configured: true,
        total_credits: total,
        total_usage: usage,
        remaining_credits: Math.max(0, total - usage)
      };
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

// Live VPS Disk/RAM + Supabase DB/Storage + OpenRouter Credits + Container Health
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
      vps: {
        disk: readHostDisk(),
        ram: readHostRam(),
        loadavg: os.loadavg(),
        uptime_seconds: os.uptime()
      },
      supabase: dbRes,
      openrouter,
      services: { n8n: n8nOk, satori: satoriOk, newsroom: true }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Authenticated Proxy to internal n8n webhooks
app.post('/api/n8n/:action', requireAdmin, async (req, res) => {
  const webhookPath = N8N_ACTIONS[req.params.action];
  if (!webhookPath) return res.status(404).json({ error: 'Unknown action' });

  try {
    const upstream = await fetch(`${N8N_INTERNAL_URL}${webhookPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TorTuga-Secret': WEBHOOK_SECRET,
        'X-Admin-Email': req.adminUser.email
      },
      body: JSON.stringify(req.body || {}),
      signal: AbortSignal.timeout(120000)
    });

    const text = await upstream.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_e) {
      payload = { raw: text };
    }

    if (!upstream.ok || payload?.ok === false) {
      return res.status(upstream.ok ? 400 : upstream.status).json({
        error: payload?.error || payload?.message || text || 'n8n webhook failed',
        details: payload
      });
    }
    res.json({ ok: true, data: payload });
  } catch (err) {
    res.status(502).json({ error: `n8n unreachable: ${err.message}` });
  }
});

// Owner-only: Grant access to a new collaborator (creates Auth user + allowlist row)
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
        // Allow proceeding if the Auth user already exists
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
    if (!upsertRes.ok) {
      return res.status(upsertRes.status).json({ error: await upsertRes.text() });
    }
    res.json({ ok: true, email, role });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Owner-only: Revoke access immediately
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
  console.log(`TorTuga Newsroom listening on :${PORT}`);
});
