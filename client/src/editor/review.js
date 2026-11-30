// Review in the editor: suggestions (track changes) and comment highlights.
//
// Suggestions live in the file's shared document, in a Y.Map "suggestions", next to the text:
//   { id, kind: 'ins' | 'del', start, end (Yjs relative positions), by, name, color, at }
// A suggested insertion is real text marked "inserted"; a suggested deletion keeps the text,
// marked "deleted", until someone accepts it. In suggesting mode every edit is rewritten into
// that form, and the text change and its record are written to the shared document in ONE
// transaction: undo treats them as one step, and the server (which checks reviewers' edits
// message by message) always sees an edit together with its suggestion record.
import { EditorState, StateEffect, StateField, Facet, Annotation, ChangeSet, EditorSelection, Transaction, Compartment } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, showTooltip, keymap } from '@codemirror/view';
import { ySyncFacet, ySyncAnnotation } from 'y-codemirror.next';
import * as Y from 'yjs';

const ctxFacet = Facet.define({ combine: (v) => v[0] || { me: null } });
const suggestingFacet = Facet.define({ combine: (v) => v.some(Boolean) });
export const suggestingOn = (on) => suggestingFacet.of(on);
export const suggestingCompartment = new Compartment();

const recordEffect = StateEffect.define(); // { changes: ChangeSet, ins: [[from, to]], del: [[from, to]] } (new-doc coordinates)
const setSuggestions = StateEffect.define();
const setThreads = StateEffect.define();
const setActiveThread = StateEffect.define();
export const reviewBypass = Annotation.define();

const ydocOf = (state) => state.facet(ySyncFacet)?.ytext?.doc || null;
const rel = (ytext, index, assoc) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(ytext, index, assoc));
export function absIndex(ydoc, json) {
  try { return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(json), ydoc)?.index ?? null; } catch { return null; }
}
const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Current suggestions with absolute positions, kept in step with the document. */
const suggestionsField = StateField.define({
  create: () => [],
  update(list, tr) {
    for (const e of tr.effects) if (e.is(setSuggestions)) return e.value;
    if (!tr.docChanged) return list;
    return list.map((s) => ({ ...s, from: tr.changes.mapPos(s.from, 1), to: tr.changes.mapPos(s.to, -1) })).filter((s) => s.to > s.from || s.kind === 'del');
  },
});

const threadsField = StateField.define({
  create: () => ({ list: [], active: null }),
  update(v, tr) {
    let next = v;
    for (const e of tr.effects) {
      if (e.is(setThreads)) next = { ...next, list: e.value };
      if (e.is(setActiveThread)) next = { ...next, active: e.value };
    }
    if (tr.docChanged && next === v) next = { ...v, list: v.list.map((t) => ({ ...t, from: tr.changes.mapPos(t.from, 1), to: tr.changes.mapPos(t.to, -1) })) };
    return next;
  },
});

// ------------------------------------------------------------------ suggesting mode

const ownInserts = (state) => {
  const me = state.facet(ctxFacet).me?.id;
  return state.field(suggestionsField).filter((s) => s.kind === 'ins' && s.by === me && s.to > s.from).map((s) => [s.from, s.to]).sort((a, b) => a[0] - b[0]);
};

/** Split [from, to) into pieces inside and outside the user's own suggested insertions. */
function splitByOwn(from, to, own) {
  const real = [];
  const kept = [];
  let pos = from;
  for (const [a, b] of own) {
    if (b <= pos || a >= to) continue;
    if (a > pos) kept.push([pos, a]);
    real.push([Math.max(a, pos), Math.min(b, to)]);
    pos = Math.min(b, to);
  }
  if (pos < to) kept.push([pos, to]);
  return { real, kept };
}

