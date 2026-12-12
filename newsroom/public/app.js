/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   app.js                                         ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/12 18:18:12 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/12 18:18:48 by Mapache            ▒ ░██  ██░ ▒          */
/*                                                         ██████             */
/*                                                                            */
/* ************************************************************************** */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const cfg = window.__TORTUGA_CONFIG__ || {};
const supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

const CAT_STYLE = {
  'Nacionais':      { color: '#FF8800', ink: '#09090B' },
  'Política':       { color: '#FF004C', ink: '#FAFAFA' },
  'Internacionais': { color: '#00E5FF', ink: '#09090B' },
  'Gente':          { color: '#C433FF', ink: '#FAFAFA' },
  'Desporto':       { color: '#1A85FF', ink: '#FAFAFA' },
  'Espetáculo':     { color: '#FFE600', ink: '#09090B' }
};

const REJECT_BUTTONS = [
  { label: '😴 Not Funny',     value: 'Sem Piada' },
  { label: '🗣️ Bad Tone',      value: 'Calão / Tom Desadequado' },
  { label: '⚠️ Too Fake News', value: 'Demasiado Fake News' },
  { label: '📰 Bad Topic',     value: 'Tema Mau' }
];

let currentSession = null;
let systemState = null;
let allDrafts = [];
let telemetry = null;
let accountMetrics = [];
let proposals = [];
let activePlaybook = null;
let adminUsers = [];

const $ = (id) => document.getElementById(id);

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

function fmtBytes(bytes) {
  const b = Number(bytes || 0);
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

function fmtLisbon(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Lisbon',
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    }).format(new Date(iso));
  } catch (_e) {
    return iso;
  }
}

let toastTimer;
function showToast(msg, isErr = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('err', isErr);
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4500);
}

async function apiFetch(path, opts = {}) {
  const token = currentSession?.access_token;
  const res = await fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// Compute next even Lisbon hour slot (or +5 min if queue is empty / publishSoon)
function computeNextSlot(existingQueued, publishSoon = false) {
  const now = new Date();
  if (publishSoon || existingQueued.length === 0) {
    return new Date(now.getTime() + 5 * 60 * 1000).toISOString();
  }
  const latestMs = Math.max(
    now.getTime(),
    ...existingQueued.map(d => new Date(d.scheduled_for || now).getTime())
  );
  const candidate = new Date(latestMs + 60 * 60 * 1000);
  candidate.setMinutes(0, 0, 0);
  // Advance to next even hour in Europe/Lisbon
  for (let i = 0; i < 6; i++) {
    const lisbonHour = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', hour: '2-digit', hour12: false }).format(candidate)
    );
    if (lisbonHour % 2 === 0 && candidate.getTime() > latestMs + 30 * 60 * 1000) {
      return candidate.toISOString();
    }
    candidate.setTime(candidate.getTime() + 60 * 60 * 1000);
  }
  return new Date(latestMs + 2 * 60 * 60 * 1000).toISOString();
}

// =========================================================================
// DATA LOADING
// =========================================================================
async function loadAllData() {
  try {
    const [stateRes, draftsRes, acctRes, propRes, pbRes, usersRes, teleRes] = await Promise.all([
      supabase.from('system_state').select('*').eq('id', 1).single(),
      supabase
        .from('drafts')
        .select('*, article:articles(source_url, source_outlet, original_title)')
        .order('created_at', { ascending: false })
        .limit(150),
      supabase.from('account_metrics').select('*').order('captured_at', { ascending: false }).limit(50),
      supabase.from('playbook_proposals').select('*').order('created_at', { ascending: false }).limit(10),
      supabase.from('editorial_playbook').select('*').eq('is_active', true).order('version', { ascending: false }).limit(1),
      supabase.from('admin_users').select('*').order('added_at', { ascending: true }),
      apiFetch('/api/telemetry').catch(e => ({ error: e.message }))
    ]);

    if (stateRes.error) throw stateRes.error;
    systemState = stateRes.data;
    allDrafts = draftsRes.data || [];
    accountMetrics = acctRes.data || [];
    proposals = propRes.data || [];
    activePlaybook = (pbRes.data || [])[0] || null;
    adminUsers = usersRes.data || [];
    telemetry = teleRes;

    renderTopbar();
    renderPendingDrafts();
    renderBacklog();
    renderQueueAndPublished();
    renderTelemetryAndAccounts();
    renderBrainTab();
  } catch (err) {
    showToast(`Load error: ${err.message}`, true);
  }
}

