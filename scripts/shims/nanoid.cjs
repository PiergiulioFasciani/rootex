// Stand-in for nanoid 2.x, which hunspell-asm calls as `nanoid(size)` to name files in its
// in-memory file system. Bundled instead of the real package (which has published advisories).
const ALPHABET = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';
module.exports = function nanoid(size = 21) {
  const n = Math.max(1, Math.min(256, Math.floor(Number(size)) || 21));
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let id = '';
  for (let i = 0; i < n; i++) id += ALPHABET[bytes[i] & 63];
  return id;
};