const suggestFilter = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.startState.facet(suggestingFacet)) return tr;
  if (tr.annotation(ySyncAnnotation) || tr.annotation(reviewBypass)) return tr; // remote edits, undo/redo, accept/reject
  const own = ownInserts(tr.startState);
  const specs = [];
  const insertions = []; // [position in old doc, length, replacesFrom]
  const keptAll = [];
  let lastFrom = 0;
  let lastTo = 0;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const text = inserted.toString();
    const { real, kept } = splitByOwn(fromA, toA, own);
    keptAll.push(...kept);
    const lastReal = real[real.length - 1];
    real.forEach(([a, b]) => {
      if (text && lastReal && a === lastReal[0] && b === toA) return; // merged with the insertion below
      specs.push({ from: a, to: b });
    });
    if (text) {
      if (lastReal && lastReal[1] === toA) { specs.push({ from: lastReal[0], to: toA, insert: text }); insertions.push([lastReal[0], text.length]); } else { specs.push({ from: toA, insert: text }); insertions.push([toA, text.length]); }
    }
    lastFrom = fromA;
    lastTo = toA;
  });
  specs.sort((x, y) => x.from - y.from);
  const changes = ChangeSet.of(specs, tr.startState.doc.length);
  const ins = insertions.map(([p, n]) => { const s = changes.mapPos(p, -1); return [s, s + n]; });
  const del = keptAll.map(([a, b]) => [changes.mapPos(a, 1), changes.mapPos(b, -1)]).filter(([a, b]) => b > a);

  let head;
  if (tr.isUserEvent('delete.backward')) head = changes.mapPos(lastFrom, -1);
  else if (ins.length) head = ins[ins.length - 1][1];
  else head = changes.mapPos(lastTo, 1);
  const conf = tr.startState.facet(ySyncFacet);
  return {
    changes,
    selection: EditorSelection.cursor(head),
    effects: [...tr.effects, recordEffect.of({ changes, ins, del })],
    annotations: conf ? [ySyncAnnotation.of(conf)] : [], // we write to the shared document ourselves (see the recorder)
    userEvent: tr.annotation(Transaction.userEvent) || 'input.suggest',
    scrollIntoView: true,
  };
});

