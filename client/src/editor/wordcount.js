// Word count report (the latexwc engine, running on the server): totals, what counts,
// per-section tree with running totals, tables and figures, and every counted piece of text.
import { h, clear, icon, modal, toast } from '../dom.js';
import { api, session } from '../api.js';

export const CATEGORY_GROUPS = [
  ['Main text', ['text', 'list', 'quote', 'theorem', 'abstract', 'title', 'heading']],
  ['Notes and captions', ['footnote', 'table_caption', 'figure_caption', 'caption_other']],
  ['Inside tables and figures', ['table_header', 'table_cell', 'table_other', 'figure_other']],
  ['Usually left out', ['frontmatter', 'math_text', 'bibliography', 'code']],
];
const CAT_LABEL = {
  text: 'Body text', list: 'Lists', quote: 'Quotations', theorem: 'Theorems & proofs', heading: 'Section headings',
  title: 'Document title', frontmatter: 'Author, affiliation, date', abstract: 'Abstract', footnote: 'Footnotes',
  table_header: 'Table header cells', table_cell: 'Table body cells', table_caption: 'Table captions',
  table_other: 'Table notes', figure_caption: 'Figure captions', figure_other: 'Other text in figures',
  caption_other: 'Other captions', math_text: 'Words inside maths', bibliography: 'Bibliography', code: 'Code / verbatim',
};
const KIND_LABEL = { word: 'Words', number: 'Numbers (2024, 3.14)', formula: 'Formulas (each counts as one)' };
const UNIT = { words: 'words', chars: 'characters', chars_ws: 'characters incl. spaces' };
const fmt = (n) => (n ?? 0).toLocaleString();
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : '–');

export async function fetchCount(projectId, settings, { audit = false } = {}) {
  const q = new URLSearchParams({ counted: settings.counted.join(','), unit: settings.unit });
  if (audit) q.set('audit', '1');
  return api.get(`/api/projects/${projectId}/wordcount?${q}`);
}

/**
 * Open the report. ctx: { project, canEdit, outline, jumpTo(file, line), onSettings(settings) }
 */
