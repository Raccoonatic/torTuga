#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = path.resolve(__dirname, '..', 'workflows');
fs.mkdirSync(WORKFLOWS_DIR, { recursive: true });

for (const oldFile of [
  '01_phase1_sandbox.json',
  '02_phase2_visual_factory.json',
  '03_telegram_approval_loop.json',
  '04_publishing_queue_dispatcher.json',
  '05_instagram_token_refresh.json'
]) {
  const full = path.join(WORKFLOWS_DIR, oldFile);
  if (fs.existsSync(full)) fs.unlinkSync(full);
}

// Shared helper code embedded in every n8n Code node (all binary I/O runs in tortuga-newsroom)
const SHARED = `
const SB_URL = String($env.SUPABASE_URL || '').replace(/\\/+$/, '');
const SB_KEY = String($env.SUPABASE_SERVICE_ROLE_KEY || '');
const OR_KEY = String($env.OPENROUTER_API_KEY || '');
const NR_URL = String($env.NEWSROOM_INTERNAL_URL || 'http://newsroom:8080').replace(/\\/+$/, '');
const SITE_URL = String($env.PUBLIC_SITE_URL || 'https://tortugademente.pages.dev').replace(/\\/+$/, '');
const WH_SECRET = String($env.NEWSROOM_WEBHOOK_SECRET || '');
const M_UTIL = String($env.OPENROUTER_UTILITY_MODEL || 'anthropic/claude-haiku-5.5');
const M_COMEDY = String($env.OPENROUTER_COMEDY_MODEL || 'anthropic/claude-sonnet-5.5');
const M_EMBED = String($env.OPENROUTER_EMBEDDING_MODEL || 'openai/text-embedding-3-small');
const CATS = ['Nacionais', 'Política', 'Internacionais', 'Gente', 'Desporto', 'Espetáculo'];

function assertAuth(headers) {
  if (!WH_SECRET) return;
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = v;
  if (h['x-tortuga-secret'] !== WH_SECRET) throw new Error('Unauthorized webhook secret');
}

function errMsg(err) {
  const b = err?.response?.data || err?.cause?.response?.data || err?.context?.data;
  if (b) {
    if (typeof b === 'string') return b.slice(0, 1400);
    if (b?.error?.message) {
      const sub = b.error.error_subcode ? ' (subcode ' + b.error.error_subcode + ')' : '';
      const code = b.error.code ? '[code ' + b.error.code + sub + '] ' : '';
      return code + b.error.message + (b.error.error_user_msg ? ' — ' + b.error.error_user_msg : '');
    }
    return JSON.stringify(b).slice(0, 1400);
  }
  return err?.description || err?.message || String(err);
}

async function sbRest(http, ep, { method = 'GET', body, prefer = 'return=representation' } = {}) {
  const opts = {
    method,
    url: SB_URL + '/rest/v1/' + ep.replace(/^\\/+/, ''),
    headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    json: true
  };
  if (body !== undefined) opts.body = body;
  return await http.httpRequest(opts);
}

async function logNotif(http, { level = 'info', source = 'n8n', title, details = '', draftId = null }) {
  try {
    await sbRest(http, 'system_notifications', {
      method: 'POST',
      body: { level, source, title: String(title || '').slice(0, 300), details: String(details || '').slice(0, 4000), draft_id: draftId },
      prefer: 'return=minimal'
    });
  } catch (_e) {}
}

async function setJob(http, jobId, idx, detail, summary) {
  if (!jobId) return;
  try {
    const r = await sbRest(http, 'pipeline_jobs?id=eq.' + encodeURIComponent(jobId) + '&select=stages');
    const st = (Array.isArray(r?.[0]?.stages) ? r[0].stages : []).map((s, i) => ({
      ...s, status: i < idx ? 'done' : i === idx ? 'running' : 'pending', detail: i === idx ? detail : (s.detail || '')
    }));
    await sbRest(http, 'pipeline_jobs?id=eq.' + encodeURIComponent(jobId), {
      method: 'PATCH', body: { current_stage: idx, stages: st, summary: summary || detail, updated_at: new Date().toISOString() }, prefer: 'return=minimal'
    });
  } catch (_e) {}
}

async function finishJob(http, jobId, summary, draftId = null) {
  if (!jobId) return;
  try {
    const r = await sbRest(http, 'pipeline_jobs?id=eq.' + encodeURIComponent(jobId) + '&select=stages');
    const st = (Array.isArray(r?.[0]?.stages) ? r[0].stages : []).map(s => ({ ...s, status: 'done' }));
    await sbRest(http, 'pipeline_jobs?id=eq.' + encodeURIComponent(jobId), {
      method: 'PATCH', body: { status: 'completed', current_stage: Math.max(0, st.length - 1), stages: st, summary, draft_id: draftId, updated_at: new Date().toISOString() }, prefer: 'return=minimal'
    });
  } catch (_e) {}
}

async function failJob(http, jobId, idx, msg, details = '', draftId = null) {
  if (!jobId) return;
  try {
    const r = await sbRest(http, 'pipeline_jobs?id=eq.' + encodeURIComponent(jobId) + '&select=stages');
    const st = (Array.isArray(r?.[0]?.stages) ? r[0].stages : []).map((s, i) => ({
      ...s, status: i < idx ? 'done' : i === idx ? 'failed' : s.status
    }));
    await sbRest(http, 'pipeline_jobs?id=eq.' + encodeURIComponent(jobId), {
      method: 'PATCH', body: { status: 'failed', stages: st, error_message: String(msg).slice(0, 300), error_details: String(details || msg).slice(0, 4000), draft_id: draftId, updated_at: new Date().toISOString() }, prefer: 'return=minimal'
    });
  } catch (_e) {}
}

async function renderViaNewsroom(http, params) {
  const resp = await http.httpRequest({
    method: 'POST', url: NR_URL + '/internal/generate-and-render',
    headers: { 'Content-Type': 'application/json', 'X-TorTuga-Secret': WH_SECRET },
    body: params, json: true, timeout: 120000
  });
  if (!resp?.ok) throw new Error(resp?.error || 'generate-and-render failed');
  return resp;
}

function parseJson(raw) {
  const s = String(raw || '').trim();
  const f = s.match(/\\\`\\\`\\\`(?:json)?\\s*([\\s\\S]*?)\\\`\\\`\\\`/i);
  const c = f ? f[1].trim() : s;
  try { return JSON.parse(c); }
  catch (_e) {
    const a = c.indexOf('{'), b = c.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(c.slice(a, b + 1));
    throw new Error('Invalid JSON from model: ' + c.slice(0, 200));
  }
}

async function orChat(http, { model, system, user, temperature = 0.7, maxTokens = 3000, effort = 'low' }) {
  const isClaude5 = String(model || '').toLowerCase().startsWith('anthropic/claude-') && /claude-[a-z-]+-5/i.test(String(model || ''));
  const reqBody = {
    model,
    max_tokens: Math.max(Number(maxTokens || 3000), 1500),
    messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }]
  };
  if (isClaude5) {
    reqBody.reasoning = { effort, exclude: true };
  } else if (temperature !== undefined) {
    reqBody.temperature = temperature;
  }

  const r = await http.httpRequest({
    method: 'POST', url: 'https://openrouter.ai/api/v1/chat/completions',
    headers: { Authorization: 'Bearer ' + OR_KEY, 'Content-Type': 'application/json', 'HTTP-Referer': SITE_URL, 'X-Title': 'A TorTuga Demente' },
    body: reqBody,
    json: true
  });
  if (r?.error) throw new Error('OpenRouter error (' + model + '): ' + (r.error.message || JSON.stringify(r.error)));
  const c = r?.choices?.[0]?.message?.content;
  if (typeof c === 'string' && c.trim()) return c;
  if (Array.isArray(c)) {
    const joined = c.map(p => p?.text || '').join('\\n').trim();
    if (joined) return joined;
  }
  const fr = r?.choices?.[0]?.finish_reason || 'unknown';
  throw new Error('Empty OpenRouter response from ' + model + ' (finish_reason=' + fr + '): ' + JSON.stringify(r).slice(0, 400));
}

async function orEmbed(http, text) {
  try {
    const r = await http.httpRequest({
      method: 'POST', url: 'https://openrouter.ai/api/v1/embeddings',
      headers: { Authorization: 'Bearer ' + OR_KEY, 'Content-Type': 'application/json', 'HTTP-Referer': SITE_URL, 'X-Title': 'A TorTuga Demente' },
      body: { model: M_EMBED, input: String(text || '').slice(0, 4000) }, json: true
    });
    const v = r?.data?.[0]?.embedding;
    return Array.isArray(v) && v.length === 1536 ? v : null;
  } catch (_e) { return null; }
}

function pickVisualGuide(oldPrompt = '') {
  let usePhoto = Math.random() < 0.65;
  if (oldPrompt) {
    const wasIllus = /illustrat|cartoon|comic|drawing|caricature|paint|vector/i.test(String(oldPrompt));
    usePhoto = wasIllus;
  }
  if (usePhoto) {
    return 'STYLE: Candid deadpan press photojournalism (realistic 35mm documentary photograph, natural lighting, authentic textures, serious Reuters/AP news photo capturing an absurd situation, NOT an illustration or cartoon; use realistic unnamed stand-ins rather than real named faces). Vertical 4:5 portrait, subject in upper two-thirds, darker uncluttered negative space across the bottom third, strictly zero text, letters, logos, or watermarks.';
  }
  return 'STYLE: Bold editorial satirical illustration (high-craft magazine art direction, expressive visual gag, NOT generic clip-art). Vertical 4:5 portrait, subject in upper two-thirds, darker uncluttered negative space across the bottom third, strictly zero text, letters, logos, or watermarks.';
}

function cleanTags(tags) {
  return (Array.isArray(tags) ? tags : [])
    .map(t => String(t || '').trim().toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9à-ÿ_]/gi, ''))
    .filter(t => t && !['tortugademente', 'news', 'noticias'].includes(t))
    .slice(0, 2);
}

function buildSocialCaption({ socialCaption, editionNumber, hashtags, siteUrl, maxChars = 2200, includeHashtags = true, includeClickableUrl = true }) {
  const ed = Number(editionNumber || 1);
  const edLabel = 'ed. #' + String(ed).padStart(4, '0');
  const link = (siteUrl || SITE_URL).replace(/\\/+$/, '') + '/?ed=' + ed;
  const tagLine = [...cleanTags(hashtags).map(t => '#' + t), '#tortugademente', '#news', '#noticias'].join(' ');
  const body = String(socialCaption || '').replace(/Baseado em factos reais[^\\n]*/gi, '').replace(/El Chigüire Bipolar/gi, '').trim();
  const linkLine = includeClickableUrl ? link : ('Lê o artigo completo em ' + link);
  const full = [body, '', linkLine, ...(includeHashtags ? ['', tagLine] : []), '', edLabel].join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  if (!maxChars || full.length <= maxChars) return full;
  // Priority truncation layout: edition -> hashtags -> "..." -> as much caption + link as fits
  const prefix = [edLabel, ...(includeHashtags ? [tagLine] : []), '...'].join('\\n') + '\\n';
  const suffix = '\\n' + link;
  const budget = maxChars - prefix.length - suffix.length;
  if (budget > 20) return (prefix + body.slice(0, budget - 1).trimEnd() + '…' + suffix).slice(0, maxChars);
  return (prefix + body.slice(0, Math.max(0, maxChars - prefix.length))).slice(0, maxChars);
}

function parseRss(xml, outlet, cat) {
  const out = [], s = String(xml || '');
  const blocks = s.match(/<item[\\s\\S]*?<\\/item>/gi) || s.match(/<entry[\\s\\S]*?<\\/entry>/gi) || [];
  for (const b of blocks.slice(0, 12)) {
    const pick = (tag) => {
      const m = b.match(new RegExp('<' + tag + '(?:\\\\s[^>]*)?>([\\\\s\\\\S]*?)<\\\\/' + tag + '>', 'i'));
      return m ? m[1].replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim() : '';
    };
    const title = pick('title');
    let link = pick('link');
    if (!link) { const lm = b.match(/<link[^>]+href=["']([^"']+)["']/i); if (lm) link = lm[1].trim(); }
    const desc = pick('description') || pick('summary') || '';
    if (title && /^https?:\\/\\//i.test(link)) out.push({ source_outlet: outlet, default_category: cat, original_title: title, source_url: link, summary: desc.slice(0, 400) });
  }
  return out;
}

async function publishSinglePlatform(http, { platform, state, d, edNum, edPad, finalCardUrl, siteUrl }) {
  const headline = (d.edited_headline || d.ai_headline || '').slice(0, 110);
  const base = { socialCaption: d.social_caption || d.ig_caption || d.lead_paragraph || headline, editionNumber: edNum, hashtags: d.hashtags || [], siteUrl };
  const fbApi = 'https://graph.facebook.com/v25.0';
  const metaTok = state.meta_system_user_token || state.ig_access_token || $env.META_SYSTEM_USER_TOKEN;
  const fbTok = state.fb_page_access_token || $env.FB_PAGE_ACCESS_TOKEN;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  if (platform === 'ig_feed') {
    if (!state.ig_user_id || !metaTok) throw new Error('Instagram credentials missing in system_state');
    const cap = buildSocialCaption({ ...base, maxChars: 2150, includeClickableUrl: false });
    const c = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.ig_user_id + '/media', headers: { Authorization: 'Bearer ' + metaTok, 'Content-Type': 'application/json' }, body: { image_url: finalCardUrl, caption: cap }, json: true });
    await sleep(4000);
    const p = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.ig_user_id + '/media_publish', headers: { Authorization: 'Bearer ' + metaTok, 'Content-Type': 'application/json' }, body: { creation_id: String(c.id) }, json: true });
    let link = null;
    try { const m = await http.httpRequest({ method: 'GET', url: fbApi + '/' + p.id + '?fields=permalink', headers: { Authorization: 'Bearer ' + metaTok }, json: true }); link = m.permalink || null; } catch (_e) {}
    return { ig_container_id: String(c.id), ig_media_id: String(p.id), ig_permalink: link };
  }
  if (platform === 'ig_story') {
    if (!state.ig_user_id || !metaTok) throw new Error('Instagram credentials missing');
    const c = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.ig_user_id + '/media', headers: { Authorization: 'Bearer ' + metaTok, 'Content-Type': 'application/json' }, body: { image_url: finalCardUrl, media_type: 'STORIES' }, json: true });
    await sleep(4000);
    const p = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.ig_user_id + '/media_publish', headers: { Authorization: 'Bearer ' + metaTok, 'Content-Type': 'application/json' }, body: { creation_id: String(c.id) }, json: true });
    return { ig_story_id: String(p.id) };
  }
  if (platform === 'fb_feed') {
    if (!state.fb_page_id || !fbTok) throw new Error('Facebook Page credentials missing');
    const cap = buildSocialCaption({ ...base, maxChars: 5000, includeClickableUrl: true });
    const up = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.fb_page_id + '/photos', headers: { Authorization: 'Bearer ' + fbTok, 'Content-Type': 'application/json' }, body: { url: finalCardUrl, published: false }, json: true });
    const fp = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.fb_page_id + '/feed', headers: { Authorization: 'Bearer ' + fbTok, 'Content-Type': 'application/json' }, body: { message: cap, attached_media: [{ media_fbid: String(up.id) }] }, json: true });
    return { fb_post_id: String(fp.id), fb_permalink: 'https://www.facebook.com/' + String(fp.id) };
  }
  if (platform === 'fb_story') {
    if (!state.fb_page_id || !fbTok) throw new Error('Facebook Page credentials missing');
    const up = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.fb_page_id + '/photos', headers: { Authorization: 'Bearer ' + fbTok, 'Content-Type': 'application/json' }, body: { url: finalCardUrl, published: false }, json: true });
    const st = await http.httpRequest({ method: 'POST', url: fbApi + '/' + state.fb_page_id + '/photo_stories', headers: { Authorization: 'Bearer ' + fbTok, 'Content-Type': 'application/json' }, body: { photo_id: String(up.id) }, json: true });
    return { fb_story_id: String(st.post_id || st.id || 'ok') };
  }
  if (platform === 'threads') {
    if (!state.threads_user_id || !state.threads_access_token) throw new Error('Threads credentials missing');
    const cap = buildSocialCaption({ ...base, maxChars: 495, includeClickableUrl: true });
    const tc = await http.httpRequest({ method: 'POST', url: 'https://graph.threads.net/v1.0/' + state.threads_user_id + '/threads', headers: { Authorization: 'Bearer ' + state.threads_access_token, 'Content-Type': 'application/json' }, body: { media_type: 'IMAGE', image_url: finalCardUrl, text: cap }, json: true });
    await sleep(4000);
    const tp = await http.httpRequest({ method: 'POST', url: 'https://graph.threads.net/v1.0/' + state.threads_user_id + '/threads_publish', headers: { Authorization: 'Bearer ' + state.threads_access_token, 'Content-Type': 'application/json' }, body: { creation_id: String(tc.id) }, json: true });
    let link = null;
    try { const tm = await http.httpRequest({ method: 'GET', url: 'https://graph.threads.net/v1.0/' + tp.id + '?fields=permalink', headers: { Authorization: 'Bearer ' + state.threads_access_token }, json: true }); link = tm.permalink || null; } catch (_e) {}
    return { threads_post_id: String(tp.id), threads_permalink: link };
  }
  if (platform === 'linkedin') {
    if (!state.linkedin_person_urn || !state.linkedin_access_token) throw new Error('LinkedIn URN or Access Token missing');
    const cap = buildSocialCaption({ ...base, maxChars: 2950, includeClickableUrl: true });
    const liH = { Authorization: 'Bearer ' + state.linkedin_access_token, 'Content-Type': 'application/json', 'Linkedin-Version': '202608', 'X-Restli-Protocol-Version': '2.0.0' };
    const init = await http.httpRequest({ method: 'POST', url: 'https://api.linkedin.com/rest/images?action=initializeUpload', headers: liH, body: { initializeUploadRequest: { owner: state.linkedin_person_urn } }, json: true });
    const uploadUrl = init?.value?.uploadUrl, imageUrn = init?.value?.image;
    if (!uploadUrl || !imageUrn) throw new Error('LinkedIn initializeUpload failed');
    const put = await http.httpRequest({ method: 'POST', url: NR_URL + '/internal/linkedin-upload', headers: { 'Content-Type': 'application/json', 'X-TorTuga-Secret': WH_SECRET }, body: { uploadUrl, accessToken: state.linkedin_access_token, imageUrl: finalCardUrl }, json: true, timeout: 60000 });
    if (!put?.ok) throw new Error(put?.error || 'LinkedIn binary PUT failed');
    const pr = await http.httpRequest({
      method: 'POST', url: 'https://api.linkedin.com/rest/posts', headers: liH, returnFullResponse: true, json: true,
      body: { author: state.linkedin_person_urn, commentary: cap, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, content: { media: { id: imageUrn } }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }
    });
    const urn = pr?.headers?.['x-restli-id'] || pr?.headers?.['X-RestLi-Id'] || 'published';
    return { linkedin_post_id: String(urn), linkedin_permalink: String(urn).startsWith('urn:') ? ('https://www.linkedin.com/feed/update/' + encodeURIComponent(urn)) : null };
  }
  if (platform === 'tiktok') {
    if (!state.tiktok_access_token) throw new Error('TikTok access token missing');
    const cap = buildSocialCaption({ ...base, maxChars: 2150, includeClickableUrl: true });
    const photoUrl = $env.NEWSROOM_PUBLIC_URL ? (String($env.NEWSROOM_PUBLIC_URL).replace(/\\/+$/, '') + '/tiktok-media/ed_' + edPad + '.jpg') : finalCardUrl;
    const tt = await http.httpRequest({
      method: 'POST', url: 'https://open.tiktokapis.com/v2/post/publish/content/init/',
      headers: { Authorization: 'Bearer ' + state.tiktok_access_token, 'Content-Type': 'application/json; charset=UTF-8' },
      body: { post_info: { title: headline.slice(0, 90), description: cap }, source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: [photoUrl] }, post_mode: 'MEDIA_UPLOAD', media_type: 'PHOTO' },
      json: true
    });
    if (tt?.error?.code && tt.error.code !== 'ok') throw new Error(tt.error.message || tt.error.code);
    return { tiktok_publish_id: String(tt?.data?.publish_id || 'inbox'), tiktok_status: 'inbox_draft' };
  }
  throw new Error('Unknown platform: ' + platform);
}
`;

