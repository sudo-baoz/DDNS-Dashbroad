// Shared by the server (src/lib/prisma.ts) and the scripts, which the Docker image runs without src/
const fs = require('node:fs');
const path = require('node:path');

/** Absolute path of the SQLite file named by a file: URL, without its connection parameters. @param {string} url */
function sqliteFile(url) {
  const rawPath = url.replace(/^file:/, '').split('?')[0];
  if (path.isAbsolute(rawPath)) return rawPath;

  const resolved = path.resolve(process.cwd(), rawPath);
  // If not found at direct path, check if it exists in prisma/ subdirectory
  const alt = path.resolve(process.cwd(), 'prisma', path.basename(rawPath));
  return !fs.existsSync(resolved) && fs.existsSync(alt) ? alt : resolved;
}

module.exports = { sqliteFile };
