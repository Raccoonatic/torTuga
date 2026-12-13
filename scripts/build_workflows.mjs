#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = path.resolve(__dirname, '..', 'workflows');

fs.mkdirSync(WORKFLOWS_DIR, { recursive: true });

// Remove legacy Phase 1–3 workflow files so zero clutter remains in workflows/
const LEGACY_FILES = [
  '01_phase1_sandbox.json',
  '02_phase2_visual_factory.json',
  '03_telegram_approval_loop.json',
  '04_publishing_queue_dispatcher.json',
  '05_instagram_token_refresh.json'
];
for (const oldFile of LEGACY_FILES) {
  const full = path.join(WORKFLOWS_DIR, oldFile);
  if (fs.existsSync(full)) {
    fs.unlinkSync(full);
    console.log(`Removed legacy workflow: workflows/${oldFile}`);
  }
}

// ============================================================================
// SHARED JS HELPERS EMBEDDED INTO WORKFLOW CODE NODES
// ============================================================================
const SHARED_LIB = `
const SB_URL = String($env.SUPABASE_URL || '').replace(/\\/+$/, '');
const SB_KEY = String($env.SUPABASE_SERVICE_ROLE_KEY || '');
const OR_KEY = String($env.OPENROUTER_API_KEY || '');
const SATORI_URL = String($env.SATORI_INTERNAL_URL || 'http://satori:3000').replace(/\\/+$/, '');
const PUBLIC_SITE_URL = String($env.PUBLIC_SITE_URL || 'https://tortugademente.pages.dev').replace(/\\/+$/, '');
const WEBHOOK_SECRET = String($env.NEWSROOM_WEBHOOK_SECRET || '');

const MODEL_UTILITY = String($env.OPENROUTER_UTILITY_MODEL || 'anthropic/claude-haiku-5.5');
const MODEL_COMEDY  = String($env.OPENROUTER_COMEDY_MODEL  || 'anthropic/claude-sonnet-5.5');
const MODEL_IMAGE   = String($env.OPENROUTER_IMAGE_MODEL   || 'black-forest-labs/flux.2-pro');
const MODEL_IMAGE_FB = String($env.OPENROUTER_IMAGE_FALLBACK || 'google/gemini-2.5-flash-image-preview');
const MODEL_EMBED   = String($env.OPENROUTER_EMBEDDING_MODEL || 'openai/text-embedding-3-small');

const CATEGORIES = ['Nacionais', 'Política', 'Internacionais', 'Gente', 'Desporto', 'Espetáculo'];

function assertWebhookAuth(headers) {
  if (!WEBHOOK_SECRET) return;
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = v;
  if (h['x-tortuga-secret'] !== WEBHOOK_SECRET) {
    throw new Error('Unauthorized webhook secret');
  }
}

async function sbRest(http, endpoint, { method = 'GET', body, prefer = 'return=representation' } = {}) {
  const opts = {
    method,
    url: SB_URL + '/rest/v1/' + endpoint.replace(/^\\/+/, ''),
    headers: {
      apikey: SB_KEY,
      Authorization: 'Bearer ' + SB_KEY,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {})
    },
    json: true
  };
  if (body !== undefined) opts.body = body;
  return await http.httpRequest(opts);
}

async function sbUploadStorage(http, objectPath, buffer, contentType = 'image/jpeg') {
  const cleanPath = objectPath.replace(/^\\/+/, '');
  await http.httpRequest({
    method: 'POST',
    url: SB_URL + '/storage/v1/object/cards/' + cleanPath,
    headers: {
      apikey: SB_KEY,
      Authorization: 'Bearer ' + SB_KEY,
      'Content-Type': contentType,
      'x-upsert': 'true'
    },
    body: buffer,
    json: false
  });
  return SB_URL + '/storage/v1/object/public/cards/' + cleanPath;
}

function parseJsonLoose(raw) {
  const str = String(raw || '').trim();
  const fenced = str.match(/\`\`\`(?:json)?\\s*([\\s\\S]*?)\`\`\`/i);
  const candidate = fenced ? fenced[1].trim() : str;
  try {
    return JSON.parse(candidate);
  } catch (_e) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Failed to parse LLM JSON: ' + candidate.slice(0, 220));
  }
}

async function orChat(http, { model, system, user, temperature = 0.7, maxTokens = 1600 }) {
  const resp = await http.httpRequest({
    method: 'POST',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    headers: {
      Authorization: 'Bearer ' + OR_KEY,
      'Content-Type': 'application/json',
      'HTTP-Referer': PUBLIC_SITE_URL,
      'X-Title': 'A TorTuga Demente'
    },
    body: {
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: user }
      ]
    },
    json: true
  });
  const content = resp?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(p => p?.text || '').join('\\n');
  throw new Error('Empty OpenRouter chat response from ' + model);
}

async function orEmbed(http, text) {
  try {
    const resp = await http.httpRequest({
      method: 'POST',
      url: 'https://openrouter.ai/api/v1/embeddings',
      headers: {
        Authorization: 'Bearer ' + OR_KEY,
        'Content-Type': 'application/json',
        'HTTP-Referer': PUBLIC_SITE_URL,
        'X-Title': 'A TorTuga Demente'
      },
      body: {
        model: MODEL_EMBED,
        input: String(text || '').slice(0, 4000)
      },
      json: true
    });
    const vec = resp?.data?.[0]?.embedding;
    return Array.isArray(vec) && vec.length === 1536 ? vec : null;
  } catch (_e) {
    return null;
  }
}

function errMsg(err) {
  const d = err?.response?.data || err?.cause?.response?.data || err?.description;
  if (d) return typeof d === 'string' ? d : JSON.stringify(d);
  return err?.message || String(err);
}

async function orGenerateImage(http, prompt) {
  const models = [MODEL_IMAGE, MODEL_IMAGE_FB].filter(Boolean);
  let lastErr = null;
  for (const m of models) {
    try {
      const isFlux = m.startsWith('black-forest-labs/');
      const resp = await http.httpRequest({
        method: 'POST',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        headers: {
          Authorization: 'Bearer ' + OR_KEY,
          'Content-Type': 'application/json',
          'HTTP-Referer': PUBLIC_SITE_URL,
          'X-Title': 'A TorTuga Demente'
        },
        body: {
          model: m,
          modalities: isFlux ? ['image'] : ['image', 'text'],
          image_config: { aspect_ratio: '4:5', image_size: '1K' },
          messages: [{ role: 'user', content: prompt }]
        },
        json: true
      });
      const msg = resp?.choices?.[0]?.message || {};
      const imgUrl = msg?.images?.[0]?.image_url?.url || msg?.images?.[0]?.url || '';
      if (imgUrl.startsWith('data:image/')) {
        const b64 = imgUrl.split(',')[1];
        return Buffer.from(b64, 'base64');
      }
      if (/^https?:\\/\\//i.test(imgUrl)) {
        const bin = await http.httpRequest({ method: 'GET', url: imgUrl, encoding: 'arraybuffer', json: false });
        return Buffer.isBuffer(bin) ? bin : Buffer.from(bin);
      }
      throw new Error('No image payload returned by ' + m);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All OpenRouter image models failed');
}

async function renderSatoriCard(http, { headline, category, editionNumber, imageBase64, imageUrl }) {
  const payload = { headline, category, editionNumber: editionNumber ?? null };
  if (imageBase64) payload.imageBase64 = imageBase64;
  else if (imageUrl) payload.imageUrl = imageUrl;

  const bin = await http.httpRequest({
    method: 'POST',
    url: SATORI_URL + '/render',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    encoding: 'arraybuffer',
    json: false
  });
  return Buffer.isBuffer(bin) ? bin : Buffer.from(bin);
}

function cleanHashtags(tags) {
  const base = Array.isArray(tags) ? tags : [];
  const custom = base
    .map(t => String(t || '').trim().toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9à-ÿ_]/gi, ''))
    .filter(t => t && !['tortugademente', 'news', 'noticias'].includes(t))
    .slice(0, 2);
  return custom;
}

// Canonical social caption builder enforcing:
// - Always links to PUBLIC_SITE_URL/?ed=XXXX (never external news source)
// - 2 topic hashtags + #tortugademente #news #noticias
// - Always includes "ed. #XXXX"
// - If platform has a strict char limit and full caption exceeds it:
//   FIRST: edition number -> hashtags -> "..." -> as much of the caption + link as fits
function buildSocialCaption({ socialCaption, editionNumber, hashtags, siteUrl, maxChars = 2200, includeHashtags = true, includeClickableUrl = true }) {
  const edNum = Number(editionNumber || 1);
  const edLabel = 'ed. #' + String(edNum).padStart(4, '0');
  const link = (siteUrl || PUBLIC_SITE_URL).replace(/\\/+$/, '') + '/?ed=' + edNum;
  const customTags = cleanHashtags(hashtags);
  const tagLine = [...customTags.map(t => '#' + t), '#tortugademente', '#news', '#noticias'].join(' ');

  const cleanBody = String(socialCaption || '')
    .replace(/Baseado em factos reais[^\\n]*/gi, '')
    .replace(/El Chigüire Bipolar/gi, '')
    .trim();

  const linkLine = includeClickableUrl ? link : ('Lê o artigo completo em ' + link);
  const normalParts = [
    cleanBody,
    '',
    linkLine,
    ...(includeHashtags ? ['', tagLine] : []),
    '',
    edLabel
  ];
  const full = normalParts.join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim();

  if (!maxChars || full.length <= maxChars) return full;

  // Priority truncation format when character limit is exceeded:
  // ed. #XXXX + hashtags + "..." + as much of caption/link as fits
  const prefixLines = [
    edLabel,
    ...(includeHashtags ? [tagLine] : []),
    '...'
  ];
  const prefix = prefixLines.join('\\n') + '\\n';
  const suffix = '\\n' + link;
  const budget = maxChars - prefix.length - suffix.length;

  if (budget > 20) {
    const trimmed = cleanBody.slice(0, budget - 1).trimEnd() + '…';
    return (prefix + trimmed + suffix).slice(0, maxChars);
  }
  const fallbackBudget = Math.max(0, maxChars - prefix.length);
  return (prefix + cleanBody.slice(0, fallbackBudget)).slice(0, maxChars);
}

function parseRssXml(xml, outletName, defaultCat) {
  const items = [];
  const str = String(xml || '');
  const itemMatches = str.match(/<item[\\s\\S]*?<\\/item>/gi) || str.match(/<entry[\\s\\S]*?<\\/entry>/gi) || [];
  for (const block of itemMatches.slice(0, 12)) {
    const pick = (tag) => {
      const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
      if (!m) return '';
      return m[1].replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
    };
    const title = pick('title');
    let link = pick('link');
    if (!link) {
      const lm = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (lm) link = lm[1].trim();
    }
    const pubDate = pick('pubDate') || pick('updated') || pick('published') || '';
    const desc = pick('description') || pick('summary') || '';
    if (title && /^https?:\\/\\//i.test(link)) {
      items.push({
        source_outlet: outletName,
        default_category: defaultCat,
        original_title: title,
        source_url: link,
        summary: desc.slice(0, 400),
        published_at: pubDate
      });
    }
  }
  return items;
}
`;

