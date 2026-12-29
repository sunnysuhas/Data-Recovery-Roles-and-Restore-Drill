const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const bcrypt = require('bcryptjs');
const { openDatabase } = require('../src/db');
const { createBackup } = require('./backup');
const { restoreBackup } = require('./restore');

function formatDuration(ms) {
  const totalSeconds = ms / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(3);
  return `${minutes}m ${seconds}s (${ms.toFixed(1)} ms)`;
}

async function runDrill() {
  const drillDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task6-restore-drill-'));
  const testDbPath = path.join(drillDir, 'drill-bookings.db');
  const backupDir = path.join(drillDir, 'backups');

  let db = openDatabase(testDbPath);
  const hash = bcrypt.hashSync('drill-only-temp-pass', 10);
  const userInfo = db
    .prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'customer')")
    .run('drill_customer', hash);
  const userId = userInfo.lastInsertRowid;

  const syntheticBookings = [
    ['Alice Demo', '555-0101', 'Consultation', '2026-12-30T09:00:00Z', 50],
    ['Bob Demo', '555-0102', 'Haircut', '2026-12-30T10:30:00Z', 35],
    ['Carol Demo', '555-0103', 'Massage', '2026-12-30T13:00:00Z', 80],
    ['David Demo', '555-0104', 'Checkup', '2026-12-30T15:00:00Z', 60],
    ['Eve Demo', '555-0105', 'Coaching', '2026-12-30T17:00:00Z', 95],
  ];

  const insert = db.prepare(
    'INSERT INTO bookings (user_id, customer_name, phone, service, slot_time, price) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const row of syntheticBookings) {
    insert.run(userId, ...row);
  }

  const originals = db.prepare('SELECT * FROM bookings ORDER BY id ASC').all();
  const countBeforeDeletion = originals.length;
  db.close();

  // Create backup before deletion
  const backupResult = await createBackup({ dbPath: testDbPath, outDir: backupDir });

  // Start timer, delete all bookings, and restore from backup
  const startNs = process.hrtime.bigint();

  db = openDatabase(testDbPath);
  db.prepare('DELETE FROM bookings').run();
  const countAfterDeletion = db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
  db.close();

  const restoreResult = await restoreBackup({
    backupPath: backupResult.backupPath,
    dbPath: testDbPath,
    safetyDir: backupDir,
  });

  const endNs = process.hrtime.bigint();
  const elapsedMs = Number(endNs - startNs) / 1e6;
  const durationText = formatDuration(elapsedMs);

  // Verify restored bookings match originals
  db = openDatabase(testDbPath);
  const restoredRows = db.prepare('SELECT * FROM bookings ORDER BY id ASC').all();
  const countAfterRestoration = restoredRows.length;
  const integrity = db.pragma('integrity_check', { simple: true });
  db.close();

  assert.strictEqual(countBeforeDeletion, 5);
  assert.strictEqual(countAfterDeletion, 0);
  assert.strictEqual(countAfterRestoration, countBeforeDeletion);
  assert.deepStrictEqual(restoredRows, originals);
  assert.strictEqual(integrity, 'ok');

  const status = 'PASS';

  const docsDir = path.join(__dirname, '..', 'docs');
  if (!fs.existsSync(docsDir)) {
    fs.mkdirSync(docsDir, { recursive: true });
  }

  const report = `# Restore Drill Results

- **Date (UTC):** ${new Date().toISOString()}
- **Isolated Test Database:** \`${testDbPath}\`
- **Backup File:** \`${backupResult.backupPath}\`
- **Safety Copy:** \`${restoreResult.safetyCopyPath}\`

## Metrics

| Metric | Result |
| --- | --- |
| Booking count before deletion | ${countBeforeDeletion} |
| Booking count after deletion | ${countAfterDeletion} |
| Booking count after restoration | ${countAfterRestoration} |
| Restore duration | ${durationText} |
| Database integrity result | ${integrity} |
| Exact IDs & details match | Yes (${countAfterRestoration}/${countBeforeDeletion} rows verified) |
| **Overall Result** | **${status}** |
`;

  fs.writeFileSync(path.join(docsDir, 'restore-drill.md'), report, 'utf8');

  // Clean up temp drill directory
  fs.rmSync(drillDir, { recursive: true, force: true });

  console.log(`Restore Drill: ${status}`);
  console.log(`  Booking count before deletion:    ${countBeforeDeletion}`);
  console.log(`  Booking count after deletion:     ${countAfterDeletion}`);
  console.log(`  Booking count after restoration:  ${countAfterRestoration}`);
  console.log(`  Restore duration:                 ${durationText}`);
  console.log(`  Database integrity result:        ${integrity}`);
  console.log('  Saved report to docs/restore-drill.md');
}

runDrill().catch((err) => {
  console.error('Restore Drill FAILED:', err);
  process.exit(1);
});
