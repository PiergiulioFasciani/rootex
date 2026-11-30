// Document fonts for the font menu. Each font lists one or more ways to load it, best first;
// the first whose files are installed is used. `family` is the NFSS family (T1 encoding) used to
// set a selection in that font with \fontfamily{…}\selectfont. Every entry was checked to
// compile with pdfLaTeX (see test/fonts.test.js). `css` previews the name in the browser.
import { spawnSync } from 'node:child_process';
import { missingTeXFiles, hasTeXFile } from './texfiles.js';

const EXTRA = 'texlive-fonts-extra';

export const FONTS = [
  // Serif
  { id: 'lmodern', preview: 'lmroman10-regular.otf', name: 'Latin Modern', kind: 'serif', css: "'Latin Modern Roman','CMU Serif','Computer Modern Serif',Georgia,serif",
    variants: [{ preamble: ['\\usepackage{lmodern}'], family: 'lmr', requires: ['lmodern.sty'] }] },
  { id: 'times', preview: 'texgyretermes-regular.otf', name: 'Times', kind: 'serif', css: "'Times New Roman',Times,'TeX Gyre Termes',serif",
    variants: [
      { preamble: ['\\usepackage{newtxtext}', '\\usepackage{newtxmath}'], family: 'minntx', requires: ['newtxtext.sty', 'newtxmath.sty'] },
      { preamble: ['\\usepackage{mathptmx}'], family: 'ptm', requires: ['mathptmx.sty', 'ptmr8t.tfm'] }] },
  { id: 'palatino', preview: 'texgyrepagella-regular.otf', name: 'Palatino', kind: 'serif', css: "'Palatino Linotype',Palatino,'Book Antiqua','TeX Gyre Pagella',serif",
    variants: [
      { preamble: ['\\usepackage{newpxtext}', '\\usepackage{newpxmath}'], family: 'zpltlf', requires: ['newpxtext.sty', 'newpxmath.sty'] },
      { preamble: ['\\usepackage{mathpazo}'], family: 'ppl', requires: ['mathpazo.sty', 'pplr8t.tfm'] }] },
  { id: 'charter', preview: 'XCharter-Roman.otf', name: 'Charter', kind: 'serif', css: "Charter,'Bitstream Charter','XCharter',Georgia,serif",
    variants: [
      { preamble: ['\\usepackage{XCharter}'], family: 'XCharter-TLF', requires: ['XCharter.sty'] },
      { preamble: ['\\usepackage{charter}'], family: 'bch', requires: ['charter.sty', 'bchr8t.tfm'] }] },
  { id: 'utopia', name: 'Utopia', kind: 'serif', css: "Utopia,'Adobe Utopia',Georgia,serif",
    variants: [{ preamble: ['\\usepackage{fourier}'], family: 'futs', requires: ['fourier.sty'] }], needs: EXTRA },
  { id: 'schoolbook', preview: 'texgyreschola-regular.otf', name: 'Century Schoolbook', kind: 'serif', css: "'Century Schoolbook','New Century Schoolbook','TeX Gyre Schola',serif",
    variants: [{ preamble: ['\\usepackage{newcent}'], family: 'pnc', requires: ['newcent.sty', 'pncr8t.tfm'] }] },
  { id: 'bookman', preview: 'texgyrebonum-regular.otf', name: 'Bookman', kind: 'serif', css: "'Bookman Old Style',Bookman,'URW Bookman',serif",
    variants: [{ preamble: ['\\usepackage{bookman}'], family: 'pbk', requires: ['bookman.sty', 'pbkl8t.tfm'] }] },
  { id: 'libertine', preview: 'LibertinusSerif-Regular.otf', name: 'Linux Libertine', kind: 'serif', css: "'Linux Libertine O','Linux Libertine','Libertinus Serif',serif",
    variants: [{ preamble: ['\\usepackage{libertine}', '\\usepackage[libertine]{newtxmath}'], family: 'LinuxLibertineT-TLF', requires: ['libertine.sty', 'newtxmath.sty'] }], needs: EXTRA },
  { id: 'libertinus', preview: 'LibertinusSerif-Regular.otf', name: 'Libertinus', kind: 'serif', css: "'Libertinus Serif','Linux Libertine O',serif",
    variants: [{ preamble: ['\\usepackage{libertinus}'], family: 'LibertinusSerif-TLF', requires: ['libertinus.sty'] }], needs: EXTRA },
  { id: 'garamond', preview: 'EBGaramond-Regular.otf', name: 'EB Garamond', kind: 'serif', css: "'EB Garamond',Garamond,'Adobe Garamond Pro',serif",
    variants: [{ preamble: ['\\usepackage{ebgaramond}'], family: 'EBGaramond-OsF', requires: ['ebgaramond.sty'] }], needs: EXTRA },
  { id: 'sourceserif', preview: 'SourceSerifPro-Regular.otf', name: 'Source Serif', kind: 'serif', css: "'Source Serif 4','Source Serif Pro',Georgia,serif",
    variants: [{ preamble: ['\\usepackage{sourceserifpro}'], family: 'SourceSerifPro-LF', requires: ['sourceserifpro.sty'] }], needs: EXTRA },
  { id: 'cochineal', preview: 'Cochineal-Roman.otf', name: 'Cochineal', kind: 'serif', css: "Cochineal,'Crimson Text',Garamond,serif",
    variants: [{ preamble: ['\\usepackage{cochineal}'], family: 'Cochineal-TLF', requires: ['cochineal.sty'] }], needs: EXTRA },
  { id: 'baskerville', preview: 'LibreBaskerville-Regular.ttf', name: 'Libre Baskerville', kind: 'serif', css: "'Libre Baskerville',Baskerville,'Baskerville Old Face',serif",
    variants: [{ preamble: ['\\usepackage{librebaskerville}'], family: 'LibreBskvl-LF', requires: ['librebaskerville.sty'] }], needs: EXTRA },
  { id: 'kpfonts', preview: 'KpRoman-Regular.otf', name: 'Kp-Fonts', kind: 'serif', css: "'Kp-Fonts','Book Antiqua',Palatino,serif",
    variants: [{ preamble: ['\\usepackage{kpfonts}'], family: 'jkp', requires: ['kpfonts.sty'] }], needs: EXTRA },
  { id: 'plexserif', preview: 'IBMPlexSerif-Regular.otf', name: 'IBM Plex Serif', kind: 'serif', css: "'IBM Plex Serif',Georgia,serif",
    variants: [{ preamble: ['\\usepackage{plex-serif}'], family: 'IBMPlexSerif-TLF', requires: ['plex-serif.sty'] }], needs: EXTRA },
  // Sans serif
  { id: 'helvetica', preview: 'texgyreheros-regular.otf', name: 'Helvetica', kind: 'sans', css: "'Helvetica Neue',Helvetica,Arial,sans-serif",
    variants: [{ preamble: ['\\usepackage[scaled=0.92]{helvet}', '\\renewcommand{\\familydefault}{\\sfdefault}'], family: 'phv', requires: ['helvet.sty', 'phvr8t.tfm'] }] },
  { id: 'lmsans', preview: 'lmsans10-regular.otf', name: 'Latin Modern Sans', kind: 'sans', css: "'Latin Modern Sans','CMU Sans Serif',sans-serif",
    variants: [{ preamble: ['\\usepackage{lmodern}', '\\renewcommand{\\familydefault}{\\sfdefault}'], family: 'lmss', requires: ['lmodern.sty'] }] },
  { id: 'avantgarde', preview: 'texgyreadventor-regular.otf', name: 'Avant Garde', kind: 'sans', css: "'ITC Avant Garde Gothic','Century Gothic',Futura,sans-serif",
    variants: [{ preamble: ['\\usepackage{avant}', '\\renewcommand{\\familydefault}{\\sfdefault}'], family: 'pag', requires: ['avant.sty', 'pagk8t.tfm'] }] },
  { id: 'sourcesans', preview: 'SourceSansPro-Regular.otf', name: 'Source Sans', kind: 'sans', css: "'Source Sans 3','Source Sans Pro',sans-serif",
    variants: [{ preamble: ['\\usepackage[default]{sourcesanspro}'], family: 'SourceSansPro-TLF', requires: ['sourcesanspro.sty'] }], needs: EXTRA },
  { id: 'fira', preview: 'FiraSans-Regular.otf', name: 'Fira Sans', kind: 'sans', css: "'Fira Sans',sans-serif",
    variants: [{ preamble: ['\\usepackage[sfdefault]{FiraSans}'], family: 'FiraSans-OsF', requires: ['FiraSans.sty'] }], needs: EXTRA },
  { id: 'lato', name: 'Lato', kind: 'sans', css: 'Lato,sans-serif',
    variants: [{ preamble: ['\\usepackage[default]{lato}'], family: 'lato-TLF', requires: ['lato.sty'] }], needs: EXTRA },
  { id: 'roboto', preview: 'Roboto-Regular.otf', name: 'Roboto', kind: 'sans', css: 'Roboto,sans-serif',
    variants: [{ preamble: ['\\usepackage[sfdefault]{roboto}'], family: 'Roboto-LF', requires: ['roboto.sty'] }], needs: EXTRA },
  { id: 'inter', preview: 'Inter-Regular.otf', name: 'Inter', kind: 'sans', css: 'Inter,sans-serif',
    variants: [{ preamble: ['\\usepackage[sfdefault]{inter}'], family: 'Inter-TLF', requires: ['inter.sty'] }], needs: EXTRA },
  { id: 'plexsans', preview: 'IBMPlexSans-Regular.otf', name: 'IBM Plex Sans', kind: 'sans', css: "'IBM Plex Sans',sans-serif",
    variants: [{ preamble: ['\\usepackage[sfdefault]{plex-sans}'], family: 'IBMPlexSans-TLF', requires: ['plex-sans.sty'] }], needs: EXTRA },
  // Monospace
  { id: 'courier', preview: 'texgyrecursor-regular.otf', name: 'Courier', kind: 'mono', css: "'Courier New',Courier,monospace",
    variants: [{ preamble: ['\\usepackage{courier}', '\\renewcommand{\\familydefault}{\\ttdefault}'], family: 'pcr', requires: ['courier.sty', 'pcrr8t.tfm'] }] },
  { id: 'sourcecode', preview: 'SourceCodePro-Regular.otf', name: 'Source Code Pro', kind: 'mono', css: "'Source Code Pro',Menlo,monospace",
    variants: [{ preamble: ['\\usepackage{sourcecodepro}', '\\renewcommand{\\familydefault}{\\ttdefault}'], family: 'SourceCodePro-TLF', requires: ['sourcecodepro.sty'] }], needs: EXTRA },
];