// Helper to construct a clean n8n workflow object
function makeWorkflow({ id, name, nodes, connections }) {
  return {
    id,
    name,
    active: false,
    nodes,
    connections,
    settings: {
      executionOrder: 'v1',
      timezone: 'Europe/Lisbon',
      saveDataErrorExecution: 'all',
      saveDataSuccessExecution: 'none'
    },
    meta: { instanceId: 'tortuga-v2' }
  };
}

// ============================================================================
// WORKFLOW 01: VISUAL FACTORY (2x/day: 05:30 & 13:30 Lisbon, 2 drafts/batch = 4/day + Manual Webhook)
// ============================================================================
const wf01Code = `
${SHARED_LIB}

const incoming = $input.first()?.json || {};
// If triggered via webhook, verify secret
if (incoming.headers) {
  assertWebhookAuth(incoming.headers);
}

// 1. Check Kill-Switch
const stateRows = await sbRest(this.helpers, 'system_state?id=eq.1&select=*');
const state = Array.isArray(stateRows) ? stateRows[0] : stateRows;
if (state?.is_paused) {
  return [{ json: { ok: true, skipped: true, reason: 'Pipeline paused via Kill-Switch' } }];
}

const batchSize = Math.min(Math.max(Number($env.BATCH_SIZE || 2), 1), 4);

// 2. Fetch 12 RSS Feeds + Google Trends PT in parallel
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

const feedBuckets = await Promise.all(FEEDS.map(async (f) => {
  try {
    const xml = await this.helpers.httpRequest({ method: 'GET', url: f.url, json: false, timeout: 12000 });
    return parseRssXml(xml, f.outlet, f.cat);
  } catch (_e) {
    return [];
  }
}));

let trends = [];
try {
  const tXml = await this.helpers.httpRequest({ method: 'GET', url: 'https://trends.google.com/trending/rss?geo=PT', json: false, timeout: 10000 });
  trends = parseRssXml(tXml, 'Google Trends PT', 'Nacionais').map(x => x.original_title).slice(0, 15);
} catch (_e) {}

// 3. Fetch Supabase history for dedupe + 5-run category/source cooldowns + active playbook
const [seenArticles, recentDrafts, playbooks] = await Promise.all([
  sbRest(this.helpers, 'articles?select=source_url,source_outlet&order=created_at.desc&limit=250'),
  sbRest(this.helpers, 'drafts?select=category,approval_status,edition_number,article:articles(source_outlet)&order=created_at.desc&limit=40'),
  sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1')
]);

const seenUrls = new Set((seenArticles || []).map(a => String(a.source_url || '').trim()));
const playbookRules = playbooks?.[0]?.rules_markdown || 'Sátira lusófona deadpan, humor seco, zero desinformação, sem calão pesado.';

// 5-run Category & Outlet Cooldown
const activeHistory = (recentDrafts || []).filter(d => !['rejected', 'rerolled'].includes(d.approval_status));
const blockedCategories = [];
const blockedOutlets = [];
const latestPub = activeHistory.find(d => d.approval_status === 'published');
if (latestPub?.category) blockedCategories.push(latestPub.category);
if (latestPub?.article?.source_outlet) blockedOutlets.push(latestPub.article.source_outlet);

for (const d of activeHistory) {
  if (d.category && !blockedCategories.includes(d.category) && blockedCategories.length < 4) {
    blockedCategories.push(d.category);
  }
  const out = d.article?.source_outlet;
  if (out && !blockedOutlets.includes(out) && blockedOutlets.length < 5) {
    blockedOutlets.push(out);
  }
}
const allowedCategories = CATEGORIES.filter(c => !blockedCategories.includes(c));
const effectiveAllowed = allowedCategories.length >= 2 ? allowedCategories : CATEGORIES;

// Round-robin interleave unseen items across outlets
const byOutlet = new Map();
for (const list of feedBuckets) {
  for (const item of list) {
    if (seenUrls.has(item.source_url)) continue;
    if (!byOutlet.has(item.source_outlet)) byOutlet.set(item.source_outlet, []);
    if (byOutlet.get(item.source_outlet).length < 5) byOutlet.get(item.source_outlet).push(item);
  }
}

let candidatePool = [];
const outletKeys = [...byOutlet.keys()].sort(() => Math.random() - 0.5);
const preferredKeys = outletKeys.filter(k => !blockedOutlets.includes(k));
const keysToUse = preferredKeys.length >= 4 ? preferredKeys : outletKeys;

for (let round = 0; round < 3; round++) {
  for (const k of keysToUse) {
    const arr = byOutlet.get(k) || [];
    if (arr[round]) candidatePool.push(arr[round]);
  }
}
candidatePool = candidatePool.slice(0, 36);

if (candidatePool.length === 0) {
  return [{ json: { ok: true, created: 0, reason: 'No fresh unseen RSS articles found' } }];
}

// 4. Gate 1: OpenRouter Utility Scorer
const gate1Raw = await orChat(this.helpers, {
  model: MODEL_UTILITY,
  temperature: 0.3,
  system: 'És o Chefe de Redação de "A TorTuga Demente" (jornal satírico lusófono). Devolve APENAS JSON válido.',
  user: \`Seleciona EXATAMENTE \${batchSize} notícias com maior potencial satírico da lista abaixo.
REGRAS:
1. BLOQUEIA mortes, crimes violentos, acidentes fatais ou tragédias pessoais.
2. Usa APENAS categorias permitidas nesta ronda: \${effectiveAllowed.join(', ')} (escolhe categorias e jornais DISTINTOS entre as \${batchSize} notícias).
3. Cruzamento com Google Trends PT hoje: \${trends.join(' | ') || 'N/A'}.
4. Peso editorial: ~60% Portugal/Diáspora, ~25% Global/LatAm, ~15% Brasil (Brasil e LatAm entram em Internacionais ou categoria temática).

Candidatos:
\${JSON.stringify(candidatePool.map((c, i) => ({ idx: i, outlet: c.source_outlet, cat_hint: c.default_category, title: c.original_title, url: c.source_url })))}

Devolve JSON:
{"selected":[{"idx":0,"category":"Nacionais|Política|Internacionais|Gente|Desporto|Espetáculo","region_focus":"PT|BR|PT-Diaspora|Global","target_variant":"pt-PT|pt-BR|neutral-PT","reason":"..."}]}\`
});

const gate1 = parseJsonLoose(gate1Raw);
const picks = (gate1.selected || []).slice(0, batchSize);
const createdDrafts = [];

// 5. Process each winning story sequentially
for (const pick of picks) {
  const src = candidatePool[pick.idx];
  if (!src) continue;
  const category = CATEGORIES.includes(pick.category) ? pick.category : (src.default_category || 'Nacionais');
  const regionFocus = pick.region_focus || 'PT';
  const variant = pick.target_variant || 'pt-PT';

  // Scrape clean article body via Jina Reader (fallback to RSS summary)
  let articleText = src.summary || src.original_title;
  try {
    const scraped = await this.helpers.httpRequest({
      method: 'GET',
      url: 'https://r.jina.ai/' + src.source_url,
      headers: { Accept: 'text/plain' },
      json: false,
      timeout: 15000
    });
    if (scraped && String(scraped).length > 150) {
      articleText = String(scraped).slice(0, 5500);
    }
  } catch (_e) {}

  // Agent 1: Fact Extractor
  const factsRaw = await orChat(this.helpers, {
    model: MODEL_UTILITY,
    temperature: 0.2,
    system: 'Extrai factos verificáveis em português (traduz se o artigo estiver em espanhol ou inglês). Devolve APENAS JSON válido.',
    user: \`Artigo (\${src.source_outlet}):
Título: \${src.original_title}
Texto: \${articleText}

Devolve JSON:
{"verified_facts":["..."],"key_entities":["..."],"absurd_hook":"o detalhe real mais irónico ou ridículo"}\`
  });
  const factSheet = parseJsonLoose(factsRaw);

  // Phase 4 Loop 3: Generate Embedding & Retrieve Dynamic Few-Shot (Top-3 HoF + 2 HoS)
  const storyEmbedding = await orEmbed(this.helpers, src.original_title + ' ' + (factSheet.absurd_hook || ''));
  let fewShot = { hall_of_fame: [], hall_of_shame: [] };
  if (storyEmbedding) {
    try {
      fewShot = await sbRest(this.helpers, 'rpc/match_few_shot_examples', {
        method: 'POST',
        body: {
          p_embedding: '[' + storyEmbedding.join(',') + ']',
          p_category: category,
          p_variant: variant
        },
        prefer: null
      }) || fewShot;
    } catch (_e) {}
  }

  // Agent 2: Writers' Room (Claude Sonnet 5.5) -> Longer Web Article + Briefed Punchy Social Caption + 2 Hashtags + Image Prompt
  const pitchRaw = await orChat(this.helpers, {
    model: MODEL_COMEDY,
    temperature: 0.85,
    maxTokens: 2000,
    system: \`És a sala de guionistas de "A TorTuga Demente".
PLAYBOOK ATIVO:
\${playbookRules}

EXEMPLOS HALL OF FAME (imita o ritmo e ironia):
\${JSON.stringify(fewShot.hall_of_fame || [])}

EXEMPLOS HALL OF SHAME (EVITA estes erros):
\${JSON.stringify(fewShot.hall_of_shame || [])}

REGRAS ABSOLUTAS:
- NUNCA menciones "El Chigüire Bipolar" nem "Baseado em factos reais".
- Variante linguística: \${variant} (lusófona acessível, sem calão pesado).
- Devolve APENAS JSON válido.\`,
    user: \`Categoria: \${category} | Região: \${regionFocus}
Fact Sheet real: \${JSON.stringify(factSheet)}

Escreve:
1. headline: manchete satírica deadpan em português (máx. 14 palavras, punchline seca).
2. full_article_body: artigo cómico completo para o website (2 a 3 parágrafos curtos em estilo jornalismo sério absurdo, ~120-180 palavras).
3. social_caption: versão MUITO mais breve, curta e com punch do artigo para redes sociais (2-3 frases secas, máx. 220 caracteres, SEM hashtags, SEM link, SEM "ed. #").
4. hashtags: array com EXATAMENTE 2 hashtags relevantes ao tema em português, minúsculas, sem espaços nem "#" (ex: ["lisboa", "comboios"]).
5. comedy_device: recurso cómico usado (ex: "ironia burocrática", "exagero literal", "inversão de papéis").
6. image_prompt: prompt em INGLÊS para ilustração/foto editorial satírica 4:5 portrait, com espaço negativo limpo em baixo para o título, ZERO texto/letras/logótipos na imagem.

Devolve JSON:
{"headline":"...","full_article_body":"...","social_caption":"...","hashtags":["tag1","tag2"],"comedy_device":"...","image_prompt":"..."}\`
  });
  let draft = parseJsonLoose(pitchRaw);

  // Agent 3: Critic Pass
  const criticRaw = await orChat(this.helpers, {
    model: MODEL_UTILITY,
    temperature: 0.2,
    system: 'És o Editor Crítico de "A TorTuga Demente". Verifica tom, variante linguística e clareza satírica. Devolve APENAS JSON válido.',
    user: \`Variante pedida: \${variant}
Rascunho: \${JSON.stringify(draft)}
Se estiver bom, devolve {"status":"PASS"}. Se precisares de afinar a manchete ou legenda, devolve {"status":"REWRITE","headline":"...","social_caption":"..."}\`
  });
  const critic = parseJsonLoose(criticRaw);
  if (critic.status === 'REWRITE') {
    if (critic.headline) draft.headline = critic.headline;
    if (critic.social_caption) draft.social_caption = critic.social_caption;
  }

  // Save Article & Draft to Supabase
  const [savedArticle] = await sbRest(this.helpers, 'articles', {
    method: 'POST',
    body: {
      source_url: src.source_url,
      source_outlet: src.source_outlet,
      original_title: src.original_title,
      scraped_markdown: articleText.slice(0, 3000),
      region_focus: regionFocus,
      status: 'drafted'
    }
  });

  const cleanTags = cleanHashtags(draft.hashtags);
  const [savedDraft] = await sbRest(this.helpers, 'drafts', {
    method: 'POST',
    body: {
      article_id: savedArticle.id,
      category,
      fact_sheet: factSheet || {},
      pitched_angles: [draft.headline],
      ai_headline: draft.headline,
      ai_original_headline: draft.headline,
      lead_paragraph: draft.full_article_body,
      full_article_body: draft.full_article_body,
      social_caption: draft.social_caption,
      ig_caption: draft.social_caption,
      hashtags: cleanTags,
      comedy_device: draft.comedy_device || 'ironia burocrática',
      region_focus: regionFocus,
      language_variant: variant,
      image_prompt: draft.image_prompt,
      approval_status: 'pending',
      edition_number: null,
      ...(storyEmbedding ? { embedding: '[' + storyEmbedding.join(',') + ']' } : {})
    }
  });

  // Generate Editorial Artwork via OpenRouter & Render DRAFT Card via Satori
  const rawImgBuf = await orGenerateImage(this.helpers, draft.image_prompt);
  await sbUploadStorage(this.helpers, 'raw_' + savedDraft.id + '.jpg', rawImgBuf, 'image/jpeg');

  const cardBuf = await renderSatoriCard(this.helpers, {
    headline: draft.headline,
    category,
    editionNumber: null,
    imageBase64: rawImgBuf.toString('base64')
  });
  const cardUrl = await sbUploadStorage(this.helpers, 'card_' + savedDraft.id + '.jpg', cardBuf, 'image/jpeg');

  await sbRest(this.helpers, 'drafts?id=eq.' + savedDraft.id, {
    method: 'PATCH',
    body: { card_image_url: cardUrl }
  });

  createdDrafts.push({ id: savedDraft.id, category, headline: draft.headline, card_image_url: cardUrl });
}

return [{ json: { ok: true, created: createdDrafts.length, drafts: createdDrafts } }];
`;

