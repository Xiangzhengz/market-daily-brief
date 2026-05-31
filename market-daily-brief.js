export const meta = {
  name: 'market-daily-brief',
  description: 'Shorooq daily market brief: macro desk researches cross-cutting catalysts first, then 5 parallel research agents (indices, Mag7, commodities, crypto, FX) return dated price levels — each independently cross-checked. All % moves, flags, tables, and pegged FX are computed deterministically in code.',
  whenToUse: 'Daily market brief for Shane Shin / Shorooq. Optionally pass args:{date:"YYYY-MM-DD"}; if omitted the date is resolved by a lightweight agent (safe for scheduled runs). Output is the finished markdown brief (no Slack delivery).',
  phases: [
    { title: 'Research', detail: 'macro catalysts first, then 6 domain agents fetch dated levels' },
    { title: 'Cross-check', detail: 'one verifier per research agent, independent sources (Mag7 on Haiku)' },
    { title: 'Synthesize', detail: 'code computes moves/flags/tables + hard-coded pegs + Top 3' },
    { title: 'Reflect', detail: 'meta-agent critiques the run for token efficiency + output quality' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// MACRO CONTEXT — KEEP UPDATED. Edit as the world changes; agents use it for
// judgement only and must NOT restate it unless there is fresh news today.
// ─────────────────────────────────────────────────────────────────────────────
const CONTEXT = `
- US-Iran war began Feb 28 2026 ("Operation Epic Fury"). Strait of Hormuz disrupted since early March; US Navy blockade since April 13. Iran's 14-point counter-proposal submitted May 2 via Pakistan. Track ceasefire/MOU movement and Trump/Khamenei sign-off.
- UAE exited OPEC effective May 1 2026; ADNOC free to produce ~5M bpd; Saudi now sole swing producer.
- Fed funds 3.50-3.75% (hold). Kevin Warsh sworn in as Chair ~May 22; Powell stays as Governor to Jan 2028. Core PCE has been climbing; watch rate-hike repricing.
- Mag 7 Q1 earnings already reported (standing context): GOOGL +10% Cloud +63%; AAPL +3%; META -9% on capex; MSFT -4% Azure +40%; AMZN +1% AWS +28%; TSLA flat. Combined 2026 capex $725B+. Apple: Tim Cook steps down as CEO Sep 1 2026, John Ternus succeeds.
- Crypto: BTC 200-DMA ~$82,228. Strategy holds 818,334 BTC at avg $75,537. MANTRA live CMC ~$0.01055 (post-swap NEW token mantra-new, NOT deprecated OM ERC20 #4155).
- Base timezone: GST (UTC+4).
`

// ── Date / number / render helpers ──────────────────────────────────────────────
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
function fmtDate(d) { return `${String(d.getUTCDate()).padStart(2,'0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` }
function fmtLong(d) { return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2,'0')}, ${d.getUTCFullYear()}` }

function num(x) {
  if (x == null) return null
  if (typeof x === 'number') return Number.isNaN(x) ? null : x
  const n = parseFloat(String(x).replace(/[,$~%\s]/g, ''))
  return Number.isNaN(n) ? null : n
}
// All multi-period % moves are computed here from dated levels — never free-texted
// by agents. This eliminates the dominant error class (wrong sign / daily-vs-weekly).
function pctMove(now, then) {
  const a = num(now), b = num(then)
  if (a == null || b == null || b === 0) return 'n/a'
  const v = (a / b - 1) * 100
  return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'
}
function computeFlag(d1) {
  if (d1 == null) return 'n/a'
  const s = String(d1).trim().toLowerCase()
  if (s === '' || s === 'n/a' || s.includes('stale')) return 'n/a'
  const v = parseFloat(s.replace(/~/g, '').replace(/%/g, '').replace(/\+/g, ''))
  if (Number.isNaN(v)) return 'n/a'
  const a = Math.abs(v)
  if (a >= 5) return '🔥'
  if (v >= 2) return '🚀'
  if (v >= 1) return '✅'
  if (v <= -1) return '🔴'
  return ''
}
function rowMoves(r) {
  const d1 = pctMove(r.level, r.levelPrev)
  const d7 = pctMove(r.level, r.level7d)
  const d30 = pctMove(r.level, r.level30d)
  let flag = computeFlag(d1)
  // Flag confidence gate: indicative (source-divergent) movers carry a ⚠️ marker
  // and are reported separately from high-confidence flags.
  if (r.indicative && (flag === '🔥' || flag === '🚀' || flag === '🔴')) flag = `${flag}⚠️`
  return { d1, d7, d30, flag }
}
function cell(v) {
  if (v == null) return 'n/a'
  const s = String(v).trim()
  if (s === '' || s === '-') return 'n/a'
  return s.replace(/\|/g, '\\|')
}
function renderTable(domain, rows) {
  const cols = [domain.firstCol, domain.priceCol, '1D', '7D', '30D', 'Flag']
  if (domain.extraCol) cols.push(domain.extraCol)
  const header = '| ' + cols.join(' | ') + ' |'
  const sep = '|' + cols.map(() => '  ---  ').join('|') + '|'
  const body = rows.map((r) => {
    const m = rowMoves(r)
    const base = [cell(r.asset), cell(r.priceDisplay), cell(m.d1), cell(m.d7), cell(m.d30), m.flag]
    if (domain.extraCol) base.push(cell(r.extra))
    return '| ' + base.join(' | ') + ' |'
  }).join('\n')
  return [header, sep, body].join('\n')
}
// Deterministic format validation (replaces per-domain format-check agents).
function validateRows(domain, rows) {
  const issues = []
  if (!rows || rows.length === 0) { issues.push('no rows returned'); return { ok: false, issues } }
  for (const r of rows) {
    if (!r.asset || !String(r.asset).trim()) issues.push('row missing asset name')
    const pd = String(r.priceDisplay == null ? '' : r.priceDisplay).trim()
    if (pd === '' || pd === '-') issues.push(`${r.asset}: priceDisplay empty (use "n/a")`)
    for (const k of ['level', 'levelPrev', 'level7d', 'level30d']) {
      if (r[k] !== null && typeof r[k] !== 'number') issues.push(`${r.asset}: ${k} must be a number or null`)
    }
    const ex = String(r.extra == null ? '' : r.extra).trim()
    if (ex === '' || ex === '-') issues.push(`${r.asset}: extra empty (use "n/a")`)
  }
  return { ok: issues.length === 0, issues }
}

// ── Hard-coded pegged FX (deterministic — never researched or cross-checked) ─────
const PEG_ROWS = [
  { asset: 'AED/USD', priceDisplay: '0.2723', level: 0.2723, levelPrev: 0.2723, level7d: 0.2723, level30d: 0.2723, indicative: false, extra: 'Hard peg: 1 USD = 3.6725 AED (CBUAE)' },
  { asset: 'SAR/USD', priceDisplay: '0.2667', level: 0.2667, levelPrev: 0.2667, level7d: 0.2667, level30d: 0.2667, indicative: false, extra: 'Hard peg: 1 USD = 3.7500 SAR (SAMA)' },
]

// ── Schemas ─────────────────────────────────────────────────────────────────────
const NUM_OR_NULL = { type: ['number', 'null'] }
const ROW = {
  type: 'object', additionalProperties: false,
  properties: {
    asset: { type: 'string' },
    priceDisplay: { type: 'string' },          // formatted for the table (units/symbol)
    level: NUM_OR_NULL,                          // current numeric level (no commas/symbols)
    levelPrev: NUM_OR_NULL,                      // prior session close / 24h-ago (for 1D)
    level7d: NUM_OR_NULL,                         // close on/nearest the 7D anchor date
    level30d: NUM_OR_NULL,                        // close on/nearest the 30D anchor date
    indicative: { type: 'boolean' },             // true if primary sources for CURRENT price diverge >5%
    extra: { type: 'string' },                   // Notes / Catalyst cell ("n/a" if none)
  },
  required: ['asset', 'priceDisplay', 'level', 'levelPrev', 'level7d', 'level30d', 'indicative', 'extra'],
}
const RESEARCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    rows: { type: 'array', items: ROW },
    bullets: { type: 'array', items: { type: 'string' } },
    sources: { type: 'array', items: { type: 'string' } },
  },
  required: ['rows', 'bullets', 'sources'],
}
const CROSS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    verdict: { type: 'string', enum: ['pass', 'pass_with_corrections', 'fail'] },
    rows: { type: 'array', items: ROW },
    bullets: { type: 'array', items: { type: 'string' } },
    corrections: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' },
  },
  required: ['verdict', 'rows', 'bullets', 'corrections', 'notes'],
}
const MACRO_RESEARCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    catalysts: { type: 'array', items: { type: 'string' } }, // verified cross-cutting themes, passed to domains
    bullets: { type: 'array', items: { type: 'string' } },
    thisWeek: { type: 'array', items: { type: 'string' } },
    sources: { type: 'array', items: { type: 'string' } },
  },
  required: ['catalysts', 'bullets', 'thisWeek', 'sources'],
}
const MACRO_CROSS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    verdict: { type: 'string', enum: ['pass', 'pass_with_corrections', 'fail'] },
    bullets: { type: 'array', items: { type: 'string' } },
    thisWeek: { type: 'array', items: { type: 'string' } },
    corrections: { type: 'array', items: { type: 'string' } },
    notes: { type: 'string' },
  },
  required: ['verdict', 'bullets', 'thisWeek', 'corrections', 'notes'],
}
const TAKEAWAYS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { takeaways: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 3 } },
  required: ['takeaways'],
}
const REFLECTION_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    tokenFeedback: { type: 'array', items: { type: 'string' } },
    qualityFeedback: { type: 'array', items: { type: 'string' } },
    topRecommendation: { type: 'string' },
  },
  required: ['tokenFeedback', 'qualityFeedback', 'topRecommendation'],
}
const DATE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { today: { type: 'string' }, a7: { type: 'string' }, a30: { type: 'string' } },
  required: ['today', 'a7', 'a30'],
}

// ── Domain config (5 table sections, in final render order) ─────────────────────
const TABLE_DOMAINS = [
  {
    key: 'indices', title: '🇺🇸 Major Indices', firstCol: 'Asset', priceCol: 'Price', extraCol: null,
    assets: 'S&P 500, Nasdaq Composite, Dow Jones, Russell 2000, VIX, FTSE 100, DAX, Nikkei 225, Hang Seng',
    sources: 'WebFetch tradingeconomics.com or Yahoo Finance; for dated historical closes use investing.com / a named index-history page.',
    focus: 'notable index moves, breadth/divergences, VIX trend',
  },
  {
    key: 'mag7', title: '📈 Magnificent 7', firstCol: 'Stock', priceCol: 'Price', extraCol: 'Catalyst', crossModel: 'haiku',
    assets: 'AAPL, MSFT, NVDA, GOOGL, AMZN, META, TSLA',
    sources: 'WebFetch stockanalysis.com / Yahoo Finance quote pages; investing.com for dated closes; WebSearch for catalysts.',
    focus: 'PAST-24h catalysts only (earnings, analyst calls, AI capex, product, exec news). If no fresh news for a stock, set extra to "n/a" — never recycle standing context.',
  },
  {
    key: 'commodities', title: '⛽ Commodities', firstCol: 'Asset', priceCol: 'Price', extraCol: 'Notes',
    assets: 'WTI Crude, Brent Crude, Gold, Silver, Natural Gas, Copper',
    sources: 'WebFetch tradingeconomics.com/commodity/<name> or Yahoo Finance.',
    focus: 'metals + supply/demand specifics (energy geopolitics are covered by the shared catalysts — add only fresh asset-specific detail)',
  },
  {
    key: 'crypto', title: '🪙 Crypto (CoinMarketCap)', firstCol: 'Asset', priceCol: 'Price', extraCol: 'Notes',
    assets: 'BTC (slug bitcoin), ETH (ethereum), SOL (solana), XRP (xrp), MANTRA (slug mantra-new — NOT "mantra"=deprecated OM #4155), then KAIO last (slug kaio; CoinGecko coingecko.com/en/coins/kaio; Solana token)',
    sources: 'WebFetch coinmarketcap.com/currencies/<slug>/ directly; cross-confirm price on coingecko; fallback WebSearch.',
    focus: 'BTC technicals vs ~$82,228 200-DMA, ETF flows, altcoin divergence, regulatory news, KAIO listing/volume. KAIO RULES: TGE 6 May 2026 — set level7d=null until 13 May and level30d=null until 5 Jun. For KAIO/MANTRA, if CMC vs CoinGecko CURRENT price differ >5%, set indicative=true and prefix priceDisplay with "~". If all KAIO sources blocked, omit its row and add a bullet with last-known price.',
  },
  {
    key: 'fx', title: '💱 FX', firstCol: 'Pair', priceCol: 'Rate', extraCol: 'Notes',
    assets: 'EUR/USD, JPY/USD, CHF/USD, KRW/USD (the pegged AED/USD and SAR/USD are added automatically in code — do NOT include them)',
    sources: 'WebFetch tradingeconomics.com / exchange-rates.org; WebSearch with the full date for dated closes.',
    focus: 'DXY direction, key pair moves, EM currency pressure, safe-haven flows. CONVENTION: every level is USD per 1 unit of base currency (so EUR/USD ~1.16, JPY/USD ~0.0064, KRW/USD ~0.0007). Make SURE level7d/level30d are expressed in this same USD-per-base convention so the computed move has the correct sign.',
  },
]

// ── Run ─────────────────────────────────────────────────────────────────────────
phase('Research')

// Date + anchors. Prefer args.date; otherwise resolve via a lightweight agent
// (subagents reliably know the real current date — robust for scheduled runs).
let runDateStr = (args && args.date) ? args.date : null
let today, a7, a30
if (runDateStr) {
  today = new Date(runDateStr + 'T00:00:00Z')
  a7 = new Date(today.getTime() - 7 * 86400000)
  a30 = new Date(today.getTime() - 30 * 86400000)
} else {
  log('No args.date supplied — resolving current date via a lightweight agent.')
  const di = await agent(
    'You are a date utility. Using the current real-world date in GST (UTC+4), return JSON: today (YYYY-MM-DD), a7 (date exactly 7 calendar days before today), a30 (date exactly 30 calendar days before today).',
    { label: 'resolve-date', phase: 'Research', schema: DATE_SCHEMA },
  )
  runDateStr = di.today
  today = new Date(di.today + 'T00:00:00Z')
  a7 = new Date(di.a7 + 'T00:00:00Z')
  a30 = new Date(di.a30 + 'T00:00:00Z')
}
const dayName = DAYS[today.getUTCDay()]
const HEADER_DATE = `${dayName}, ${fmtLong(today)}`
const TODAY_HUMAN = fmtDate(today)
const A7_HUMAN = fmtDate(a7)
const A30_HUMAN = fmtDate(a30)

// No-Repeat context: passed from the routine (which reads yesterday's canvas) via args.priorBrief.
// If not provided (local/manual runs), agents filter by their own 24h judgement.
const NO_REPEAT = (args && args.priorBrief)
  ? `\nNO-REPEAT CONTEXT — extracted from yesterday's canvas by the orchestrating routine. Cross-check every Mag 7 catalyst and macro bullet you plan to write against this content. If it appeared yesterday with no meaningful fresh development today, write n/a:\n${String(args.priorBrief).slice(0, 3000)}`
  : '\n(No prior brief provided — report all genuinely fresh past-24h developments.)'

// Shared rules injected into every research/cross prompt.
const RULES = `
DATE: today is ${TODAY_HUMAN} (GST/UTC+4). 7D anchor = ${A7_HUMAN}. 30D anchor = ${A30_HUMAN}. Date-anchor every WebSearch query with the full date.
LEVELS, NOT PERCENTS: for each asset return dated numeric LEVELS — level (current), levelPrev (prior session close / 24h-ago), level7d (close on/nearest ${A7_HUMAN}), level30d (close on/nearest ${A30_HUMAN}). The orchestrator computes ALL 1D/7D/30D % moves from these levels, so the dated levels are what matter. Use null for any level you cannot pull from a NAMED source — NEVER estimate or guess a longer-horizon level. Do not return percent moves yourself.
PRICE DISPLAY + LABELS: priceDisplay is the formatted cell (units/symbol). Estimated/search-derived current prices carry a "~" prefix. Note each price's basis (prior close / live / pre-market) in extra. If a source is blocked, set the relevant levels to null and explain in a bullet "(source-blocked: <source>)"; never put a bare hyphen in a cell — use "n/a".
KNOWN-BLOCKED SOURCES (skip — do not burn fetches rediscovering these): Macrotrends usually returns HTTP 402; Google Finance has a consent wall. CMC/CoinGecko may 403 — if so go straight to WebSearch.
CAUSAL CLAIMS: every cause stated in a bullet needs a NAMED source. If you cannot source a driver, report the move without attributing a cause. NEVER include unverified specific claims (e.g. a fund taking a stake, a private deal) in a bullet. Hedge with "likely/appears to/according to <source>" unless 2+ reputable sources agree. Label breaking news (confirmed - s1, s2) / (developing - s) / (unconfirmed).
INDICATIVE: set indicative=true only when two primary sources for the CURRENT price diverge >5% (then also "~"-prefix priceDisplay and note "indicative" in extra).
CONTEXT (judgement only, do NOT restate unless fresh today):${CONTEXT}${NO_REPEAT}`

function researchPrompt(d, shared) {
  return `You are a market-data research agent for the Shorooq daily brief. Section: ${d.title}.\n${RULES}\n\nSHARED VERIFIED CATALYSTS (already researched by the macro desk — REFERENCE these, do NOT re-fetch the underlying news; only add asset-specific past-24h developments):\n${shared || '(none)'}\n\nFETCH dated levels for: ${d.assets}.\nSOURCES: ${d.sources}\nNARRATIVE FOCUS (3 bullets, past-24h developments only): ${d.focus}\nReturn rows in the asset order listed above.`
}
function crossPrompt(d, research, shared) {
  return `You are an independent verification agent for the Shorooq daily brief, double-checking another agent's work on the ${d.title} section. Be adversarial: assume LEVELS may be wrong, stale, mislabeled, or from the wrong instrument (wrong CMC slug, Nasdaq Composite vs Nasdaq-100, USD/JPY vs JPY/USD inversion).\n${RULES}\n\nSHARED CATALYSTS (for reference; do not re-verify these): ${shared || '(none)'}\n\nRESEARCH AGENT OUTPUT (JSON):\n${JSON.stringify({rows: research.rows, bullets: research.bullets})}\n\nFocus your verification on the DATED LEVELS — especially level7d and level30d — against a DIFFERENT named source than the one cited. The orchestrator computes the % moves, so a correct dated level is what counts; confirm levels are in the right convention (USD-per-base for FX) and null where unsourceable. Also confirm every bullet's causal claim has a named source (strip any that don't). Return the CORRECTED rows + bullets, a verdict, a short list of corrections, and notes on anything you could not verify.`
}

// 1) Macro desk first — researches the cross-cutting catalysts once, for reuse.
log(`Building brief for ${HEADER_DATE}. Macro desk researching shared catalysts first…`)
const macroResearch = await agent(
  `You are the macro/geopolitics desk for the Shorooq daily brief — you run FIRST and your verified catalysts are reused by every domain agent.\n${RULES}\n\nProduce: (a) catalysts — 2-4 SHORT verified statements on the cross-cutting market drivers today (e.g. US-Iran/Hormuz/OPEC energy, Fed/PCE/rates), each with named sources and a confidence label; these are passed verbatim to the commodities/FX/crypto desks so they do not re-fetch them. (b) bullets — the 3-bullet Macro Narrative (past-24h only; fewer if quiet — do NOT pad with standing context). (c) thisWeek — upcoming dated events through ~mid next month.`,
  { label: 'research:macro', phase: 'Research', schema: MACRO_RESEARCH_SCHEMA, agentType: 'general-purpose' },
)
const SHARED = (macroResearch.catalysts || []).map((c, i) => `(${i + 1}) ${c}`).join('\n')

// 2) Table domains: research -> cross-check, pipelined (no barrier).
const tablePipeline = pipeline(
  TABLE_DOMAINS,
  (d) => agent(researchPrompt(d, SHARED), { label: `research:${d.key}`, phase: 'Research', schema: RESEARCH_SCHEMA, agentType: 'general-purpose' })
    .then((research) => ({ d, research })),
  ({ d, research }) => agent(crossPrompt(d, research, SHARED), { label: `cross:${d.key}`, phase: 'Cross-check', schema: CROSS_SCHEMA, agentType: 'general-purpose', model: d.crossModel })
    .then((cross) => ({ key: d.key, domain: d, sources: research.sources, rows: cross.rows, bullets: cross.bullets, cross })),
)

// Macro cross-check runs concurrently with the table pipeline.
const macroCrossP = (async () => {
  const cross = await agent(
    `You are an independent verification agent double-checking the macro section of the Shorooq daily brief. Be adversarial about dates, source count, and confidence labels.\n${RULES}\n\nMACRO DESK OUTPUT (JSON):\n${JSON.stringify({catalysts: macroResearch.catalysts, bullets: macroResearch.bullets, thisWeek: macroResearch.thisWeek})}\n\nRe-verify each claim against independent sources. Demote single-sourced or undated items to (developing)/(unconfirmed), drop anything that is standing context rather than past-24h news, strip causal claims lacking a named source, and confirm This Week dates. Return corrected bullets + thisWeek, a verdict, corrections, and notes.`,
    { label: 'cross:macro', phase: 'Cross-check', schema: MACRO_CROSS_SCHEMA, agentType: 'general-purpose' },
  )
  return { bullets: cross.bullets, thisWeek: cross.thisWeek, sources: macroResearch.sources, cross }
})()

const [tableResults, macro] = await Promise.all([tablePipeline, macroCrossP])
const tables = tableResults.filter(Boolean)

// Code validation + render-row assembly (pegs appended to FX).
for (const t of tables) {
  t.validation = validateRows(t.domain, t.rows)
  t.renderRows = t.key === 'fx' ? t.rows.concat(PEG_ROWS) : t.rows
}

// ── Synthesize ──────────────────────────────────────────────────────────────────
phase('Synthesize')
const allBullets = tables.flatMap((t) => t.bullets).concat(macro.bullets)
const takeawaysRes = await agent(
  `You are the editor of the Shorooq daily market brief. From the ALREADY CROSS-CHECKED bullets below, write EXACTLY 3 "Top Takeaways" — the most market-moving / portfolio-relevant developments of the day, each one sentence on what happened and why it matters, ordered by importance. Use ONLY facts present in these bullets; do NOT introduce any new figure, name, or precise statistic that is not already in them.\n\nBULLETS:\n${JSON.stringify(allBullets)}`,
  { label: 'synthesize:takeaways', phase: 'Synthesize', schema: TAKEAWAYS_SCHEMA },
)

// Assemble final markdown deterministically.
const out = []
out.push(`## ${HEADER_DATE} · 08:00 GST`)
out.push(`> **Data as of: ${TODAY_HUMAN} · GST** — verify timeframe per row.`)
out.push(`> 7D anchor: ${A7_HUMAN} · 30D anchor: ${A30_HUMAN}`)
out.push('')
out.push('> **Top 3 Takeaways**')
takeawaysRes.takeaways.forEach((t, i) => out.push(`> ${i + 1}. ${t}`))
out.push('')
for (const t of tables) {
  out.push(`### ${t.domain.title}`)
  out.push(renderTable(t.domain, t.renderRows))
  out.push('')
  t.bullets.forEach((b) => out.push(`- ${b}`))
  out.push('')
}
out.push('### 🌍 Macro Narrative')
macro.bullets.forEach((b) => out.push(`- ${b}`))
out.push('')
out.push('### 🗓️ This Week')
macro.thisWeek.forEach((e) => out.push(`- ${e}`))
out.push('')

// Flagged-items summary (high-confidence vs indicative) + QA footer.
const flagged = [], lowConf = []
for (const t of tables) {
  for (const r of t.renderRows) {
    const m = rowMoves(r)
    if (m.flag.startsWith('🔥') || m.flag.startsWith('🔴') || m.flag.startsWith('🚀')) {
      const entry = `${m.flag} ${r.asset} (${m.d1})`
      if (r.indicative) lowConf.push(entry); else flagged.push(entry)
    }
  }
}
const formatIssues = tables.flatMap((t) => (t.validation.ok ? [] : [`${t.key}: ${t.validation.issues.join('; ')}`]))
const crossNotes = tables.filter((t) => t.cross.verdict !== 'pass').map((t) => `${t.key}: ${t.cross.verdict} — ${t.cross.corrections.join('; ')}`)

out.push('---')
out.push(`**Brief complete: ${TODAY_HUMAN}. Items flagged: ${flagged.length}** — ${flagged.join(', ') || 'none'}.`)
if (lowConf.length) out.push(`_Low-confidence / indicative movers (source-divergent): ${lowConf.join(', ')}._`)

// ── Reflect (opt-in — off by default for remote automated runs) ─────────────────
// Pass args.reflect=true to enable (e.g. local debugging runs).
// Skipping saves ~30-50k tokens/run on the daily schedule.
phase('Reflect')
const spent = budget.spent()
let reflection = null
if (args && args.reflect === true) {
  const runDigest = {
    architecture: 'macro-catalysts-first → 5 table research agents (dated levels) → per-domain cross-check (Mag7 on Haiku) → code computes moves/flags/tables, pegs hard-coded → 1 takeaways agent',
    agentsUsed: tables.length + 4,
    outputTokensSpentThisTurn: spent,
    tokenBudget: budget.total,
    perDomain: tables.map((t) => ({
      domain: t.key,
      crossVerdict: t.cross.verdict,
      corrections: t.cross.corrections,
      unverifiedNotes: t.cross.notes,
      formatValidation: t.validation.ok ? 'clean' : t.validation.issues,
      rowCount: t.rows.length,
      nullLevels: t.rows.reduce((acc, r) => acc + ['levelPrev', 'level7d', 'level30d'].filter((k) => r[k] == null).length, 0),
    })),
    macroVerdict: macro.cross.verdict,
    flaggedItems: flagged,
    lowConfidenceItems: lowConf,
  }
  reflection = await agent(
    `You are a workflow-efficiency reviewer. Telemetry from one run of the Shorooq daily-market-brief workflow follows. Architecture notes: research agents return DATED LEVELS only and the script computes all % moves/flags/tables in code; pegged FX (AED/SAR) is hard-coded; cross-cutting catalysts are researched once by the macro desk and passed down; the Mag7 cross-check runs on Haiku.\n\nRUN TELEMETRY (JSON):\n${JSON.stringify(runDigest, null, 2)}\n\nCritique THIS run specifically. Give:\n- tokenFeedback: concrete ways to cut tokens next run without losing accuracy (reference the actual verdicts/corrections/null-level counts above — e.g. domains whose cross-check found nothing, blocked-source waste, agents that could be merged or downgraded).\n- qualityFeedback: where output was weakest (high null-level counts meaning unsourced anchors, recurring cross-check corrections suggesting a research blind spot, flag/labeling gaps, over-attribution).\n- topRecommendation: the single highest-leverage change to make next.`,
    { label: 'reflect:run', phase: 'Reflect', schema: REFLECTION_SCHEMA },
  )
} else {
  log('Reflection skipped (remote run). Pass args.reflect=true to enable.')
}

// ── Persist to disk (local runs only) ───────────────────────────────────────────
// In remote CCR the Desktop path doesn't exist — skip silently.
const OUTPUT_DIR = '/Users/zengxiangzheng/Desktop/CLAUDE CODE/Market Brief (Multi-Agent Orchestration)'
const outputFilePath = `${OUTPUT_DIR}/market-daily-brief-${runDateStr}.md`
const isLocal = (args && args.local === true)
if (isLocal) {
  await agent(
    `Write the following content to this exact file path: "${outputFilePath}". Use the Write tool. Return just the absolute path you wrote to.\n\nCONTENT:\n${out.join('\n')}`,
    { label: 'save:output', phase: 'Reflect' },
  )
  log(`Brief saved → ${outputFilePath}`)
} else {
  log('Remote run — skipping local file save.')
}

return {
  markdown: out.join('\n'),
  headerDate: HEADER_DATE,          // e.g. "Monday, June 02, 2026" — for Slack notification header
  flaggedItems: flagged,             // e.g. ["🔥 MSFT (+5.45%)", "🔴 BTC (-1.39%)"]
  lowConfItems: lowConf,             // indicative/source-divergent movers
  qa: {
    flaggedCount: flagged.length,
    lowConfidenceCount: lowConf.length,
    formatIssues,
    crossCheckCorrections: crossNotes,
    macroVerdict: macro.cross.verdict,
    outputTokensSpentThisTurn: spent,
  },
  reflection,                        // null unless args.reflect=true
}
