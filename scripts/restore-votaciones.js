/**
 * Restore municipios_votaciones from backup JSON
 * Run with: node scripts/restore-votaciones.js
 */

const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || 
  path.join(__dirname, '..', 'service-account-key.json');

if (!fs.existsSync(serviceAccountPath)) {
  console.error('❌ Service account key not found');
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert(serviceAccountPath),
  projectId: 'plataforma-forta'
});

const db = admin.firestore();

async function restoreVotaciones() {
  const backupPath = path.join(__dirname, '..', 'data', 'backup_municipios_votaciones.json');
  
  if (!fs.existsSync(backupPath)) {
    console.error('❌ Backup not found:', backupPath);
    process.exit(1);
  }
  
  console.log('📂 Reading backup:', backupPath);
  const backupData = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  console.log(`📊 Found ${Object.keys(backupData).length} municipalities in backup`);
  
  const batch = db.batch();
  let processed = 0;
  
  for (const [docId, data] of Object.entries(backupData)) {
    const docRef = db.collection('municipios_votaciones').doc(docId);
    batch.set(docRef, data, { merge: false }); // Replace entirely
    processed++;
    
    if (processed % 400 === 0) {
      await batch.commit();
      console.log(`  📦 Committed ${processed}...`);
    }
  }
  
  await batch.commit();
  console.log(`\n✅ Restored ${processed} municipalities to municipios_votaciones`);
}

restoreVotaciones()
  .then(() => process.exit(0))
  .catch(err => { console.error('❌ Restore failed:', err); process.exit(1); });