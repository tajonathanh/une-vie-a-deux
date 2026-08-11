'use strict';

const fs = require('fs');
const path = require('path');

const INJECT_FILE = path.resolve(__dirname, '..', '..', 'inject');
const DATA_DIRECTORY = path.resolve(__dirname, '..', 'data');

function normalizeInjectPath(filePath) {
  const rel = path.relative(DATA_DIRECTORY, filePath);
  return rel.replace(/\\/g, '/');
}

function parseInjectFile() {
  if (!fs.existsSync(INJECT_FILE)) return {};
  const raw = fs.readFileSync(INJECT_FILE, 'utf8');
  const fragmentsIndex = raw.indexOf('FRAGMENTS');
  if (fragmentsIndex === -1) return {};

  const equalsIndex = raw.indexOf('=', fragmentsIndex);
  if (equalsIndex === -1) return {};

  const startIndex = raw.indexOf('{', equalsIndex);
  if (startIndex === -1) return {};

  let depth = 0;
  let endIndex = -1;
  for (let i = startIndex; i < raw.length; i += 1) {
    if (raw[i] === '{') depth += 1;
    else if (raw[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        endIndex = i + 1;
        break;
      }
    }
  }

  if (endIndex === -1) return {};
  const jsonText = raw.slice(startIndex, endIndex);

  try {
    return new Function(`return ${jsonText};`)();
  } catch (err) {
    throw new Error(`Impossible de parser le fichier d'injection ${INJECT_FILE}: ${err.message}`);
  }
}

const FRAGMENTS = parseInjectFile();

function getFragmentsForFile(filePath) {
  return FRAGMENTS[normalizeInjectPath(filePath)] || {};
}

module.exports = { getFragmentsForFile };