function makeWf({ id, name, nodes, connections }) {
  return {
    id, name, active: false, nodes, connections,
    settings: { executionOrder: 'v1', timezone: 'Europe/Lisbon', saveDataErrorExecution: 'all', saveDataSuccessExecution: 'none' },
    meta: { instanceId: 'tortuga-v2.1' }
  };
}

// ============================================================================
// WORKFLOW 01: VISUAL FACTORY (05:30 & 13:30 Lisbon, 2/batch = 4/day + Webhook)
// ============================================================================
const wf01Code = `
${SHARED}
const inc = $input.first()?.json || {};
const body = inc.body || inc;
const jobId = body.job_id || null;
const runSrc = inc.headers ? 'Manual' : 'Scheduled';
let stageIdx = 0;
try {
  if (inc.headers) assertAuth(inc.headers);
  const stRows = await sbRest(this.helpers, 'system_state?id=eq.1&select=*');
  if (stRows?.[0]?.is_paused) {
    const pauseNote = stRows[0].paused_reason || 'Kill-Switch is active';
    await finishJob(this.helpers, jobId, 'Skipped — ' + pauseNote);
    await logNotif(this.helpers, {
      level: 'warning',
      source: 'visual_factory',
      title: '[' + runSrc + '] Visual Factory skipped (Kill-Switch paused)',
      details: 'Reason: ' + pauseNote + '\\nUnpause the Kill-Switch in the topbar to resume automatic 05:30 & 13:30 batches.'
    });
    return [{ json: { ok: true, skipped: true } }];
  }
  const batchSize = Math.min(Math.max(Number($env.BATCH_SIZE || 2), 1), 4);
  await setJob(this.helpers, jobId, 0, 'Fetching 12 RSS feeds + Google Trends PT...');

  const FEEDS = [
    { url: 'https://www.rtp.pt/noticias/rss', outlet: 'RTP', cat: 'Nacionais' },
    { url: 'https://feeds.feedburner.com/PublicoRSS', outlet: 'Público', cat: 'Nacionais' },
    { url: 'https://feeds.feedburner.com/obs-ultimas', outlet: 'Observador', cat: 'Política' },
    { url: 'https://cnnportugal.iol.pt/rss.xml', outlet: 'CNN Portugal', cat: 'Nacionais' },
    { url: 'https://www.cmjornal.pt/rss', outlet: 'Correio da Manhã', cat: 'Gente' },
    { url: 'https://www.lapatilla.com/feed/', outlet: 'La Patilla', cat: 'Internacionais' },
    { url: 'https://g1.globo.com/dynamo/rss2.xml', outlet: 'G1', cat: 'Internacionais' },
    { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', outlet: 'BBC World', cat: 'Internacionais' },
    { url: 'https://www.abola.pt/rss-articles.xml', outlet: 'A Bola', cat: 'Desporto' },
    { url: 'https://www.noticiasaominuto.com/rss/politica', outlet: 'Notícias ao Minuto', cat: 'Política' },
    { url: 'https://www.noticiasaominuto.com/rss/fama', outlet: 'Notícias ao Minuto', cat: 'Gente' },
    { url: 'https://www.noticiasaominuto.com/rss/cultura', outlet: 'Notícias ao Minuto', cat: 'Espetáculo' }
  ];
  const feedStats = { ok: 0, failed: [], parsed: 0 };
  const buckets = await Promise.all(FEEDS.map(async f => {
    try {
      const xml = await this.helpers.httpRequest({
        method: 'GET',
        url: f.url,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TorTugaNewsBot/2.1)',
          Accept: 'application/rss+xml, application/xml, text/xml, */*'
        },
        json: false,
        timeout: 12000
      });
      const items = parseRss(xml, f.outlet, f.cat);
      if (items.length) feedStats.ok++;
      feedStats.parsed += items.length;
      return items;
    } catch (e) {
      feedStats.failed.push(f.outlet + ': ' + errMsg(e).slice(0, 80));
      return [];
    }
  }));
  let trends = [];
  try {
    trends = parseRss(await this.helpers.httpRequest({ method: 'GET', url: 'https://trends.google.com/trending/rss?geo=PT', json: false, timeout: 10000 }), 'Trends', 'Nacionais').map(x => x.original_title).slice(0, 12);
  } catch (_e) {}

  const [seen, recent, pbs] = await Promise.all([
    sbRest(this.helpers, 'articles?select=source_url&order=created_at.desc&limit=300'),
    sbRest(this.helpers, 'drafts?select=category,approval_status,article:articles(source_outlet)&order=created_at.desc&limit=40'),
    sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1')
  ]);
  const seenUrls = new Set((seen || []).map(a => String(a.source_url || '').trim()));
  const rules = pbs?.[0]?.rules_markdown || 'Sátira lusófona deadpan, humor seco, sem calão pesado.';

  // Strict 5-run category & source diversity cooldown
  const activeHist = (recent || []).filter(d => !['rejected', 'rerolled'].includes(d.approval_status));
  const blockedCats = [], blockedOutlets = [];
  const lastPub = activeHist.find(d => d.approval_status === 'published');
  if (lastPub?.category) blockedCats.push(lastPub.category);
  if (lastPub?.article?.source_outlet) blockedOutlets.push(lastPub.article.source_outlet);
  for (const d of activeHist) {
    if (d.category && !blockedCats.includes(d.category) && blockedCats.length < 4) blockedCats.push(d.category);
    const o = d.article?.source_outlet;
    if (o && !blockedOutlets.includes(o) && blockedOutlets.length < 5) blockedOutlets.push(o);
  }
  const allowedCats = CATS.filter(c => !blockedCats.includes(c));
  const effCats = allowedCats.length >= batchSize ? allowedCats : CATS;

  // Round-robin interleave across shuffled outlets (never let 1 fast RSS dominate)
  const byOutlet = new Map();
  for (const list of buckets) {
    for (const it of list) {
      if (seenUrls.has(it.source_url)) continue;
      if (!byOutlet.has(it.source_outlet)) byOutlet.set(it.source_outlet, []);
      if (byOutlet.get(it.source_outlet).length < 4) byOutlet.get(it.source_outlet).push(it);
    }
  }
  const allOutlets = [...byOutlet.keys()].sort(() => Math.random() - 0.5);
  const freshOutlets = allOutlets.filter(k => !blockedOutlets.includes(k));
  const useOutlets = freshOutlets.length >= 4 ? freshOutlets : allOutlets;
  let pool = [];
  for (let r = 0; r < 3; r++) {
    for (const k of useOutlets) { const arr = byOutlet.get(k) || []; if (arr[r]) pool.push(arr[r]); }
  }
  pool = pool.slice(0, 36);
  if (!pool.length) {
    const diag = 'Trigger: ' + runSrc + '\\nFeeds OK: ' + feedStats.ok + '/' + FEEDS.length + ', parsed items: ' + feedStats.parsed + ', seen DB URLs: ' + seenUrls.size + (feedStats.failed.length ? '\\nFailed feeds:\\n' + feedStats.failed.join('\\n') : '');
    await finishJob(this.helpers, jobId, 'No unseen RSS stories (' + feedStats.ok + '/' + FEEDS.length + ' feeds, ' + feedStats.parsed + ' parsed)');
    await logNotif(this.helpers, {
      level: 'warning',
      source: 'visual_factory',
      title: '[' + runSrc + '] Visual Factory found 0 unseen RSS stories (' + feedStats.ok + '/' + FEEDS.length + ' feeds)',
      details: diag
    });
    return [{ json: { ok: true, created: 0, feedStats } }];
  }

  stageIdx = 1;
  await setJob(this.helpers, jobId, 1, 'Gate 1 scoring ' + pool.length + ' diverse articles...');
  const g1 = parseJson(await orChat(this.helpers, {
    model: M_UTIL, temperature: 0.3,
    system: 'És o Chefe de Redação de "A TorTuga Demente". Devolve APENAS JSON válido.',
    user: 'Seleciona EXATAMENTE ' + batchSize + ' notícias com maior potencial satírico.\\nREGRAS:\\n1. BLOQUEIA mortes, crimes violentos, acidentes fatais ou tragédias.\\n2. Usa APENAS categorias permitidas: ' + effCats.join(', ') + ' (categorias e jornais DISTINTOS entre si).\\n3. Trends PT: ' + (trends.join(' | ') || 'N/A') + '.\\nCandidatos:\\n' + JSON.stringify(pool.map((c, i) => ({ idx: i, outlet: c.source_outlet, cat_hint: c.default_category, title: c.original_title }))) + '\\nJSON: {"selected":[{"idx":0,"category":"...","region_focus":"PT|BR|Global","target_variant":"pt-PT|pt-BR|neutral-PT"}]}'
  }));

  // Enforce distinct outlets & distinct categories in code too
  const picks = [], usedCats = new Set(), usedOut = new Set();
  for (const p of (g1.selected || [])) {
    const src = pool[p.idx];
    if (!src) continue;
    const cat = effCats.includes(p.category) ? p.category : (effCats.find(c => !usedCats.has(c)) || CATS[0]);
    if (usedOut.has(src.source_outlet) && picks.length > 0) continue;
    usedCats.add(cat); usedOut.add(src.source_outlet);
    picks.push({ ...p, src, cat });
    if (picks.length >= batchSize) break;
  }

  const created = [];
  for (let i = 0; i < picks.length; i++) {
    const { src, cat, region_focus = 'PT', target_variant = 'pt-PT' } = picks[i];
    stageIdx = 2;
    await setJob(this.helpers, jobId, 2, 'Writers Room (' + (i + 1) + '/' + picks.length + '): ' + cat + ' — ' + src.source_outlet);

    let txt = src.summary || src.original_title;
    try {
      const sc = await this.helpers.httpRequest({ method: 'GET', url: 'https://r.jina.ai/' + src.source_url, headers: { Accept: 'text/plain' }, json: false, timeout: 15000 });
      if (sc && String(sc).length > 150) txt = String(sc).slice(0, 5000);
    } catch (_e) {}

    const facts = parseJson(await orChat(this.helpers, {
      model: M_UTIL, temperature: 0.2,
      system: 'Extrai factos verificáveis em português. Devolve APENAS JSON válido.',
      user: 'Artigo (' + src.source_outlet + '): ' + src.original_title + '\\n' + txt + '\\nJSON: {"verified_facts":["..."],"absurd_hook":"..."}'
    }));

    const emb = await orEmbed(this.helpers, src.original_title + ' ' + (facts.absurd_hook || ''));
    let fs = { hall_of_fame: [], hall_of_shame: [] };
    if (emb) {
      try { fs = await sbRest(this.helpers, 'rpc/match_few_shot_examples', { method: 'POST', body: { p_embedding: '[' + emb.join(',') + ']', p_category: cat, p_variant: target_variant }, prefer: null }) || fs; } catch (_e) {}
    }

    const draft = parseJson(await orChat(this.helpers, {
      model: M_COMEDY, temperature: 0.85, maxTokens: 2000,
      system: 'És a sala de guionistas de "A TorTuga Demente".\\nPLAYBOOK:\\n' + rules + '\\nHALL OF FAME: ' + JSON.stringify(fs.hall_of_fame) + '\\nHALL OF SHAME (erros de execução/comédia, NÃO do tema): ' + JSON.stringify(fs.hall_of_shame) + '\\nNUNCA menciones "El Chigüire Bipolar" nem "Baseado em factos reais". Variante: ' + target_variant + '. Devolve APENAS JSON válido.',
      user: 'Categoria: ' + cat + '\\nFact Sheet: ' + JSON.stringify(facts) + '\\nVisual Direction: ' + pickVisualGuide() + '\\nEscreve JSON:\\n{"headline":"manchete satírica máx 105 chars","full_article_body":"artigo cómico completo 2-3 parágrafos (~150 palavras) SEM hashtags","social_caption":"versão curta e punchy máx 240 chars SEM link/hashtags/ed.","hashtags":["tag1","tag2"],"comedy_device":"...","image_prompt":"English 4:5 portrait prompt strictly following Visual Direction above, bottom negative space, zero text"}'
    }));

    const [savedArt] = await sbRest(this.helpers, 'articles', {
      method: 'POST',
      body: { source_url: src.source_url, source_outlet: src.source_outlet, original_title: src.original_title, scraped_markdown: txt.slice(0, 3000), region_focus, status: 'drafted' }
    });
    const headline = String(draft.headline || '').slice(0, 110);
    const [savedDraft] = await sbRest(this.helpers, 'drafts', {
      method: 'POST',
      body: {
        article_id: savedArt.id, category: cat, fact_sheet: facts, pitched_angles: [headline],
        ai_headline: headline, ai_original_headline: headline,
        lead_paragraph: draft.full_article_body, full_article_body: draft.full_article_body,
        social_caption: String(draft.social_caption || '').slice(0, 340),
        ig_caption: String(draft.social_caption || '').slice(0, 340),
        hashtags: cleanTags(draft.hashtags), comedy_device: draft.comedy_device || 'ironia',
        region_focus, language_variant: target_variant, image_prompt: draft.image_prompt,
        approval_status: 'pending', edition_number: null,
        ...(emb ? { embedding: '[' + emb.join(',') + ']' } : {})
      }
    });

    stageIdx = 3;
    await setJob(this.helpers, jobId, 3, 'Generating artwork (' + (i + 1) + '/' + picks.length + ') via OpenRouter...');
    stageIdx = 4;
    const rendered = await renderViaNewsroom(this.helpers, {
      draftId: savedDraft.id, prompt: draft.image_prompt, headline, category: cat, editionNumber: null, generateImage: true
    });
    await sbRest(this.helpers, 'drafts?id=eq.' + savedDraft.id, { method: 'PATCH', body: { card_image_url: rendered.card_url } });
    created.push({ id: savedDraft.id, category: cat, headline, card_image_url: rendered.card_url });
  }

  if (!created.length) {
    const diag = 'Trigger: ' + runSrc + '\\nFeeds OK: ' + feedStats.ok + '/' + FEEDS.length + ' (' + pool.length + ' unseen candidates)\\nAllowed categories: ' + effCats.join(', ') + '\\nGate 1 selected: ' + JSON.stringify(g1.selected || []);
    await finishJob(this.helpers, jobId, 'Gate 1 selected 0 drafts from ' + pool.length + ' stories');
    await logNotif(this.helpers, {
      level: 'warning',
      source: 'visual_factory',
      title: '[' + runSrc + '] Visual Factory generated 0 drafts (Gate 1 filtered all)',
      details: diag
    });
    return [{ json: { ok: true, created: 0 } }];
  }

  const okDetails = 'Trigger: ' + runSrc + ' · Feeds OK: ' + feedStats.ok + '/' + FEEDS.length + ' (' + pool.length + ' unseen)\\n' + created.map(c => '• [' + c.category + '] ' + c.headline).join('\\n');
  await finishJob(this.helpers, jobId, 'Generated ' + created.length + ' fresh draft(s)!', created[0]?.id || null);
  await logNotif(this.helpers, { level: 'success', source: 'visual_factory', title: '[' + runSrc + '] Generated ' + created.length + ' new draft(s)', details: okDetails, draftId: created[0]?.id || null });
  return [{ json: { ok: true, created: created.length, drafts: created } }];
} catch (err) {
  const m = errMsg(err);
  await failJob(this.helpers, jobId, stageIdx, 'Visual Factory failed', m);
  await logNotif(this.helpers, { level: 'error', source: 'visual_factory', title: '[' + runSrc + '] Visual Factory failed: ' + m.slice(0, 110), details: m });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf01 = makeWf({
  id: 'tortugaV2VisualFactory', name: '01_TorTuga_v2_Visual_Factory',
  nodes: [
    { id: 's1', name: 'Schedule: 05:30 & 13:30 Lisbon', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [180, 200], parameters: { rule: { interval: [{ field: 'cronExpression', expression: '30 5,13 * * *' }] } } },
    { id: 'w1', name: 'Webhook: Manual Trigger Factory', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [180, 400], webhookId: 'tortuga-trigger-factory', parameters: { httpMethod: 'POST', path: 'tortuga/trigger-factory', responseMode: 'onReceived', options: {} } },
    { id: 'c1', name: 'Code: Run OpenRouter Visual Factory', type: 'n8n-nodes-base.code', typeVersion: 2, position: [520, 300], parameters: { mode: 'runOnceForAllItems', jsCode: wf01Code } }
  ],
  connections: {
    'Schedule: 05:30 & 13:30 Lisbon': { main: [[{ node: 'Code: Run OpenRouter Visual Factory', type: 'main', index: 0 }]] },
    'Webhook: Manual Trigger Factory': { main: [[{ node: 'Code: Run OpenRouter Visual Factory', type: 'main', index: 0 }]] }
  }
});

// ============================================================================
// WORKFLOW 02: NEWSROOM CONTROL API (/create, /edit-headline, /reroll, /retry-platform)
// ============================================================================
const wf02Create = `
${SHARED}
const inc = $input.first()?.json || {};
const b = inc.body || inc;
const jobId = b.job_id || null;
let stageIdx = 0;
try {
  assertAuth(inc.headers);
  const rawPrompt = String(b.prompt || '').replace(/^<|>$/g, '').trim();
  const customSourceName = String(b.source_name || '').trim();
  const customSourceUrl = String(b.source_url || '').trim();
  if (!rawPrompt && !customSourceUrl) throw new Error('Prompt or Source URL is required');

  const forcedCat = CATS.includes(b.category) ? b.category : null;
  const isPriority = b.is_manual_priority !== false;
  const effectiveUrl = /^https?:\\/\\//i.test(customSourceUrl) ? customSourceUrl : (/^https?:\\/\\//i.test(rawPrompt) ? rawPrompt : '');

  await setJob(this.helpers, jobId, 0, effectiveUrl ? ('Reading source: ' + effectiveUrl) : 'Preparing manual prompt...');
  let scraped = rawPrompt;
  let sourceOutlet = customSourceName || 'Manual Prompt';
  if (effectiveUrl) {
    if (!customSourceName) { try { sourceOutlet = new URL(effectiveUrl).hostname.replace(/^www\\./i, ''); } catch (_e) {} }
    try {
      const sc = await this.helpers.httpRequest({ method: 'GET', url: 'https://r.jina.ai/' + effectiveUrl, headers: { Accept: 'text/plain' }, json: false, timeout: 15000 });
      if (sc && String(sc).length > 100) scraped = (rawPrompt ? ('Nota do editor: ' + rawPrompt + '\\n\\n') : '') + String(sc).slice(0, 5000);
    } catch (_e) {}
  }

  stageIdx = 1;
  await setJob(this.helpers, jobId, 1, 'Writers Room pitching headline, article & caption...');
  const pbs = await sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1');
  const rules = pbs?.[0]?.rules_markdown || 'Sátira lusófona deadpan.';
  const emb = await orEmbed(this.helpers, rawPrompt + ' ' + scraped.slice(0, 500));
  let fs = { hall_of_fame: [], hall_of_shame: [] };
  if (emb) { try { fs = await sbRest(this.helpers, 'rpc/match_few_shot_examples', { method: 'POST', body: { p_embedding: '[' + emb.join(',') + ']', p_category: forcedCat }, prefer: null }) || fs; } catch (_e) {} }

  const pitch = parseJson(await orChat(this.helpers, {
    model: M_COMEDY, temperature: 0.88, maxTokens: 2000,
    system: 'És a sala de guionistas de "A TorTuga Demente". PLAYBOOK: ' + rules + '\\nHALL OF FAME: ' + JSON.stringify(fs.hall_of_fame) + '\\nNUNCA menciones "El Chigüire Bipolar" nem "Baseado em factos reais". Devolve APENAS JSON válido.',
    user: 'Input: ' + scraped + '\\nCategoria: ' + (forcedCat || ('escolhe entre: ' + CATS.join(', '))) + '\\nVisual Direction: ' + pickVisualGuide() + '\\nJSON: {"category":"...","language_variant":"pt-PT|pt-BR|neutral-PT","headline":"máx 105 chars","full_article_body":"2-3 parágrafos completos (~150 palavras) SEM hashtags","social_caption":"versão curta punchy máx 240 chars SEM link/hashtags/ed.","hashtags":["tag1","tag2"],"comedy_device":"...","image_prompt":"English 4:5 portrait prompt strictly following Visual Direction above, bottom negative space, zero text"}'
  }));

  const finalCat = forcedCat || (CATS.includes(pitch.category) ? pitch.category : 'Gente');
  const headline = String(pitch.headline || '').slice(0, 110);
  const artUrl = effectiveUrl || ('manual://' + Date.now());
  let savedArt = null;
  if (effectiveUrl) {
    const existingArts = await sbRest(this.helpers, 'articles?source_url=eq.' + encodeURIComponent(artUrl) + '&select=*&limit=1');
    if (existingArts?.[0]) {
      savedArt = existingArts[0];
      if (customSourceName && customSourceName !== savedArt.source_outlet) {
        await sbRest(this.helpers, 'articles?id=eq.' + encodeURIComponent(savedArt.id), {
          method: 'PATCH',
          body: { source_outlet: customSourceName }
        });
      }
    }
  }
  if (!savedArt) {
    [savedArt] = await sbRest(this.helpers, 'articles', {
      method: 'POST',
      body: { source_url: artUrl, source_outlet: sourceOutlet, original_title: (rawPrompt || effectiveUrl).slice(0, 200), scraped_markdown: scraped.slice(0, 3000), region_focus: 'PT', status: 'drafted' }
    });
  }
  const [savedDraft] = await sbRest(this.helpers, 'drafts', {
    method: 'POST',
    body: {
      article_id: savedArt.id, category: finalCat, region_focus: 'PT',
      fact_sheet: { manual_prompt: rawPrompt, source_name: sourceOutlet, source_url: effectiveUrl || null },
      pitched_angles: [headline], ai_headline: headline, ai_original_headline: headline,
      lead_paragraph: pitch.full_article_body, full_article_body: pitch.full_article_body,
      social_caption: String(pitch.social_caption || '').slice(0, 340),
      ig_caption: String(pitch.social_caption || '').slice(0, 340),
      hashtags: cleanTags(pitch.hashtags), comedy_device: pitch.comedy_device || 'manual',
      language_variant: pitch.language_variant || 'pt-PT', image_prompt: pitch.image_prompt,
      is_manual_priority: isPriority, approval_status: 'pending', edition_number: null,
      ...(emb ? { embedding: '[' + emb.join(',') + ']' } : {})
    }
  });

  stageIdx = 2;
  await setJob(this.helpers, jobId, 2, 'Generating artwork & rendering 4:5 card...');
  const rendered = await renderViaNewsroom(this.helpers, {
    draftId: savedDraft.id, prompt: pitch.image_prompt, headline, category: finalCat, editionNumber: null, generateImage: true
  });
  stageIdx = 3;
  await setJob(this.helpers, jobId, 3, 'Uploading final card...');
  await sbRest(this.helpers, 'drafts?id=eq.' + savedDraft.id, { method: 'PATCH', body: { card_image_url: rendered.card_url } });

  await finishJob(this.helpers, jobId, 'Manual draft ready: ' + headline, savedDraft.id);
  await logNotif(this.helpers, { level: 'success', source: 'studio', title: 'Manual draft created: ' + headline, draftId: savedDraft.id });
  return [{ json: { ok: true, draft_id: savedDraft.id, headline, card_image_url: rendered.card_url } }];
} catch (err) {
  const m = errMsg(err);
  await failJob(this.helpers, jobId, stageIdx, 'Studio /create failed', m);
  await logNotif(this.helpers, { level: 'error', source: 'studio', title: 'Studio creation failed: ' + m.slice(0, 120), details: m });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf02Edit = `
${SHARED}
const inc = $input.first()?.json || {};
const b = inc.body || inc;
const jobId = b.job_id || null;
let stageIdx = 0;
try {
  assertAuth(inc.headers);
  const id = String(b.draft_id || '').trim();
  const newHeadline = String(b.new_headline || '').trim().slice(0, 110);
  if (!id || !newHeadline) throw new Error('draft_id and new_headline are required');

  const rows = await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(id) + '&select=*');
  const d = rows?.[0];
  if (!d) throw new Error('Draft not found');

  await setJob(this.helpers, jobId, 0, 'Saving text edits to Supabase...');
  const patch = { ai_headline: newHeadline, edited_headline: newHeadline };
  if (b.new_social_caption !== undefined) {
    const sc = String(b.new_social_caption).trim().slice(0, 340);
    patch.social_caption = sc; patch.ig_caption = sc;
  }
  if (b.new_article_body !== undefined) {
    const ab = String(b.new_article_body).trim().slice(0, 2000);
    patch.full_article_body = ab; patch.lead_paragraph = ab;
  }
  if (Array.isArray(b.new_hashtags)) patch.hashtags = cleanTags(b.new_hashtags);

  if (d.article_id && (b.new_source_name !== undefined || b.new_source_url !== undefined)) {
    const newUrl = String(b.new_source_url || '').trim();
    const newName = String(b.new_source_name || '').trim();
    const hasHttp = newUrl.startsWith('http://') || newUrl.startsWith('https://');
    const targetUrl = hasHttp ? newUrl : ('manual://' + d.id);

    let resolvedOutlet = newName;
    if (!resolvedOutlet && hasHttp) {
      try { resolvedOutlet = new URL(newUrl).hostname.replace(/^www\\./i, ''); } catch (_e) {}
    } else if (!resolvedOutlet && b.new_source_url !== undefined) {
      resolvedOutlet = 'Manual Prompt';
    }

    // If another article row already owns this URL, point this draft to it instead of triggering 23505
    let relinked = false;
    if (b.new_source_url !== undefined) {
      const dupes = await sbRest(this.helpers, 'articles?source_url=eq.' + encodeURIComponent(targetUrl) + '&select=id,source_outlet&limit=1');
      const existing = dupes?.[0];
      if (existing && existing.id !== d.article_id) {
        patch.article_id = existing.id;
        relinked = true;
        if (newName && newName !== existing.source_outlet) {
          await sbRest(this.helpers, 'articles?id=eq.' + encodeURIComponent(existing.id), {
            method: 'PATCH',
            body: { source_outlet: newName }
          });
        }
      }
    }

    if (!relinked) {
      const artPatch = {};
      if (b.new_source_url !== undefined) artPatch.source_url = targetUrl;
      if (resolvedOutlet) artPatch.source_outlet = resolvedOutlet;
      if (Object.keys(artPatch).length) {
        await sbRest(this.helpers, 'articles?id=eq.' + encodeURIComponent(d.article_id), { method: 'PATCH', body: artPatch });
      }
    }
  }

  stageIdx = 1;
  await setJob(this.helpers, jobId, 1, 'Re-rendering 4:5 card over saved artwork...');
  let rendered;
  try {
    rendered = await renderViaNewsroom(this.helpers, { draftId: id, headline: newHeadline, category: d.category, editionNumber: d.edition_number ?? null, generateImage: false });
  } catch (_rawErr) {
    // If legacy raw_<id>.jpg was corrupt, auto-regenerate fresh artwork transparently!
    rendered = await renderViaNewsroom(this.helpers, { draftId: id, prompt: d.image_prompt || newHeadline, headline: newHeadline, category: d.category, editionNumber: d.edition_number ?? null, generateImage: true });
  }
  patch.card_image_url = rendered.card_url;
  await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: patch });

  await finishJob(this.helpers, jobId, 'Editing Bay saved & card re-rendered!', id);
  await logNotif(this.helpers, { level: 'success', source: 'editing_bay', title: 'Updated card: ' + newHeadline, draftId: id });
  return [{ json: { ok: true, draft_id: id, headline: newHeadline, card_image_url: rendered.card_url } }];
} catch (err) {
  const m = errMsg(err);
  await failJob(this.helpers, jobId, stageIdx, 'Editing Bay save failed', m, b.draft_id || null);
  await logNotif(this.helpers, { level: 'error', source: 'editing_bay', title: 'Edit save failed: ' + m.slice(0, 120), details: m, draftId: b.draft_id || null });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf02Reroll = `
${SHARED}
const inc = $input.first()?.json || {};
const b = inc.body || inc;
const jobId = b.job_id || null;
let stageIdx = 0;
try {
  assertAuth(inc.headers);
  const id = String(b.draft_id || '').trim();
  const mode = ['text', 'image', 'both'].includes(b.mode) ? b.mode : 'both';
  if (!id) throw new Error('draft_id is required');

  await setJob(this.helpers, jobId, 0, 'Loading draft (' + mode.toUpperCase() + ' reroll)...');
  const rows = await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(id) + '&select=*,article:articles(*)');
  const d = rows?.[0];
  if (!d) throw new Error('Draft not found');

  let headline = d.edited_headline || d.ai_headline;
  let imgPrompt = d.image_prompt || headline;
  const patch = {};

  if (mode === 'text' || mode === 'both') {
    stageIdx = 1;
    await setJob(this.helpers, jobId, 1, 'Writers Room crafting fresh satirical angle...');
    const pbs = await sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1');
    const pitch = parseJson(await orChat(this.helpers, {
      model: M_COMEDY, temperature: 0.92, maxTokens: 2000,
      system: 'És a sala de guionistas de "A TorTuga Demente". PLAYBOOK: ' + (pbs?.[0]?.rules_markdown || '') + '. Cria um ângulo COMPLETAMENTE DIFERENTE. Devolve APENAS JSON válido.',
      user: 'Notícia: ' + (d.article?.original_title || '') + ' — ' + String(d.article?.scraped_markdown || '').slice(0, 1500) + '\\nFact Sheet: ' + JSON.stringify(d.fact_sheet || {}) + '\\nManchete anterior (NÃO repitas): "' + headline + '"\\nCategoria: ' + d.category + '\\nVisual Direction: ' + pickVisualGuide(imgPrompt) + '\\nJSON: {"headline":"máx 105 chars","full_article_body":"2-3 parágrafos SEM hashtags","social_caption":"versão curta máx 240 chars SEM link/hashtags/ed.","hashtags":["tag1","tag2"],"comedy_device":"...","image_prompt":"fresh English 4:5 portrait prompt strictly following Visual Direction above, bottom negative space, zero text"}'
    }));
    headline = String(pitch.headline || headline).slice(0, 110);
    patch.ai_headline = headline;
    patch.edited_headline = null;
    patch.lead_paragraph = pitch.full_article_body;
    patch.full_article_body = pitch.full_article_body;
    patch.social_caption = String(pitch.social_caption || '').slice(0, 340);
    patch.ig_caption = patch.social_caption;
    patch.hashtags = cleanTags(pitch.hashtags);
    patch.comedy_device = pitch.comedy_device || 'reroll';
    if (mode === 'both' && pitch.image_prompt) { imgPrompt = pitch.image_prompt; patch.image_prompt = imgPrompt; }
  } else {
    stageIdx = 1;
    await setJob(this.helpers, jobId, 1, 'Crafting fresh visual concept for existing text...');
    const vp = parseJson(await orChat(this.helpers, {
      model: M_UTIL, maxTokens: 1500, effort: 'low',
      system: 'Create a brand-new satirical visual prompt in English matching the requested style. Return JSON only.',
      user: 'Headline: ' + headline + '\\nOld prompt (do something visually different): ' + imgPrompt + '\\nVisual Direction: ' + pickVisualGuide(imgPrompt) + '\\nJSON: {"image_prompt":"English 4:5 portrait prompt strictly following Visual Direction above, clean bottom negative space, zero text"}'
    }));
    imgPrompt = vp.image_prompt || imgPrompt;
    patch.image_prompt = imgPrompt;
  }

  const regenImage = (mode === 'image' || mode === 'both');
  stageIdx = 2;
  await setJob(this.helpers, jobId, 2, regenImage ? 'Generating fresh artwork via OpenRouter...' : 'Reusing existing artwork...');
  stageIdx = 3;
  await setJob(this.helpers, jobId, 3, 'Rendering 4:5 card via Satori & uploading...');
  let rendered;
  try {
    rendered = await renderViaNewsroom(this.helpers, { draftId: id, prompt: imgPrompt, headline, category: d.category, editionNumber: d.edition_number ?? null, generateImage: regenImage });
  } catch (e) {
    if (!regenImage) {
      // Auto-heal corrupt raw image if text-only reroll hit a broken legacy raw file
      rendered = await renderViaNewsroom(this.helpers, { draftId: id, prompt: imgPrompt, headline, category: d.category, editionNumber: d.edition_number ?? null, generateImage: true });
    } else { throw e; }
  }
  patch.card_image_url = rendered.card_url;
  await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: patch });

  await finishJob(this.helpers, jobId, 'Reroll (' + mode + ') complete!', id);
  await logNotif(this.helpers, { level: 'success', source: 'reroll', title: 'Reroll (' + mode + ') succeeded: ' + headline, draftId: id });
  return [{ json: { ok: true, draft_id: id, mode, headline, card_image_url: rendered.card_url } }];
} catch (err) {
  const m = errMsg(err);
  await failJob(this.helpers, jobId, stageIdx, 'Reroll failed', m, b.draft_id || null);
  await logNotif(this.helpers, { level: 'error', source: 'reroll', title: 'Reroll failed: ' + m.slice(0, 120), details: m, draftId: b.draft_id || null });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf02Retry = `
${SHARED}
const inc = $input.first()?.json || {};
const b = inc.body || inc;
const jobId = b.job_id || null;
let stageIdx = 0;
try {
  assertAuth(inc.headers);
  const id = String(b.draft_id || '').trim();
  const platform = String(b.platform || '').trim();
  if (!id || !platform) throw new Error('draft_id and platform are required');

  await setJob(this.helpers, jobId, 0, 'Loading published edition for ' + platform + ' retry...');
  const [[state], [d]] = await Promise.all([
    sbRest(this.helpers, 'system_state?id=eq.1&select=*'),
    sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(id) + '&select=*')
  ]);
  if (!d || !d.edition_number) throw new Error('Published edition not found');

  const edNum = Number(d.edition_number);
  const edPad = String(edNum).padStart(4, '0');
  const cardUrl = d.card_image_url || (SB_URL + '/storage/v1/object/public/cards/published/ed_' + edPad + '.jpg');

  stageIdx = 1;
  await setJob(this.helpers, jobId, 1, 'Retrying ' + platform.toUpperCase() + ' API...');
  const res = await publishSinglePlatform(this.helpers, { platform, state, d, edNum, edPad, finalCardUrl: cardUrl, siteUrl: state.public_site_url || SITE_URL });

  const nextErrs = { ...(d.platform_errors || {}) };
  delete nextErrs[platform];
  await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(id), {
    method: 'PATCH',
    body: { ...res, platform_errors: nextErrs, publish_error: Object.keys(nextErrs).length ? Object.entries(nextErrs).map(([k, v]) => k + ': ' + v).join(' | ') : null }
  });

  await finishJob(this.helpers, jobId, platform.toUpperCase() + ' retry succeeded for ed. #' + edPad, id);
  await logNotif(this.helpers, { level: 'success', source: 'retry_publish', title: platform.toUpperCase() + ' retry succeeded (ed. #' + edPad + ')', draftId: id });
  return [{ json: { ok: true, platform, result: res } }];
} catch (err) {
  const m = errMsg(err);
  try {
    const [d] = await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(b.draft_id) + '&select=platform_errors');
    const nextErrs = { ...(d?.platform_errors || {}), [b.platform]: m };
    await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(b.draft_id), { method: 'PATCH', body: { platform_errors: nextErrs } });
  } catch (_e) {}
  await failJob(this.helpers, jobId, stageIdx, 'Retry ' + b.platform + ' failed', m, b.draft_id || null);
  await logNotif(this.helpers, { level: 'error', source: 'retry_publish', title: 'Retry ' + b.platform + ' failed: ' + m.slice(0, 110), details: m, draftId: b.draft_id || null });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf02 = makeWf({
  id: 'tortugaV2NewsroomApi', name: '02_TorTuga_v2_Newsroom_API',
  nodes: [
    { id: 'wh-cr', name: 'Webhook: /create', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [160, 120], webhookId: 'tortuga-create', parameters: { httpMethod: 'POST', path: 'tortuga/create', responseMode: 'onReceived', options: {} } },
    { id: 'cd-cr', name: 'Code: Studio Create', type: 'n8n-nodes-base.code', typeVersion: 2, position: [460, 120], parameters: { mode: 'runOnceForAllItems', jsCode: wf02Create } },
    { id: 'wh-ed', name: 'Webhook: /edit-headline', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [160, 300], webhookId: 'tortuga-edit-headline', parameters: { httpMethod: 'POST', path: 'tortuga/edit-headline', responseMode: 'onReceived', options: {} } },
    { id: 'cd-ed', name: 'Code: Editing Bay Save', type: 'n8n-nodes-base.code', typeVersion: 2, position: [460, 300], parameters: { mode: 'runOnceForAllItems', jsCode: wf02Edit } },
    { id: 'wh-rr', name: 'Webhook: /reroll', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [160, 480], webhookId: 'tortuga-reroll', parameters: { httpMethod: 'POST', path: 'tortuga/reroll', responseMode: 'onReceived', options: {} } },
    { id: 'cd-rr', name: 'Code: 3-Mode Reroll', type: 'n8n-nodes-base.code', typeVersion: 2, position: [460, 480], parameters: { mode: 'runOnceForAllItems', jsCode: wf02Reroll } },
    { id: 'wh-rt', name: 'Webhook: /retry-platform', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [160, 660], webhookId: 'tortuga-retry-platform', parameters: { httpMethod: 'POST', path: 'tortuga/retry-platform', responseMode: 'onReceived', options: {} } },
    { id: 'cd-rt', name: 'Code: Retry Failed Platform', type: 'n8n-nodes-base.code', typeVersion: 2, position: [460, 660], parameters: { mode: 'runOnceForAllItems', jsCode: wf02Retry } }
  ],
  connections: {
    'Webhook: /create': { main: [[{ node: 'Code: Studio Create', type: 'main', index: 0 }]] },
    'Webhook: /edit-headline': { main: [[{ node: 'Code: Editing Bay Save', type: 'main', index: 0 }]] },
    'Webhook: /reroll': { main: [[{ node: 'Code: 3-Mode Reroll', type: 'main', index: 0 }]] },
    'Webhook: /retry-platform': { main: [[{ node: 'Code: Retry Failed Platform', type: 'main', index: 0 }]] }
  }
});

// ============================================================================
// WORKFLOW 03: OMNI-PUBLISHER (Binary-Safe Stamp + Structured Platform Errors)
// ============================================================================
const wf03Code = `
${SHARED}
let claimedDraftId = null;
try {
const isLive = String($env.IG_PUBLISH_MODE || 'live').toLowerCase() === 'live';
const claim = await sbRest(this.helpers, 'rpc/claim_due_queued_post', { method: 'POST', body: { p_is_live: isLive }, prefer: null });
if (!claim?.claimed || !claim?.draft) return [{ json: { claimed: false, reason: claim?.reason || 'No due posts' } }];

const d = claim.draft;
claimedDraftId = d.id;
const edNum = Number(d.edition_number || 1);
const edPad = String(edNum).padStart(4, '0');
const headline = (d.edited_headline || d.ai_headline || '').slice(0, 110);
const siteUrl = claim.public_site_url || SITE_URL;

let finalCardUrl;
try {
  let rendered;
  try {
    rendered = await renderViaNewsroom(this.helpers, { draftId: d.id, headline, category: d.category, editionNumber: edNum, generateImage: false, cardUploadPath: 'published/ed_' + edPad + '.jpg' });
  } catch (_rawErr) {
    // Auto-heal if raw_<id>.jpg was missing or corrupted by old n8n Buffer bug
    rendered = await renderViaNewsroom(this.helpers, { draftId: d.id, prompt: d.image_prompt || headline, headline, category: d.category, editionNumber: edNum, generateImage: true, cardUploadPath: 'published/ed_' + edPad + '.jpg' });
  }
  finalCardUrl = rendered.card_url;
} catch (err) {
  const m = 'Card stamp failed: ' + errMsg(err);
  await sbRest(this.helpers, 'rpc/mark_post_publish_failed', { method: 'POST', body: { p_draft_id: d.id, p_error: m }, prefer: null });
  await logNotif(this.helpers, { level: 'error', source: 'omni_publisher', title: 'Edition #' + edPad + ' card render failed', details: m, draftId: d.id });
  return [{ json: { ok: false, error: m } }];
}

const results = {
  ig_container_id: null, ig_media_id: null, ig_permalink: null, ig_story_id: null,
  fb_post_id: null, fb_permalink: null, fb_story_id: null,
  threads_post_id: null, threads_permalink: null,
  linkedin_post_id: null, linkedin_permalink: null,
  tiktok_publish_id: null, tiktok_status: null
};
const platErrors = {};
let successCount = 0;

// Run each network in parallel (Feed->Story stays sequential per Meta account) and skip already-checkpointed platforms
const lanes = [];
const igLane = [];
if (isLive && !d.ig_media_id && claim.ig_user_id && (claim.meta_system_user_token || claim.ig_access_token)) igLane.push('ig_feed');
if (isLive && !d.ig_story_id && claim.ig_story_enabled && claim.ig_user_id && (claim.meta_system_user_token || claim.ig_access_token)) igLane.push('ig_story');
if (igLane.length) lanes.push(igLane);

const fbLane = [];
if (isLive && !d.fb_post_id && claim.fb_page_id && claim.fb_page_access_token && String($env.FB_PUBLISH_ENABLED || 'true') === 'true') fbLane.push('fb_feed');
if (isLive && !d.fb_story_id && claim.fb_story_enabled && claim.fb_page_id && claim.fb_page_access_token && String($env.FB_PUBLISH_ENABLED || 'true') === 'true') fbLane.push('fb_story');
if (fbLane.length) lanes.push(fbLane);

if (isLive && !d.threads_post_id && claim.threads_user_id && claim.threads_access_token && String($env.THREADS_PUBLISH_ENABLED || 'true') === 'true') lanes.push(['threads']);
if (isLive && !d.linkedin_post_id && claim.linkedin_enabled && claim.linkedin_person_urn && claim.linkedin_access_token) lanes.push(['linkedin']);
if (isLive && !d.tiktok_publish_id && claim.tiktok_enabled && claim.tiktok_access_token) lanes.push(['tiktok']);

await Promise.all(lanes.map(async (lane) => {
  for (const plat of lane) {
    try {
      const r = await publishSinglePlatform(this.helpers, { platform: plat, state: claim, d, edNum, edPad, finalCardUrl, siteUrl });
      Object.assign(results, r);
      if (!['ig_story', 'fb_story'].includes(plat)) successCount++;
      try {
        await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(d.id), {
          method: 'PATCH',
          body: { ...r, card_image_url: finalCardUrl },
          prefer: 'return=minimal'
        });
      } catch (_cpErr) {}
    } catch (err) {
      platErrors[plat] = errMsg(err);
    }
  }
}));

const errSummary = Object.entries(platErrors).map(([k, v]) => k + ': ' + v).join('\\n');

if (!isLive || successCount > 0) {
  const errPipe = Object.keys(platErrors).length ? Object.entries(platErrors).map(([k, v]) => k + ': ' + v).join(' | ') : null;
  try {
    await sbRest(this.helpers, 'rpc/mark_post_published_v2', {
      method: 'POST', prefer: null,
      body: {
        p_draft_id: d.id, p_card_image_url: finalCardUrl,
        p_ig_container_id: results.ig_container_id, p_ig_media_id: results.ig_media_id, p_ig_permalink: results.ig_permalink, p_ig_story_id: results.ig_story_id,
        p_fb_post_id: results.fb_post_id, p_fb_permalink: results.fb_permalink, p_fb_story_id: results.fb_story_id,
        p_threads_post_id: results.threads_post_id, p_threads_permalink: results.threads_permalink,
        p_linkedin_post_id: results.linkedin_post_id, p_linkedin_permalink: results.linkedin_permalink,
        p_tiktok_publish_id: results.tiktok_publish_id, p_tiktok_status: results.tiktok_status,
        p_publish_error: errPipe,
        p_platform_errors: platErrors
      }
    });
  } catch (rpcErr) {
    // Direct PATCH fallback so a finalized post can NEVER stay stuck in 'publishing'
    await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(d.id), {
      method: 'PATCH',
      body: {
        queue_status: 'published',
        approval_status: 'published',
        published_at: new Date().toISOString(),
        card_image_url: finalCardUrl,
        ...results,
        publish_error: errPipe || ('RPC fallback: ' + errMsg(rpcErr)),
        platform_errors: platErrors
      },
      prefer: 'return=minimal'
    });
  }
  const okPlats = [
    results.ig_media_id && 'IG Feed',
    results.ig_story_id && 'IG Story',
    results.fb_post_id && 'FB Feed',
    results.fb_story_id && 'FB Story',
    results.threads_post_id && 'Threads',
    results.linkedin_post_id && 'LinkedIn',
    results.tiktok_publish_id && 'TikTok'
  ].filter(Boolean);
  const pubDetails = 'Headline: ' + headline + '\\nSucceeded: ' + (okPlats.length ? okPlats.join(', ') : (isLive ? 'None' : 'Dry-run')) + (errSummary ? '\\n\\nFailed:\\n' + errSummary : '') + '\\nCard: ' + finalCardUrl;
  await logNotif(this.helpers, {
    level: Object.keys(platErrors).length ? 'warning' : 'success',
    source: 'omni_publisher',
    title: '[Scheduled] Published ed. #' + edPad + ' (' + okPlats.length + ' OK' + (Object.keys(platErrors).length ? ', ' + Object.keys(platErrors).length + ' failed' : '') + ')',
    details: pubDetails,
    draftId: d.id
  });
  return [{ json: { ok: true, edition: edPad, successCount, platErrors } }];
}

