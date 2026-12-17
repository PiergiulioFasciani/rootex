// The desktop app's own settings (window size, port, sharing, updates, LaTeX location),
// kept in a small JSON file next to the user's data.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  port: 47800,
  share: false, // let others on the network join
  autoUpdate: true, // check GitHub for new versions once a day
  texBin: null, // a LaTeX folder the user chose by hand
  texSkipped: false, // the user chose to continue without LaTeX
  lastVersion: null,
  window: null, // { x, y, width, height, maximized }
  closeHintShown: false,
};

export function openSettings(dir) {
  const file = path.join(dir, 'settings.json');
  let data = { ...DEFAULTS };
  try { data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first run */ }
  return {
    get: (k) => data[k],
    all: () => ({ ...data }),
    set(k, v) {
      data[k] = v;
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
        fs.renameSync(`${file}.tmp`, file);
      } catch { /* not fatal */ }
    },
  };
}