const wf01 = makeWorkflow({
  id: 'tortugaV2VisualFactory',
  name: '01_TorTuga_v2_Visual_Factory',
  nodes: [
    {
      id: 'sched-01',
      name: 'Schedule: 05:30 & 13:30 Lisbon',
      type: 'n8n-nodes-base.scheduleTrigger',
      typeVersion: 1.2,
      position: [180, 220],
      parameters: {
        rule: {
          interval: [{ field: 'cronExpression', expression: '30 5,13 * * *' }]
        }
      }
    },
    {
      id: 'wh-01',
      name: 'Webhook: Manual Trigger Factory',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [180, 420],
      webhookId: 'tortuga-trigger-factory',
      parameters: {
        httpMethod: 'POST',
        path: 'tortuga/trigger-factory',
        responseMode: 'onReceived',
        options: {}
      }
    },
    {
      id: 'code-01',
      name: 'Code: Run OpenRouter Visual Factory',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [520, 320],
      parameters: {
        mode: 'runOnceForAllItems',
        jsCode: wf01Code
      }
    }
  ],
  connections: {
    'Schedule: 05:30 & 13:30 Lisbon': { main: [[{ node: 'Code: Run OpenRouter Visual Factory', type: 'main', index: 0 }]] },
    'Webhook: Manual Trigger Factory': { main: [[{ node: 'Code: Run OpenRouter Visual Factory', type: 'main', index: 0 }]] }
  }
});