export function wordCountDialog(ctx) {
  const { project } = ctx;
  const settings = { ...project.wordCount };
  let report = null;
  let tab = 'overview';
  let auditFilter = { q: '', cat: '' };

  return modal('Word count', () => {
    const head = h('div', { class: 'wc-head' });
    const tabs = h('div', { class: 'wc-tabs', role: 'tablist' });
    const body = h('div', { class: 'wc-body' });
    const root = h('div', { class: 'wc' }, head, tabs, body);

    const save = async (patch) => {
      Object.assign(settings, patch);
      if (ctx.canEdit) {
        try { await api.patch(`/api/projects/${project.id}`, { wordCount: patch }); ctx.onSettings?.({ ...settings }); } catch (e) { toast(e.message, 'error'); }
      }
      await load();
    };

    async function load() {
      clear(body, h('p', { class: 'muted pad' }, 'Counting…'));
      try {
        report = await fetchCount(project.id, settings, { audit: tab === 'audit' });
      } catch (e) {
        clear(body, h('p', { class: 'form-error' }, e.message));
        return;
      }
      draw();
    }

    function draw() {
      const r = report;
      const unit = UNIT[r.unit];
      const total = r.total_words;
      const limit = settings.limit;
      const limitInput = h('input', { type: 'number', min: 1, value: limit || '', placeholder: 'none', 'aria-label': 'Limit', disabled: !ctx.canEdit });
      limitInput.addEventListener('change', () => save({ limit: limitInput.value ? Number(limitInput.value) : null }));
      const unitSeg = h('div', { class: 'te-seg' }, Object.entries({ words: 'Words', chars: 'Characters', chars_ws: 'Incl. spaces' }).map(([u, label]) =>
        h('button', { class: `te-seg-btn ${settings.unit === u ? 'on' : ''}`, onclick: () => save({ unit: u }) }, label)));
      let bar = null;
      if (limit) {
        const used = total / limit;
        bar = h('div', { class: 'wc-limit' },
          h('div', { class: 'wc-bar' }, h('div', { class: `wc-fill ${used > 1 ? 'over' : used > 0.9 ? 'near' : ''}`, style: { width: `${Math.min(100, used * 100)}%` } })),
          h('span', { class: used > 1 ? 'over-text' : 'muted' }, used > 1 ? `${fmt(total - limit)} over the limit of ${fmt(limit)}` : `${fmt(limit - total)} left of ${fmt(limit)} (${(used * 100).toFixed(1)}% used)`));
      }
      const notCounted = r.excluded_categories.filter((c) => r.by_category[c]).map((c) => `${CAT_LABEL[c]} (${fmt(r.by_category[c])})`);
      clear(head,
        h('div', { class: 'wc-total' },
          h('div', {}, h('span', { class: 'wc-number' }, fmt(total)), h('span', { class: 'wc-unit' }, unit)),
          h('div', { class: 'muted small' }, r.files_read.length > 1 ? `${r.files_read.length} files: ${r.files_read.join(', ')}` : r.file,
            r.location.has_appendix ? ` · main matter ${fmt(r.location.main_matter)}, appendix ${fmt(r.location.appendix)}` : '')),
        h('div', { class: 'wc-controls' },
          h('label', { class: 'te-inline' }, 'Count', unitSeg),
          h('label', { class: 'te-inline' }, 'Limit', limitInput),
          h('button', { class: 'btn small', onclick: () => { tab = 'settings'; drawTabs(); draw(); } }, icon('settings', 14), 'What counts')),
        bar,
        notCounted.length > 0 && h('p', { class: 'muted small wc-notcounted' }, 'Not counted: ', notCounted.join(' · ')));
      drawTabs();
      ({ overview, sections, tables, audit: auditView, settings: settingsView, export: exportView })[tab]();
    }

    function drawTabs() {
      clear(tabs, [['overview', 'Overview'], ['sections', 'By section'], ['tables', 'Tables & figures'], ['audit', 'Every counted piece'], ['settings', 'What counts'], ['export', 'Export']].map(([k, label]) =>
        h('button', { class: `tab ${tab === k ? 'active' : ''}`, role: 'tab', onclick: async () => { const needAudit = k === 'audit' && !report.chunks; tab = k; if (needAudit) await load(); else draw(); } }, label)));
    }

    // ------------------------------------------------------------ overview
    function overview() {
      const r = report;
      const total = r.total_words;
      const ct = r.location.crosstab;
      const cell = (n) => h('td', { class: 'num' }, fmt(n));
      const where = h('table', { class: 'wc-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'In tables'), h('th', { class: 'num' }, 'Not in tables'), h('th', { class: 'num' }, 'Total'), h('th', { class: 'num' }, 'Share'))),
        h('tbody', {},
          [['in_sections', 'Inside sections'], ['outside_sections', 'Outside sections']].map(([k, label]) => h('tr', {}, h('td', {}, label), cell(ct[k].in_tables), cell(ct[k].outside_tables), cell(ct[k].in_tables + ct[k].outside_tables), h('td', { class: 'num muted' }, pct(ct[k].in_tables + ct[k].outside_tables, total)))),
          h('tr', { class: 'total' }, h('td', {}, 'Total'), cell(r.location.in_tables), cell(r.location.outside_tables), cell(total), h('td', {}))));

      const maxCat = Math.max(1, ...Object.values(r.by_category));
      const bars = h('div', { class: 'wc-bars' }, Object.keys(CAT_LABEL).filter((c) => r.by_category[c]).map((c) => {
        const counted = r.counted_categories.includes(c);
        return h('div', { class: `wc-barrow ${counted ? '' : 'off'}` },
          h('span', { class: 'wc-barlabel' }, CAT_LABEL[c]),
          h('span', { class: 'wc-bartrack' }, h('span', { class: 'wc-barfill', style: { width: `${(100 * r.by_category[c]) / maxCat}%` } })),
          h('span', { class: 'num' }, fmt(r.by_category[c])),
          h('span', { class: 'muted small wc-share' }, counted ? pct(r.by_category[c], total) : 'not counted'));
      }));

      const kin = Object.fromEntries(['word', 'number', 'formula'].map((k) => [k, r.sections.reduce((a, s) => a + s.own_in_tables_by_kind[k], 0)]));
      const kinds = h('table', { class: 'wc-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'Outside tables'), h('th', { class: 'num' }, 'In tables'), h('th', { class: 'num' }, 'Total'), h('th', { class: 'num' }, ''))),
        h('tbody', {}, ['word', 'number', 'formula'].map((k) => h('tr', {}, h('td', {}, KIND_LABEL[k]), cell(r.by_kind[k] - kin[k]), cell(kin[k]), cell(r.by_kind[k]),
          h('td', { class: 'num muted small' }, r.counted_kinds.includes(k) ? pct(r.by_kind[k], total) : 'not counted')))));

      const c = r.counts;
      const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
      const lv = c.sections_by_level;
      const structure = [
        lv.part && plural(lv.part, 'part', 'parts'), lv.chapter && plural(lv.chapter, 'chapter', 'chapters'), lv.section && plural(lv.section, 'section', 'sections'),
        lv.subsection && plural(lv.subsection, 'subsection', 'subsections'), plural(c.tables, 'table', 'tables'), plural(c.figures, 'figure', 'figures'),
        plural(c.footnotes, 'footnote', 'footnotes'), `${plural(c.math_inline, 'inline formula', 'inline formulas')}, ${plural(c.math_display, 'display equation', 'display equations')}`,
        plural(c.citations, 'citation', 'citations'), plural(c.cross_references, 'cross-reference', 'cross-references'),
      ].filter(Boolean).join(' · ');

      clear(body,
        h('div', { class: 'wc-grid' },
          h('section', { class: 'wc-card' }, h('h3', {}, `Where the ${r.unit === 'words' ? 'words' : 'characters'} are`), where,
            h('p', { class: 'muted small' }, '“Outside sections” is the title, abstract and anything before the first heading.')),
          h('section', { class: 'wc-card' }, h('h3', {}, 'Words, numbers and formulas'), kinds,
            h('p', { class: 'muted small' }, 'A number is a token without letters (2024, 3.14, 43,100). Each formula counts as one item when formulas are counted.'))),
        h('section', { class: 'wc-card' }, h('h3', {}, 'By type of text'), bars),
        h('section', { class: 'wc-card' }, h('h3', {}, 'Structure'), h('p', {}, structure),
          r.external_bibliography && h('p', { class: 'muted small' }, 'The bibliography is generated by BibTeX/biblatex, so its entries are not in the source and are not counted.')),
        r.warnings.length > 0 && h('section', { class: 'wc-card warn' }, h('h3', {}, 'Things to check'), h('ul', {}, r.warnings.map((w) => h('li', {}, w)))));
    }

    // ------------------------------------------------------------ sections
    function sectionTarget(s) {
      // Match the counter's sections to the outline (both list headings in reading order).
      const heads = (ctx.outline || []).filter((o) => o.type !== 'appendix');
      const idx = report.sections.filter((x) => x.id > 0).indexOf(s);
      const byOrder = heads[idx];
      if (byOrder && byOrder.title.replace(/\s+/g, ' ') === s.title.replace(/\s+/g, ' ')) return byOrder;
      return heads.find((o) => o.title === s.title) || null;
    }

    function sections() {
      const r = report;
      const total = r.total_words;
      const limit = settings.limit;
      let limitShown = false;
      const rows = [];
      for (const s of r.sections) {
        if (s.id === 0 && !s.words_own && !s.math_inline && !s.math_display) continue;
        const ru = s.running;
        const target = s.id ? sectionTarget(s) : null;
        const name = s.id === 0 ? h('span', { class: 'muted' }, 'Outside any section') : h('span', {}, s.number && h('span', { class: 'sec-num' }, `${s.number} `), s.title, s.appendix && !s.number ? h('span', { class: 'muted small' }, ' (appendix)') : null);
        rows.push(h('tr', { class: `depth-${Math.min(5, s.depth)}` },
          h('td', { class: 'wc-secname', style: { paddingLeft: `${8 + Math.max(0, s.depth - 1) * 16}px` } },
            target ? h('button', { class: 'linkish', title: `Go to ${target.file}:${target.line}`, onclick: () => { ctx.jumpTo(target.file, target.line); } }, name) : name),
          h('td', { class: 'num strong' }, fmt(s.words_total_incl_subsections)),
          h('td', { class: 'num' }, s.words_own ? fmt(s.words_own) : '·'),
          h('td', { class: 'num muted' }, s.own_words_in_tables ? fmt(s.own_words_in_tables) : '·'),
          h('td', { class: 'num muted' }, s.words_own ? `${fmt(ru.start)}–${fmt(ru.end_own.total)}` : '·'),
          h('td', { class: 'num' }, h('span', { class: 'wc-mini' }, h('span', { style: { width: `${total ? (100 * ru.end_incl.total) / total : 0}%` } })), pct(ru.end_incl.total, total))));
        if (limit && !limitShown && ru.end_own.total >= limit) {
          limitShown = true;
          rows.push(h('tr', { class: 'wc-limitrow' }, h('td', { colSpan: 6 }, `▲ The limit of ${fmt(limit)} is reached in this section, ${fmt(limit - ru.before.total)} ${UNIT[r.unit]} into its own text.`)));
        }
      }
      clear(body, h('div', { class: 'wc-scroll' }, h('table', { class: 'wc-table wc-sections' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Section'), h('th', { class: 'num' }, 'Total'), h('th', { class: 'num' }, 'Own text'), h('th', { class: 'num' }, 'In tables'),
          h('th', { class: 'num' }, 'Running count'), h('th', { class: 'num' }, 'Done at end'))),
        h('tbody', {}, rows))),
      h('p', { class: 'muted small' }, 'Total includes subsections; “own text” is the text directly under the heading. Running count is where this text sits in the whole document. Click a section to go there.'));
    }

    // ------------------------------------------------------------ tables & figures
    function tables() {
      const r = report;
      const counted = new Set(r.counted_categories);
      const g = (tb, ...cs) => cs.reduce((a, c) => a + (counted.has(c) ? tb.words_by_category[c] || 0 : 0), 0);
      clear(body,
        h('section', { class: 'wc-card' }, h('h3', {}, `Tables (${r.tables.length})`),
          r.tables.length ? h('div', { class: 'wc-scroll' }, h('table', { class: 'wc-table' },
            h('thead', {}, h('tr', {}, ['#', 'Section', 'Label', 'Rows', 'Header', 'Cells', 'Caption', 'Notes', 'Total', 'Caption text'].map((x, i) => h('th', { class: i >= 3 && i <= 8 ? 'num' : '' }, x)))),
            h('tbody', {}, r.tables.map((tb) => {
              const head = g(tb, 'table_header'); const cells = g(tb, 'table_cell'); const cap = g(tb, 'table_caption', 'caption_other', 'figure_caption');
              return h('tr', {}, h('td', {}, tb.id), h('td', {}, tb.section), h('td', { class: 'mono small' }, tb.label || '–'),
                h('td', { class: 'num' }, tb.rows), h('td', { class: 'num' }, fmt(head)), h('td', { class: 'num' }, fmt(cells)), h('td', { class: 'num' }, fmt(cap)),
                h('td', { class: 'num' }, fmt(tb.words_total - head - cells - cap)), h('td', { class: 'num strong' }, fmt(tb.words_total)), h('td', { class: 'muted small' }, tb.caption || '–'));
            })))) : h('p', { class: 'muted' }, 'No tables.'),
          h('p', { class: 'muted small' }, 'Header = rows above \\midrule (or the first row when there is none). Notes = table notes and footnotes inside the table.')),
        h('section', { class: 'wc-card' }, h('h3', {}, `Figures (${r.figures.length})`),
          r.figures.length ? h('table', { class: 'wc-table' },
            h('thead', {}, h('tr', {}, ['#', 'Section', 'Label', 'Panels', 'Words', 'Caption'].map((x, i) => h('th', { class: i === 3 || i === 4 ? 'num' : '' }, x)))),
            h('tbody', {}, r.figures.map((f) => h('tr', {}, h('td', {}, f.id), h('td', {}, f.section), h('td', { class: 'mono small' }, f.label || '–'),
              h('td', { class: 'num' }, f.subfigures || '–'), h('td', { class: 'num' }, fmt(f.words_total)), h('td', { class: 'muted small' }, f.caption || '–'))))) : h('p', { class: 'muted' }, 'No figures.')));
    }

    // ------------------------------------------------------------ audit
    function auditView() {
      const r = report;
      const chunks = r.chunks || [];
      const search = h('input', { type: 'search', placeholder: 'Search the counted text…', value: auditFilter.q });
      const catSel = h('select', {}, h('option', { value: '' }, 'All types of text'), Object.keys(CAT_LABEL).map((c) => h('option', { value: c }, CAT_LABEL[c])));
      catSel.value = auditFilter.cat;
      const list = h('div', { class: 'wc-audit' });
      const drawList = () => {
        const q = auditFilter.q.toLowerCase();
        const shown = chunks.filter((c) => (!auditFilter.cat || c.category === auditFilter.cat) && (!q || c.text.toLowerCase().includes(q)));
        clear(list, shown.slice(0, 600).map((c) => h('div', { class: `wc-chunk ${c.counted ? '' : 'off'}` },
          h('div', { class: 'wc-chunk-meta' },
            h('span', {}, c.section === '[outside]' ? 'Before the first section' : c.section), h('span', { class: 'role-pill' }, CAT_LABEL[c.category] || c.category), c.table && h('span', { class: 'role-pill' }, `table ${c.table}`),
            h('span', { class: 'num' }, c.kind === 'formula' ? 'formula' : `${c.words} w · ${c.numbers} n · ${c.chars} ch`), !c.counted && h('span', { class: 'muted small' }, 'not counted')),
          h('div', { class: `wc-chunk-text ${c.kind === 'formula' ? 'mono' : ''}` }, c.text))),
        shown.length > 600 && h('p', { class: 'muted small pad' }, `Showing the first 600 of ${shown.length}. Search to narrow down.`));
      };
      search.addEventListener('input', () => { auditFilter.q = search.value; drawList(); });
      catSel.addEventListener('change', () => { auditFilter.cat = catSel.value; drawList(); });
      clear(body, h('p', { class: 'muted small' }, 'Every piece of text the counter found, in reading order, with how it was classified, so each number can be checked.'),
        h('div', { class: 'row' }, search, catSel), list);
      drawList();
    }

    // ------------------------------------------------------------ settings
    function settingsView() {
      const toggle = (key, label, count) => {
        const cb = h('input', { type: 'checkbox', checked: settings.counted.includes(key) });
        cb.addEventListener('change', () => {
          const next = cb.checked ? [...settings.counted, key] : settings.counted.filter((c) => c !== key);
          save({ counted: next });
        });
        return h('label', { class: 'te-check wc-toggle' }, cb, label, count ? h('span', { class: 'muted small' }, fmt(count)) : null);
      };
      clear(body,
        !ctx.canEdit && h('p', { class: 'te-note' }, 'These settings belong to the project; changes you make here only apply to your view.'),
        h('div', { class: 'wc-settings' },
          CATEGORY_GROUPS.map(([title, cats]) => h('section', { class: 'wc-card' }, h('h3', {}, title), cats.map((c) => toggle(c, CAT_LABEL[c], report.by_category[c])))),
          h('section', { class: 'wc-card' }, h('h3', {}, 'Kinds of token'), ['word', 'number', 'formula'].map((k) => toggle(k, KIND_LABEL[k], report.by_kind[k])))),
        h('div', { class: 'row' },
          h('button', { class: 'btn small', onclick: () => save({ counted: ['text', 'list', 'quote', 'theorem', 'heading', 'title', 'abstract', 'footnote', 'table_header', 'table_cell', 'table_caption', 'table_other', 'figure_caption', 'figure_other', 'caption_other', 'word', 'number'] }) }, 'Reset to defaults'),
          h('button', { class: 'btn small', onclick: () => save({ counted: ['text', 'list', 'quote', 'theorem', 'abstract', 'word', 'number'] }) }, 'Body text only (no headings, notes, captions or tables)')),
        h('p', { class: 'muted small' }, 'Words are runs of letters and digits; “well-known”, “don’t”, “e.g.”, “R&D” and “43,100” each count once. Citations, labels, cross-references, URLs and maths are never counted as words.'));
    }

    // ------------------------------------------------------------ export
    function exportView() {
      const q = new URLSearchParams({ counted: settings.counted.join(','), unit: settings.unit });
      clear(body, h('div', { class: 'wc-settings' },
        h('section', { class: 'wc-card' }, h('h3', {}, 'Printable report'),
          h('p', { class: 'muted small' }, 'A report for supervisors or teaching assistants: total, limit, settings, the section breakdown and the exact files counted (with SHA-256 fingerprints). Use your browser’s “Save as PDF”.'),
          h('button', { class: 'btn primary', onclick: () => printReport(report, settings, project) }, icon('download', 14), 'Open printable report')),
        h('section', { class: 'wc-card' }, h('h3', {}, 'Data'),
          h('p', { class: 'muted small' }, 'Spreadsheet-friendly CSV (one row per section) or the full JSON report, the same format as the latexwc command-line tool.'),
          h('div', { class: 'row' },
            h('a', { class: 'btn', href: `/api/projects/${project.id}/wordcount?${q}&format=csv` }, 'Download CSV'),
            h('a', { class: 'btn', href: `/api/projects/${project.id}/wordcount?${q}&download=1` }, 'Download JSON')))));
    }

    load();
    return root;
  }, { size: 'xl' });
}

function printReport(r, settings, project) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const unit = UNIT[r.unit];
  const limit = settings.limit;
  const secRows = r.sections.filter((s) => s.id || s.words_own).map((s) => `<tr><td style="padding-left:${6 + Math.max(0, s.depth - 1) * 14}px">${s.id ? esc((s.number ? `${s.number} ` : '') + s.title) : '<i>Outside any section</i>'}</td><td>${fmt(s.words_total_incl_subsections)}</td><td>${fmt(s.words_own)}</td><td>${fmt(s.own_words_in_tables)}</td><td>${s.words_own ? `${fmt(s.running.start)}–${fmt(s.running.end_own.total)}` : '·'}</td></tr>`).join('');
  const cats = Object.keys(CAT_LABEL).filter((c) => r.by_category[c]).map((c) => `<tr><td>${esc(CAT_LABEL[c])}</td><td>${fmt(r.by_category[c])}</td><td>${r.counted_categories.includes(c) ? 'counted' : '<i>not counted</i>'}</td></tr>`).join('');
  const files = r.file_fingerprints.map((f) => `<tr><td>${esc(f.file)}</td><td>${fmt(f.lines)}</td><td>${fmt(f.bytes)}</td><td class="mono">${f.sha256}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Word count – ${esc(project.name)}</title><style>
body{font:11pt/1.45 Georgia,serif;color:#111;margin:32px auto;max-width:780px;padding:0 24px}h1{font-size:20pt;margin:0}h2{font-size:12pt;margin:22px 0 6px;border-bottom:1px solid #999;padding-bottom:3px}
table{border-collapse:collapse;width:100%;font-size:9.5pt}td,th{padding:3px 6px;border-bottom:1px solid #ddd;text-align:right}td:first-child,th:first-child{text-align:left}.big{font-size:28pt;font-weight:bold}.mono{font-family:Menlo,monospace;font-size:8pt;word-break:break-all;text-align:left}.muted{color:#555}.over{color:#b00}
@media print{button{display:none}}</style></head><body>
<button onclick="print()" style="float:right">Print / Save as PDF</button>
<h1>Word count report</h1><p class="muted">${esc(project.name)}${r.document_title ? ` — “${esc(r.document_title)}”` : ''}<br>Generated ${new Date().toLocaleString()} by ${esc(session.user?.name || '')} with RooTeX (${esc(r.tool)})</p>
<p><span class="big">${fmt(r.total_words)}</span> ${esc(unit)}${limit ? ` — limit ${fmt(limit)}: <b class="${r.total_words > limit ? 'over' : ''}">${r.total_words > limit ? `${fmt(r.total_words - limit)} over` : `${fmt(limit - r.total_words)} under`}</b>` : ''}</p>
<p class="muted">Counted: ${esc(r.counted_categories.map((c) => CAT_LABEL[c]).join(', '))}; ${esc(r.counted_kinds.map((k) => KIND_LABEL[k]).join(', '))}.<br>Not counted: ${esc([...r.excluded_categories.map((c) => CAT_LABEL[c]), ...r.excluded_kinds.map((k) => KIND_LABEL[k])].join(', ') || 'nothing')}.</p>
<h2>By section</h2><table><tr><th>Section</th><th>Total</th><th>Own</th><th>In tables</th><th>Running</th></tr>${secRows}</table>
<h2>By type of text</h2><table><tr><th>Type</th><th>${esc(unit)}</th><th></th></tr>${cats}</table>
<h2>Structure</h2><p>${fmt(r.counts.tables)} tables · ${fmt(r.counts.figures)} figures · ${fmt(r.counts.footnotes)} footnotes · ${fmt(r.counts.math_inline)} inline formulas · ${fmt(r.counts.math_display)} display equations · ${fmt(r.counts.citations)} citations</p>
<h2>Files counted</h2><p class="muted">The SHA-256 fingerprint identifies the exact version of each file that was counted.</p><table><tr><th>File</th><th>Lines</th><th>Bytes</th><th>SHA-256</th></tr>${files}</table>
${r.warnings.length ? `<h2>Warnings</h2><ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
</body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to open the report', 'error');
  w.document.write(html);
  w.document.close();
}