function renderTopbar() {
  const paused = Boolean(systemState?.is_paused);
  const btn = $('killSwitchBtn');
  btn.classList.toggle('paused', paused);
  btn.classList.toggle('active', !paused);
  btn.textContent = paused ? '🛑 PAUSED (KILL-SWITCH)' : '● SYSTEM ACTIVE';

  const pending = allDrafts.filter(d => d.approval_status === 'pending');
  const backlog = allDrafts.filter(
    d => d.edition_number == null &&
      ['pending', 'approved', 'edited_approved'].includes(d.approval_status) &&
      d.queue_status !== 'queued' && d.queue_status !== 'publishing' && d.queue_status !== 'published'
  );
  const queued = allDrafts.filter(d => ['queued', 'publishing'].includes(d.queue_status));

  $('cntDrafts').textContent = pending.length;
  $('cntBacklog').textContent = backlog.length;
  $('cntQueue').textContent = queued.length;
  $('nextEditionLabel').textContent = `Next Edition: #${String(systemState?.next_edition_number || 1).padStart(4, '0')}`;
}

function buildDraftCard(d, isBacklog = false) {
  const cs = CAT_STYLE[d.category] || { color: '#00FF8C', ink: '#09090B' };
  const headline = d.edited_headline || d.ai_headline || '(Untitled)';
  const caption = d.social_caption || d.ig_caption || d.lead_paragraph || '';
  const fullBody = d.full_article_body || d.lead_paragraph || '';
  const tags = Array.isArray(d.hashtags) && d.hashtags.length
    ? [...new Set([...d.hashtags.map(t => (t.startsWith('#') ? t : '#' + t)), '#tortugademente', '#news', '#noticias'])].join(' ')
    : '#tortugademente #news #noticias';
  const sourceUrl = d.article?.source_url || '';
  const sourceOutlet = d.article?.source_outlet || 'Manual Prompt';

  return `
    <article class="draft-card" style="--cat-color:${cs.color}; --cat-ink:${cs.ink};">
      ${d.card_image_url ? `
        <div class="draft-media">
          <img src="${esc(d.card_image_url)}?t=${Date.now()}" alt="${esc(headline)}" loading="lazy" />
        </div>
      ` : ''}
      <div class="draft-body">
        <div class="meta-row">
          <span class="cat-pill">${esc(d.category)}</span>
          <span class="status-badge">${esc(d.approval_status)}${d.is_manual_priority ? ' ★' : ''}</span>
        </div>
        <h3 class="draft-headline">${esc(headline)}</h3>
        <div class="draft-copy"><strong>Social:</strong> ${esc(caption)}</div>
        <details style="font-size:0.8rem; color:var(--muted);">
          <summary class="mono" style="cursor:pointer; color:var(--cyan);">Full Website Article</summary>
          <p class="draft-copy" style="margin-top:6px;">${esc(fullBody)}</p>
        </details>
        <div class="draft-tags">${esc(tags)}</div>
        <div class="mono" style="font-size:0.7rem; color:var(--muted);">
          Source: ${sourceUrl ? `<a href="${esc(sourceUrl)}" target="_blank" style="color:var(--ink);">${esc(sourceOutlet)} ↗</a>` : esc(sourceOutlet)} · ${fmtLisbon(d.created_at)}
        </div>

        <div class="action-row">
          <button class="btn btn-mint btn-sm js-approve" data-id="${d.id}" data-soon="${isBacklog ? 'true' : 'false'}">
            ${isBacklog ? '🚀 Publish in 5m' : '✅ Approve'}
          </button>
          ${isBacklog ? `<button class="btn btn-cyan btn-sm js-approve" data-id="${d.id}" data-soon="false">🗓️ Enqueue</button>` : ''}
          <button class="btn btn-sm js-edit" data-id="${d.id}" data-headline="${esc(headline)}">✏️ Edit</button>
          <button class="btn btn-warn btn-sm js-reroll" data-id="${d.id}">🔄 Reroll</button>
        </div>

        <div class="reject-row">
          ${REJECT_BUTTONS.map(r => `
            <button class="btn btn-sm js-reject" data-id="${d.id}" data-reason="${esc(r.value)}">${r.label}</button>
          `).join('')}
        </div>
      </div>
    </article>
  `;
}

function renderPendingDrafts() {
  const pending = allDrafts.filter(d => d.approval_status === 'pending' && d.queue_status !== 'queued');
  $('draftsGrid').innerHTML = pending.length
    ? pending.map(d => buildDraftCard(d, false)).join('')
    : `<div class="empty-box" style="grid-column:1/-1;">No pending drafts right now. Click <strong>⚡ Generate Batch (2)</strong> or open <strong>+ Manual Studio</strong>.</div>`;
}

