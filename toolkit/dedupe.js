#!/usr/bin/env node
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { parseSavedContent, normalizeUrl, formatMd, formatTxt } = require('../extension/lib.js');

function main(argv) {
  const inputs = [];
  let outPath = null, fmt = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') { outPath = argv[++i]; if (!outPath) { process.stderr.write('Error: --out requires path\n'); process.exit(2); } }
    else if (a === '--format') { fmt = (argv[++i] || '').toLowerCase(); if (fmt !== 'md' && fmt !== 'txt') { process.stderr.write('Error: --format must be md|txt\n'); process.exit(2); } }
    else if (a.startsWith('-')) { process.stderr.write('Error: unknown option ' + a + '\n'); process.exit(2); }
    else inputs.push(a);
  }
  if (!inputs.length) { process.stderr.write('Usage: node toolkit/dedupe.js <input...> [--out <file>] [--format md|txt]\n'); process.exit(2); }
  if (!fmt) fmt = (outPath && outPath.toLowerCase().endsWith('.txt')) ? 'txt' : 'md';
  const raw = [];
  for (const inp of inputs) {
    let text;
    try {
      if (fs.statSync(inp).isDirectory()) throw new Error('is a directory');
      text = fs.readFileSync(inp, 'utf8');
    } catch (e) { process.stderr.write('Error reading ' + inp + ': ' + e.message + '\n'); process.exit(1); }
    for (const entry of parseSavedContent(text)) raw.push(entry);
  }
  const seen = new Set(), unique = [];
  for (const item of raw) {
    const key = normalizeUrl(item.url);
    if (!key || seen.has(key)) continue;
    seen.add(key); unique.push(item);
  }
  const dups = raw.length - unique.length;
  const rendered = fmt === 'txt' ? formatTxt(unique) : formatMd(unique);
  if (outPath) { fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true }); fs.writeFileSync(outPath, rendered, 'utf8'); }
  else process.stdout.write(rendered);
  process.stderr.write(raw.length + ' in, ' + unique.length + ' out, ' + dups + ' duplicates\n');
}
if (require.main === module) main(process.argv.slice(2));
module.exports = { main };
