// Autocompletion for LaTeX: commands (with Tab stops for their arguments), whole environment
// blocks (\itemize → a complete itemize with a first \item), \ref labels, \cite keys, file paths,
// suggested \label names, \end{…} for the open environment, and the project's own commands.
import { snippet } from '@codemirror/autocomplete';
import { enclosingEnv, environments, LIST_ENVS } from './latex-editing.js';

/** Templates: two spaces of indentation = one indent unit; #{name} = a Tab stop; #{} = where Tab ends. */
const tpl = (s) => s.replace(/^\n/, '').replace(/^( {2})+/gm, (m) => '\t'.repeat(m.length / 2));

// ------------------------------------------------------------------ commands
// [name, detail, template (after the backslash; omitted = just the name)]
const COMMANDS = [
  // structure
  ['section', 'Section', 'section{#{title}}#{}'], ['section*', 'Section, unnumbered', 'section*{#{title}}#{}'],
  ['subsection', 'Subsection', 'subsection{#{title}}#{}'], ['subsection*', 'Subsection, unnumbered', 'subsection*{#{title}}#{}'],
  ['subsubsection', 'Subsubsection', 'subsubsection{#{title}}#{}'], ['paragraph', 'Paragraph heading', 'paragraph{#{title}}#{}'],
  ['chapter', 'Chapter', 'chapter{#{title}}#{}'], ['chapter*', 'Chapter, unnumbered', 'chapter*{#{title}}#{}'], ['part', 'Part', 'part{#{title}}#{}'],
  ['appendix', 'Start the appendices'], ['maketitle', 'Title block'], ['tableofcontents', 'Table of contents'],
  ['listoffigures', 'List of figures'], ['listoftables', 'List of tables'],
  ['title', 'Title', 'title{#{title}}#{}'], ['author', 'Author', 'author{#{name}}#{}'], ['date', 'Date', 'date{#{\\today}}#{}'],
  ['thanks', 'Footnote on the title', 'thanks{#{}}#{}'], ['and', 'Separate authors'],
  // text
  ['textbf', 'Bold', 'textbf{#{}}#{}'], ['textit', 'Italic', 'textit{#{}}#{}'], ['emph', 'Emphasis', 'emph{#{}}#{}'],
  ['underline', 'Underline', 'underline{#{}}#{}'], ['texttt', 'Monospace', 'texttt{#{}}#{}'], ['textsc', 'Small caps', 'textsc{#{}}#{}'],
  ['textsuperscript', 'Superscript', 'textsuperscript{#{}}#{}'], ['textsubscript', 'Subscript', 'textsubscript{#{}}#{}'],
  ['textcolor', 'Coloured text', 'textcolor{#{red}}{#{text}}#{}'], ['colorbox', 'Coloured box', 'colorbox{#{yellow}}{#{text}}#{}'],
  ['footnote', 'Footnote', 'footnote{#{}}#{}'], ['marginpar', 'Margin note', 'marginpar{#{}}#{}'],
  ['href', 'Hyperlink', 'href{#{url}}{#{text}}#{}'], ['url', 'URL', 'url{#{}}#{}'],
  ['tiny', 'Size: tiny'], ['scriptsize', 'Size: script'], ['footnotesize', 'Size: footnote'], ['small', 'Size: small'],
  ['normalsize', 'Size: normal'], ['large', 'Size: large'], ['Large', 'Size: Large'], ['LARGE', 'Size: LARGE'], ['huge', 'Size: huge'], ['Huge', 'Size: Huge'],
  ['item', 'List item', 'item '], ['newline', 'Line break'], ['linebreak', 'Line break (justified)'],
  ['newpage', 'New page'], ['clearpage', 'Clear page'], ['pagebreak', 'Page break'], ['noindent', 'No indent'],
  ['vspace', 'Vertical space', 'vspace{#{1em}}#{}'], ['hspace', 'Horizontal space', 'hspace{#{1em}}#{}'],
  ['smallskip', 'Small vertical space'], ['medskip', 'Medium vertical space'], ['bigskip', 'Big vertical space'],
  ['hfill', 'Fill horizontally'], ['vfill', 'Fill vertically'], ['centering', 'Center'], ['today', 'Today’s date'],
  ['ldots', '…'], ['quad', 'Space'], ['qquad', 'Double space'], ['mbox', 'Unbreakable box', 'mbox{#{}}#{}'], ['fbox', 'Framed box', 'fbox{#{}}#{}'],
  // references
  ['cite', 'Citation', 'cite{#{}}#{}'], ['citet', 'Citation: Author (Year)', 'citet{#{}}#{}'], ['citep', 'Citation: (Author, Year)', 'citep{#{}}#{}'],
  ['citeauthor', 'Citation: author only', 'citeauthor{#{}}#{}'], ['citeyear', 'Citation: year only', 'citeyear{#{}}#{}'],
  ['parencite', 'Citation (biblatex)', 'parencite{#{}}#{}'], ['textcite', 'Textual citation (biblatex)', 'textcite{#{}}#{}'],
  ['ref', 'Reference', 'ref{#{}}#{}'], ['eqref', 'Equation reference', 'eqref{#{}}#{}'], ['cref', 'Clever reference', 'cref{#{}}#{}'],
  ['Cref', 'Clever reference, capitalised', 'Cref{#{}}#{}'], ['autoref', 'Auto reference', 'autoref{#{}}#{}'],
  ['pageref', 'Page reference', 'pageref{#{}}#{}'], ['nameref', 'Reference by name', 'nameref{#{}}#{}'], ['label', 'Label', 'label{#{}}#{}'],
  // floats and graphics
  ['caption', 'Caption', 'caption{#{}}#{}'], ['includegraphics', 'Image', 'includegraphics[width=#{0.8}\\linewidth]{#{file}}#{}'],
  ['subcaption', 'Sub-caption', 'subcaption{#{}}#{}'],
  ['hline', 'Table rule'], ['toprule', 'Table rule: top (booktabs)'], ['midrule', 'Table rule: middle (booktabs)'], ['bottomrule', 'Table rule: bottom (booktabs)'],
  ['cmidrule', 'Partial rule (booktabs)', 'cmidrule(lr){#{2-3}}#{}'], ['multicolumn', 'Cell over several columns', 'multicolumn{#{2}}{#{c}}{#{text}}#{}'],
  ['multirow', 'Cell over several rows', 'multirow{#{2}}{*}{#{text}}#{}'], ['textwidth', 'Text width'], ['linewidth', 'Line width'],
  // files and preamble
  ['input', 'Input file', 'input{#{}}#{}'], ['include', 'Include file', 'include{#{}}#{}'],
  ['usepackage', 'Package', 'usepackage{#{}}#{}'], ['documentclass', 'Document class', 'documentclass{#{article}}#{}'],
  ['newcommand', 'New command', 'newcommand{\\#{name}}[#{1}]{#{definition}}#{}'], ['renewcommand', 'Redefine a command', 'renewcommand{\\#{name}}{#{definition}}#{}'],
  ['DeclareMathOperator', 'New math operator', 'DeclareMathOperator{\\#{name}}{#{text}}#{}'], ['setlength', 'Set a length', 'setlength{\\#{parindent}}{#{0pt}}#{}'],
  ['bibliography', 'Bibliography file', 'bibliography{#{}}#{}'], ['bibliographystyle', 'Bibliography style', 'bibliographystyle{#{plain}}#{}'],
  ['printbibliography', 'Print bibliography (biblatex)'], ['addbibresource', 'Bibliography resource (biblatex)', 'addbibresource{#{}}#{}'],
  ['begin', 'Environment', 'begin{#{}}#{}'], ['end', 'End environment', 'end{#{}}#{}'],
  // maths
  ['frac', 'Fraction', 'frac{#{numerator}}{#{denominator}}#{}'], ['dfrac', 'Fraction (display size)', 'dfrac{#{numerator}}{#{denominator}}#{}'],
  ['tfrac', 'Fraction (text size)', 'tfrac{#{numerator}}{#{denominator}}#{}'], ['binom', 'Binomial', 'binom{#{n}}{#{k}}#{}'],
  ['sqrt', 'Square root', 'sqrt{#{}}#{}'], ['sum', 'Sum', 'sum_{#{i=1}}^{#{n}} #{}'], ['prod', 'Product', 'prod_{#{i=1}}^{#{n}} #{}'],
  ['int', 'Integral', 'int_{#{a}}^{#{b}} #{}'], ['iint', 'Double integral'], ['oint', 'Contour integral'],
  ['lim', 'Limit', 'lim_{#{x \\to \\infty}} #{}'], ['max', 'Maximum'], ['min', 'Minimum'], ['sup', 'Supremum'], ['inf', 'Infimum'],
  ['arg', 'Argument'], ['log', 'Logarithm'], ['ln', 'Natural log'], ['exp', 'Exponential'], ['sin', 'Sine'], ['cos', 'Cosine'], ['tan', 'Tangent'],
  ['det', 'Determinant'], ['Pr', 'Probability'], ['operatorname', 'Operator name', 'operatorname{#{}}#{}'],
  ['left(', 'Scaled parentheses', 'left( #{} \\right)#{}'], ['left[', 'Scaled brackets', 'left[ #{} \\right]#{}'],
  ['left|', 'Scaled bars', 'left| #{} \\right|#{}'], ['langle', '⟨'], ['rangle', '⟩'], ['lfloor', '⌊'], ['rfloor', '⌋'], ['lceil', '⌈'], ['rceil', '⌉'],
  ['mathbb', 'Blackboard bold', 'mathbb{#{R}}#{}'], ['mathcal', 'Calligraphic', 'mathcal{#{}}#{}'], ['mathbf', 'Bold maths', 'mathbf{#{}}#{}'],
  ['boldsymbol', 'Bold symbol', 'boldsymbol{#{}}#{}'], ['mathrm', 'Upright maths', 'mathrm{#{}}#{}'], ['mathit', 'Italic maths', 'mathit{#{}}#{}'],
  ['mathfrak', 'Fraktur', 'mathfrak{#{}}#{}'], ['text', 'Text in maths', 'text{#{}}#{}'], ['displaystyle', 'Display style'],
  ['hat', 'Hat', 'hat{#{}}#{}'], ['widehat', 'Wide hat', 'widehat{#{}}#{}'], ['bar', 'Bar', 'bar{#{}}#{}'], ['overline', 'Overline', 'overline{#{}}#{}'],
  ['tilde', 'Tilde', 'tilde{#{}}#{}'], ['widetilde', 'Wide tilde', 'widetilde{#{}}#{}'], ['dot', 'Dot', 'dot{#{}}#{}'], ['ddot', 'Double dot', 'ddot{#{}}#{}'],
  ['vec', 'Vector arrow', 'vec{#{}}#{}'], ['underbrace', 'Underbrace', 'underbrace{#{}}_{#{note}}#{}'], ['overbrace', 'Overbrace', 'overbrace{#{}}^{#{note}}#{}'],
  ['infty', '∞'], ['partial', '∂'], ['nabla', '∇'], ['ell', 'ℓ'], ['hbar', 'ℏ'], ['emptyset', '∅'], ['varnothing', '∅'],
  ['cdot', '·'], ['cdots', '⋯'], ['vdots', '⋮'], ['ddots', '⋱'], ['times', '×'], ['div', '÷'], ['pm', '±'], ['mp', '∓'],
  ['leq', '≤'], ['geq', '≥'], ['neq', '≠'], ['approx', '≈'], ['sim', '∼'], ['simeq', '≃'], ['equiv', '≡'], ['propto', '∝'], ['ll', '≪'], ['gg', '≫'],
  ['in', '∈'], ['notin', '∉'], ['subset', '⊂'], ['subseteq', '⊆'], ['supset', '⊃'], ['supseteq', '⊇'], ['cup', '∪'], ['cap', '∩'], ['setminus', '∖'],
  ['forall', '∀'], ['exists', '∃'], ['neg', '¬'], ['wedge', '∧'], ['vee', '∨'], ['perp', '⊥'], ['parallel', '∥'], ['mid', '∣'],
  ['to', '→'], ['rightarrow', '→'], ['leftarrow', '←'], ['Rightarrow', '⇒'], ['Leftarrow', '⇐'], ['Leftrightarrow', '⇔'], ['implies', '⟹'], ['iff', '⟺'], ['mapsto', '↦'],
  ['alpha', 'α'], ['beta', 'β'], ['gamma', 'γ'], ['delta', 'δ'], ['epsilon', 'ϵ'], ['varepsilon', 'ε'], ['zeta', 'ζ'], ['eta', 'η'], ['theta', 'θ'], ['vartheta', 'ϑ'],
  ['iota', 'ι'], ['kappa', 'κ'], ['lambda', 'λ'], ['mu', 'μ'], ['nu', 'ν'], ['xi', 'ξ'], ['pi', 'π'], ['rho', 'ρ'], ['sigma', 'σ'], ['tau', 'τ'],
  ['upsilon', 'υ'], ['phi', 'ϕ'], ['varphi', 'φ'], ['chi', 'χ'], ['psi', 'ψ'], ['omega', 'ω'],
  ['Gamma', 'Γ'], ['Delta', 'Δ'], ['Theta', 'Θ'], ['Lambda', 'Λ'], ['Xi', 'Ξ'], ['Pi', 'Π'], ['Sigma', 'Σ'], ['Upsilon', 'Υ'], ['Phi', 'Φ'], ['Psi', 'Ψ'], ['Omega', 'Ω'],
  // units (siunitx)
  ['SI', 'Number with unit (siunitx)', 'SI{#{1.5}}{#{\\metre}}#{}'], ['qty', 'Quantity (siunitx)', 'qty{#{1.5}}{#{\\metre}}#{}'], ['num', 'Number (siunitx)', 'num{#{}}#{}'],
  // slides
  ['frametitle', 'Slide title', 'frametitle{#{}}#{}'], ['pause', 'Next part on the next click'], ['titlepage', 'Title slide'],
  ['only', 'Show only on some clicks', 'only<#{2}>{#{}}#{}'], ['uncover', 'Appear from a click', 'uncover<#{2-}>{#{}}#{}'],
  ['alert', 'Highlight', 'alert{#{}}#{}'], ['note', 'Speaker note', 'note{#{}}#{}'], ['subtitle', 'Subtitle', 'subtitle{#{}}#{}'], ['institute', 'Institute', 'institute{#{}}#{}'],
];

