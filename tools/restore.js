const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { DEFAULT_DB_PATH } = require('../src/db');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file' && argv[i + 1]) args.file = argv[++i];
    else if (argv[i] === '--db' && argv[i + 1]) args.db = argv[++i];
    else if (argv[i] === '--safety-dir' && argv[i + 1]) args.safetyDir = argv[++i];
  }
  return args;
}

async function restoreBackup({
  backupPath,
  dbPath = process.env.DB_PATH || DEFAULT_DB_PATH,
  safetyDir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'local-backups'),
} = {}) {
  if (!backupPath) {
    throw new Error('Backup file path is required (--file <path>)');
  }
  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }

  // 1. Verify the backup before restoring
  const checkDb = new Database(backupPath, { readonly: true });
  let expectedCount;
  try {
    const integrity = checkDb.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new Error(`Backup integrity check failed: ${integrity}`);
    }
    expectedCount = checkDb.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
  } finally {
    checkDb.close();
  }

  // 2. Preserve a safety copy of the current database if it exists
  let safetyCopyPath = null;
  if (fs.existsSync(dbPath)) {
    if (!fs.existsSync(safetyDir)) {
      fs.mkdirSync(safetyDir, { recursive: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    safetyCopyPath = path.join(safetyDir, `pre-restore-safety-${stamp}.db`);
    const currentDb = new Database(dbPath, { readonly: true });
    try {
      await currentDb.backup(safetyCopyPath);
    } finally {
      currentDb.close();
    }
  }

  // 3. Remove any stale WAL/SHM files before restoring
  for (const suffix of ['-wal', '-shm']) {
    const walPath = `${dbPath}${suffix}`;
    if (fs.existsSync(walPath)) {
      fs.unlinkSync(walPath);
    }
  }

  // 4. Restore using SQLite online backup API from verified backup to target DB
  const targetDir = path.dirname(dbPath);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const srcDb = new Database(backupPath, { readonly: true });
  try {
    await srcDb.backup(dbPath);
  } finally {
    srcDb.close();
  }

  // 5. Verify restored booking count and database integrity
  const restoredDb = new Database(dbPath, { readonly: true });
  try {
    const integrity = restoredDb.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new Error(`Restored database integrity check failed: ${integrity}`);
    }
    const restoredCount = restoredDb.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
    if (restoredCount !== expectedCount) {
      throw new Error(
        `Restored booking count mismatch: expected ${expectedCount}, got ${restoredCount}`
      );
    }
    return {
      dbPath,
      backupPath,
      safetyCopyPath,
      integrity,
      restoredCount,
    };
  } finally {
    restoredDb.close();
  }
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  restoreBackup({
    backupPath: args.file,
    dbPath: args.db,
    safetyDir: args.safetyDir,
  })
    .then((result) => {
      console.log('Database restored and verified successfully:');
      console.log(`  Target DB: ${result.dbPath}`);
      console.log(`  From backup: ${result.backupPath}`);
      if (result.safetyCopyPath) {
        console.log(`  Safety copy: ${result.safetyCopyPath}`);
      }
      console.log(`  Integrity: ${result.integrity}`);
      console.log(`  Restored bookings: ${result.restoredCount}`);
    })
    .catch((err) => {
      console.error('Restore failed:', err.message);
      process.exit(1);
    });
}

module.exports = { restoreBackup };
