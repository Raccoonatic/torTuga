/* ************************************************************************** */
/*                                                                            */
/*                                                   ▒▓              ▓▒       */
/*   app.js                                         ▒▒ ▓▓▓        ▓▓▓ ▒▒      */
/*                                                  ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒      */
/*   By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█       */
/*                                                   ███████░░░░███████       */
/*   Created: 2026/12/12 18:18:12 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░      */
/*   Updated: 2026/12/15 00:11:22 by Mapache            ▒ ░██  ██░ ▒          */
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

let currentSession = null;
let systemState = null;
let allDrafts = [];
let telemetry = null;
let accountMetrics = [];
let notifications = [];
let proposals = [];
let activePlaybook = null;
let adminUsers = [];
let selectedPreviewId = null;
const MIN_NODE_STEP_MS = 650;
let activeJobId = null;
let jobPollTimer = null;
let pipelinePlayer = null;
const dismissedJobIds = new Set();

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

function formatTagLine(tags) {
  const clean = (Array.isArray(tags) ? tags : [])
    .map(t => String(t || '').trim().toLowerCase().replace(/^#+/, ''))
    .filter(t => t && !['tortugademente', 'news', 'noticias'].includes(t))
    .slice(0, 2);
  return [...clean.map(t => '#' + t), '#tortugademente', '#news', '#noticias'].join(' ');
}

function buildSocialPreview(d) {
  const siteUrl = (cfg.publicSiteUrl || 'https://tortugademente.pages.dev').replace(/\/+$/, '');
  const edText = d.edition_number != null
    ? `ed. #${String(d.edition_number).padStart(4, '0')}`
    : 'ed. #XXXX (stamped on publish)';
  const linkUrl = d.edition_number != null
    ? `${siteUrl}/?ed=${d.edition_number}`
    : `${siteUrl}/?ed=XXXX`;
  const caption = (d.social_caption || d.ig_caption || '').trim();
  const tagLine = formatTagLine(d.hashtags);
  return { caption, linkUrl, tagLine, edText };
}

// =========================================================================
// EXPANDABLE TOAST POPUP WITH ERROR DROPDOWN ARROW
// =========================================================================
let toastTimer;
function showToast(msg, isErr = false, details = '') {
  const el = $('toast');
  el.classList.toggle('err', isErr);
  el.innerHTML = `
    <div class="toast-row">
      <span>${esc(msg)}</span>
      <div style="display:flex; gap:4px;">
        ${details ? `<button type="button" class="toast-toggle" id="toastExpandBtn" title="Show full error details">▾</button>` : ''}
        <button type="button" class="toast-toggle" id="toastCloseBtn">✕</button>
      </div>
    </div>
    ${details ? `<pre id="toastDetailPre" class="toast-detail hidden">${esc(details)}</pre>` : ''}
  `;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);

  $('toastCloseBtn')?.addEventListener('click', () => el.classList.add('hidden'));
  $('toastExpandBtn')?.addEventListener('click', () => {
    const pre = $('toastDetailPre');
    const isHidden = pre.classList.toggle('hidden');
    $('toastExpandBtn').textContent = isHidden ? '▾' : '▴';
    clearTimeout(toastTimer);
  });

  toastTimer = setTimeout(() => el.classList.add('hidden'), isErr ? 9000 : 4500);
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
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.details = data.details ? JSON.stringify(data.details, null, 2) : data.error || '';
    throw err;
  }
  return data;
}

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
// LIVE PRODUCTION PIPELINE OVERLAY (CAMERA FOLLOW + MIN STEP DELAY)
// =========================================================================
function getTargetStep(job) {
  const stages = Array.isArray(job?.stages) ? job.stages : [];
  if (!stages.length) return 0;
  if (job.status === 'completed') return stages.length;
  if (job.status === 'failed') {
    const failIdx = stages.findIndex(s => s.status === 'failed');
    if (failIdx >= 0) return failIdx;
    return Math.min(Math.max(Number(job.current_stage || 0), 0), stages.length - 1);
  }
  const runIdx = stages.findIndex(s => s.status === 'running');
  if (runIdx >= 0) return runIdx;
  return Math.min(Math.max(Number(job.current_stage || 0), 0), stages.length - 1);
}

function centerPipelineNode(activeIdx) {
  const viewport = $('pipelineViewport');
  const track = $('pipelineTrack');
  if (!viewport || !track) return;
  const nodes = track.querySelectorAll('.pnode');
  if (!nodes.length) return;

  const idx = Math.min(Math.max(activeIdx, 0), nodes.length - 1);
  const target = nodes[idx];
  const vpWidth = viewport.clientWidth;
  const trackWidth = track.scrollWidth;

  if (trackWidth <= vpWidth) {
    track.style.transform = 'translateX(0px)';
    return;
  }

  const nodeCenter = target.offsetLeft + target.offsetWidth / 2;
  const maxShift = Math.max(0, trackWidth - vpWidth);
  const shift = Math.min(Math.max(0, nodeCenter - vpWidth / 2), maxShift);
  track.style.transform = `translateX(${-Math.round(shift)}px)`;
}

function dismissPipelineOverlay() {
  if (jobPollTimer) { clearInterval(jobPollTimer); jobPollTimer = null; }
  if (pipelinePlayer?.stepTimer) clearTimeout(pipelinePlayer.stepTimer);
  if (activeJobId) dismissedJobIds.add(activeJobId);
  activeJobId = null;
  pipelinePlayer = null;
  $('pipelineBar').classList.add('hidden');
}