await sbRest(this.helpers, 'rpc/mark_post_publish_failed', { method: 'POST', body: { p_draft_id: d.id, p_error: errSummary || 'All targets failed' }, prefer: null });
await logNotif(this.helpers, { level: 'error', source: 'omni_publisher', title: 'Publish failed on all platforms (edition rolled back)', details: errSummary, draftId: d.id });
return [{ json: { ok: false, rolled_back: true, platErrors } }];
} catch (fatalErr) {
  const m = errMsg(fatalErr);
  await logNotif(this.helpers, {
    level: 'error',
    source: 'omni_publisher',
    title: 'Omni-Publisher unexpected error: ' + m.slice(0, 110),
    details: m,
    draftId: claimedDraftId
  });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf03 = makeWf({
  id: 'tortugaV2OmniPublisher', name: '03_TorTuga_v2_Omni_Publisher',
  nodes: [
    { id: 's3', name: 'Schedule: Every 1 Minute', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [180, 260], parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 1 }] } } },
    { id: 'c3', name: 'Code: Stamp & Omni-Publish', type: 'n8n-nodes-base.code', typeVersion: 2, position: [500, 260], parameters: { mode: 'runOnceForAllItems', jsCode: wf03Code } }
  ],
  connections: { 'Schedule: Every 1 Minute': { main: [[{ node: 'Code: Stamp & Omni-Publish', type: 'main', index: 0 }]] } }
});