// ============================================================================
// WORKFLOW 02: NEWSROOM CONTROL API (/create, /edit-headline, /reroll)
// ============================================================================
const wf02CreateCode = `
${SHARED_LIB}

try {
const req = $input.first()?.json || {};
assertWebhookAuth(req.headers);
const body = req.body || req;

const rawPrompt = String(body.prompt || '').replace(/^<|>$/g, '').trim();
if (!rawPrompt) throw new Error('Prompt or URL is required');

const forcedCat = CATEGORIES.includes(body.category) ? body.category : null;
const isPriority = body.is_manual_priority !== false;
const isUrl = /^https?:\\/\\//i.test(rawPrompt);

let scrapedText = rawPrompt;
let sourceOutlet = 'Manual Prompt';
if (isUrl) {
  try {
    sourceOutlet = new URL(rawPrompt).hostname.replace(/^www\\./i, '');
  } catch (_e) {}
  try {
    const scraped = await this.helpers.httpRequest({
      method: 'GET',
      url: 'https://r.jina.ai/' + rawPrompt,
      headers: { Accept: 'text/plain' },
      json: false,
      timeout: 15000
    });
    if (scraped && String(scraped).length > 100) scrapedText = String(scraped).slice(0, 5500);
  } catch (_e) {}
}

const playbooks = await sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1');
const playbookRules = playbooks?.[0]?.rules_markdown || 'Sátira lusófona deadpan.';

const storyEmbedding = await orEmbed(this.helpers, rawPrompt + ' ' + scrapedText.slice(0, 500));
let fewShot = { hall_of_fame: [], hall_of_shame: [] };
if (storyEmbedding) {
  try {
    fewShot = await sbRest(this.helpers, 'rpc/match_few_shot_examples', {
      method: 'POST',
      body: { p_embedding: '[' + storyEmbedding.join(',') + ']', p_category: forcedCat },
      prefer: null
    }) || fewShot;
  } catch (_e) {}
}

const pitchRaw = await orChat(this.helpers, {
  model: MODEL_COMEDY,
  temperature: 0.88,
  maxTokens: 2000,
  system: \`És a sala de guionistas de "A TorTuga Demente".
PLAYBOOK ATIVO: \${playbookRules}
HALL OF FAME: \${JSON.stringify(fewShot.hall_of_fame || [])}
REGRAS: Pode ser sátira inventada, rumor ou notícia real (comédia em primeiro lugar). NUNCA menciones "El Chigüire Bipolar" nem "Baseado em factos reais". Devolve APENAS JSON válido.\`,
  user: \`Input do editor: \${scrapedText}
Categoria: \${forcedCat || 'escolhe a melhor entre: ' + CATEGORIES.join(', ')}

Devolve JSON:
{"category":"Nacionais|Política|Internacionais|Gente|Desporto|Espetáculo","language_variant":"pt-PT|pt-BR|neutral-PT","headline":"máx. 14 palavras","full_article_body":"2-3 parágrafos satíricos completos para o site (~140 palavras)","social_caption":"versão curta e com punch para redes sociais (máx. 220 chars, sem links/hashtags/ed.)","hashtags":["tag1","tag2"],"comedy_device":"...","image_prompt":"English 4:5 portrait editorial illustration prompt, bottom negative space, zero text"}\`
});

const draft = parseJsonLoose(pitchRaw);
const finalCat = forcedCat || (CATEGORIES.includes(draft.category) ? draft.category : 'Gente');

const [savedArticle] = await sbRest(this.helpers, 'articles', {
  method: 'POST',
  body: {
    source_url: isUrl ? rawPrompt : ('manual://' + Date.now()),
    source_outlet: sourceOutlet,
    original_title: rawPrompt.slice(0, 200),
    scraped_markdown: scrapedText.slice(0, 3000),
    region_focus: 'PT',
    status: 'drafted'
  }
});

const [savedDraft] = await sbRest(this.helpers, 'drafts', {
  method: 'POST',
  body: {
    article_id: savedArticle.id,
    category: finalCat,
    region_focus: 'PT',
    fact_sheet: { manual_prompt: rawPrompt, source_outlet: sourceOutlet },
    pitched_angles: [draft.headline],
    ai_headline: draft.headline,
    ai_original_headline: draft.headline,
    lead_paragraph: draft.full_article_body,
    full_article_body: draft.full_article_body,
    social_caption: draft.social_caption,
    ig_caption: draft.social_caption,
    hashtags: cleanHashtags(draft.hashtags),
    comedy_device: draft.comedy_device || 'manual',
    language_variant: draft.language_variant || 'pt-PT',
    image_prompt: draft.image_prompt,
    is_manual_priority: isPriority,
    approval_status: 'pending',
    edition_number: null,
    ...(storyEmbedding ? { embedding: '[' + storyEmbedding.join(',') + ']' } : {})
  }
});

const rawImgBuf = await orGenerateImage(this.helpers, draft.image_prompt);
await sbUploadStorage(this.helpers, 'raw_' + savedDraft.id + '.jpg', rawImgBuf, 'image/jpeg');

const cardBuf = await renderSatoriCard(this.helpers, {
  headline: draft.headline,
  category: finalCat,
  editionNumber: null,
  imageBase64: rawImgBuf.toString('base64')
});
const cardUrl = await sbUploadStorage(this.helpers, 'card_' + savedDraft.id + '.jpg', cardBuf, 'image/jpeg');

await sbRest(this.helpers, 'drafts?id=eq.' + savedDraft.id, {
  method: 'PATCH',
  body: { card_image_url: cardUrl }
});

return [{ json: { ok: true, draft_id: savedDraft.id, category: finalCat, headline: draft.headline, card_image_url: cardUrl } }];
} catch (err) {
  return [{ json: { ok: false, error: errMsg(err) } }];
}
`;

const wf02EditCode = `
${SHARED_LIB}

try {
const req = $input.first()?.json || {};
assertWebhookAuth(req.headers);
const body = req.body || req;
const draftId = String(body.draft_id || '').trim();
const newHeadline = String(body.new_headline || '').trim();
if (!draftId || !newHeadline) throw new Error('draft_id and new_headline are required');

const rows = await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(draftId) + '&select=*');
const d = rows?.[0];
if (!d) throw new Error('Draft not found');

const rawUrl = SB_URL + '/storage/v1/object/public/cards/raw_' + draftId + '.jpg';
const cardBuf = await renderSatoriCard(this.helpers, {
  headline: newHeadline,
  category: d.category,
  editionNumber: d.edition_number ?? null,
  imageUrl: rawUrl
});
const cardUrl = await sbUploadStorage(this.helpers, 'card_' + draftId + '.jpg', cardBuf, 'image/jpeg');

await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(draftId), {
  method: 'PATCH',
  body: {
    ai_headline: newHeadline,
    edited_headline: newHeadline,
    card_image_url: cardUrl
  }
});

return [{ json: { ok: true, draft_id: draftId, headline: newHeadline, card_image_url: cardUrl } }];
} catch (err) {
  return [{ json: { ok: false, error: errMsg(err) } }];
}
`;

