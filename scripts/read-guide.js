// Reads the Ask guide files under one directory and prints their digests. It runs inside the backend
// container, sent on stdin (`node - <dir>`), because Node is there for the vault CLI; verify-guide-delivery.sh
// fails if it is not. It never follows a link and never prints file content.
//
// Lines, tab separated: root <name> present|absent; file <path> <sha256>; link|other <path>; done <entries>.
// Any read error exits non-zero. A scan without the final `done` line is not complete.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const base = process.argv[2];
let entries = 0;
const line = (...fields) => process.stdout.write(fields.join('\t') + '\n');

function visit(relative) {
  if (/[\t\r\n]/.test(relative)) throw new Error('unusable file name');
  const full = path.join(base, relative);
  const stat = fs.lstatSync(full);
  if (stat.isSymbolicLink()) {
    entries++;
    line('link', relative);
  } else if (stat.isDirectory()) {
    for (const name of fs.readdirSync(full).sort()) visit(relative + '/' + name);
  } else if (relative.endsWith('.md')) {
    entries++;
    if (stat.isFile()) line('file', relative, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    else line('other', relative);
  }
}

try {
  if (!fs.statSync(base).isDirectory()) throw new Error('not a directory');
  for (const root of ['user-guide', 'contributing.md']) {
    let present = true;
    try {
      fs.lstatSync(path.join(base, root));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      present = false;
    }
    line('root', root, present ? 'present' : 'absent');
    if (present) visit(root);
  }
  line('done', entries);
} catch (e) {
  process.stderr.write('guide read failed: ' + (e.code || e.message) + '\n');
  process.exitCode = 1;
}