// ============================================================================
// WORKFLOW 04: SOCIAL TOKEN GUARD
// ============================================================================
const wf04Code = `
${SHARED}
try {
  const [state] = await sbRest(this.helpers, 'system_state?id=eq.1&select=*');
  if (!state) throw new Error('system_state row (id=1) not found');
  const patch = {}, okList = [], issues = [];

  if (state.meta_system_user_token) {
    try {
      await this.helpers.httpRequest({ method: 'GET', url: 'https://graph.facebook.com/v25.0/me?fields=id', headers: { Authorization: 'Bearer ' + state.meta_system_user_token }, json: true, timeout: 15000 });
      okList.push('Meta System User: valid ✓');
    } catch (e) { issues.push('Meta: ' + errMsg(e)); }
  }
  if (state.threads_access_token) {
    try {
      const tr = await this.helpers.httpRequest({ method: 'GET', url: 'https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=' + encodeURIComponent(state.threads_access_token), json: true, timeout: 15000 });
      if (tr?.access_token) { patch.threads_access_token = tr.access_token; okList.push('Threads: refreshed ✓'); }
      else { issues.push('Threads refresh: no access_token returned'); }
    } catch (e) { issues.push('Threads refresh: ' + errMsg(e)); }
  }
  if (state.tiktok_enabled && state.tiktok_refresh_token && $env.TIKTOK_CLIENT_KEY && $env.TIKTOK_CLIENT_SECRET) {
    try {
      const tt = await this.helpers.httpRequest({
        method: 'POST', url: 'https://open.tiktokapis.com/v2/oauth/token/', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_key: $env.TIKTOK_CLIENT_KEY, client_secret: $env.TIKTOK_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: state.tiktok_refresh_token }).toString(), json: true, timeout: 15000
      });
      if (tt?.access_token) { patch.tiktok_access_token = tt.access_token; if (tt.refresh_token) patch.tiktok_refresh_token = tt.refresh_token; okList.push('TikTok: refreshed ✓'); }
      else { issues.push('TikTok refresh: ' + JSON.stringify(tt).slice(0, 200)); }
    } catch (e) { issues.push('TikTok refresh: ' + errMsg(e)); }
  }
  if (Object.keys(patch).length) await sbRest(this.helpers, 'system_state?id=eq.1', { method: 'PATCH', body: patch });

  const detailLines = [...okList, ...(issues.length ? ['', 'Issues:', ...issues] : [])].join('\\n') || 'No social tokens configured.';
  await logNotif(this.helpers, {
    level: issues.length ? 'warning' : 'info',
    source: 'token_guard',
    title: issues.length
      ? '[Scheduled] Token Guard: ' + issues.length + ' issue(s) (' + okList.length + ' OK)'
      : '[Scheduled] Token Guard OK (' + okList.length + ' verified/refreshed)',
    details: detailLines
  });
  return [{ json: { ok: issues.length === 0, okList, issues } }];
} catch (err) {
  const m = errMsg(err);
  await logNotif(this.helpers, { level: 'error', source: 'token_guard', title: '[Scheduled] Token Guard crashed: ' + m.slice(0, 110), details: m });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf04 = makeWf({
  id: 'tortugaV2TokenGuard', name: '04_TorTuga_v2_Social_Token_Guard',
  nodes: [
    { id: 's4', name: 'Schedule: Every 12 Hours', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [180, 260], parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 12 }] } } },
    { id: 'c4', name: 'Code: Verify & Refresh Social Tokens', type: 'n8n-nodes-base.code', typeVersion: 2, position: [500, 260], parameters: { mode: 'runOnceForAllItems', jsCode: wf04Code } }
  ],
  connections: { 'Schedule: Every 12 Hours': { main: [[{ node: 'Code: Verify & Refresh Social Tokens', type: 'main', index: 0 }]] } }
});

// ============================================================================
// WORKFLOW 05: PHASE 4 INTELLIGENCE LOOP (Metrics Sync + Sunday Reflexion)
// ============================================================================
const wf05Harvest = `
${SHARED}
const inc = $input.first()?.json || {};
const jobId = (inc.body || inc).job_id || null;
const runSrc = inc.headers ? 'Manual' : 'Scheduled';
try {
  if (inc.headers) assertAuth(inc.headers);
  await setJob(this.helpers, jobId, 0, 'Pulling Insights from Meta & Threads...');
  const [state] = await sbRest(this.helpers, 'system_state?id=eq.1&select=*');
  const fbApi = 'https://graph.facebook.com/v25.0';
  const metaTok = state.meta_system_user_token || state.ig_access_token;
  const recentPub = await sbRest(this.helpers, 'drafts?approval_status=eq.published&ig_media_id=not.is.null&order=published_at.desc&limit=25&select=id,ig_media_id,published_at');
  let updated = 0, sumReach = 0, sumViews = 0, sumShares = 0, sumSaves = 0;
  const okList = [], issues = [];

  if (metaTok && Array.isArray(recentPub)) {
    for (const p of recentPub) {
      const age = (Date.now() - new Date(p.published_at).getTime()) / 3600000;
      const win = age >= 150 ? '7d' : age >= 60 ? '72h' : '24h';
      try {
        const ins = await this.helpers.httpRequest({ method: 'GET', url: fbApi + '/' + p.ig_media_id + '/insights?metric=views,reach,shares,saved,likes,comments', headers: { Authorization: 'Bearer ' + metaTok }, json: true, timeout: 15000 });
        const m = {}; for (const x of (ins?.data || [])) m[x.name] = Number(x?.values?.[0]?.value || 0);
        const reach = Math.max(m.reach || 0, 1);
        const vir = Number((((5 * (m.shares || 0)) + (3 * (m.saved || 0)) + (2 * (m.comments || 0)) + (m.likes || 0)) / reach * 100).toFixed(2));
        sumReach += (m.reach || 0); sumViews += (m.views || 0); sumShares += (m.shares || 0); sumSaves += (m.saved || 0);
        await sbRest(this.helpers, 'metrics', { method: 'POST', body: { draft_id: p.id, platform: 'instagram', snapshot_window: win, views: m.views || 0, reach: m.reach || 0, shares: m.shares || 0, saves: m.saved || 0, comments: m.comments || 0, likes: m.likes || 0, virality_score: vir } });
        await sbRest(this.helpers, 'drafts?id=eq.' + p.id, { method: 'PATCH', body: { virality_score: vir } });
        updated++;
      } catch (e) { issues.push('IG post ' + p.ig_media_id + ': ' + errMsg(e).slice(0, 120)); }
    }
  }
  if (metaTok && state.ig_user_id) {
    try {
      const a = await this.helpers.httpRequest({ method: 'GET', url: fbApi + '/' + state.ig_user_id + '?fields=followers_count,media_count', headers: { Authorization: 'Bearer ' + metaTok }, json: true, timeout: 15000 });
      await sbRest(this.helpers, 'account_metrics', { method: 'POST', body: { platform: 'instagram', followers: Number(a.followers_count || 0), posts_count: Number(a.media_count || 0), reach_30d: sumReach, views_30d: sumViews, shares_30d: sumShares, saves_30d: sumSaves } });
      okList.push('Instagram: ' + Number(a.followers_count || 0) + ' followers, ' + updated + ' posts');
    } catch (e) { issues.push('Instagram account: ' + errMsg(e)); }
  }
  if (state.fb_page_access_token && state.fb_page_id) {
    try {
      const a = await this.helpers.httpRequest({ method: 'GET', url: fbApi + '/' + state.fb_page_id + '?fields=followers_count,fan_count', headers: { Authorization: 'Bearer ' + state.fb_page_access_token }, json: true, timeout: 15000 });
      await sbRest(this.helpers, 'account_metrics', { method: 'POST', body: { platform: 'facebook', followers: Number(a.followers_count || a.fan_count || 0) } });
      okList.push('Facebook: ' + Number(a.followers_count || a.fan_count || 0) + ' followers');
    } catch (e) { issues.push('Facebook account: ' + errMsg(e)); }
  }
  if (state.threads_access_token && state.threads_user_id) {
    try {
      const ti = await this.helpers.httpRequest({ method: 'GET', url: 'https://graph.threads.net/v1.0/' + state.threads_user_id + '/threads_insights?metric=views,followers_count', headers: { Authorization: 'Bearer ' + state.threads_access_token }, json: true, timeout: 15000 });
      const tm = {}; for (const x of (ti?.data || [])) tm[x.name] = Number(x?.total_value?.value || x?.values?.[0]?.value || 0);
      await sbRest(this.helpers, 'account_metrics', { method: 'POST', body: { platform: 'threads', followers: tm.followers_count || 0, views_30d: tm.views || 0 } });
      okList.push('Threads: ' + (tm.followers_count || 0) + ' followers, ' + (tm.views || 0) + ' views');
    } catch (e) { issues.push('Threads account: ' + errMsg(e)); }
  }

  const det = [...okList, ...(issues.length ? ['', 'Issues:', ...issues] : [])].join('\\n');
  await finishJob(this.helpers, jobId, 'Metrics synced (' + updated + ' posts' + (issues.length ? ', ' + issues.length + ' warning(s)' : '') + ')');
  await logNotif(this.helpers, {
    level: issues.length ? 'warning' : 'success',
    source: 'metrics_sync',
    title: '[' + runSrc + '] Metrics sync: ' + updated + ' posts' + (issues.length ? ' (' + issues.length + ' warning(s))' : ' OK'),
    details: det
  });
  return [{ json: { ok: true, updated, okList, issues } }];
} catch (err) {
  const m = errMsg(err);
  await failJob(this.helpers, jobId, 0, 'Metrics sync failed', m);
  await logNotif(this.helpers, { level: 'error', source: 'metrics_sync', title: '[' + runSrc + '] Metrics sync failed', details: m });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf05Reflex = `
${SHARED}
const inc = $input.first()?.json || {};
const jobId = (inc.body || inc).job_id || null;
const runSrc = inc.headers ? 'Manual' : 'Scheduled';
try {
  if (inc.headers) assertAuth(inc.headers);
  await setJob(this.helpers, jobId, 0, 'Loading hits, execution flops & headline edits...');
  const [pbs, drafts] = await Promise.all([
    sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1'),
    sbRest(this.helpers, 'drafts?order=created_at.desc&limit=40&select=edition_number,category,comedy_device,ai_headline,edited_headline,edited_headline_diff,approval_status,rejection_reason,virality_score,exclude_from_hof,exclude_from_hos')
  ]);
  const cur = pbs?.[0]?.rules_markdown || 'Sátira lusófona deadpan.';
  const hits = (drafts || []).filter(d => d.approval_status === 'published' && !d.exclude_from_hof).sort((a, b) => (b.virality_score || 0) - (a.virality_score || 0)).slice(0, 5);
  const flops = (drafts || []).filter(d => d.approval_status === 'rejected' && !d.exclude_from_hos && d.rejection_reason !== 'Tema Mau').slice(0, 8);
  const edits = (drafts || []).filter(d => d.edited_headline_diff).slice(0, 8);

  await setJob(this.helpers, jobId, 1, 'Drafting playbook upgrade proposal via OpenRouter...');
  const prop = parseJson(await orChat(this.helpers, {
    model: M_COMEDY, temperature: 0.4, maxTokens: 2000,
    system: 'És o Diretor Editorial de "A TorTuga Demente". Analisa o desempenho (NOTA: nos flops, avalia a execução cómica e NUNCA penalizes o tema). Mantém a regra 80/20. Devolve APENAS JSON válido.',
    user: 'PLAYBOOK ATUAL:\\n' + cur + '\\nHITS: ' + JSON.stringify(hits) + '\\nEXECUTION FLOPS: ' + JSON.stringify(flops) + '\\nEDITS: ' + JSON.stringify(edits) + '\\nJSON: {"summary":"3-4 sentences in English explaining what changed","proposed_rules_markdown":"full updated Portuguese playbook"}'
  }));
  const [saved] = await sbRest(this.helpers, 'playbook_proposals', {
    method: 'POST', body: { summary: prop.summary || 'Weekly Reflexion proposal', proposed_rules_markdown: prop.proposed_rules_markdown || cur, status: 'pending' }
  });
  await finishJob(this.helpers, jobId, 'Reflexion proposal ready in Intelligence tab!');
  await logNotif(this.helpers, {
    level: 'info',
    source: 'reflexion',
    title: '[' + runSrc + '] New Reflexion playbook proposal ready',
    details: prop.summary || 'Open Intelligence & Access tab to review and accept or discard.'
  });
  return [{ json: { ok: true, proposal_id: saved.id } }];
} catch (err) {
  const m = errMsg(err);
  await failJob(this.helpers, jobId, 1, 'Reflexion failed', m);
  await logNotif(this.helpers, { level: 'error', source: 'reflexion', title: '[' + runSrc + '] Reflexion failed', details: m });
  return [{ json: { ok: false, error: m } }];
}
`;

const wf05 = makeWf({
  id: 'tortugaV2IntelligenceLoop', name: '05_TorTuga_v2_Intelligence_Loop',
  nodes: [
    { id: 's5a', name: 'Schedule: Daily 04:00 Lisbon Metrics', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [160, 120], parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 4 * * *' }] } } },
    { id: 'w5a', name: 'Webhook: /harvest-metrics', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [160, 280], webhookId: 'tortuga-harvest-metrics', parameters: { httpMethod: 'POST', path: 'tortuga/harvest-metrics', responseMode: 'onReceived', options: {} } },
    { id: 'c5a', name: 'Code: Harvest Insights', type: 'n8n-nodes-base.code', typeVersion: 2, position: [480, 200], parameters: { mode: 'runOnceForAllItems', jsCode: wf05Harvest } },
    { id: 's5b', name: 'Schedule: Sunday 22:00 Lisbon Reflexion', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [160, 480], parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 22 * * 0' }] } } },
    { id: 'w5b', name: 'Webhook: /run-reflexion', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [160, 640], webhookId: 'tortuga-run-reflexion', parameters: { httpMethod: 'POST', path: 'tortuga/run-reflexion', responseMode: 'onReceived', options: {} } },
    { id: 'c5b', name: 'Code: Sunday Reflexion', type: 'n8n-nodes-base.code', typeVersion: 2, position: [480, 560], parameters: { mode: 'runOnceForAllItems', jsCode: wf05Reflex } }
  ],
  connections: {
    'Schedule: Daily 04:00 Lisbon Metrics': { main: [[{ node: 'Code: Harvest Insights', type: 'main', index: 0 }]] },
    'Webhook: /harvest-metrics': { main: [[{ node: 'Code: Harvest Insights', type: 'main', index: 0 }]] },
    'Schedule: Sunday 22:00 Lisbon Reflexion': { main: [[{ node: 'Code: Sunday Reflexion', type: 'main', index: 0 }]] },
    'Webhook: /run-reflexion': { main: [[{ node: 'Code: Sunday Reflexion', type: 'main', index: 0 }]] }
  }
});

for (const [f, wf] of [
  ['01_visual_factory.json', wf01],
  ['02_newsroom_api.json', wf02],
  ['03_omni_publisher.json', wf03],
  ['04_token_guard.json', wf04],
  ['05_intelligence_loop.json', wf05]
]) {
  fs.writeFileSync(path.join(WORKFLOWS_DIR, f), JSON.stringify(wf, null, 2) + '\n', 'utf8');
  console.log('Generated workflows/' + f + ' (' + wf.nodes.length + ' nodes)');
}
