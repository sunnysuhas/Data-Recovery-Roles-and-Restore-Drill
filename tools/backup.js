const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { DEFAULT_DB_PATH } = require('../src/db');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--db' && argv[i + 1]) args.db = argv[++i];
    else if (argv[i] === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
  }
  return args;
}

async function createBackup({
  dbPath = process.env.DB_PATH || DEFAULT_DB_PATH,
  outDir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'local-backups'),
} = {}) {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Source database not found: ${dbPath}`);
  }

  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFilename = `bookings-backup-${stamp}.db`;
  const backupPath = path.join(outDir, backupFilename);

  if (fs.existsSync(backupPath)) {
    throw new Error(`Backup file already exists (refusing to overwrite): ${backupPath}`);
  }

  const sourceDb = new Database(dbPath, { readonly: true });
  try {
    await sourceDb.backup(backupPath);
  } finally {
    sourceDb.close();
  }

  // Verify the backup is readable and passes SQLite integrity check
  const verifyDb = new Database(backupPath, { readonly: true });
  try {
    const integrity = verifyDb.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new Error(`Backup integrity check failed: ${integrity}`);
    }
    const bookingCount = verifyDb.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
    return { backupPath, integrity, bookingCount };
  } finally {
    verifyDb.close();
  }
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  createBackup({ dbPath: args.db, outDir: args.outDir })
    .then((result) => {
      console.log('Backup created and verified successfully:');
      console.log(`  Path: ${result.backupPath}`);
      console.log(`  Integrity: ${result.integrity}`);
      console.log(`  Bookings: ${result.bookingCount}`);
    })
    .catch((err) => {
      console.error('Backup failed:', err.message);
      process.exit(1);
    });
}

module.exports = { createBackup };