function renderPipelineOverlay(job, step, isFinal = false) {
  const bar = $('pipelineBar');
  if (!job) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');

  const stages = Array.isArray(job.stages) ? job.stages : [];
  const visualStatus = isFinal ? job.status : 'running';

  // Build skeleton once per job so CSS transform & node transitions glide smoothly without flicker
  if (!pipelinePlayer?.domBuilt || pipelinePlayer.stageCount !== stages.length) {
    bar.innerHTML = `
      <div id="pipelineBox" class="pipeline-box running">
        <div class="pipeline-head">
          <div class="pipeline-head-meta">
            <strong id="pipelineTitle"></strong>
            <span id="pipelineStepPill" class="pipeline-step-pill"></span>
          </div>
          <button type="button" id="dismissJobBtn" class="btn btn-sm" title="Hide pipeline overlay">✕</button>
        </div>
        <div id="pipelineSummary" class="pipeline-summary"></div>
        <div id="pipelineViewport" class="pipeline-viewport">
          <div id="pipelineTrack" class="pipeline-track">
            ${stages.map((s, idx) => `
              ${idx > 0 ? `<span class="pnode-arrow" data-arrow="${idx}">→</span>` : ''}
              <span class="pnode pending" data-stage="${idx}" title="${esc(s.label)}">
                <span class="pnode-ic">○</span> ${esc(s.label)}
              </span>
            `).join('')}
          </div>
        </div>
        <div class="pipeline-progress-rail">
          <div id="pipelineProgressFill" class="pipeline-progress-fill"></div>
        </div>
        <div id="pipelineErrorWrap" class="hidden"></div>
      </div>
    `;
    $('dismissJobBtn')?.addEventListener('click', dismissPipelineOverlay);
    if (pipelinePlayer) {
      pipelinePlayer.domBuilt = true;
      pipelinePlayer.stageCount = stages.length;
    }
  }

  const box = $('pipelineBox');
  box.className = `pipeline-box ${visualStatus}`;

  const statusIcon = visualStatus === 'completed' ? '✅' : visualStatus === 'failed' ? '❌' : '⏳';
  $('pipelineTitle').textContent = `${statusIcon} ${String(job.job_type || 'JOB').toUpperCase()}`;

  const total = Math.max(stages.length, 1);
  const shownNum = visualStatus === 'completed' ? total : Math.min(step + 1, total);
  $('pipelineStepPill').textContent = `${shownNum} / ${total}`;

  const activeStage = stages[Math.min(step, Math.max(stages.length - 1, 0))];
  const summaryText = visualStatus === 'completed'
    ? (job.summary || 'Pipeline completed')
    : visualStatus === 'failed'
      ? (job.error_message || 'Pipeline failed')
      : (activeStage?.detail || activeStage?.label || job.summary || 'Running...');
  $('pipelineSummary').textContent = summaryText;

  const dismissBtn = $('dismissJobBtn');
  if (dismissBtn) dismissBtn.textContent = isFinal ? 'Dismiss' : '✕';

  const track = $('pipelineTrack');
  if (track) {
    track.querySelectorAll('.pnode').forEach((nodeEl, i) => {
      let st = 'pending';
      if (visualStatus === 'completed') st = 'done';
      else if (visualStatus === 'failed') st = i < step ? 'done' : i === step ? 'failed' : 'pending';
      else st = i < step ? 'done' : i === step ? 'running' : 'pending';

      nodeEl.className = `pnode ${st}`;
      const ic = nodeEl.querySelector('.pnode-ic');
      if (ic) ic.textContent = st === 'done' ? '✓' : st === 'failed' ? '✕' : st === 'running' ? '●' : '○';
    });

    track.querySelectorAll('.pnode-arrow').forEach((arrEl) => {
      const idx = Number(arrEl.dataset.arrow || 0);
      arrEl.classList.toggle('done', visualStatus === 'completed' || idx <= step);
    });
  }

  const pct = visualStatus === 'completed'
    ? 100
    : Math.min(96, Math.round(((step + 0.5) / total) * 100));
  const fill = $('pipelineProgressFill');
  if (fill) fill.style.width = `${pct}%`;

  const errWrap = $('pipelineErrorWrap');
  if (errWrap) {
    if (visualStatus === 'failed' && job.error_message) {
      errWrap.classList.remove('hidden');
      errWrap.innerHTML = `
        <details style="font-family:'IBM Plex Mono',monospace; font-size:0.74rem; color:var(--danger);">
          <summary style="cursor:pointer;">Error: ${esc(job.error_message)} ▾</summary>
          <pre class="notif-details">${esc(job.error_details || job.error_message)}</pre>
        </details>
      `;
    } else {
      errWrap.classList.add('hidden');
      errWrap.innerHTML = '';
    }
  }

  const focusIdx = visualStatus === 'completed' ? Math.max(stages.length - 1, 0) : step;
  requestAnimationFrame(() => centerPipelineNode(focusIdx));
}

function syncPipelineVisuals() {
  if (!pipelinePlayer || !pipelinePlayer.latestJob) return;
  const job = pipelinePlayer.latestJob;
  const target = getTargetStep(job);
  const atTarget = pipelinePlayer.displayedStep === target;
  const isTerminal = job.status === 'completed' || job.status === 'failed';

  renderPipelineOverlay(job, pipelinePlayer.displayedStep, atTarget && isTerminal);

  if (!atTarget) {
    if (!pipelinePlayer.stepTimer) {
      const wait = Math.max(0, MIN_NODE_STEP_MS - (Date.now() - pipelinePlayer.lastStepAt));
      pipelinePlayer.stepTimer = setTimeout(() => {
        if (!pipelinePlayer) return;
        pipelinePlayer.stepTimer = null;
        const curTarget = getTargetStep(pipelinePlayer.latestJob);
        if (pipelinePlayer.displayedStep < curTarget) {
          pipelinePlayer.displayedStep += 1;
        } else if (pipelinePlayer.displayedStep > curTarget) {
          pipelinePlayer.displayedStep = curTarget;
        }
        pipelinePlayer.lastStepAt = Date.now();
        syncPipelineVisuals();
      }, wait);
    }
    return;
  }

  if (isTerminal && !pipelinePlayer.finalized) {
    pipelinePlayer.finalized = true;
    if (job.status === 'completed') {
      showToast(`✅ ${job.summary || job.job_type + ' completed!'}`, false);
    } else {
      showToast(`❌ ${job.error_message || job.job_type + ' failed'}`, true, job.error_details || job.error_message);
    }
    loadAllData();
  }
}

function startJobPolling(jobId, initialJob = null, snapToCurrent = false) {
  if (jobPollTimer) { clearInterval(jobPollTimer); jobPollTimer = null; }
  if (pipelinePlayer?.stepTimer) clearTimeout(pipelinePlayer.stepTimer);

  activeJobId = jobId;
  if (!jobId) {
    pipelinePlayer = null;
    $('pipelineBar').classList.add('hidden');
    return;
  }

  dismissedJobIds.delete(jobId);
  pipelinePlayer = {
    jobId,
    latestJob: initialJob,
    displayedStep: (snapToCurrent && initialJob) ? getTargetStep(initialJob) : 0,
    lastStepAt: Date.now(),
    stepTimer: null,
    domBuilt: false,
    stageCount: 0,
    finalized: false
  };

  if (initialJob) syncPipelineVisuals();

  jobPollTimer = setInterval(async () => {
    if (!activeJobId || !pipelinePlayer) return clearInterval(jobPollTimer);
    const { data, error } = await supabase
      .from('pipeline_jobs')
      .select('*')
      .eq('id', activeJobId)
      .single();
    if (error || !data || !pipelinePlayer) return;

    pipelinePlayer.latestJob = data;
    if (data.status === 'completed' || data.status === 'failed') {
      clearInterval(jobPollTimer);
      jobPollTimer = null;
    }
    syncPipelineVisuals();
  }, 1500);
}

window.addEventListener('resize', () => {
  if (!pipelinePlayer?.latestJob) return;
  const stages = pipelinePlayer.latestJob.stages || [];
  const focusIdx = pipelinePlayer.finalized && pipelinePlayer.latestJob.status === 'completed'
    ? Math.max(stages.length - 1, 0)
    : pipelinePlayer.displayedStep;
  centerPipelineNode(focusIdx);
});