const wf02RerollCode = `
${SHARED_LIB}

try {
const req = $input.first()?.json || {};
assertWebhookAuth(req.headers);
const body = req.body || req;
const oldId = String(body.draft_id || '').trim();
if (!oldId) throw new Error('draft_id is required');

const rows = await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(oldId) + '&select=*,article:articles(*)');
const old = rows?.[0];
if (!old) throw new Error('Draft not found');

await sbRest(this.helpers, 'drafts?id=eq.' + encodeURIComponent(oldId), {
  method: 'PATCH',
  body: { approval_status: 'rerolled', queue_status: 'cancelled' }
});

const playbooks = await sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1');
const playbookRules = playbooks?.[0]?.rules_markdown || '';

const pitchRaw = await orChat(this.helpers, {
  model: MODEL_COMEDY,
  temperature: 0.92,
  maxTokens: 2000,
  system: \`És a sala de guionistas de "A TorTuga Demente". PLAYBOOK: \${playbookRules}. Cria um ângulo cómico COMPLETAMENTE DIFERENTE da manchete rejeitada. Devolve APENAS JSON válido.\`,
  user: \`Notícia base: \${old.article?.original_title || ''} — \${(old.article?.scraped_markdown || '').slice(0, 1500)}
Fact Sheet: \${JSON.stringify(old.fact_sheet || {})}
Manchete anterior REJEITADA (NÃO repitas): "\${old.ai_headline}"
Categoria: \${old.category}

Devolve JSON:
{"headline":"nova manchete máx. 14 palavras","full_article_body":"2-3 parágrafos satíricos","social_caption":"versão curta e punchy máx. 220 chars","hashtags":["tag1","tag2"],"comedy_device":"...","image_prompt":"fresh English 4:5 portrait editorial illustration prompt, bottom negative space, zero text"}\`
});
const fresh = parseJsonLoose(pitchRaw);

const [saved] = await sbRest(this.helpers, 'drafts', {
  method: 'POST',
  body: {
    article_id: old.article_id,
    category: old.category,
    fact_sheet: old.fact_sheet || {},
    pitched_angles: [fresh.headline],
    ai_headline: fresh.headline,
    ai_original_headline: fresh.headline,
    lead_paragraph: fresh.full_article_body,
    full_article_body: fresh.full_article_body,
    social_caption: fresh.social_caption,
    ig_caption: fresh.social_caption,
    hashtags: cleanHashtags(fresh.hashtags),
    comedy_device: fresh.comedy_device || 'reroll',
    region_focus: old.region_focus || 'PT',
    language_variant: old.language_variant || 'pt-PT',
    image_prompt: fresh.image_prompt,
    is_manual_priority: Boolean(old.is_manual_priority),
    approval_status: 'pending',
    edition_number: null
  }
});

const rawImgBuf = await orGenerateImage(this.helpers, fresh.image_prompt);
await sbUploadStorage(this.helpers, 'raw_' + saved.id + '.jpg', rawImgBuf, 'image/jpeg');

const cardBuf = await renderSatoriCard(this.helpers, {
  headline: fresh.headline,
  category: old.category,
  editionNumber: null,
  imageBase64: rawImgBuf.toString('base64')
});
const cardUrl = await sbUploadStorage(this.helpers, 'card_' + saved.id + '.jpg', cardBuf, 'image/jpeg');

await sbRest(this.helpers, 'drafts?id=eq.' + saved.id, {
  method: 'PATCH',
  body: { card_image_url: cardUrl }
});

return [{ json: { ok: true, old_draft_id: oldId, new_draft_id: saved.id, headline: fresh.headline, card_image_url: cardUrl } }];
} catch (err) {
  return [{ json: { ok: false, error: errMsg(err) } }];
}
`;

const wf02 = makeWorkflow({
  id: 'tortugaV2NewsroomApi',
  name: '02_TorTuga_v2_Newsroom_API',
  nodes: [
    {
      id: 'wh-create', name: 'Webhook: /create', type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [180, 140], webhookId: 'tortuga-create',
      parameters: { httpMethod: 'POST', path: 'tortuga/create', responseMode: 'responseNode', options: {} }
    },
    {
      id: 'code-create', name: 'Code: Manual Create Draft', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [460, 140], parameters: { mode: 'runOnceForAllItems', jsCode: wf02CreateCode }
    },
    {
      id: 'resp-create', name: 'Respond: /create', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1,
      position: [740, 140], parameters: { respondWith: 'firstIncomingItem', options: {} }
    },
    {
      id: 'wh-edit', name: 'Webhook: /edit-headline', type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [180, 340], webhookId: 'tortuga-edit-headline',
      parameters: { httpMethod: 'POST', path: 'tortuga/edit-headline', responseMode: 'responseNode', options: {} }
    },
    {
      id: 'code-edit', name: 'Code: Re-Render Edited Headline', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [460, 340], parameters: { mode: 'runOnceForAllItems', jsCode: wf02EditCode }
    },
    {
      id: 'resp-edit', name: 'Respond: /edit-headline', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1,
      position: [740, 340], parameters: { respondWith: 'firstIncomingItem', options: {} }
    },
    {
      id: 'wh-reroll', name: 'Webhook: /reroll', type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [180, 540], webhookId: 'tortuga-reroll',
      parameters: { httpMethod: 'POST', path: 'tortuga/reroll', responseMode: 'responseNode', options: {} }
    },
    {
      id: 'code-reroll', name: 'Code: Reroll Draft', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [460, 540], parameters: { mode: 'runOnceForAllItems', jsCode: wf02RerollCode }
    },
    {
      id: 'resp-reroll', name: 'Respond: /reroll', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1,
      position: [740, 540], parameters: { respondWith: 'firstIncomingItem', options: {} }
    }
  ],
  connections: {
    'Webhook: /create': { main: [[{ node: 'Code: Manual Create Draft', type: 'main', index: 0 }]] },
    'Code: Manual Create Draft': { main: [[{ node: 'Respond: /create', type: 'main', index: 0 }]] },
    'Webhook: /edit-headline': { main: [[{ node: 'Code: Re-Render Edited Headline', type: 'main', index: 0 }]] },
    'Code: Re-Render Edited Headline': { main: [[{ node: 'Respond: /edit-headline', type: 'main', index: 0 }]] },
    'Webhook: /reroll': { main: [[{ node: 'Code: Reroll Draft', type: 'main', index: 0 }]] },
    'Code: Reroll Draft': { main: [[{ node: 'Respond: /reroll', type: 'main', index: 0 }]] }
  }
});