// ------------------------------------------------------------------ environments as whole blocks

const B = (name, body = '  #{}', args = '') => tpl(`\\begin{${name}}${args}\n${body}\n\\end{${name}}#{}`);
const BLOCKS = {
  itemize: ['Bulleted list', B('itemize', '  \\item #{}')],
  enumerate: ['Numbered list', B('enumerate', '  \\item #{}')],
  description: ['Description list', B('description', '  \\item[#{term}] #{description}')],
  figure: ['Figure with image, caption and label', tpl(`\\begin{figure}[#{htbp}]
  \\centering
  \\includegraphics[width=#{0.8}\\linewidth]{#{file}}
  \\caption{#{caption}}
  \\label{fig:#{}}
\\end{figure}#{}`)],
  table: ['Table with caption and label', tpl(`\\begin{table}[#{htbp}]
  \\centering
  \\caption{#{caption}}
  \\label{tab:#{}}
  \\begin{tabular}{#{lcc}}
    \\hline
    #{Header 1} & #{Header 2} & #{Header 3} \\\\
    \\hline
    #{} &  &  \\\\
    \\hline
  \\end{tabular}
\\end{table}#{}`)],
  tabular: ['Table grid', B('tabular', '  #{a} & #{b} & #{c} \\\\\n  \\hline', '{#{lcc}}')],
  equation: ['Numbered equation', B('equation', '  #{}\n  \\label{eq:#{}}')],
  'equation*': ['Unnumbered equation', B('equation*')],
  align: ['Aligned equations', B('align', '  #{left} &= #{right} \\\\\n  &= #{}')],
  'align*': ['Aligned equations, unnumbered', B('align*', '  #{left} &= #{right} \\\\\n  &= #{}')],
  gather: ['Centred equations', B('gather', '  #{} \\\\\n  #{}')],
  multline: ['Long equation over lines', B('multline', '  #{} \\\\\n  #{}')],
  cases: ['Cases', B('cases', '  #{value} & \\text{if } #{condition} \\\\\n  #{value} & \\text{otherwise}')],
  matrix: ['Matrix', B('matrix', '  #{a} & #{b} \\\\\n  #{c} & #{d}')],
  pmatrix: ['Matrix ( )', B('pmatrix', '  #{a} & #{b} \\\\\n  #{c} & #{d}')],
  bmatrix: ['Matrix [ ]', B('bmatrix', '  #{a} & #{b} \\\\\n  #{c} & #{d}')],
  center: ['Centred block', B('center')],
  minipage: ['Box of a given width', B('minipage', '  #{}', '{#{0.48}\\textwidth}')],
  quote: ['Quotation', B('quote')], quotation: ['Long quotation', B('quotation')],
  abstract: ['Abstract', B('abstract')],
  theorem: ['Theorem', B('theorem')], lemma: ['Lemma', B('lemma')], proposition: ['Proposition', B('proposition')],
  corollary: ['Corollary', B('corollary')], definition: ['Definition', B('definition')], remark: ['Remark', B('remark')],
  example: ['Example', B('example')], proof: ['Proof', B('proof')], assumption: ['Assumption', B('assumption')],
  verbatim: ['Text exactly as typed', B('verbatim')], lstlisting: ['Code listing', B('lstlisting')],
  subfigure: ['Panel of a figure', tpl(`\\begin{subfigure}{#{0.48}\\linewidth}
  \\centering
  \\includegraphics[width=\\linewidth]{#{file}}
  \\caption{#{caption}}
\\end{subfigure}#{}`)],
  wrapfigure: ['Figure with text flowing around', tpl(`\\begin{wrapfigure}{#{r}}{#{0.4}\\linewidth}
  \\centering
  \\includegraphics[width=\\linewidth]{#{file}}
  \\caption{#{caption}}
\\end{wrapfigure}#{}`)],
  tikzpicture: ['TikZ drawing', B('tikzpicture', '  \\draw #{(0,0) -- (1,1)};')],
  frame: ['Slide', B('frame', '  #{}', '{#{Title}}')],
  columns: ['Two columns', tpl(`\\begin{columns}[T]
  \\begin{column}{0.48\\textwidth}
    #{}
  \\end{column}
  \\begin{column}{0.48\\textwidth}
    #{}
  \\end{column}
\\end{columns}#{}`)],
  block: ['Highlighted block (slides)', B('block', '  #{}', '{#{Title}}')],
  thebibliography: ['Hand-written bibliography', B('thebibliography', '  \\bibitem{#{key}} #{Author, Title, Year.}', '{#{9}}')],
  document: ['Document body', B('document')],
};