// =========================================================================
// DATA LOADING
// =========================================================================
async function loadAllData() {
  try {
    const [stateRes, draftsRes, acctRes, notifRes, propRes, pbRes, usersRes, jobsRes, teleRes] = await Promise.all([
      supabase.from('system_state').select('*').eq('id', 1).single(),
      supabase
        .from('drafts')
        .select('*, article:articles(source_url, source_outlet, original_title)')
        .order('created_at', { ascending: false })
        .limit(180),
      supabase.from('account_metrics').select('*').order('captured_at', { ascending: false }).limit(50),
      supabase.from('system_notifications').select('*').eq('is_dismissed', false).order('created_at', { ascending: false }).limit(20),
      supabase.from('playbook_proposals').select('*').order('created_at', { ascending: false }).limit(10),
      supabase.from('editorial_playbook').select('*').eq('is_active', true).order('version', { ascending: false }).limit(1),
      supabase.from('admin_users').select('*').order('added_at', { ascending: true }),
      supabase.from('pipeline_jobs').select('*').eq('status', 'running').order('created_at', { ascending: false }).limit(1),
      apiFetch('/api/telemetry').catch(e => ({ error: e.message }))
    ]);

    if (stateRes.error) throw stateRes.error;
    systemState = stateRes.data;
    allDrafts = draftsRes.data || [];
    accountMetrics = acctRes.data || [];
    notifications = notifRes.data || [];
    proposals = propRes.data || [];
    activePlaybook = (pbRes.data || [])[0] || null;
    adminUsers = usersRes.data || [];
    telemetry = teleRes;

    const runningJob = (jobsRes.data || [])[0];
    if (runningJob && !activeJobId && !dismissedJobIds.has(runningJob.id)) {
      startJobPolling(runningJob.id, runningJob, true);
    }

    renderTopbar();
    renderDrafts();
    renderBacklog();
    renderQueueAndPreview();
    renderMetricsAndAccounts();
    renderNotifications();
    renderBrainTab();
  } catch (err) {
    showToast(`Load error: ${err.message}`, true, err.details || err.stack || err.message);
  }
}

function renderTopbar() {
  const paused = Boolean(systemState?.is_paused);
  const btn = $('killSwitchBtn');
  btn.classList.toggle('paused', paused);
  btn.classList.toggle('active', !paused);
  btn.textContent = paused ? '🛑 PAUSED (KILL-SWITCH)' : '● SYSTEM ACTIVE';

  const pending = allDrafts.filter(d => d.approval_status === 'pending' && d.queue_status !== 'queued');
  const backlog = allDrafts.filter(
    d => d.edition_number == null &&
      ['pending', 'approved', 'edited_approved'].includes(d.approval_status) &&
      !['queued', 'publishing', 'published'].includes(d.queue_status)
  );
  const queued = allDrafts.filter(d => ['queued', 'publishing'].includes(d.queue_status) && d.approval_status !== 'published');
  const unseen = notifications.filter(n => !n.is_read);
  const unseenErrs = unseen.filter(n => n.level === 'error').length;

  $('cntDrafts').textContent = pending.length;
  $('cntBacklog').textContent = backlog.length;
  $('cntQueue').textContent = queued.length;

  const badge = $('cntNotifs');
  badge.textContent = unseen.length;
  badge.classList.toggle('hidden', unseen.length === 0);
  badge.classList.toggle('err', unseenErrs > 0);
  $('nextEditionLabel').textContent = `Next Edition: #${String(systemState?.next_edition_number || 1).padStart(4, '0')}`;
}

function buildDraftCard(d, isBacklog = false) {
  const cs = CAT_STYLE[d.category] || { color: '#00FF8C', ink: '#09090B' };
  const headline = d.edited_headline || d.ai_headline || '(Untitled)';
  const fullBody = (d.full_article_body || d.lead_paragraph || '').trim();
  const social = buildSocialPreview(d);
  const sourceUrl = d.article?.source_url || '';
  const sourceOutlet = d.article?.source_outlet || 'Manual Prompt';

  return `
    <article class="draft-card" style="--cat-color:${cs.color}; --cat-ink:${cs.ink};">
      <div class="draft-media">
        ${d.card_image_url ? `
          <img src="${esc(d.card_image_url)}?v=${encodeURIComponent(d.updated_at || d.created_at || '')}"
               alt=""
               loading="lazy"
               onerror="this.style.display='none'; this.nextElementSibling.classList.remove('hidden');" />
          <div class="img-broken-badge hidden">
            <span>⚠️ Corrupt or missing card JPEG</span>
            <span style="color:var(--muted);">Click Edit → Reroll Image to regenerate cleanly</span>
          </div>
        ` : `<div class="img-broken-badge"><span>No card rendered yet</span></div>`}
      </div>
      <div class="draft-body">
        <div class="meta-row">
          <span class="cat-pill">${esc(d.category)}</span>
          <span class="status-badge">${esc(d.approval_status)}${d.is_manual_priority ? ' ★' : ''}</span>
        </div>
        <h3 class="draft-headline">${esc(headline)}</h3>

        <div class="social-box">
          <div class="mono" style="font-size:0.68rem; color:var(--muted); margin-bottom:4px;">SOCIAL CAPTION PREVIEW</div>
          <div>${esc(social.caption)}</div>
          <div style="margin-top:5px; color:var(--cyan); font-size:0.74rem;">${esc(social.linkUrl)}</div>
          <div class="social-meta-line">${esc(social.tagLine)}</div>
          <div class="social-ed-line">${esc(social.edText)}</div>
        </div>

        <details style="font-size:0.8rem; color:var(--muted);">
          <summary class="mono" style="cursor:pointer; color:var(--cyan);">Full Website Article (no hashtags)</summary>
          <p class="draft-copy" style="margin-top:6px;">${esc(fullBody)}</p>
        </details>

        <div class="mono" style="font-size:0.7rem; color:var(--muted);">
          Source: ${/^https?:\/\//i.test(sourceUrl) ? `<a href="${esc(sourceUrl)}" target="_blank" style="color:var(--ink);">${esc(sourceOutlet)} ↗</a>` : esc(sourceOutlet)} · ${fmtLisbon(d.created_at)}
        </div>

        <div class="action-row">
          <button class="btn btn-mint btn-sm js-approve" data-id="${d.id}" data-soon="${isBacklog ? 'true' : 'false'}">
            ${isBacklog ? '🚀 Publish in 5m' : '✅ Approve'}
          </button>
          ${isBacklog ? `<button class="btn btn-cyan btn-sm js-approve" data-id="${d.id}" data-soon="false">🗓️ Enqueue</button>` : ''}
          <button class="btn btn-sm js-edit-bay" data-id="${d.id}">🎛️ Edit / Reroll</button>
        </div>

        <div class="danger-row">
          <button class="btn btn-sm js-reject-hos" data-id="${d.id}" data-tip="Send to Hall of Shame as comedy/execution flop (topic is NOT penalized)">👎 Reject</button>
          <button class="btn btn-sm js-bad-topic" data-id="${d.id}" data-tip="Dismiss topic without adding to Hall of Shame">📰 Bad Topic</button>
          <button class="btn btn-danger btn-sm js-delete-open" data-id="${d.id}" data-headline="${esc(headline)}" data-tip="Delete permanently from database">🗑️</button>
        </div>
      </div>
    </article>
  `;
}