/** The first installed way of loading a font, or null. */
export function fontVariant(font) {
  return font.variants.find((v) => missingTeXFiles(v.requires).length === 0) || null;
}

export function fontById(id) {
  return FONTS.find((f) => f.id === id) || null;
}

/** Catalogue for the client: names, previews, and whether this server can compile each font. */
export function fontCatalogue() {
  return FONTS.map((f) => {
    const v = fontVariant(f);
    return {
      id: f.id, name: f.name, kind: f.kind, css: f.css, available: !!v, family: v?.family || null, needs: v ? null : (f.needs || f.variants[0].requires.join(', ')),
      preview: f.preview && previewPath(f.id) ? `/api/fonts/${f.id}/preview` : null,
    };
  });
}

// Packages that set the main document font: loading another font replaces them.
export const FONT_PACKAGES = new Set([
  ...FONTS.flatMap((f) => f.variants.flatMap((v) => v.preamble.map((l) => (l.match(/\\usepackage(?:\[[^\]]*\])?\{([^}]*)\}/) || [])[1]).filter(Boolean))),
  'times', 'palatino', 'mathpazo', 'mathptmx', 'helvet', 'tgtermes', 'tgpagella', 'tgheros', 'tgschola', 'tgbonum', 'tgadventor',
  'newtxtext', 'newtxmath', 'newpxtext', 'newpxmath', 'utopia', 'fourier', 'kpfonts', 'mlmodern', 'cmbright', 'arev', 'eulervm',
]);

// The font file used to preview a font's name in the menu (OpenType/TrueType from TeX Live).
const previewCache = new Map();
export function previewPath(id) {
  const f = fontById(id);
  if (!f?.preview) return null;
  if (!previewCache.has(id)) {
    let found = null;
    if (hasTeXFile(f.preview)) {
      const r = spawnSync('kpsewhich', [f.preview], { encoding: 'utf8' });
      found = r.status === 0 ? r.stdout.trim() || null : null;
    }
    previewCache.set(id, found);
  }
  return previewCache.get(id);
}
