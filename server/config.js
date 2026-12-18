import path from 'node:path';
import fs from 'node:fs';

const env = process.env;
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const config = {
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  dataDir: path.resolve(env.DATA_DIR || './data'),
  // The address people use to reach this server, for links in emails (e.g. https://latex.example.org).
  // Without it, links use the address of the request that triggered the email.
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  // Default outgoing mail server, e.g. smtp://user:password@smtp.example.org:587 (admins can set it in the app).
  smtpUrl: env.SMTP_URL || '',
  mailFrom: env.MAIL_FROM || '',
  // Set to "true" when RooTeX is served over HTTPS (directly or behind a proxy).
  secureCookies: env.SECURE_COOKIES === 'true',
  sessionDays: Number(env.SESSION_DAYS || 30),

  // Compilation
  compileTimeoutSec: Number(env.COMPILE_TIMEOUT || 90),
  // "none"   – run latexmk directly on this machine (fine for trusted groups)
  // "docker" – run each compile in a throwaway, network-less container (recommended
  //            whenever people you don't fully trust have accounts)
  sandbox: env.COMPILE_SANDBOX || 'none',
  compileImage: env.COMPILE_IMAGE || 'rootex:latest',
  // When RooTeX itself runs in Docker and uses the host's Docker daemon, the daemon
  // needs the *host* path of the data directory to mount build folders.
  hostDataDir: env.HOST_DATA_DIR || '',
  compileMemory: env.COMPILE_MEMORY || '1g',
  compileCpus: env.COMPILE_CPUS || '1',

  maxUploadMb: Number(env.MAX_UPLOAD_MB || 50),

  // Automatic backups (database + every project's files and history). Put this on another
  // disk if you can: a backup on the same disk doesn't survive the disk failing.
  backupDir: path.resolve(env.BACKUP_DIR || path.join(env.DATA_DIR || './data', 'backups')),

  // Desktop app: install missing LaTeX packages with tlmgr while compiling (only where the
  // TeX installation belongs to the person running RooTeX).
  texAutoInstall: env.TEX_AUTO_INSTALL === 'true',
  tlmgr: env.TLMGR || 'tlmgr',
  // Desktop app: a secret that lets the app's own window sign in as the computer's owner.
  desktopToken: env.ROOTEX_DESKTOP_TOKEN || '',
  desktop: !!env.ROOTEX_DESKTOP_TOKEN,

  // RooTeX is AGPL-3.0: people using a server must be able to get its source code. If you run
  // a modified version, point this at your modified code.
  sourceUrl: env.SOURCE_URL || pkg.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, '') || 'https://github.com/piergiuliofasciani/rootex',
  version: pkg.version,
};

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'projects'), { recursive: true });