function renderDrafts() {
  const pending = allDrafts.filter(d => d.approval_status === 'pending' && d.queue_status !== 'queued');
  $('draftsGrid').innerHTML = pending.length
    ? pending.map(d => buildDraftCard(d, false)).join('')
    : `<div class="empty-box" style="grid-column:1/-1;">No pending drafts right now. Click <strong>⚡ Generate Batch (2)</strong> or open <strong>Studio</strong>.</div>`;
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

// =========================================================================
// QUEUE (NO CANCELLED CLUTTER + SPLIT PREVIEW + FAILED PLATFORM RETRY)
// =========================================================================
function renderSitePreview(d) {
  const pane = $('queuePreviewPane');
  if (!d) {
    pane.innerHTML = `<div class="empty-box">No queued or published articles to preview yet.</div>`;
    return;
  }
  const cs = CAT_STYLE[d.category] || { color: '#00FF8C', ink: '#09090B' };
  const headline = d.edited_headline || d.ai_headline || '(Untitled)';
  const fullBody = (d.full_article_body || d.lead_paragraph || '').trim();
  const social = buildSocialPreview(d);
  const edLabel = d.edition_number != null ? '#' + String(d.edition_number).padStart(4, '0') : 'DRAFT';
  const sourceOutlet = d.article?.source_outlet || 'TorTuga Demente';
  const isUnpublished = d.approval_status !== 'published';

  pane.innerHTML = `
    <article class="site-preview-card" style="--cat-color:${cs.color}; --cat-ink:${cs.ink};">
      <div class="draft-media">
        ${d.card_image_url ? `<img src="${esc(d.card_image_url)}?v=${encodeURIComponent(d.updated_at || d.created_at || '')}" alt="" />` : ''}
      </div>
      <div class="site-preview-strip"></div>
      <div class="draft-body">
        <div class="meta-row">
          <span class="cat-pill">${esc(d.category)}</span>
          <span class="status-badge status-published">${edLabel}</span>
        </div>
        <h3 class="draft-headline">${esc(headline)}</h3>
        <p class="draft-copy">${esc(fullBody)}</p>
        <div style="margin-top:4px;">
          <span class="site-preview-btn">Fonte: ${esc(sourceOutlet)} ↗</span>
        </div>
        <div class="social-box" style="margin-top:8px;">
          <div class="mono" style="font-size:0.68rem; color:var(--muted); margin-bottom:4px;">SOCIAL POST CAPTION</div>
          <div>${esc(social.caption)}</div>
          <div style="margin-top:4px; color:var(--cyan); font-size:0.73rem;">${esc(social.linkUrl)}</div>
          <div class="social-meta-line">${esc(social.tagLine)}</div>
          <div class="social-ed-line">${esc(social.edText)}</div>
        </div>
        ${isUnpublished ? `
          <button type="button" class="btn btn-mint btn-sm js-edit-bay" data-id="${d.id}" style="margin-top:6px;">
            🎛️ Open Editing Bay (Pauses Queue Clock)
          </button>
        ` : ''}
      </div>
    </article>
  `;
}

function buildPlatformStatusPills(d) {
  const siteUrl = (cfg.publicSiteUrl || 'https://tortugademente.pages.dev').replace(/\/+$/, '');
  const errs = d.platform_errors || {};
  const pills = [
    `<a class="plink" href="${esc(siteUrl)}/?ed=${d.edition_number}" target="_blank">WEB ↗</a>`
  ];

  const targets = [
    { key: 'ig_feed',  label: 'IG FEED',  ok: Boolean(d.ig_media_id),      url: d.ig_permalink,       enabled: Boolean(systemState?.ig_user_id) },
    { key: 'ig_story', label: 'IG STORY', ok: Boolean(d.ig_story_id),      url: null,                 enabled: Boolean(systemState?.ig_user_id && systemState?.ig_story_enabled) },
    { key: 'fb_feed',  label: 'FB FEED',  ok: Boolean(d.fb_post_id),       url: d.fb_permalink,       enabled: Boolean(systemState?.fb_page_id) },
    { key: 'fb_story', label: 'FB STORY', ok: Boolean(d.fb_story_id),      url: null,                 enabled: Boolean(systemState?.fb_page_id && systemState?.fb_story_enabled) },
    { key: 'threads',  label: 'THREADS',  ok: Boolean(d.threads_post_id),  url: d.threads_permalink,  enabled: Boolean(systemState?.threads_user_id) },
    { key: 'linkedin', label: 'LINKEDIN', ok: Boolean(d.linkedin_post_id), url: d.linkedin_permalink, enabled: Boolean(systemState?.linkedin_enabled) },
    { key: 'tiktok',   label: 'TIKTOK',   ok: Boolean(d.tiktok_publish_id),url: null,                 enabled: Boolean(systemState?.tiktok_enabled) }
  ];

  for (const t of targets) {
    if (t.ok) {
      pills.push(t.url
        ? `<a class="plink" href="${esc(t.url)}" target="_blank">${t.label} ↗</a>`
        : `<span class="plink">${t.label} ✓</span>`);
    } else if (errs[t.key] || t.enabled) {
      const tip = errs[t.key] ? `Failed: ${errs[t.key]} — click to retry` : `Not published yet — click to retry`;
      pills.push(`<button type="button" class="plink-fail js-retry-platform" data-id="${d.id}" data-platform="${t.key}" data-tip="${esc(tip)}">${t.label} ✕ ↻</button>`);
    }
  }
  return pills.join('');
}

function renderQueueAndPreview() {
  const active = allDrafts
    .filter(d => ['queued', 'publishing'].includes(d.queue_status) && d.approval_status !== 'published')
    .sort((a, b) => Number(Boolean(b.is_manual_priority)) - Number(Boolean(a.is_manual_priority)) || new Date(a.scheduled_for || 0) - new Date(b.scheduled_for || 0));

  const published = allDrafts
    .filter(d => d.approval_status === 'published' && d.edition_number != null)
    .sort((a, b) => Number(b.edition_number) - Number(a.edition_number))
    .slice(0, 25);

  let previewDraft = allDrafts.find(d => d.id === selectedPreviewId);
  if (!previewDraft) previewDraft = active[0] || published[0] || null;
  selectedPreviewId = previewDraft?.id || null;

  $('activeQueueList').innerHTML = active.length
    ? active.map(d => {
        const headline = d.edited_headline || d.ai_headline;
        const dtVal = d.scheduled_for ? new Date(d.scheduled_for).toISOString().slice(0, 16) : '';
        const isPausedEdit = Boolean(d.editing_paused_at);
        return `
          <div class="queue-row ${d.id === selectedPreviewId ? 'selected' : ''}">
            <img class="queue-thumb" src="${esc(d.card_image_url || '')}" alt="" />
            <div>
              <div class="meta-row" style="justify-content:flex-start; gap:8px;">
                <span class="status-badge status-${esc(d.queue_status)}">${esc(d.queue_status)}</span>
                <span class="mono" style="color:var(--mint);">${esc(d.category)}</span>
                ${d.is_manual_priority ? '<span class="mono" style="color:var(--warn);">★ PINNED</span>' : ''}
                ${isPausedEdit ? '<span class="status-badge status-warn">⏸ EDITING</span>' : ''}
              </div>
              <div style="font-weight:700; margin:4px 0;">${esc(headline)}</div>
              <div class="mono" style="font-size:0.72rem; color:var(--muted);">Scheduled (Lisbon): ${fmtLisbon(d.scheduled_for)}</div>
              ${d.publish_error ? `<div class="mono" style="font-size:0.72rem; color:var(--danger); margin-top:4px;">Error: ${esc(d.publish_error)}</div>` : ''}
              <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:8px;">
                <button class="btn btn-sm js-preview-queue" data-id="${d.id}">👁️ Preview</button>
                <button class="btn btn-mint btn-sm js-edit-bay" data-id="${d.id}" data-tip="Open Editing Bay — pauses the countdown clock while editing">🎛️ Edit</button>
                <input type="datetime-local" class="js-reschedule-input" data-id="${d.id}" value="${dtVal}" style="width:175px; padding:4px 6px; font-size:0.76rem;" />
                <button class="btn btn-sm js-reschedule" data-id="${d.id}" data-tip="Save the new scheduled date & time (UTC/Lisbon) for this queued post">Save Time</button>
                <button class="btn btn-sm js-toggle-prio" data-id="${d.id}" data-prio="${!d.is_manual_priority}" data-tip="Priority Pin: moves this post ahead of normal scheduled posts in the queue">
                  ${d.is_manual_priority ? 'Unpin' : '★ Pin'}
                </button>
                <button class="btn btn-danger btn-sm js-unqueue" data-id="${d.id}" data-tip="Remove from queue and return to Drafts">Remove</button>
              </div>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="empty-box">Publishing queue is empty.</div>`;

  $('publishedList').innerHTML = published.length
    ? published.map(d => {
        const ed = '#' + String(d.edition_number).padStart(4, '0');
        const headline = d.edited_headline || d.ai_headline;
        return `
          <div class="queue-row ${d.id === selectedPreviewId ? 'selected' : ''}">
            <img class="queue-thumb" src="${esc(d.card_image_url || '')}" alt="" />
            <div>
              <div class="meta-row" style="justify-content:flex-start; gap:8px;">
                <span class="status-badge status-published">ED. ${ed}</span>
                <span class="mono" style="color:var(--mint);">${esc(d.category)}</span>
                <span class="mono" style="color:var(--muted);">${fmtLisbon(d.published_at)}</span>
                <span class="mono" style="color:var(--warn);">Virality: ${Number(d.virality_score || 0).toFixed(1)}</span>
                <button class="btn btn-sm js-preview-queue" data-id="${d.id}" style="margin-left:auto;">👁️ Preview</button>
              </div>
              <div style="font-weight:700; margin:4px 0;">${esc(headline)}</div>
              <div class="platform-links">${buildPlatformStatusPills(d)}</div>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="empty-box">No published editions yet.</div>`;

  renderSitePreview(previewDraft);
}

// =========================================================================
// METRICS (RING CHARTS + ACCURATE LINKEDIN / TIKTOK STATUS)
// =========================================================================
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

function renderMetricsAndAccounts() {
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
    buildRingCard({ title: 'VPS NVMe Disk', leftPct: diskLeftPct, primaryLabel: `${fmtBytes(disk.free_bytes)} free`, detail: `${fmtBytes(disk.used_bytes)} / ${fmtBytes(disk.total_bytes)} used`, color: '#00FF8C' }),
    buildRingCard({ title: 'VPS RAM Memory', leftPct: ramLeftPct, primaryLabel: `${fmtBytes(ram.free_bytes)} free`, detail: `${fmtBytes(ram.used_bytes)} / ${fmtBytes(ram.total_bytes)} used`, color: '#00E5FF' }),
    buildRingCard({ title: 'Supabase Postgres', leftPct: dbLeftPct, primaryLabel: `${fmtBytes(dbLeftBytes)} left`, detail: `${fmtBytes(sb.db_used_bytes)} / ${fmtBytes(sb.db_limit_bytes || 524288000)}`, color: '#C433FF' }),
    buildRingCard({ title: 'Supabase Storage', leftPct: stLeftPct, primaryLabel: `${fmtBytes(stLeftBytes)} left`, detail: `${fmtBytes(sb.storage_used_bytes)} (${sb.storage_file_count || 0} files)`, color: '#FF8800' }),
    buildRingCard({ title: 'OpenRouter Credit', leftPct: orLeftPct, primaryLabel: or.configured && or.remaining_credits != null ? `$${or.remaining_credits.toFixed(2)} left` : 'Check key', detail: or.total_credits != null ? `Spent $${Number(or.total_usage || 0).toFixed(2)} of $${Number(or.total_credits).toFixed(2)}` : (or.error || 'Not configured'), color: '#FFE600' })
  ].join('');

  const latestByPlatform = {};
  for (const row of accountMetrics) {
    if (!latestByPlatform[row.platform]) latestByPlatform[row.platform] = row;
  }
  const pubCount = (field) => allDrafts.filter(d => d.approval_status === 'published' && d[field]).length;

  const liLinked = Boolean(systemState?.linkedin_enabled && systemState?.linkedin_person_urn && systemState?.linkedin_access_token);
  const ttTokenOk = Boolean(systemState?.tiktok_enabled && systemState?.tiktok_access_token);
  const ttVerifyOk = Boolean(telemetry?.tiktok_verify_configured);
  const ttStatus = ttTokenOk && ttVerifyOk ? 'LINKED' : ttTokenOk ? 'VERIFY URL' : 'OFF';
  const ttClass = ttTokenOk && ttVerifyOk ? 'status-published' : ttTokenOk ? 'status-warn' : 'status-failed';

  const platforms = [
    { key: 'instagram', name: 'Instagram', accent: '#FF004C', status: systemState?.ig_user_id ? 'LINKED' : 'OFF', cls: systemState?.ig_user_id ? 'status-published' : 'status-failed', published: pubCount('ig_media_id'), note: 'Feed + Photo Story' },
    { key: 'facebook',  name: 'Facebook Page', accent: '#1A85FF', status: systemState?.fb_page_id ? 'LINKED' : 'OFF', cls: systemState?.fb_page_id ? 'status-published' : 'status-failed', published: pubCount('fb_post_id'), note: 'Front Page Feed + Story' },
    { key: 'threads',   name: 'Threads', accent: '#FAFAFA', status: systemState?.threads_user_id ? 'LINKED' : 'OFF', cls: systemState?.threads_user_id ? 'status-published' : 'status-failed', published: pubCount('threads_post_id'), note: 'Auto-refreshed 60d token' },
    { key: 'linkedin',  name: 'LinkedIn', accent: '#00E5FF', status: liLinked ? 'LINKED' : 'OFF', cls: liLinked ? 'status-published' : 'status-failed', published: pubCount('linkedin_post_id'), note: liLinked ? 'Personal Profile Active' : 'Run make sync or refresh OAuth token' },
    { key: 'tiktok',    name: 'TikTok', accent: '#00FF8C', status: ttStatus, cls: ttClass, published: pubCount('tiktok_publish_id'), note: ttVerifyOk ? 'Photo Draft → Phone Inbox' : 'Pending TikTok URL prefix verification' }
  ];

  $('accountsGrid').innerHTML = platforms.map(p => {
    const m = latestByPlatform[p.key] || {};
    return `
      <div class="panel" style="--panel-accent:${p.accent};">
        <div class="meta-row">
          <span style="font-size:0.9rem; color:${p.accent};">${p.name}</span>
          <span class="status-badge ${p.cls}">${p.status}</span>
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

// =========================================================================
// NOTIFICATIONS LOG (20 MOST RECENT WITH EXPANDABLE DETAILS)
// =========================================================================
function renderNotifications() {
  $('notificationsList').innerHTML = notifications.length
    ? notifications.map(n => `
        <div class="notif-item level-${esc(n.level)}">
          <div class="notif-top">
            <div>
              <span class="status-badge ${n.level === 'error' ? 'status-failed' : n.level === 'warning' ? 'status-warn' : 'status-published'}">${esc(n.level)}</span>
              ${!n.is_read ? `<span class="status-badge status-queued" style="margin-left:4px;">NEW</span>` : ''}
              <span class="mono" style="font-size:0.72rem; color:var(--muted); margin:0 8px;">${esc(n.source)} · ${fmtLisbon(n.created_at)}</span>
              <div style="font-weight:700; margin-top:4px;">${esc(n.title)}</div>
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-shrink:0;">
              ${n.details ? `<button type="button" class="toast-toggle js-toggle-notif" data-id="${n.id}">▾ Details</button>` : ''}
              <button type="button" class="toast-toggle js-dismiss-notif" data-id="${n.id}" title="Dismiss notification">✕</button>
            </div>
          </div>
          ${n.details ? `<pre id="notif-det-${n.id}" class="notif-details hidden">${esc(n.details)}</pre>` : ''}
        </div>
      `).join('')
    : `<div class="empty-box">All clear — no active notifications. Pipeline runs, publish results, and API errors will appear here.</div>`;
}

async function markAllNotificationsSeen() {
  const unreadIds = notifications.filter(n => !n.is_read).map(n => n.id);
  if (!unreadIds.length) return;
  notifications = notifications.map(n => ({ ...n, is_read: true }));
  renderTopbar();
  await supabase.from('system_notifications').update({ is_read: true }).in('id', unreadIds);
}

// =========================================================================
// INTELLIGENCE TAB (PLAYBOOK + CURATED HOF / HOS WITH REMOVE BUTTONS)
// =========================================================================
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
    : `<div class="empty-box">No pending Reflexion playbook proposals. Next automatic review runs Sunday night.</div>`;

  $('playbookVer').textContent = activePlaybook ? `(v${activePlaybook.version})` : '';
  $('playbookEditor').value = activePlaybook?.rules_markdown || '';

  const hof = allDrafts
    .filter(d => d.approval_status === 'published' && !d.exclude_from_hof)
    .sort((a, b) => Number(b.virality_score || 0) - Number(a.virality_score || 0))
    .slice(0, 5);

  const hos = allDrafts
    .filter(d =>
      !d.exclude_from_hos && (
        (d.approval_status === 'rejected' && d.rejection_reason && d.rejection_reason !== 'Tema Mau') ||
        (d.approval_status === 'published' && Number(d.virality_score || 0) > 0 && Number(d.virality_score) < 2.0)
      )
    )
    .slice(0, 5);

  $('hofHosWrap').innerHTML = `
    <div class="mono" style="color:var(--mint); font-size:0.74rem;">🏆 TOP PERFORMERS (HALL OF FAME)</div>
    ${hof.length ? hof.map(d => `
      <div class="hof-item">
        <div><strong>#${String(d.edition_number || 0).padStart(4, '0')}</strong> (${Number(d.virality_score || 0).toFixed(1)}): ${esc(d.edited_headline || d.ai_headline)}</div>
        <button class="btn btn-sm js-remove-hof" data-id="${d.id}" data-tip="Exclude from Hall of Fame">✕</button>
      </div>
    `).join('') : '<div class="mono" style="color:var(--muted);">Awaiting published metrics...</div>'}
    <div class="mono" style="color:var(--danger); font-size:0.74rem; margin-top:8px;">💀 EXECUTION FLOPS (HALL OF SHAME)</div>
    ${hos.length ? hos.map(d => `
      <div class="hof-item hos">
        <div><strong>[Execution Flop]</strong> ${esc(d.ai_headline)}</div>
        <button class="btn btn-sm js-remove-hos" data-id="${d.id}" data-tip="Remove from Hall of Shame">✕</button>
      </div>
    `).join('') : '<div class="mono" style="color:var(--muted);">No Hall of Shame entries logged.</div>'}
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
// EDITING BAY (CHAR COUNTERS + QUEUE CLOCK PAUSE/RESUME + 3-MODE REROLL)
// =========================================================================
function updateCharCounter(inputId, counterId, max) {
  const len = ($(inputId).value || '').length;
  const el = $(counterId);
  el.textContent = `${len} / ${max}`;
  el.classList.toggle('near', len >= max * 0.85 && len < max);
  el.classList.toggle('at-max', len >= max);
}

['editHeadlineInput', 'editCaptionInput', 'editArticleInput'].forEach((id, idx) => {
  const specs = [['cntHeadline', 110], ['cntCaption', 340], ['cntArticle', 2000]][idx];
  $(id).addEventListener('input', () => updateCharCounter(id, specs[0], specs[1]));
});

async function openEditingBay(draftId) {
  const d = allDrafts.find(x => x.id === draftId);
  if (!d) return;

  const isQueued = d.queue_status === 'queued' && d.approval_status !== 'published';
  $('editDraftId').value = d.id;
  $('editWasQueued').value = isQueued ? '1' : '0';
  $('editClockBadge').classList.toggle('hidden', !isQueued);

  $('editHeadlineInput').value = (d.edited_headline || d.ai_headline || '').slice(0, 110);
  $('editCaptionInput').value = (d.social_caption || d.ig_caption || '').slice(0, 340);
  $('editArticleInput').value = (d.full_article_body || d.lead_paragraph || '').slice(0, 2000);
  $('editTagsInput').value = (Array.isArray(d.hashtags) ? d.hashtags : []).join(', ');

  const rawUrl = String(d.article?.source_url || '').trim();
  const rawOutlet = String(d.article?.source_outlet || '').trim();
  $('editSourceUrlInput').value = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
  $('editSourceNameInput').value = rawOutlet && rawOutlet !== 'Manual Prompt' ? rawOutlet : '';

  updateCharCounter('editHeadlineInput', 'cntHeadline', 110);
  updateCharCounter('editCaptionInput', 'cntCaption', 340);
  updateCharCounter('editArticleInput', 'cntArticle', 2000);

  if (isQueued) {
    await supabase.rpc('pause_draft_for_edit', { p_draft_id: d.id });
    showToast('⏸ Queue timer paused while editing this post.');
  }

  $('editModal').classList.remove('hidden');
  document.body.classList.add('modal-locked');
}

async function closeEditingBay(resumeClock = true) {
  const id = $('editDraftId').value;
  const wasQueued = $('editWasQueued').value === '1';
  $('editModal').classList.add('hidden');
  document.body.classList.remove('modal-locked');

  if (resumeClock && wasQueued && id) {
    const { data } = await supabase.rpc('resume_draft_after_edit', { p_draft_id: id });
    if (data?.shifted_seconds > 5) {
      showToast(`▶️ Schedule shifted +${Math.ceil(data.shifted_seconds / 60)}m to ${fmtLisbon(data.scheduled_for)}.`);
    }
    await loadAllData();
  }
}

$('cancelEditBtn').addEventListener('click', () => closeEditingBay(true));

$('editBayForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('editDraftId').value;
  const tags = $('editTagsInput').value
    .split(',')
    .map(t => t.trim().toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9à-ÿ_]/gi, ''))
    .filter(Boolean)
    .slice(0, 2);

  $('saveEditBtn').disabled = true;
  try {
    const res = await apiFetch('/api/n8n/edit-headline', {
      method: 'POST',
      body: JSON.stringify({
        draft_id: id,
        new_headline: $('editHeadlineInput').value.trim(),
        new_social_caption: $('editCaptionInput').value.trim(),
        new_article_body: $('editArticleInput').value.trim(),
        new_hashtags: tags,
        new_source_name: $('editSourceNameInput').value.trim(),
        new_source_url: $('editSourceUrlInput').value.trim()
      })
    });
    await closeEditingBay(true);
    startJobPolling(res.job_id, res.job);
    showToast('🎛️ Saving edits & re-rendering card...');
  } catch (err) {
    showToast(err.message, true, err.details);
  } finally {
    $('saveEditBtn').disabled = false;
  }
});

document.querySelectorAll('.js-bay-reroll').forEach(btn => {
  btn.addEventListener('click', async () => {
    const id = $('editDraftId').value;
    const mode = btn.dataset.mode;
    try {
      const res = await apiFetch('/api/n8n/reroll', {
        method: 'POST',
        body: JSON.stringify({ draft_id: id, mode })
      });
      await closeEditingBay(true);
      startJobPolling(res.job_id, res.job);
      showToast(`🔄 Started ${mode.toUpperCase()} reroll...`);
    } catch (err) {
      showToast(err.message, true, err.details);
    }
  });
});

// =========================================================================
// RED FROSTED-GLASS PERMANENT DELETE MODAL
// =========================================================================
$('cancelDeleteBtn').addEventListener('click', () => {
  $('deleteModal').classList.add('hidden');
  document.body.classList.remove('modal-locked');
});

$('confirmDeleteBtn').addEventListener('click', async () => {
  const id = $('deleteDraftId').value;
  if (!id) return;
  $('confirmDeleteBtn').disabled = true;
  try {
    const { error } = await supabase.rpc('delete_draft_permanently', { p_draft_id: id });
    if (error) throw error;
    $('deleteModal').classList.add('hidden');
    document.body.classList.remove('modal-locked');
    showToast('🗑️ Article deleted permanently from Supabase.');
    await loadAllData();
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, true, err.message);
  } finally {
    $('confirmDeleteBtn').disabled = false;
  }
});

// =========================================================================
// TOPBAR, STUDIO, TABS & DELEGATED EVENTS
// =========================================================================
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.remove('hidden');
    if (btn.dataset.tab === 'notifications') {
      await markAllNotificationsSeen();
    }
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
$('refreshNotifsBtn').addEventListener('click', () => loadAllData().then(() => showToast('Notifications reloaded.')));

$('dismissAllNotifsBtn').addEventListener('click', async () => {
  if (!notifications.length) return;
  const ids = notifications.map(n => n.id);
  const { error } = await supabase
    .from('system_notifications')
    .update({ is_dismissed: true, is_read: true })
    .in('id', ids);
  if (error) return showToast(error.message, true, error.message);
  notifications = [];
  renderTopbar();
  renderNotifications();
  showToast('All notifications dismissed.');
});

$('killSwitchBtn').addEventListener('click', async () => {
  const nextPaused = !systemState?.is_paused;
  const { error } = await supabase
    .from('system_state')
    .update({ is_paused: nextPaused, paused_reason: nextPaused ? 'Paused from Newsroom Webapp' : null })
    .eq('id', 1);
  if (error) return showToast(error.message, true, error.message);
  showToast(nextPaused ? '🛑 Pipeline PAUSED globally.' : '🟢 Pipeline RESUMED.');
  await loadAllData();
});

$('triggerFactoryBtn').addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/n8n/trigger-factory', { method: 'POST', body: JSON.stringify({ manual: true }) });
    startJobPolling(res.job_id, res.job);
    showToast('⚡ Visual Factory triggered! Watching live stages...');
  } catch (err) {
    showToast(err.message, true, err.details);
  }
});