// ============================================================================
// WORKFLOW 03: OMNI-PUBLISHER (IG Feed + IG Story + FB Feed + FB Story + Threads + LinkedIn + TikTok Draft)
// ============================================================================
const wf03Code = `
${SHARED_LIB}

const isLive = String($env.IG_PUBLISH_MODE || 'live').toLowerCase() === 'live';
const claim = await sbRest(this.helpers, 'rpc/claim_due_queued_post', {
  method: 'POST',
  body: { p_is_live: isLive },
  prefer: null
});

if (!claim?.claimed || !claim?.draft) {
  return [{ json: { claimed: false, reason: claim?.reason || 'No due posts' } }];
}

const d = claim.draft;
const edNum = Number(d.edition_number || 1);
const edPad = String(edNum).padStart(4, '0');
const headline = d.edited_headline || d.ai_headline;
const siteUrl = claim.public_site_url || PUBLIC_SITE_URL;

// 1. Stamp real #XXXX edition card over saved raw_<id>.jpg via Satori
const rawUrl = SB_URL + '/storage/v1/object/public/cards/raw_' + d.id + '.jpg';
let stampedBuf;
try {
  stampedBuf = await renderSatoriCard(this.helpers, {
    headline,
    category: d.category,
    editionNumber: edNum,
    imageUrl: rawUrl
  });
} catch (_e) {
  // Fallback if legacy draft only had card_image_url without raw_<id>.jpg
  const fallbackBin = await this.helpers.httpRequest({ method: 'GET', url: d.card_image_url, encoding: 'arraybuffer', json: false });
  stampedBuf = Buffer.isBuffer(fallbackBin) ? fallbackBin : Buffer.from(fallbackBin);
}
const finalCardUrl = await sbUploadStorage(this.helpers, 'published/ed_' + edPad + '.jpg', stampedBuf, 'image/jpeg');

// Build per-platform canonical captions
const baseCaptionArgs = {
  socialCaption: d.social_caption || d.ig_caption || d.lead_paragraph || headline,
  editionNumber: edNum,
  hashtags: d.hashtags || [],
  siteUrl
};
const igCaption = buildSocialCaption({ ...baseCaptionArgs, maxChars: 2150, includeHashtags: true, includeClickableUrl: false });
const fbCaption = buildSocialCaption({ ...baseCaptionArgs, maxChars: 5000, includeHashtags: true, includeClickableUrl: true });
const thCaption = buildSocialCaption({ ...baseCaptionArgs, maxChars: 495,  includeHashtags: true, includeClickableUrl: true });
const liCaption = buildSocialCaption({ ...baseCaptionArgs, maxChars: 2950, includeHashtags: true, includeClickableUrl: true });
const ttCaption = buildSocialCaption({ ...baseCaptionArgs, maxChars: 2150, includeHashtags: true, includeClickableUrl: true });

const results = {
  ig_container_id: null, ig_media_id: null, ig_permalink: null, ig_story_id: null,
  fb_post_id: null, fb_permalink: null, fb_story_id: null,
  threads_post_id: null, threads_permalink: null,
  linkedin_post_id: null, linkedin_permalink: null,
  tiktok_publish_id: null, tiktok_status: null
};
const errors = [];
let successCount = 0;

const metaToken = claim.meta_system_user_token || claim.ig_access_token || $env.META_SYSTEM_USER_TOKEN;
const fbToken = claim.fb_page_access_token || $env.FB_PAGE_ACCESS_TOKEN;
const fbApi = 'https://graph.facebook.com/v25.0';

async function sleep(ms) { await new Promise(r => setTimeout(r, ms)); }

// 2A. INSTAGRAM FEED
if (isLive && claim.ig_user_id && metaToken) {
  try {
    const c = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.ig_user_id + '/media',
      headers: { Authorization: 'Bearer ' + metaToken, 'Content-Type': 'application/json' },
      body: { image_url: finalCardUrl, caption: igCaption },
      json: true
    });
    results.ig_container_id = String(c.id);
    await sleep(4000);
    const p = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.ig_user_id + '/media_publish',
      headers: { Authorization: 'Bearer ' + metaToken, 'Content-Type': 'application/json' },
      body: { creation_id: results.ig_container_id },
      json: true
    });
    results.ig_media_id = String(p.id);
    try {
      const meta = await this.helpers.httpRequest({
        method: 'GET',
        url: fbApi + '/' + results.ig_media_id + '?fields=permalink',
        headers: { Authorization: 'Bearer ' + metaToken },
        json: true
      });
      results.ig_permalink = meta.permalink || null;
    } catch (_e) {}
    successCount++;
  } catch (err) {
    errors.push('IG Feed: ' + (err.message || err));
  }
}

// 2B. INSTAGRAM PHOTO STORY
if (isLive && claim.ig_story_enabled && claim.ig_user_id && metaToken) {
  try {
    const sc = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.ig_user_id + '/media',
      headers: { Authorization: 'Bearer ' + metaToken, 'Content-Type': 'application/json' },
      body: { image_url: finalCardUrl, media_type: 'STORIES' },
      json: true
    });
    await sleep(4000);
    const sp = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.ig_user_id + '/media_publish',
      headers: { Authorization: 'Bearer ' + metaToken, 'Content-Type': 'application/json' },
      body: { creation_id: String(sc.id) },
      json: true
    });
    results.ig_story_id = String(sp.id);
  } catch (err) {
    errors.push('IG Story: ' + (err.message || err));
  }
}

// 3A. FACEBOOK PAGE FRONT PAGE FEED (2-Step Unpublished Photo -> /feed Fix)
if (isLive && claim.fb_page_id && fbToken && String($env.FB_PUBLISH_ENABLED || 'true') === 'true') {
  try {
    const up = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.fb_page_id + '/photos',
      headers: { Authorization: 'Bearer ' + fbToken, 'Content-Type': 'application/json' },
      body: { url: finalCardUrl, published: false },
      json: true
    });
    const fp = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.fb_page_id + '/feed',
      headers: { Authorization: 'Bearer ' + fbToken, 'Content-Type': 'application/json' },
      body: { message: fbCaption, attached_media: [{ media_fbid: String(up.id) }] },
      json: true
    });
    results.fb_post_id = String(fp.id);
    results.fb_permalink = 'https://www.facebook.com/' + results.fb_post_id;
    successCount++;
  } catch (err) {
    errors.push('FB Feed: ' + (err.message || err));
  }
}

// 3B. FACEBOOK PAGE PHOTO STORY (Separate Unpublished Photo -> /photo_stories)
if (isLive && claim.fb_story_enabled && claim.fb_page_id && fbToken && String($env.FB_PUBLISH_ENABLED || 'true') === 'true') {
  try {
    const sup = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.fb_page_id + '/photos',
      headers: { Authorization: 'Bearer ' + fbToken, 'Content-Type': 'application/json' },
      body: { url: finalCardUrl, published: false },
      json: true
    });
    const st = await this.helpers.httpRequest({
      method: 'POST',
      url: fbApi + '/' + claim.fb_page_id + '/photo_stories',
      headers: { Authorization: 'Bearer ' + fbToken, 'Content-Type': 'application/json' },
      body: { photo_id: String(sup.id) },
      json: true
    });
    results.fb_story_id = String(st.post_id || st.id || 'ok');
  } catch (err) {
    errors.push('FB Story: ' + (err.message || err));
  }
}

// 4. THREADS (500-char Guarded Caption)
if (isLive && claim.threads_user_id && claim.threads_access_token && String($env.THREADS_PUBLISH_ENABLED || 'true') === 'true') {
  try {
    const tc = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://graph.threads.net/v1.0/' + claim.threads_user_id + '/threads',
      headers: { Authorization: 'Bearer ' + claim.threads_access_token, 'Content-Type': 'application/json' },
      body: { media_type: 'IMAGE', image_url: finalCardUrl, text: thCaption },
      json: true
    });
    await sleep(4000);
    const tp = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://graph.threads.net/v1.0/' + claim.threads_user_id + '/threads_publish',
      headers: { Authorization: 'Bearer ' + claim.threads_access_token, 'Content-Type': 'application/json' },
      body: { creation_id: String(tc.id) },
      json: true
    });
    results.threads_post_id = String(tp.id);
    try {
      const tm = await this.helpers.httpRequest({
        method: 'GET',
        url: 'https://graph.threads.net/v1.0/' + results.threads_post_id + '?fields=permalink',
        headers: { Authorization: 'Bearer ' + claim.threads_access_token },
        json: true
      });
      results.threads_permalink = tm.permalink || null;
    } catch (_e) {}
    successCount++;
  } catch (err) {
    errors.push('Threads: ' + (err.message || err));
  }
}

// 5. LINKEDIN PERSONAL PROFILE (3-Step Official /rest/images + /rest/posts)
if (isLive && claim.linkedin_enabled && claim.linkedin_person_urn && claim.linkedin_access_token) {
  try {
    const liHeaders = {
      Authorization: 'Bearer ' + claim.linkedin_access_token,
      'Content-Type': 'application/json',
      'Linkedin-Version': '202608',
      'X-Restli-Protocol-Version': '2.0.0'
    };
    const init = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://api.linkedin.com/rest/images?action=initializeUpload',
      headers: liHeaders,
      body: { initializeUploadRequest: { owner: claim.linkedin_person_urn } },
      json: true
    });
    const uploadUrl = init?.value?.uploadUrl;
    const imageUrn = init?.value?.image;
    if (!uploadUrl || !imageUrn) throw new Error('LinkedIn initializeUpload missing uploadUrl/image');

    await this.helpers.httpRequest({
      method: 'PUT',
      url: uploadUrl,
      headers: { Authorization: 'Bearer ' + claim.linkedin_access_token, 'Content-Type': 'image/jpeg' },
      body: stampedBuf,
      json: false
    });

    const postResp = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://api.linkedin.com/rest/posts',
      headers: liHeaders,
      body: {
        author: claim.linkedin_person_urn,
        commentary: liCaption,
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        content: { media: { id: imageUrn } },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false
      },
      returnFullResponse: true,
      json: true
    });
    const postUrn = postResp?.headers?.['x-restli-id'] || postResp?.headers?.['X-RestLi-Id'] || 'published';
    results.linkedin_post_id = String(postUrn);
    results.linkedin_permalink = postUrn.startsWith('urn:') ? ('https://www.linkedin.com/feed/update/' + encodeURIComponent(postUrn)) : null;
    successCount++;
  } catch (err) {
    errors.push('LinkedIn: ' + (err.message || err));
  }
}

// 6. TIKTOK PHOTO DRAFT (MEDIA_UPLOAD -> Phone Inbox Notification)
if (isLive && claim.tiktok_enabled && claim.tiktok_access_token) {
  try {
    const ttResp = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://open.tiktokapis.com/v2/post/publish/content/init/',
      headers: {
        Authorization: 'Bearer ' + claim.tiktok_access_token,
        'Content-Type': 'application/json; charset=UTF-8'
      },
      body: {
        post_info: {
          title: headline.slice(0, 90),
          description: ttCaption
        },
        source_info: {
          source: 'PULL_FROM_URL',
          photo_cover_index: 0,
          photo_images: [
            ($env.NEWSROOM_PUBLIC_URL
              ? String($env.NEWSROOM_PUBLIC_URL).replace(/\\/+$/, '') + '/tiktok-media/ed_' + edPad + '.jpg'
              : finalCardUrl)
          ]
        },
        post_mode: 'MEDIA_UPLOAD',
        media_type: 'PHOTO'
      },
      json: true
    });
    if (ttResp?.error?.code && ttResp.error.code !== 'ok') {
      throw new Error(ttResp.error.message || ttResp.error.code);
    }
    results.tiktok_publish_id = String(ttResp?.data?.publish_id || 'inbox');
    results.tiktok_status = 'inbox_draft';
    successCount++;
  } catch (err) {
    errors.push('TikTok Draft: ' + (err.message || err));
  }
}

// 7. Commit Publish OR Roll Back Edition Number on Total Failure
if (!isLive || successCount > 0) {
  await sbRest(this.helpers, 'rpc/mark_post_published_v2', {
    method: 'POST',
    body: {
      p_draft_id: d.id,
      p_card_image_url: finalCardUrl,
      p_ig_container_id: results.ig_container_id,
      p_ig_media_id: results.ig_media_id,
      p_ig_permalink: results.ig_permalink,
      p_ig_story_id: results.ig_story_id,
      p_fb_post_id: results.fb_post_id,
      p_fb_permalink: results.fb_permalink,
      p_fb_story_id: results.fb_story_id,
      p_threads_post_id: results.threads_post_id,
      p_threads_permalink: results.threads_permalink,
      p_linkedin_post_id: results.linkedin_post_id,
      p_linkedin_permalink: results.linkedin_permalink,
      p_tiktok_publish_id: results.tiktok_publish_id,
      p_tiktok_status: results.tiktok_status,
      p_publish_error: errors.length ? errors.join(' | ') : null
    },
    prefer: null
  });
  return [{ json: { ok: true, edition: edPad, successCount, results, warnings: errors } }];
}

await sbRest(this.helpers, 'rpc/mark_post_publish_failed', {
  method: 'POST',
  body: { p_draft_id: d.id, p_error: errors.join(' | ') || 'All targets failed' },
  prefer: null
});
return [{ json: { ok: false, rolled_back: true, errors } }];
`;

