// Autocompletion for LaTeX: commands, environments, \ref labels, \cite keys, file paths.

const COMMANDS = [
  ['section{}', 'Section'], ['subsection{}', 'Subsection'], ['subsubsection{}', 'Subsubsection'], ['paragraph{}', 'Paragraph'],
  ['chapter{}', 'Chapter'], ['part{}', 'Part'], ['textbf{}', 'Bold'], ['textit{}', 'Italic'], ['emph{}', 'Emphasis'],
  ['underline{}', 'Underline'], ['texttt{}', 'Monospace'], ['textsc{}', 'Small caps'], ['footnote{}', 'Footnote'],
  ['cite{}', 'Citation'], ['citet{}', 'Textual citation'], ['citep{}', 'Parenthetical citation'], ['ref{}', 'Reference'],
  ['eqref{}', 'Equation reference'], ['cref{}', 'Clever reference'], ['autoref{}', 'Auto reference'], ['pageref{}', 'Page reference'],
  ['label{}', 'Label'], ['caption{}', 'Caption'], ['includegraphics[width=\\linewidth]{}', 'Image'], ['input{}', 'Input file'],
  ['include{}', 'Include file'], ['usepackage{}', 'Package'], ['documentclass{}', 'Document class'],
  ['begin{}', 'Environment'], ['end{}', 'End environment'], ['item ', 'List item'], ['maketitle', 'Title block'],
  ['tableofcontents', 'Table of contents'], ['newpage', 'New page'], ['clearpage', 'Clear page'], ['noindent', 'No indent'],
  ['vspace{}', 'Vertical space'], ['hspace{}', 'Horizontal space'], ['centering', 'Center'], ['href{}{}', 'Hyperlink'],
  ['url{}', 'URL'], ['frac{}{}', 'Fraction'], ['sqrt{}', 'Square root'], ['sum_{}^{}', 'Sum'], ['int_{}^{}', 'Integral'],
  ['prod_{}^{}', 'Product'], ['lim_{}', 'Limit'], ['infty', '∞'], ['partial', '∂'], ['nabla', '∇'], ['mathbb{}', 'Blackboard bold'],
  ['mathcal{}', 'Calligraphic'], ['mathbf{}', 'Bold math'], ['mathrm{}', 'Roman math'], ['text{}', 'Text in math'],
  ['left( \\right)', 'Scaled parentheses'], ['left[ \\right]', 'Scaled brackets'], ['cdot', '·'], ['times', '×'], ['leq', '≤'], ['geq', '≥'],
  ['neq', '≠'], ['approx', '≈'], ['equiv', '≡'], ['in', '∈'], ['subseteq', '⊆'], ['forall', '∀'], ['exists', '∃'],
  ['rightarrow', '→'], ['Rightarrow', '⇒'], ['Leftrightarrow', '⇔'], ['mapsto', '↦'],
  ['alpha', 'α'], ['beta', 'β'], ['gamma', 'γ'], ['delta', 'δ'], ['epsilon', 'ϵ'], ['varepsilon', 'ε'], ['theta', 'θ'],
  ['lambda', 'λ'], ['mu', 'μ'], ['pi', 'π'], ['rho', 'ρ'], ['sigma', 'σ'], ['tau', 'τ'], ['phi', 'ϕ'], ['varphi', 'φ'],
  ['chi', 'χ'], ['psi', 'ψ'], ['omega', 'ω'], ['Gamma', 'Γ'], ['Delta', 'Δ'], ['Theta', 'Θ'], ['Lambda', 'Λ'], ['Sigma', 'Σ'],
  ['Phi', 'Φ'], ['Omega', 'Ω'], ['hat{}', 'Hat'], ['bar{}', 'Bar'], ['tilde{}', 'Tilde'], ['dot{}', 'Dot'],
  ['bibliography{}', 'Bibliography file'], ['bibliographystyle{}', 'Bibliography style'], ['printbibliography', 'Print bibliography (biblatex)'],
  ['addbibresource{}', 'Bibliography resource (biblatex)'], ['newcommand{}{}', 'New command'], ['title{}', 'Title'], ['author{}', 'Author'], ['date{}', 'Date'],
  ['textwidth', 'Text width'], ['linewidth', 'Line width'], ['today', 'Today’s date'], ['ldots', '…'], ['quad', 'Space'], ['qquad', 'Double space'],
];