$('manualCreateForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('studioSubmitBtn').disabled = true;
  try {
    const res = await apiFetch('/api/n8n/create', {
      method: 'POST',
      body: JSON.stringify({
        prompt: $('studioPrompt').value.trim(),
        source_name: $('studioSourceName').value.trim() || null,
        source_url: $('studioSourceUrl').value.trim() || null,
        category: $('studioCategory').value || null,
        is_manual_priority: $('studioPriority').value === 'true'
      })
    });
    $('studioPrompt').value = '';
    $('studioSourceName').value = '';
    $('studioSourceUrl').value = '';
    startJobPolling(res.job_id, res.job);
    showToast('🎬 Studio job started! Watching live production stages...');
  } catch (err) {
    showToast(err.message, true, err.details);
  } finally {
    $('studioSubmitBtn').disabled = false;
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
    const res = await apiFetch('/api/n8n/harvest-metrics', { method: 'POST', body: '{}' });
    startJobPolling(res.job_id, res.job);
    showToast('📊 Syncing account metrics...');
  } catch (err) {
    showToast(err.message, true, err.details);
  }
});

$('runReflexionBtn').addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/n8n/run-reflexion', { method: 'POST', body: '{}' });
    startJobPolling(res.job_id, res.job);
    showToast('🧠 Running Reflexion analysis...');
  } catch (err) {
    showToast(err.message, true, err.details);
  }
});

