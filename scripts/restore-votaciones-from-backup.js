/**
 * Restore municipios_votaciones with votos_partidos from backup_municipios.json
 * Run with: node scripts/restore-votaciones-from-backup.js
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

async function restoreVotacionesFromBackup() {
  const backupPath = path.join(__dirname, '..', 'data', 'backup_municipios.json');
  
  if (!fs.existsSync(backupPath)) {
    console.error('❌ Backup not found:', backupPath);
    process.exit(1);
  }
  
  console.log('📂 Reading backup:', backupPath);
  const backupData = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  console.log(`📊 Found ${Object.keys(backupData).length} municipalities in backup`);
  
  const batch = db.batch();
  let processed = 0;
  let withVotosPartidos = 0;
  
  for (const [docId, data] of Object.entries(backupData)) {
    const votosPartidos = data.votos_partidos;
    
    if (!votosPartidos || typeof votosPartidos !== 'object') {
      console.log(`  ⚠ ${docId}: No votos_partidos found`);
      continue;
    }
    
    withVotosPartidos++;
    
    // Preserve existing createdAt/createdBy if document exists
    const docRef = db.collection('municipios_votaciones').doc(docId);
    const existing = await docRef.get();
    let createdAt, createdBy;
    if (existing.exists) {
      const ed = existing.data();
      createdAt = ed.createdAt;
      createdBy = ed.createdBy;
    }
    
    const docData = {
      'numero de municipio': data['numero de municipio'] || Number(docId) || null,
      votos_partidos: votosPartidos,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: 'restore-from-backup'
    };
    
    if (createdAt) docData.createdAt = createdAt;
    if (createdBy) docData.createdBy = createdBy;
    
    batch.set(docRef, docData, { merge: true });
    processed++;
    
    if (processed % 400 === 0) {
      await batch.commit();
      console.log(`  📦 Committed ${processed}...`);
    }
  }
  
  await batch.commit();
  console.log(`\n✅ Restored ${processed} municipalities with votos_partidos (${withVotosPartidos} had data)`);
}

restoreVotacionesFromBackup()
  .then(() => process.exit(0))
  .catch(err => { console.error('❌ Restore failed:', err); process.exit(1); });