const ENVIRONMENTS = [
  'document', 'abstract', 'equation', 'equation*', 'align', 'align*', 'gather', 'multline', 'cases', 'matrix', 'pmatrix', 'bmatrix',
  'itemize', 'enumerate', 'description', 'figure', 'table', 'tabular', 'center', 'minipage', 'quote', 'verbatim',
  'theorem', 'lemma', 'proposition', 'corollary', 'definition', 'proof', 'remark', 'example', 'frame', 'thebibliography', 'appendix',
];

const REF_CMDS = /\\(?:ref|eqref|cref|Cref|autoref|pageref|nameref|vref)\{([^}]*)$/;
const CITE_CMDS = /\\(?:cite|citet|citep|citealt|citealp|citeauthor|citeyear|parencite|textcite|autocite|footcite|nocite)\*?(?:\[[^\]]*\]){0,2}\{([^}]*)$/;
const BEGIN_CMDS = /\\(?:begin|end)\{([^}]*)$/;
const FILE_CMDS = /\\(?:input|include|includegraphics(?:\[[^\]]*\])?|bibliography|addbibresource|subfile)\{([^}]*)$/;

/** Build a CodeMirror completion source. getSymbols() returns {labels, citations, files}. */
export function latexCompletions(getSymbols) {
  return (context) => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const sym = getSymbols();

    let m = before.match(REF_CMDS);
    if (m) {
      return {
        from: context.pos - m[1].length,
        options: sym.labels.map((l) => ({ label: l.label, detail: l.file, type: 'variable' })),
        validFor: /^[^}]*$/,
      };
    }
    m = before.match(CITE_CMDS);
    if (m) {
      const word = m[1].split(',').pop().trimStart();
      return {
        from: context.pos - word.length,
        options: sym.citations.map((c) => ({
          label: c.key, type: 'constant',
          detail: [c.author?.split(/ and /)[0]?.split(',')[0], c.title].filter(Boolean).join(' — ').slice(0, 70),
        })),
        validFor: /^[^},]*$/,
      };
    }
    m = before.match(BEGIN_CMDS);
    if (m) {
      const isBegin = /\\begin\{[^}]*$/.test(before);
      return {
        from: context.pos - m[1].length,
        options: ENVIRONMENTS.map((env) => ({
          label: env, type: 'type',
          apply: isBegin
            ? (view, _c, from, to) => {
              const indent = view.state.doc.lineAt(from).text.match(/^\s*/)[0];
              const closing = view.state.sliceDoc(to, to + 1) === '}' ? 1 : 0;
              const insert = `${env}}\n${indent}  \n${indent}\\end{${env}}`;
              view.dispatch({ changes: { from, to: to + closing, insert }, selection: { anchor: from + env.length + 2 + indent.length + 2 } });
            }
            : undefined,
        })),
        validFor: /^[\w*]*$/,
      };
    }
    m = before.match(FILE_CMDS);
    if (m) {
      const isGraphics = /includegraphics/.test(before);
      const isBib = /bibliography|addbibresource/.test(before);
      const files = sym.files.filter((f) => isGraphics ? /\.(png|jpe?g|pdf|eps|svg)$/i.test(f) : isBib ? /\.bib$/.test(f) : /\.tex$/.test(f));
      return {
        from: context.pos - m[1].length,
        options: files.map((f) => ({ label: isGraphics ? f : f.replace(/\.(tex|bib)$/, ''), type: 'text', detail: isGraphics ? 'image' : '' })),
        validFor: /^[^}]*$/,
      };
    }
    const word = context.matchBefore(/\\[a-zA-Z]*/);
    if (word && (word.from !== word.to || context.explicit)) {
      return {
        from: word.from + 1,
        options: COMMANDS.map(([cmd, detail]) => {
          const name = cmd.match(/^[a-zA-Z]+/)[0];
          return {
            label: name, detail, type: 'keyword',
            apply: (view, _c, from, to) => {
              const brace = cmd.indexOf('{');
              const insert = cmd;
              view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + (brace >= 0 ? brace + 1 : insert.length) } });
            },
          };
        }),
        validFor: /^[a-zA-Z]*$/,
      };
    }
    return null;
  };
}