const wf03 = makeWorkflow({
  id: 'tortugaV2OmniPublisher',
  name: '03_TorTuga_v2_Omni_Publisher',
  nodes: [
    {
      id: 'sched-03', name: 'Schedule: Every 1 Minute', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
      position: [180, 260],
      parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 1 }] } }
    },
    {
      id: 'code-03', name: 'Code: Stamp & Omni-Publish', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [500, 260],
      parameters: { mode: 'runOnceForAllItems', jsCode: wf03Code }
    }
  ],
  connections: {
    'Schedule: Every 1 Minute': { main: [[{ node: 'Code: Stamp & Omni-Publish', type: 'main', index: 0 }]] }
  }
});

// ============================================================================
// WORKFLOW 04: SOCIAL TOKEN GUARD (Meta Health + Threads 60d + TikTok OAuth Refresh)
// ============================================================================
const wf04Code = `
${SHARED_LIB}

const [state] = await sbRest(this.helpers, 'system_state?id=eq.1&select=*');
if (!state) return [{ json: { ok: false, error: 'Missing system_state' } }];

const report = {};
const patch = {};

// 1. Meta System User health check
if (state.meta_system_user_token) {
  try {
    const me = await this.helpers.httpRequest({
      method: 'GET',
      url: 'https://graph.facebook.com/v25.0/me?fields=id,name',
      headers: { Authorization: 'Bearer ' + state.meta_system_user_token },
      json: true
    });
    report.meta = { ok: true, id: me.id };
  } catch (e) {
    report.meta = { ok: false, error: e.message };
  }
}

// 2. Refresh 60-day Threads long-lived token
if (state.threads_access_token) {
  try {
    const tr = await this.helpers.httpRequest({
      method: 'GET',
      url: 'https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=' + encodeURIComponent(state.threads_access_token),
      json: true
    });
    if (tr?.access_token) {
      patch.threads_access_token = tr.access_token;
      report.threads = { ok: true, refreshed: true };
    }
  } catch (e) {
    report.threads = { ok: false, error: e.message };
  }
}

// 3. Refresh TikTok OAuth Access Token (24h access token -> 365d refresh token)
if (state.tiktok_enabled && state.tiktok_refresh_token && $env.TIKTOK_CLIENT_KEY && $env.TIKTOK_CLIENT_SECRET) {
  try {
    const formBody = new URLSearchParams({
      client_key: $env.TIKTOK_CLIENT_KEY,
      client_secret: $env.TIKTOK_CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: state.tiktok_refresh_token
    }).toString();
    const tt = await this.helpers.httpRequest({
      method: 'POST',
      url: 'https://open.tiktokapis.com/v2/oauth/token/',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody,
      json: true
    });
    if (tt?.access_token) {
      patch.tiktok_access_token = tt.access_token;
      if (tt.refresh_token) patch.tiktok_refresh_token = tt.refresh_token;
      patch.tiktok_token_expires_at = new Date(Date.now() + Number(tt.expires_in || 86400) * 1000).toISOString();
      report.tiktok = { ok: true, refreshed: true };
    }
  } catch (e) {
    report.tiktok = { ok: false, error: e.message };
  }
}

if (Object.keys(patch).length > 0) {
  await sbRest(this.helpers, 'system_state?id=eq.1', { method: 'PATCH', body: patch });
}

return [{ json: { ok: true, checked_at: new Date().toISOString(), report } }];
`;

const wf04 = makeWorkflow({
  id: 'tortugaV2TokenGuard',
  name: '04_TorTuga_v2_Social_Token_Guard',
  nodes: [
    {
      id: 'sched-04', name: 'Schedule: Every 12 Hours', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
      position: [180, 260],
      parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 12 }] } }
    },
    {
      id: 'code-04', name: 'Code: Verify & Refresh Social Tokens', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [500, 260],
      parameters: { mode: 'runOnceForAllItems', jsCode: wf04Code }
    }
  ],
  connections: {
    'Schedule: Every 12 Hours': { main: [[{ node: 'Code: Verify & Refresh Social Tokens', type: 'main', index: 0 }]] }
  }
});

