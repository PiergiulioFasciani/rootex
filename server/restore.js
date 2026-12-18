#!/usr/bin/env node
// Restore a RooTeX backup (RooTeX must be stopped):
//   npm run restore                     list the backups
//   npm run restore -- 2026-12-18_031500
//   npm run restore -- /path/to/rootex-backup-2026-12-18_031500.zip
// What was in the data folder is moved aside to data/before-restore-<date>/, not deleted.
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { config } from './config.js';
import { listBackups, restoreBackup } from './backup.js';

const arg = process.argv[2];
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

if (!arg) {
  const list = listBackups();
  if (!list.length) console.log(`No backups in ${config.backupDir}`);
  else {
    console.log(`Backups in ${config.backupDir}:\n`);
    for (const b of list) console.log(`  ${b.name}   ${new Date(b.createdAt).toLocaleString()}   ${b.projects} projects, ${mb(b.bytes)}   (${b.reason}, RooTeX ${b.rootexVersion})`);
    console.log('\nRestore one with: npm run restore -- <name>');
  }
  process.exit(0);
}

let source = fs.existsSync(arg) ? path.resolve(arg) : path.join(config.backupDir, arg);
let tmp = null;
try {
  if (source.endsWith('.zip')) {
    tmp = path.join(config.dataDir, `restore-unpacked-${Date.now()}`);
    console.log('Unpacking…');
    new AdmZip(source).extractAllTo(tmp, true);
    source = tmp;
  }
  if (!fs.existsSync(source)) throw new Error(`No backup called "${arg}". Run "npm run restore" to list them.`);
  const { manifest, movedAside } = restoreBackup(source);
  console.log(`Restored the backup from ${new Date(manifest.createdAt).toLocaleString()} (${manifest.projects} projects).`);
  console.log(`What was there before is in ${movedAside} — delete it once you're happy.`);
  console.log('Start RooTeX again.');
} catch (err) {
  console.error(`Could not restore: ${err.message}`);
  process.exitCode = 1;
} finally {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
}