/** Escape a name for use inside a snippet template. */
const literal = (s) => s.replace(/[#$]\{/g, (m) => `${m[0]}\\{`);

function blockTemplate(name) {
  return BLOCKS[name]?.[1] || B(literal(name));
}

/** Readable preview of a template (for the completion's info panel). */
function preview(template) {
  return template.replace(/[#$]\{(?:\d+:)?([^{}]*)\}/g, '$1').replace(/\t/g, '  ');
}

function infoBox(template) {
  return () => {
    const pre = document.createElement('pre');
    pre.className = 'cm-snippet-preview';
    pre.textContent = preview(template);
    return pre;
  };
}

/** Apply a snippet over [from, to), first moving to a fresh line if the line already has text before it. */
function applyBlock(template) {
  return (view, completion, from, to) => {
    const line = view.state.doc.lineAt(from);
    const before = line.text.slice(0, from - line.from);
    const t = before.trim() ? `\n${template}` : template;
    snippet(t)(view, completion, from, to);
  };
}

// ------------------------------------------------------------------ label suggestions

const slug = (s) => s.replace(/\\[a-zA-Z]+\*?/g, ' ').replace(/[{}$\\^_~%&#]/g, ' ').toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s-]/g, ' ').trim().split(/\s+/)
  .filter((w) => w && !['the', 'a', 'an', 'of', 'and', 'in', 'on', 'for', 'to', 'with'].includes(w)).slice(0, 4).join('-');

const LABEL_PREFIX = {
  figure: 'fig', 'figure*': 'fig', subfigure: 'fig', wrapfigure: 'fig', table: 'tab', 'table*': 'tab', equation: 'eq', align: 'eq', gather: 'eq', multline: 'eq',
  theorem: 'thm', lemma: 'lem', proposition: 'prop', corollary: 'cor', definition: 'def', assumption: 'ass', remark: 'rem', example: 'ex', frame: 'sl',
};

function labelSuggestions(state, pos) {
  const env = enclosingEnv(state, pos, (p) => LABEL_PREFIX[p.name]);
  const out = [];
  if (env) {
    const prefix = LABEL_PREFIX[env.name];
    const body = state.sliceDoc(env.begin.to, env.end ? env.end.from : pos);
    const caption = /\\caption(?:\[[^\]]*\])?\{([^}]*)/.exec(body)?.[1] || /\\begin\{frame\}\{([^}]*)/.exec(state.sliceDoc(env.begin.from, env.begin.to + 80))?.[1];
    if (caption && slug(caption)) out.push(`${prefix}:${slug(caption)}`);
    out.push(`${prefix}:`);
    return out;
  }
  const text = state.sliceDoc(Math.max(0, pos - 3000), pos);
  const heads = [...text.matchAll(/\\(chapter|section|subsection|subsubsection)\*?\{([^}]*)\}/g)];
  const last = heads[heads.length - 1];
  if (last) {
    const prefix = last[1] === 'chapter' ? 'ch' : 'sec';
    if (slug(last[2])) out.push(`${prefix}:${slug(last[2])}`);
    out.push(`${prefix}:`);
  }
  return out;
}

// ------------------------------------------------------------------ the completion source

const REF_CMDS = /\\(?:ref|eqref|cref|Cref|autoref|pageref|nameref|vref|labelcref)\{([^}]*)$/;
const CITE_CMDS = /\\(?:cite|citet|citep|citealt|citealp|citeauthor|citeyear|parencite|textcite|autocite|footcite|nocite|Citet|Citep)\*?(?:\[[^\]]*\]){0,2}\{([^}]*)$/;
const BEGIN_CMD = /\\begin\{([^}]*)$/;
const END_CMD = /\\end\{([^}]*)$/;
const LABEL_CMD = /\\label\{([^}]*)$/;
const FILE_CMDS = /\\(?:input|include|includegraphics(?:\[[^\]]*\])?|bibliography|addbibresource|subfile|includeonly)\{([^}]*)$/;

const ENV_NAMES = [...new Set([...Object.keys(BLOCKS), 'figure*', 'table*', 'gather*', 'multline*', 'flushleft', 'flushright', 'appendix', 'titlepage', 'small', 'footnotesize', 'alertblock', 'exampleblock', 'onlyenv', 'overprint', 'Bmatrix', 'vmatrix', 'array', 'split', 'aligned', 'subequations', 'longtable', 'landscape', 'adjustwidth', 'spacing', 'singlespace', 'doublespace', 'comment'])];

/** Build a CodeMirror completion source. getSymbols() returns {labels, citations, files, commands, environments}. */
export function latexCompletions(getSymbols) {
  return (context) => {
    const { state, pos } = context;
    const line = state.doc.lineAt(pos);
    const before = line.text.slice(0, pos - line.from);
    const sym = getSymbols();
    let m;

    if ((m = before.match(REF_CMDS))) {
      const word = m[1].split(',').pop().trimStart();
      return {
        from: pos - word.length,
        options: (sym.labels || []).map((l) => ({ label: l.label, detail: l.file, type: 'variable', boost: /^(fig|tab|eq|sec):/.test(l.label) ? 1 : 0 })),
        validFor: /^[^},]*$/,
      };
    }
    if ((m = before.match(CITE_CMDS))) {
      const word = m[1].split(',').pop().trimStart();
      return {
        from: pos - word.length,
        options: (sym.citations || []).map((c) => ({
          label: c.key, type: 'constant',
          detail: [c.author?.split(/ and /)[0]?.split(',')[0], c.title].filter(Boolean).join(' — ').slice(0, 70),
        })),
        validFor: /^[^},]*$/,
      };
    }
    if ((m = before.match(LABEL_CMD))) {
      const sugg = labelSuggestions(state, pos);
      if (!sugg.length) return null;
      return { from: pos - m[1].length, options: sugg.map((s, i) => ({ label: s, type: 'text', detail: i === 0 && s.includes(':') && !s.endsWith(':') ? 'suggested' : '', boost: 10 - i })), validFor: /^[^}]*$/ };
    }
    if ((m = before.match(BEGIN_CMD))) {
      const start = pos - m[1].length - '\\begin{'.length;
      const closing = state.sliceDoc(pos, pos + 1) === '}' ? 1 : 0;
      const names = [...new Set([...ENV_NAMES, ...(sym.environments || []).map((e) => e.name)])];
      return {
        from: pos - m[1].length,
        options: names.map((name) => {
          const template = blockTemplate(name);
          return {
            label: name, type: 'type', detail: BLOCKS[name]?.[0] || ((sym.environments || []).some((e) => e.name === name) ? 'your environment' : ''),
            info: infoBox(template),
            apply: (view, c, _from, to) => snippet(template)(view, c, start, to + closing),
          };
        }),
        validFor: /^[\w*@:-]*$/,
      };
    }
    if ((m = before.match(END_CMD))) {
      const open = [];
      for (const p of environments(state.doc).pairs) if (p.begin.to <= pos && (!p.end || p.end.from >= pos - m[0].length)) open.push(p);
      open.sort((a, b) => b.begin.from - a.begin.from);
      const first = open.find((p) => !p.end) || open[0];
      const names = [...new Set([...(first ? [first.name] : []), ...ENV_NAMES])];
      const closing = state.sliceDoc(pos, pos + 1) === '}' ? 1 : 0;
      return {
        from: pos - m[1].length,
        options: names.map((name, i) => ({
          label: name, type: 'type', boost: i === 0 && first ? 99 : 0, detail: i === 0 && first ? 'closes the open environment' : '',
          apply: (view, _c, from, to) => view.dispatch({ changes: { from, to: to + closing, insert: `${name}}` }, selection: { anchor: from + name.length + 1 }, userEvent: 'input.complete' }),
        })),
        validFor: /^[\w*@:-]*$/,
      };
    }
    if ((m = before.match(FILE_CMDS))) {
      const isGraphics = /includegraphics/.test(before);
      const isBib = /bibliography|addbibresource/.test(before);
      const files = (sym.files || []).filter((f) => (isGraphics ? /\.(png|jpe?g|pdf|eps|svg)$/i.test(f) : isBib ? /\.bib$/.test(f) : /\.tex$/.test(f)));
      return {
        from: pos - m[1].length,
        options: files.map((f) => ({ label: isGraphics ? f : f.replace(/\.(tex|bib)$/, ''), type: 'text', detail: isGraphics ? 'image' : '' })),
        validFor: /^[^}]*$/,
      };
    }

    const word = context.matchBefore(/\\[a-zA-Z@]*\*?/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    // an escaped backslash (\\) is a line break, not the start of a command
    if (word.from > 0 && state.sliceDoc(word.from - 1, word.from) === '\\') return null;
    const inList = !!enclosingEnv(state, pos, (p) => LIST_ENVS.has(p.name));
    const options = [];
    for (const [name, detail, template] of COMMANDS) {
      options.push({
        label: name, detail, type: 'keyword',
        boost: name === 'item' && inList ? 50 : 0,
        apply: template && template.includes('#{') ? snippet(template) : template || name,
      });
    }
    for (const c of sym.commands || []) {
      if (COMMANDS.some(([n]) => n === c.name)) continue;
      const args = Math.max(0, Math.min(9, c.args || 0));
      const template = `${c.name}${c.optional ? '[#{}]' : ''}${'{#{}}'.repeat(args)}${args || c.optional ? '#{}' : ''}`;
      options.push({ label: c.name, detail: 'your command', type: 'function', boost: 2, apply: args || c.optional ? snippet(template) : c.name });
    }
    // whole blocks: \itemize → \begin{itemize} \item … \end{itemize}
    const blockNames = [...new Set([...Object.keys(BLOCKS), ...(sym.environments || []).map((e) => e.name)])];
    for (const name of blockNames) {
      const template = blockTemplate(name);
      options.push({
        label: name, displayLabel: `${name} …`, detail: BLOCKS[name]?.[0] ? `${BLOCKS[name][0]} (block)` : 'block', type: 'class', boost: -1,
        info: infoBox(template),
        apply: (view, c, from, to) => applyBlock(template)(view, c, from - 1, to),
      });
    }
    return { from: word.from + 1, options, validFor: /^[a-zA-Z@]*\*?$/ };
  };
}