// ============================================================================
// WORKFLOW 05: PHASE 4 INTELLIGENCE LOOP (Metrics Harvester + Sunday Reflexion)
// ============================================================================
const wf05HarvestCode = `
${SHARED_LIB}

const incoming = $input.first()?.json || {};
if (incoming.headers) assertWebhookAuth(incoming.headers);

const [state] = await sbRest(this.helpers, 'system_state?id=eq.1&select=*');
if (!state) return [{ json: { ok: false, error: 'Missing system_state' } }];

const fbApi = 'https://graph.facebook.com/v25.0';
const metaToken = state.meta_system_user_token || state.ig_access_token;
const fbToken = state.fb_page_access_token;

// 1. Harvest 24h / 72h / 7d Instagram Post Insights (2026 metrics: views, reach, shares, saved, likes, comments)
const recentPub = await sbRest(
  this.helpers,
  'drafts?approval_status=eq.published&ig_media_id=not.is.null&order=published_at.desc&limit=25&select=id,ig_media_id,published_at'
);

let updatedPosts = 0;
let sumReach = 0, sumViews = 0, sumShares = 0, sumSaves = 0;

if (metaToken && Array.isArray(recentPub)) {
  for (const p of recentPub) {
    const ageHours = (Date.now() - new Date(p.published_at).getTime()) / 3600000;
    const windowTag = ageHours >= 150 ? '7d' : ageHours >= 60 ? '72h' : '24h';
    try {
      const ins = await this.helpers.httpRequest({
        method: 'GET',
        url: fbApi + '/' + p.ig_media_id + '/insights?metric=views,reach,shares,saved,likes,comments',
        headers: { Authorization: 'Bearer ' + metaToken },
        json: true
      });
      const map = {};
      for (const m of (ins?.data || [])) {
        map[m.name] = Number(m?.values?.[0]?.value || 0);
      }
      const reach = Math.max(map.reach || 0, 1);
      const views = map.views || 0;
      const shares = map.shares || 0;
      const saves = map.saved || 0;
      const comments = map.comments || 0;
      const likes = map.likes || 0;
      const virality = Number((((5 * shares) + (3 * saves) + (2 * comments) + likes) / reach * 100).toFixed(2));

      sumReach += (map.reach || 0);
      sumViews += views;
      sumShares += shares;
      sumSaves += saves;

      await sbRest(this.helpers, 'metrics', {
        method: 'POST',
        body: {
          draft_id: p.id,
          platform: 'instagram',
          snapshot_window: windowTag,
          views, reach: map.reach || 0, shares, saves, comments, likes,
          virality_score: virality
        }
      });
      await sbRest(this.helpers, 'drafts?id=eq.' + p.id, {
        method: 'PATCH',
        body: { virality_score: virality }
      });
      updatedPosts++;
    } catch (_e) {}
  }
}

// 2. Capture Account-Level Followers & 30d KPIs for Control Webapp
if (metaToken && state.ig_user_id) {
  try {
    const igAcc = await this.helpers.httpRequest({
      method: 'GET',
      url: fbApi + '/' + state.ig_user_id + '?fields=followers_count,media_count',
      headers: { Authorization: 'Bearer ' + metaToken },
      json: true
    });
    await sbRest(this.helpers, 'account_metrics', {
      method: 'POST',
      body: {
        platform: 'instagram',
        followers: Number(igAcc.followers_count || 0),
        posts_count: Number(igAcc.media_count || 0),
        reach_30d: sumReach,
        views_30d: sumViews,
        shares_30d: sumShares,
        saves_30d: sumSaves
      }
    });
  } catch (_e) {}
}

if (fbToken && state.fb_page_id) {
  try {
    const fbAcc = await this.helpers.httpRequest({
      method: 'GET',
      url: fbApi + '/' + state.fb_page_id + '?fields=followers_count,fan_count',
      headers: { Authorization: 'Bearer ' + fbToken },
      json: true
    });
    await sbRest(this.helpers, 'account_metrics', {
      method: 'POST',
      body: {
        platform: 'facebook',
        followers: Number(fbAcc.followers_count || fbAcc.fan_count || 0)
      }
    });
  } catch (_e) {}
}

if (state.threads_access_token && state.threads_user_id) {
  try {
    const thIns = await this.helpers.httpRequest({
      method: 'GET',
      url: 'https://graph.threads.net/v1.0/' + state.threads_user_id + '/threads_insights?metric=views,followers_count',
      headers: { Authorization: 'Bearer ' + state.threads_access_token },
      json: true
    });
    const tMap = {};
    for (const m of (thIns?.data || [])) {
      tMap[m.name] = Number(m?.total_value?.value || m?.values?.[0]?.value || 0);
    }
    await sbRest(this.helpers, 'account_metrics', {
      method: 'POST',
      body: {
        platform: 'threads',
        followers: tMap.followers_count || 0,
        views_30d: tMap.views || 0
      }
    });
  } catch (_e) {}
}

return [{ json: { ok: true, updated_posts: updatedPosts } }];
`;

const wf05ReflexionCode = `
${SHARED_LIB}

const incoming = $input.first()?.json || {};
if (incoming.headers) assertWebhookAuth(incoming.headers);

const [playbooks, drafts] = await Promise.all([
  sbRest(this.helpers, 'editorial_playbook?is_active=eq.true&order=version.desc&limit=1'),
  sbRest(this.helpers, 'drafts?order=created_at.desc&limit=40&select=edition_number,category,comedy_device,language_variant,ai_headline,edited_headline,edited_headline_diff,approval_status,rejection_reason,virality_score')
]);

const currentRules = playbooks?.[0]?.rules_markdown || 'Sátira lusófona deadpan.';
const hits = (drafts || []).filter(d => d.approval_status === 'published').sort((a, b) => (b.virality_score || 0) - (a.virality_score || 0)).slice(0, 5);
const rejected = (drafts || []).filter(d => d.approval_status === 'rejected').slice(0, 8);
const edits = (drafts || []).filter(d => d.edited_headline_diff).slice(0, 8);

const reflexRaw = await orChat(this.helpers, {
  model: MODEL_COMEDY,
  temperature: 0.4,
  maxTokens: 2000,
  system: 'És o Diretor Editorial de "A TorTuga Demente". Analisa o desempenho semanal e propõe melhorias concretas (2 a 3 ajustes cirúrgicos) ao Playbook mantendo regra 80/20 (80% formatos provados, 20% exploração). Devolve APENAS JSON válido.',
  user: \`PLAYBOOK ATUAL:
\${currentRules}

TOP HITS RECENTES:
\${JSON.stringify(hits)}

RASCUNHOS REJEITADOS:
\${JSON.stringify(rejected)}

EDIÇÕES MANUAIS DO EDITOR (antes -> depois):
\${JSON.stringify(edits)}

Devolve JSON:
{"summary":"resumo em inglês (3-4 frases) para o painel de controlo explicando o que mudou e porquê","proposed_rules_markdown":"o playbook completo atualizado em português pronto a ativar"}\`
});

const proposal = parseJsonLoose(reflexRaw);
const [saved] = await sbRest(this.helpers, 'playbook_proposals', {
  method: 'POST',
  body: {
    summary: proposal.summary || 'Weekly Reflexion playbook update proposal.',
    proposed_rules_markdown: proposal.proposed_rules_markdown || currentRules,
    metrics_snapshot: { hits_count: hits.length, rejected_count: rejected.length, edits_count: edits.length },
    status: 'pending'
  }
});

return [{ json: { ok: true, proposal_id: saved.id } }];
`;

const wf05 = makeWorkflow({
  id: 'tortugaV2IntelligenceLoop',
  name: '05_TorTuga_v2_Intelligence_Loop',
  nodes: [
    {
      id: 'sched-harvest', name: 'Schedule: Daily 04:00 Lisbon Metrics', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
      position: [180, 140],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 4 * * *' }] } }
    },
    {
      id: 'wh-harvest', name: 'Webhook: /harvest-metrics', type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [180, 300], webhookId: 'tortuga-harvest-metrics',
      parameters: { httpMethod: 'POST', path: 'tortuga/harvest-metrics', responseMode: 'onReceived', options: {} }
    },
    {
      id: 'code-harvest', name: 'Code: Harvest 24h/72h/7d Insights', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [520, 220], parameters: { mode: 'runOnceForAllItems', jsCode: wf05HarvestCode }
    },
    {
      id: 'sched-reflex', name: 'Schedule: Sunday 22:00 Lisbon Reflexion', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
      position: [180, 500],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 22 * * 0' }] } }
    },
    {
      id: 'wh-reflex', name: 'Webhook: /run-reflexion', type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [180, 660], webhookId: 'tortuga-run-reflexion',
      parameters: { httpMethod: 'POST', path: 'tortuga/run-reflexion', responseMode: 'onReceived', options: {} }
    },
    {
      id: 'code-reflex', name: 'Code: Sunday Night Reflexion', type: 'n8n-nodes-base.code', typeVersion: 2,
      position: [520, 580], parameters: { mode: 'runOnceForAllItems', jsCode: wf05ReflexionCode }
    }
  ],
  connections: {
    'Schedule: Daily 04:00 Lisbon Metrics': { main: [[{ node: 'Code: Harvest 24h/72h/7d Insights', type: 'main', index: 0 }]] },
    'Webhook: /harvest-metrics': { main: [[{ node: 'Code: Harvest 24h/72h/7d Insights', type: 'main', index: 0 }]] },
    'Schedule: Sunday 22:00 Lisbon Reflexion': { main: [[{ node: 'Code: Sunday Night Reflexion', type: 'main', index: 0 }]] },
    'Webhook: /run-reflexion': { main: [[{ node: 'Code: Sunday Night Reflexion', type: 'main', index: 0 }]] }
  }
});

// Write all 5 clean v2 workflow JSONs
const OUTPUTS = [
  ['01_visual_factory.json', wf01],
  ['02_newsroom_api.json', wf02],
  ['03_omni_publisher.json', wf03],
  ['04_token_guard.json', wf04],
  ['05_intelligence_loop.json', wf05]
];

for (const [filename, wf] of OUTPUTS) {
  const dest = path.join(WORKFLOWS_DIR, filename);
  fs.writeFileSync(dest, JSON.stringify(wf, null, 2) + '\n', 'utf8');
  console.log(`Generated workflows/${filename} (${wf.nodes.length} nodes, id=${wf.id})`);
}