function renderBacklog() {
  const backlog = allDrafts.filter(
    d => d.edition_number == null &&
      ['pending', 'approved', 'edited_approved'].includes(d.approval_status) &&
      !['queued', 'publishing', 'published'].includes(d.queue_status)
  );
  $('backlogGrid').innerHTML = backlog.length
    ? backlog.map(d => buildDraftCard(d, true)).join('')
    : `<div class="empty-box" style="grid-column:1/-1;">Zero unpublished backlog drafts sitting idle in Supabase.</div>`;
}

function renderQueueAndPublished() {
  const active = allDrafts
    .filter(d => ['queued', 'publishing', 'cancelled'].includes(d.queue_status) && d.approval_status !== 'published')
    .sort((a, b) => new Date(a.scheduled_for || 0) - new Date(b.scheduled_for || 0));

  $('activeQueueList').innerHTML = active.length
    ? active.map(d => {
        const headline = d.edited_headline || d.ai_headline;
        const dtVal = d.scheduled_for ? new Date(d.scheduled_for).toISOString().slice(0, 16) : '';
        return `
          <div class="queue-row">
            <img class="queue-thumb" src="${esc(d.card_image_url || '')}" alt="" />
            <div>
              <div class="meta-row" style="justify-content:flex-start; gap:8px;">
                <span class="status-badge status-${esc(d.queue_status)}">${esc(d.queue_status)}</span>
                <span class="mono" style="color:var(--mint);">${esc(d.category)}</span>
                ${d.is_manual_priority ? '<span class="mono" style="color:var(--warn);">★ PRIORITY</span>' : ''}
              </div>
              <div style="font-weight:700; margin:4px 0;">${esc(headline)}</div>
              <div class="mono" style="font-size:0.72rem; color:var(--muted);">Scheduled (Lisbon): ${fmtLisbon(d.scheduled_for)}</div>
              ${d.publish_error ? `<div class="mono" style="font-size:0.72rem; color:var(--danger); margin-top:4px;">Error: ${esc(d.publish_error)}</div>` : ''}
            </div>
            <div class="queue-actions" style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
              <input type="datetime-local" class="js-reschedule-input" data-id="${d.id}" value="${dtVal}" style="width:185px; padding:5px;" />
              <button class="btn btn-sm js-reschedule" data-id="${d.id}">Save Time</button>
              <button class="btn btn-sm js-toggle-prio" data-id="${d.id}" data-prio="${!d.is_manual_priority}">
                ${d.is_manual_priority ? 'Unpin' : '★ Pin'}
              </button>
              <button class="btn btn-danger btn-sm js-unqueue" data-id="${d.id}">Cancel</button>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="empty-box">Publishing queue is empty.</div>`;

  const published = allDrafts
    .filter(d => d.approval_status === 'published' && d.edition_number != null)
    .sort((a, b) => Number(b.edition_number) - Number(a.edition_number))
    .slice(0, 25);

  const siteUrl = cfg.publicSiteUrl || 'https://tortugademente.pages.dev';

  $('publishedList').innerHTML = published.length
    ? published.map(d => {
        const ed = '#' + String(d.edition_number).padStart(4, '0');
        const headline = d.edited_headline || d.ai_headline;
        return `
          <div class="queue-row">
            <img class="queue-thumb" src="${esc(d.card_image_url || '')}" alt="" />
            <div>
              <div class="meta-row" style="justify-content:flex-start; gap:8px;">
                <span class="status-badge status-published">ED. ${ed}</span>
                <span class="mono" style="color:var(--mint);">${esc(d.category)}</span>
                <span class="mono" style="color:var(--muted);">${fmtLisbon(d.published_at)}</span>
                <span class="mono" style="color:var(--warn);">Virality: ${Number(d.virality_score || 0).toFixed(1)}</span>
              </div>
              <div style="font-weight:700; margin:4px 0;">${esc(headline)}</div>
              <div class="platform-links">
                <a class="plink" href="${esc(siteUrl)}/?ed=${d.edition_number}" target="_blank">WEB ↗</a>
                ${d.ig_permalink ? `<a class="plink" href="${esc(d.ig_permalink)}" target="_blank">IG FEED ↗</a>` : ''}
                ${d.ig_story_id ? `<span class="plink">IG STORY ✓</span>` : ''}
                ${d.fb_permalink ? `<a class="plink" href="${esc(d.fb_permalink)}" target="_blank">FB FEED ↗</a>` : ''}
                ${d.fb_story_id ? `<span class="plink">FB STORY ✓</span>` : ''}
                ${d.threads_permalink ? `<a class="plink" href="${esc(d.threads_permalink)}" target="_blank">THREADS ↗</a>` : ''}
                ${d.linkedin_permalink ? `<a class="plink" href="${esc(d.linkedin_permalink)}" target="_blank">LINKEDIN ↗</a>` : ''}
                ${d.tiktok_publish_id ? `<span class="plink">TIKTOK DRAFT ✓</span>` : ''}
              </div>
              ${d.publish_error ? `<div class="mono" style="font-size:0.7rem; color:var(--orange); margin-top:4px;">Partial warnings: ${esc(d.publish_error)}</div>` : ''}
            </div>
            <div></div>
          </div>
        `;
      }).join('')
    : `<div class="empty-box">No published editions yet.</div>`;
}

// SVG Ring Chart Builder (shows SPACE LEFT % cleanly)
function buildRingCard({ title, leftPct, primaryLabel, detail, color }) {
  const clamped = Math.max(0, Math.min(100, Number(leftPct || 0)));
  const r = 48;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const ringColor = clamped < 15 ? '#FF004C' : clamped < 30 ? '#FFE600' : color;

  return `
    <div class="ring-card" style="--ring-color:${ringColor};">
      <div class="ring-title">${esc(title)}</div>
      <div class="ring-wrap">
        <svg class="ring-svg" viewBox="0 0 118 118">
          <circle cx="59" cy="59" r="${r}" fill="none" stroke="#26262F" stroke-width="11" />
          <circle cx="59" cy="59" r="${r}" fill="none" stroke="${ringColor}" stroke-width="11"
            stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="butt" />
        </svg>
        <div class="ring-center">
          <span class="ring-pct">${Math.round(clamped)}%</span>
          <span class="ring-sub">LEFT</span>
        </div>
      </div>
      <div class="mono" style="font-size:0.82rem; font-weight:700;">${esc(primaryLabel)}</div>
      <div class="ring-detail">${esc(detail)}</div>
    </div>
  `;
}

function renderTelemetryAndAccounts() {
  const svc = telemetry?.services || {};
  $('servicePills').innerHTML = [
    ['n8n', svc.n8n], ['satori', svc.satori], ['newsroom', svc.newsroom]
  ].map(([name, ok]) =>
    `<span style="margin-right:8px; color:${ok ? 'var(--mint)' : 'var(--danger)'};">${ok ? '●' : '✕'} ${name}</span>`
  ).join('');

  const disk = telemetry?.vps?.disk || {};
  const ram = telemetry?.vps?.ram || {};
  const sb = telemetry?.supabase || {};
  const or = telemetry?.openrouter || {};

  const diskLeftPct = disk.total_bytes ? (disk.free_bytes / disk.total_bytes) * 100 : 0;
  const ramLeftPct = ram.total_bytes ? (ram.free_bytes / ram.total_bytes) * 100 : 0;
  const dbLeftBytes = Math.max(0, (sb.db_limit_bytes || 524288000) - (sb.db_used_bytes || 0));
  const dbLeftPct = sb.db_limit_bytes ? (dbLeftBytes / sb.db_limit_bytes) * 100 : 0;
  const stLeftBytes = Math.max(0, (sb.storage_limit_bytes || 1073741824) - (sb.storage_used_bytes || 0));
  const stLeftPct = sb.storage_limit_bytes ? (stLeftBytes / sb.storage_limit_bytes) * 100 : 0;
  const orLeftPct = or.total_credits ? (or.remaining_credits / or.total_credits) * 100 : (or.configured ? 100 : 0);

  $('ringsGrid').innerHTML = [
    buildRingCard({
      title: 'VPS NVMe Disk',
      leftPct: diskLeftPct,
      primaryLabel: `${fmtBytes(disk.free_bytes)} free`,
      detail: `${fmtBytes(disk.used_bytes)} / ${fmtBytes(disk.total_bytes)} used`,
      color: '#00FF8C'
    }),
    buildRingCard({
      title: 'VPS RAM Memory',
      leftPct: ramLeftPct,
      primaryLabel: `${fmtBytes(ram.free_bytes)} free`,
      detail: `${fmtBytes(ram.used_bytes)} / ${fmtBytes(ram.total_bytes)} used`,
      color: '#00E5FF'
    }),
    buildRingCard({
      title: 'Supabase Postgres',
      leftPct: dbLeftPct,
      primaryLabel: `${fmtBytes(dbLeftBytes)} left`,
      detail: `${fmtBytes(sb.db_used_bytes)} / ${fmtBytes(sb.db_limit_bytes || 524288000)}`,
      color: '#C433FF'
    }),
    buildRingCard({
      title: 'Supabase Storage',
      leftPct: stLeftPct,
      primaryLabel: `${fmtBytes(stLeftBytes)} left`,
      detail: `${fmtBytes(sb.storage_used_bytes)} (${sb.storage_file_count || 0} files)`,
      color: '#FF8800'
    }),
    buildRingCard({
      title: 'OpenRouter Credit',
      leftPct: orLeftPct,
      primaryLabel: or.configured && or.remaining_credits != null ? `$${or.remaining_credits.toFixed(2)} left` : 'Check key',
      detail: or.total_credits != null ? `Spent $${Number(or.total_usage || 0).toFixed(2)} of $${Number(or.total_credits).toFixed(2)}` : (or.error || 'Not configured'),
      color: '#FFE600'
    })
  ].join('');

  // Latest account snapshot per platform
  const latestByPlatform = {};
  for (const row of accountMetrics) {
    if (!latestByPlatform[row.platform]) latestByPlatform[row.platform] = row;
  }

  const publishedCount = (field) => allDrafts.filter(d => d.approval_status === 'published' && d[field]).length;

  const platforms = [
    { key: 'instagram', name: 'Instagram', accent: '#FF004C', connected: Boolean(systemState?.ig_user_id), published: publishedCount('ig_media_id'), note: 'Feed + Photo Story' },
    { key: 'facebook',  name: 'Facebook Page', accent: '#1A85FF', connected: Boolean(systemState?.fb_page_id), published: publishedCount('fb_post_id'), note: 'Front Page Feed + Story' },
    { key: 'threads',   name: 'Threads', accent: '#FAFAFA', connected: Boolean(systemState?.threads_user_id), published: publishedCount('threads_post_id'), note: 'Auto-refreshed 60d token' },
    { key: 'linkedin',  name: 'LinkedIn', accent: '#00E5FF', connected: Boolean(systemState?.linkedin_enabled && systemState?.linkedin_person_urn), published: publishedCount('linkedin_post_id'), note: 'Personal Profile Posts API' },
    { key: 'tiktok',    name: 'TikTok', accent: '#00FF8C', connected: Boolean(systemState?.tiktok_enabled && systemState?.tiktok_access_token), published: publishedCount('tiktok_publish_id'), note: 'Photo Draft → Phone Inbox' }
  ];

  $('accountsGrid').innerHTML = platforms.map(p => {
    const m = latestByPlatform[p.key] || {};
    return `
      <div class="panel" style="--panel-accent:${p.accent};">
        <div class="meta-row">
          <span style="font-size:0.9rem; color:${p.accent};">${p.name}</span>
          <span class="status-badge ${p.connected ? 'status-published' : 'status-failed'}">${p.connected ? 'LINKED' : 'OFF'}</span>
        </div>
        <div class="mono" style="font-size:0.7rem; color:var(--muted); margin-top:4px;">${p.note}</div>
        <div class="kpi-list">
          <div class="kpi-item"><div class="kpi-val">${Number(m.followers || 0).toLocaleString()}</div><div class="kpi-lbl">Followers</div></div>
          <div class="kpi-item"><div class="kpi-val">${p.published}</div><div class="kpi-lbl">Editions Sent</div></div>
          <div class="kpi-item"><div class="kpi-val">${Number(m.reach_30d || m.views_30d || 0).toLocaleString()}</div><div class="kpi-lbl">30d Reach</div></div>
          <div class="kpi-item"><div class="kpi-val">${Number(m.shares_30d || 0).toLocaleString()} / ${Number(m.saves_30d || 0).toLocaleString()}</div><div class="kpi-lbl">Shares / Saves</div></div>
        </div>
      </div>
    `;
  }).join('');
}

function renderBrainTab() {
  const pendingProps = proposals.filter(p => p.status === 'pending');
  $('proposalsWrap').innerHTML = pendingProps.length
    ? pendingProps.map(p => `
        <div class="panel" style="--panel-accent: var(--warn); margin-bottom: 14px;">
          <div class="meta-row">
            <span style="color:var(--warn);">🧠 SUNDAY REFLEXION PROPOSAL (${fmtLisbon(p.created_at)})</span>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-mint btn-sm js-accept-prop" data-id="${p.id}">Accept & Activate</button>
              <button class="btn btn-danger btn-sm js-discard-prop" data-id="${p.id}">Discard</button>
            </div>
          </div>
          <p style="margin:10px 0; font-size:0.9rem;">${esc(p.summary)}</p>
          <pre class="mono" style="background:var(--bg); padding:10px; font-size:0.75rem; white-space:pre-wrap; border:1px solid var(--border);">${esc(p.proposed_rules_markdown)}</pre>
        </div>
      `).join('')
    : `<div class="empty-box">No pending Reflexion playbook proposals. Next automatic review runs Sunday night (or click <strong>Run Reflexion Now</strong>).</div>`;

  $('playbookVer').textContent = activePlaybook ? `(v${activePlaybook.version})` : '';
  $('playbookEditor').value = activePlaybook?.rules_markdown || '';

  const hof = allDrafts
    .filter(d => d.approval_status === 'published')
    .sort((a, b) => Number(b.virality_score || 0) - Number(a.virality_score || 0))
    .slice(0, 3);
  const hos = allDrafts
    .filter(d => d.approval_status === 'rejected' && d.rejection_reason)
    .slice(0, 3);

  $('hofHosWrap').innerHTML = `
    <div class="mono" style="color:var(--mint); font-size:0.74rem;">🏆 TOP PERFORMERS (HALL OF FAME)</div>
    ${hof.length ? hof.map(d => `<div style="background:var(--bg); padding:8px; border-left:3px solid var(--mint);"><strong>#${String(d.edition_number || 0).padStart(4, '0')}</strong> (${Number(d.virality_score || 0).toFixed(1)}): ${esc(d.edited_headline || d.ai_headline)}</div>`).join('') : '<div class="mono" style="color:var(--muted);">Awaiting published metrics...</div>'}
    <div class="mono" style="color:var(--danger); font-size:0.74rem; margin-top:8px;">💀 RECENT REJECTIONS (HALL OF SHAME)</div>
    ${hos.length ? hos.map(d => `<div style="background:var(--bg); padding:8px; border-left:3px solid var(--danger);"><strong>[${esc(d.rejection_reason)}]</strong> ${esc(d.ai_headline)}</div>`).join('') : '<div class="mono" style="color:var(--muted);">No rejected drafts logged yet.</div>'}
  `;

  $('adminUsersList').innerHTML = adminUsers.map(u => `
    <div style="display:flex; justify-content:space-between; align-items:center; background:var(--bg); padding:8px 10px; border:1px solid var(--border);">
      <span class="mono" style="font-size:0.8rem;">${esc(u.email)} <strong style="color:var(--mint);">[${esc(u.role)}]</strong></span>
      ${u.email.toLowerCase() !== currentSession?.user?.email?.toLowerCase()
        ? `<button class="btn btn-danger btn-sm js-revoke-user" data-email="${esc(u.email)}">Revoke</button>`
        : '<span class="mono" style="font-size:0.7rem; color:var(--muted);">YOU</span>'}
    </div>
  `).join('');
}

// =========================================================================
// ACTIONS & EVENT HANDLERS
// =========================================================================
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.remove('hidden');
  });
});

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('authError').textContent = '';
  $('loginSubmitBtn').disabled = true;
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: $('loginEmail').value.trim(),
      password: $('loginPassword').value
    });
    if (error) throw error;
    await bootSession(data.session);
  } catch (err) {
    $('authError').textContent = err.message;
  } finally {
    $('loginSubmitBtn').disabled = false;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await supabase.auth.signOut();
  currentSession = null;
  $('appShell').classList.add('hidden');
  $('authScreen').classList.remove('hidden');
});

$('refreshAllBtn').addEventListener('click', () => loadAllData().then(() => showToast('Synced latest state.')));

$('killSwitchBtn').addEventListener('click', async () => {
  const nextPaused = !systemState?.is_paused;
  const { error } = await supabase
    .from('system_state')
    .update({ is_paused: nextPaused, paused_reason: nextPaused ? 'Paused from Newsroom Webapp' : null })
    .eq('id', 1);
  if (error) return showToast(error.message, true);
  showToast(nextPaused ? '🛑 Pipeline PAUSED globally.' : '🟢 Pipeline RESUMED.');
  await loadAllData();
});

$('triggerFactoryBtn').addEventListener('click', async () => {
  const btn = $('triggerFactoryBtn');
  btn.disabled = true;
  btn.textContent = '⏳ Running...';
  try {
    await apiFetch('/api/n8n/trigger-factory', { method: 'POST', body: JSON.stringify({ manual: true }) });
    showToast('⚡ Visual Factory triggered! Refreshing in a moment...');
    setTimeout(loadAllData, 4000);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚡ Generate Batch (2)';
  }
});

$('manualCreateForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('studioSubmitBtn');
  btn.disabled = true;
  $('studioStatus').textContent = 'Generating satire & rendering card via OpenRouter + Satori...';
  try {
    await apiFetch('/api/n8n/create', {
      method: 'POST',
      body: JSON.stringify({
        prompt: $('studioPrompt').value.trim(),
        category: $('studioCategory').value || null,
        is_manual_priority: $('studioPriority').value === 'true'
      })
    });
    $('studioPrompt').value = '';
    $('studioStatus').textContent = 'Draft created!';
    showToast('✅ Manual draft generated and added to Pending Drafts.');
    await loadAllData();
  } catch (err) {
    $('studioStatus').textContent = '';
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

$('queueAllBacklogBtn').addEventListener('click', async () => {
  const targets = allDrafts.filter(
    d => d.edition_number == null &&
      ['approved', 'edited_approved'].includes(d.approval_status) &&
      !['queued', 'publishing', 'published'].includes(d.queue_status)
  );
  if (!targets.length) return showToast('No approved backlog drafts to queue.');

  const queued = allDrafts.filter(d => d.queue_status === 'queued');
  for (const d of targets) {
    const slot = computeNextSlot(queued, queued.length === 0);
    await supabase.from('drafts').update({
      queue_status: 'queued',
      queued_at: new Date().toISOString(),
      scheduled_for: slot,
      publish_error: null
    }).eq('id', d.id);
    queued.push({ scheduled_for: slot });
  }
  showToast(`✅ Queued ${targets.length} approved backlog drafts!`);
  await loadAllData();
});

$('harvestMetricsBtn').addEventListener('click', async () => {
  try {
    await apiFetch('/api/n8n/harvest-metrics', { method: 'POST', body: '{}' });
    showToast('📊 Metrics harvest triggered!');
    setTimeout(loadAllData, 4000);
  } catch (err) {
    showToast(err.message, true);
  }
});

$('runReflexionBtn').addEventListener('click', async () => {
  try {
    await apiFetch('/api/n8n/run-reflexion', { method: 'POST', body: '{}' });
    showToast('🧠 Weekly Reflexion triggered!');
    setTimeout(loadAllData, 5000);
  } catch (err) {
    showToast(err.message, true);
  }
});

$('savePlaybookBtn').addEventListener('click', async () => {
  const rules = $('playbookEditor').value.trim();
  if (!rules) return;
  const nextVer = Number(activePlaybook?.version || 0) + 1;
  await supabase.from('editorial_playbook').update({ is_active: false }).eq('is_active', true);
  const { error } = await supabase.from('editorial_playbook').insert({
    version: nextVer,
    is_active: true,
    rules_markdown: rules
  });
  if (error) return showToast(error.message, true);
  showToast(`✅ Saved Editorial Playbook v${nextVer}.`);
  await loadAllData();
});

$('inviteUserForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: $('inviteEmail').value.trim(),
        password: $('invitePassword').value,
        role: 'editor'
      })
    });
    $('inviteEmail').value = '';
    $('invitePassword').value = '';
    showToast('✅ Collaborator granted newsroom access.');
    await loadAllData();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Edit Headline Modal
$('cancelEditBtn').addEventListener('click', () => $('editModal').classList.add('hidden'));
$('editHeadlineForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('saveEditBtn').disabled = true;
  try {
    await apiFetch('/api/n8n/edit-headline', {
      method: 'POST',
      body: JSON.stringify({
        draft_id: $('editDraftId').value,
        new_headline: $('editHeadlineInput').value.trim()
      })
    });
    $('editModal').classList.add('hidden');
    showToast('✏️ Card re-rendered with your new headline!');
    await loadAllData();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    $('saveEditBtn').disabled = false;
  }
});

// Delegated Card & Queue Actions
document.addEventListener('click', async (e) => {
  const approveBtn = e.target.closest('.js-approve');
  if (approveBtn) {
    const id = approveBtn.dataset.id;
    const publishSoon = approveBtn.dataset.soon === 'true';
    const existingQueued = allDrafts.filter(d => d.queue_status === 'queued');
    const slot = computeNextSlot(existingQueued, publishSoon);
    const { error } = await supabase.from('drafts').update({
      approval_status: 'approved',
      queue_status: 'queued',
      queued_at: new Date().toISOString(),
      scheduled_for: slot,
      publish_error: null
    }).eq('id', id);
    if (error) return showToast(error.message, true);
    showToast(`✅ Approved! Scheduled for ${fmtLisbon(slot)} (Lisbon).`);
    return loadAllData();
  }

  const editBtn = e.target.closest('.js-edit');
  if (editBtn) {
    $('editDraftId').value = editBtn.dataset.id;
    $('editHeadlineInput').value = editBtn.dataset.headline || '';
    $('editModal').classList.remove('hidden');
    return;
  }

  const rerollBtn = e.target.closest('.js-reroll');
  if (rerollBtn) {
    rerollBtn.disabled = true;
    rerollBtn.textContent = '⏳ Rerolling...';
    try {
      await apiFetch('/api/n8n/reroll', {
        method: 'POST',
        body: JSON.stringify({ draft_id: rerollBtn.dataset.id })
      });
      showToast('🔄 Fresh joke & artwork generated!');
      await loadAllData();
    } catch (err) {
      showToast(err.message, true);
      rerollBtn.disabled = false;
      rerollBtn.textContent = '🔄 Reroll';
    }
    return;
  }

  const rejectBtn = e.target.closest('.js-reject');
  if (rejectBtn) {
    const { error } = await supabase.from('drafts').update({
      approval_status: 'rejected',
      rejection_reason: rejectBtn.dataset.reason,
      queue_status: 'cancelled'
    }).eq('id', rejectBtn.dataset.id);
    if (error) return showToast(error.message, true);
    showToast(`🗑️ Rejected (${rejectBtn.dataset.reason}) — logged for Phase 4.`);
    return loadAllData();
  }

  const reschedBtn = e.target.closest('.js-reschedule');
  if (reschedBtn) {
    const input = document.querySelector(`.js-reschedule-input[data-id="${reschedBtn.dataset.id}"]`);
    if (!input?.value) return;
    const { error } = await supabase.from('drafts').update({
      scheduled_for: new Date(input.value).toISOString(),
      queue_status: 'queued'
    }).eq('id', reschedBtn.dataset.id);
    if (error) return showToast(error.message, true);
    showToast('🗓️ Schedule updated.');
    return loadAllData();
  }

  const prioBtn = e.target.closest('.js-toggle-prio');
  if (prioBtn) {
    const { error } = await supabase.from('drafts')
      .update({ is_manual_priority: prioBtn.dataset.prio === 'true' })
      .eq('id', prioBtn.dataset.id);
    if (error) return showToast(error.message, true);
    return loadAllData();
  }

  const unqueueBtn = e.target.closest('.js-unqueue');
  if (unqueueBtn) {
    const { error } = await supabase.from('drafts')
      .update({ queue_status: 'cancelled', approval_status: 'pending' })
      .eq('id', unqueueBtn.dataset.id);
    if (error) return showToast(error.message, true);
    showToast('Returned draft to Pending.');
    return loadAllData();
  }

  const acceptProp = e.target.closest('.js-accept-prop');
  if (acceptProp) {
    const { error } = await supabase.rpc('accept_playbook_proposal', { p_proposal_id: acceptProp.dataset.id });
    if (error) return showToast(error.message, true);
    showToast('🧠 New Playbook version activated!');
    return loadAllData();
  }

  const discardProp = e.target.closest('.js-discard-prop');
  if (discardProp) {
    const { error } = await supabase.from('playbook_proposals')
      .update({ status: 'discarded', decided_at: new Date().toISOString() })
      .eq('id', discardProp.dataset.id);
    if (error) return showToast(error.message, true);
    showToast('Proposal discarded.');
    return loadAllData();
  }

  const revokeBtn = e.target.closest('.js-revoke-user');
  if (revokeBtn) {
    if (!confirm(`Revoke access for ${revokeBtn.dataset.email}?`)) return;
    try {
      await apiFetch(`/api/admin/users/${encodeURIComponent(revokeBtn.dataset.email)}`, { method: 'DELETE' });
      showToast('Access revoked.');
      await loadAllData();
    } catch (err) {
      showToast(err.message, true);
    }
  }
});

// =========================================================================
// SESSION BOOTSTRAP
// =========================================================================
async function bootSession(session) {
  if (!session) {
    $('authScreen').classList.remove('hidden');
    $('appShell').classList.add('hidden');
    return;
  }
  currentSession = session;
  // Confirm allowlist via server before showing shell
  try {
    await apiFetch('/api/telemetry');
  } catch (err) {
    await supabase.auth.signOut();
    $('authError').textContent = err.message;
    $('authScreen').classList.remove('hidden');
    $('appShell').classList.add('hidden');
    return;
  }

  $('adminEmailBadge').textContent = session.user.email;
  $('authScreen').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  await loadAllData();
}

supabase.auth.getSession().then(({ data }) => bootSession(data.session));