/** Writes suggesting-mode edits and their records to the shared document, in one transaction. */
const recorder = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.ydoc = ydocOf(view.state);
    this.map = this.ydoc?.getMap('suggestions');
    this.onMap = (ev, tr) => {
      // Someone else accepted or rejected one of my suggestions: my undo history no longer
      // matches the text, and for a reviewer undoing it would be refused, so start it afresh.
      const ctx = view.state.facet(ctxFacet);
      if (!tr.local && !ctx.canDecide?.()) {
        for (const [, change] of ev.changes.keys) {
          if (change.action === 'delete' && change.oldValue?.by === ctx.me?.id) { ctx.undoManager?.clear(); break; }
        }
      }
      this.schedule();
    };
    this.map?.observe(this.onMap);
    this.schedule();
  }

  schedule() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (!this.map) return;
      const list = [];
      for (const s of this.map.values()) {
        const from = absIndex(this.ydoc, s.start);
        const to = absIndex(this.ydoc, s.end);
        if (from === null || to === null || to < from) continue;
        list.push({ ...s, from, to });
      }
      list.sort((a, b) => a.from - b.from || (a.kind === 'del' ? -1 : 1));
      this.collect();
      try { this.view.dispatch({ effects: setSuggestions.of(list) }); } catch { /* view gone */ }
    });
  }

  /** Remove records whose text is gone (e.g. a suggested deletion whose text someone deleted). */
  collect() {
    const ctx = this.view.state.facet(ctxFacet);
    const gone = [];
    for (const s of this.map.values()) {
      if (!(s.by === ctx.me?.id || ctx.canDecide?.())) continue;
      const from = absIndex(this.ydoc, s.start);
      const to = absIndex(this.ydoc, s.end);
      if (from === null || to === null || to <= from) gone.push(s.id);
    }
    if (gone.length) this.ydoc.transact(() => gone.forEach((id) => this.map.delete(id)), 'review-gc');
  }

  update(u) {
    for (const tr of u.transactions) {
      for (const e of tr.effects) if (e.is(recordEffect)) this.record(tr, e.value);
    }
  }

  record(tr, { changes, ins, del }) {
    const conf = this.view.state.facet(ySyncFacet);
    const me = this.view.state.facet(ctxFacet).me;
    if (!conf || !me) return;
    const ytext = conf.ytext;
    const map = this.map;
    this.ydoc.transact(() => {
      // 1. the text change itself (what the sync plugin would normally do)
      let adj = 0;
      changes.iterChanges((fromA, toA, _fb, _tb, inserted) => {
        const t = inserted.sliceString(0, inserted.length, '\n');
        if (fromA !== toA) ytext.delete(fromA + adj, toA - fromA);
        if (t) ytext.insert(fromA + adj, t);
        adj += t.length - (toA - fromA);
      });
      // 2. the records, merged with the user's adjacent suggestions of the same kind
      const mine = (kind) => [...map.values()].filter((s) => s.kind === kind && s.by === me.id)
        .map((s) => ({ s, from: absIndex(this.ydoc, s.start), to: absIndex(this.ydoc, s.end) }))
        .filter((x) => x.from !== null && x.to !== null);
      const put = (kind, from, to, prev) => {
        const entry = { id: prev?.id || newId(), kind, start: rel(ytext, from, 0), end: rel(ytext, to, -1), by: me.id, name: me.name, color: me.color, at: prev?.at || Date.now() };
        map.set(entry.id, entry);
      };
      for (const [from, to] of ins) {
        if (mine('ins').some((x) => x.from <= from && x.to >= to)) continue; // typed inside an own insertion: already covered
        const near = mine('ins').find((x) => x.to >= from && x.from <= to);
        put('ins', near ? Math.min(near.from, from) : from, near ? Math.max(near.to, to) : to, near?.s);
      }
      for (const [from, to] of del) {
        const near = mine('del').find((x) => x.to >= from && x.from <= to);
        put('del', near ? Math.min(near.from, from) : from, near ? Math.max(near.to, to) : to, near?.s);
      }
      // 3. drop own insertions that were entirely deleted again
      for (const x of mine('ins')) if (x.to <= x.from) map.delete(x.s.id);
    }, conf);
  }

  destroy() { this.map?.unobserve(this.onMap); }
});

// ------------------------------------------------------------------ accept / reject

/** Accept or reject suggestions (by id, or all of them). Editors and owners only. */
export function resolveSuggestions(view, ids, accept) {
  const ydoc = ydocOf(view.state);
  const conf = view.state.facet(ySyncFacet);
  if (!ydoc || !conf) return 0;
  const map = ydoc.getMap('suggestions');
  const todo = (ids || [...map.keys()]).map((id) => map.get(id)).filter(Boolean)
    .map((s) => ({ s, from: absIndex(ydoc, s.start), to: absIndex(ydoc, s.end) }))
    .filter((x) => x.from !== null && x.to !== null)
    .sort((a, b) => b.from - a.from); // from the end, so earlier positions stay valid
  ydoc.transact(() => {
    for (const { s, from, to } of todo) {
      const removeText = (s.kind === 'ins' && !accept) || (s.kind === 'del' && accept);
      if (removeText && to > from) conf.ytext.delete(from, to - from);
      map.delete(s.id);
    }
  }, 'review');
  return todo.length;
}

export const suggestionsOf = (state) => state.field(suggestionsField, false) || [];

// ------------------------------------------------------------------ comments

/** Anchor for the current selection: { anchor, quote, from, to } or null. */
export function selectionAnchor(view) {
  const r = view.state.selection.main;
  const conf = view.state.facet(ySyncFacet);
  if (r.empty || !conf) return null;
  return {
    anchor: { start: rel(conf.ytext, r.from, 0), end: rel(conf.ytext, r.to, -1) },
    quote: view.state.sliceDoc(r.from, r.to).slice(0, 300), from: r.from, to: r.to,
  };
}