$('savePlaybookBtn').addEventListener('click', async () => {
  const rules = $('playbookEditor').value.trim();
  if (!rules) return;
  const nextVer = Number(activePlaybook?.version || 0) + 1;
  await supabase.from('editorial_playbook').update({ is_active: false }).eq('is_active', true);
  const { error } = await supabase.from('editorial_playbook').insert({ version: nextVer, is_active: true, rules_markdown: rules });
  if (error) return showToast(error.message, true, error.message);
  showToast(`✅ Saved Editorial Playbook v${nextVer}.`);
  await loadAllData();
});

$('inviteUserForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email: $('inviteEmail').value.trim(), password: $('invitePassword').value, role: 'editor' })
    });
    $('inviteEmail').value = '';
    $('invitePassword').value = '';
    showToast('✅ Collaborator granted newsroom access.');
    await loadAllData();
  } catch (err) {
    showToast(err.message, true, err.details);
  }
});

// Delegated Clicks
document.addEventListener('click', async (e) => {
  const approveBtn = e.target.closest('.js-approve');
  if (approveBtn) {
    const existingQueued = allDrafts.filter(d => d.queue_status === 'queued');
    const slot = computeNextSlot(existingQueued, approveBtn.dataset.soon === 'true');
    const { error } = await supabase.from('drafts').update({
      approval_status: 'approved',
      queue_status: 'queued',
      queued_at: new Date().toISOString(),
      scheduled_for: slot,
      publish_error: null
    }).eq('id', approveBtn.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast(`✅ Approved! Scheduled for ${fmtLisbon(slot)} (Lisbon).`);
    return loadAllData();
  }

  const editBayBtn = e.target.closest('.js-edit-bay');
  if (editBayBtn) return openEditingBay(editBayBtn.dataset.id);

  const rejectHos = e.target.closest('.js-reject-hos');
  if (rejectHos) {
    const { error } = await supabase.from('drafts').update({
      approval_status: 'rejected',
      rejection_reason: 'Sem Piada',
      queue_status: 'cancelled'
    }).eq('id', rejectHos.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast('👎 Rejected & sent to Hall of Shame (execution flop, topic not penalized).');
    return loadAllData();
  }

  const badTopic = e.target.closest('.js-bad-topic');
  if (badTopic) {
    const { error } = await supabase.from('drafts').update({
      approval_status: 'rejected',
      rejection_reason: 'Tema Mau',
      queue_status: 'cancelled'
    }).eq('id', badTopic.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast('📰 Dismissed as Bad Topic (excluded from Hall of Shame).');
    return loadAllData();
  }

  const delOpen = e.target.closest('.js-delete-open');
  if (delOpen) {
    $('deleteDraftId').value = delOpen.dataset.id;
    $('deleteTargetHeadline').textContent = `"${delOpen.dataset.headline || 'this draft'}"`;
    $('deleteModal').classList.remove('hidden');
    document.body.classList.add('modal-locked');
    return;
  }

  const previewBtn = e.target.closest('.js-preview-queue');
  if (previewBtn) {
    selectedPreviewId = previewBtn.dataset.id;
    renderQueueAndPreview();
    return;
  }

  const retryBtn = e.target.closest('.js-retry-platform');
  if (retryBtn) {
    try {
      const res = await apiFetch('/api/n8n/retry-platform', {
        method: 'POST',
        body: JSON.stringify({ draft_id: retryBtn.dataset.id, platform: retryBtn.dataset.platform })
      });
      startJobPolling(res.job_id, res.job);
      showToast(`↻ Retrying ${retryBtn.dataset.platform.toUpperCase()}...`);
    } catch (err) {
      showToast(err.message, true, err.details);
    }
    return;
  }

  const reschedBtn = e.target.closest('.js-reschedule');
  if (reschedBtn) {
    const input = document.querySelector(`.js-reschedule-input[data-id="${reschedBtn.dataset.id}"]`);
    if (!input?.value) return;
    const { error } = await supabase.from('drafts').update({
      scheduled_for: new Date(input.value).toISOString(),
      queue_status: 'queued'
    }).eq('id', reschedBtn.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast('🗓️ Schedule time saved.');
    return loadAllData();
  }

  const prioBtn = e.target.closest('.js-toggle-prio');
  if (prioBtn) {
    const { error } = await supabase.from('drafts')
      .update({ is_manual_priority: prioBtn.dataset.prio === 'true' })
      .eq('id', prioBtn.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    return loadAllData();
  }

  const unqueueBtn = e.target.closest('.js-unqueue');
  if (unqueueBtn) {
    const { error } = await supabase.from('drafts')
      .update({ queue_status: 'cancelled', approval_status: 'pending', editing_paused_at: null })
      .eq('id', unqueueBtn.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast('Removed from Queue and returned to Drafts.');
    return loadAllData();
  }

  const toggleNotif = e.target.closest('.js-toggle-notif');
  if (toggleNotif) {
    const pre = $(`notif-det-${toggleNotif.dataset.id}`);
    if (!pre) return;
    const isHidden = pre.classList.toggle('hidden');
    toggleNotif.textContent = isHidden ? '▾ Details' : '▴ Hide';
    return;
  }

  const dismissNotif = e.target.closest('.js-dismiss-notif');
  if (dismissNotif) {
    const id = dismissNotif.dataset.id;
    const { error } = await supabase
      .from('system_notifications')
      .update({ is_dismissed: true, is_read: true })
      .eq('id', id);
    if (error) return showToast(error.message, true, error.message);
    notifications = notifications.filter(n => n.id !== id);
    renderTopbar();
    renderNotifications();
    return;
  }

  const rmHof = e.target.closest('.js-remove-hof');
  if (rmHof) {
    const { error } = await supabase.from('drafts').update({ exclude_from_hof: true }).eq('id', rmHof.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast('Removed from Hall of Fame.');
    return loadAllData();
  }

  const rmHos = e.target.closest('.js-remove-hos');
  if (rmHos) {
    const { error } = await supabase.from('drafts').update({ exclude_from_hos: true }).eq('id', rmHos.dataset.id);
    if (error) return showToast(error.message, true, error.message);
    showToast('Removed from Hall of Shame.');
    return loadAllData();
  }

  const acceptProp = e.target.closest('.js-accept-prop');
  if (acceptProp) {
    const { error } = await supabase.rpc('accept_playbook_proposal', { p_proposal_id: acceptProp.dataset.id });
    if (error) return showToast(error.message, true, error.message);
    showToast('🧠 New Playbook version activated!');
    return loadAllData();
  }

  const discardProp = e.target.closest('.js-discard-prop');
  if (discardProp) {
    const { error } = await supabase.from('playbook_proposals')
      .update({ status: 'discarded', decided_at: new Date().toISOString() })
      .eq('id', discardProp.dataset.id);
    if (error) return showToast(error.message, true, error.message);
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
      showToast(err.message, true, err.details);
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

  if (!window.__tortugaNotifPoller) {
    window.__tortugaNotifPoller = setInterval(async () => {
      if (!currentSession) return;
      const { data } = await supabase
        .from('system_notifications')
        .select('*')
        .eq('is_dismissed', false)
        .order('created_at', { ascending: false })
        .limit(20);
      if (!Array.isArray(data)) return;
      notifications = data;
      const onNotifTab = !$('tab-notifications').classList.contains('hidden');
      renderNotifications();
      if (onNotifTab) {
        await markAllNotificationsSeen();
      } else {
        renderTopbar();
      }
    }, 30000);
  }
}

supabase.auth.getSession().then(({ data }) => bootSession(data.session));