/** Show these comment threads (for this file) in the editor. */
export function showThreads(view, threads) {
  const ydoc = ydocOf(view.state);
  if (!ydoc) return;
  const list = threads.filter((t) => !t.resolved).map((t) => ({ id: t.id, from: absIndex(ydoc, t.anchor.start), to: absIndex(ydoc, t.anchor.end) }))
    .filter((t) => t.from !== null && t.to !== null && t.to > t.from);
  view.dispatch({ effects: setThreads.of(list) });
}
export function activateThread(view, id) { view.dispatch({ effects: setActiveThread.of(id) }); }
export function anchorRange(view, anchor) {
  const ydoc = ydocOf(view.state);
  const from = ydoc && absIndex(ydoc, anchor.start);
  const to = ydoc && absIndex(ydoc, anchor.end);
  return from === null || to === null || from === undefined ? null : { from, to: Math.max(from, to) };
}
export function threadRange(view, id) { return view.state.field(threadsField, false)?.list.find((t) => t.id === id) || null; }

// ------------------------------------------------------------------ drawing

const decorations = EditorView.decorations.compute([suggestionsField, threadsField], (state) => {
  const ranges = [];
  for (const s of state.field(suggestionsField)) {
    if (s.to <= s.from) continue;
    ranges.push(Decoration.mark({
      class: s.kind === 'ins' ? 'cm-sugg-ins' : 'cm-sugg-del',
      attributes: { title: `${s.kind === 'ins' ? 'Suggested insertion' : 'Suggested deletion'} by ${s.name || 'someone'}`, style: `--sugg: ${s.color || '#0e6b57'}`, 'data-suggestion': s.id },
    }).range(s.from, s.to));
  }
  const { list, active } = state.field(threadsField);
  for (const t of list) {
    ranges.push(Decoration.mark({ class: `cm-comment ${t.id === active ? 'active' : ''}`, attributes: { 'data-thread': t.id } }).range(t.from, t.to));
  }
  return Decoration.set(ranges, true);
});

// A small "Comment" button next to a selection.
const selectionTip = StateField.define({
  create: () => null,
  update(_v, tr) {
    const ctx = tr.state.facet(ctxFacet);
    const r = tr.state.selection.main;
    if (r.empty || !ctx.onComment || !ctx.canComment?.()) return null;
    return {
      pos: r.head, above: r.head === r.from, strictSide: true, arrow: false,
      create: (view) => {
        const dom = document.createElement('div');
        dom.className = 'cm-comment-tip';
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = 'Comment';
        b.title = 'Comment on the selected text (Ctrl+Alt+M)';
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => ctx.onComment(view);
        dom.append(b);
        return { dom };
      },
    };
  },
  provide: (f) => showTooltip.from(f),
});

const clicks = EditorView.domEventHandlers({
  click(e, view) {
    const ctx = view.state.facet(ctxFacet);
    const thread = e.target.closest?.('[data-thread]')?.dataset.thread;
    const sugg = e.target.closest?.('[data-suggestion]')?.dataset.suggestion;
    if (thread) ctx.onOpenThread?.(thread);
    else if (sugg) ctx.onOpenSuggestion?.(sugg);
    return false;
  },
});

/**
 * ctx: { me: {id, name, color}, canComment(), onComment(view), onOpenThread(id), onOpenSuggestion(id) }
 * `suggesting` (a Compartment holding suggestingOn(...)) is managed by the editor.
 */
export function reviewExtension(ctx) {
  const keys = keymap.of([{ key: 'Mod-Alt-m', preventDefault: true, run: (view) => { if (ctx.canComment?.() && !view.state.selection.main.empty) ctx.onComment?.(view); return true; } }]);
  return [ctxFacet.of(ctx), suggestionsField, threadsField, suggestFilter, recorder, decorations, selectionTip, clicks, keys];
}
