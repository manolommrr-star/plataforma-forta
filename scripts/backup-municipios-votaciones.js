/**
 * Backup script for municipios_votaciones collection
 * Run with: node scripts/backup-municipios-votaciones.js
 */

const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

// Initialize Firebase Admin
// You need to set GOOGLE_APPLICATION_CREDENTIALS environment variable
// or provide service account key path
const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || 
  path.join(__dirname, '..', 'service-account-key.json');

if (!fs.existsSync(serviceAccountPath)) {
  console.error('❌ Service account key not found at:', serviceAccountPath);
  console.error('Set GOOGLE_APPLICATION_CREDENTIALS environment variable or place service-account-key.json in project root');
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert(serviceAccountPath),
  projectId: 'plataforma-forta'
});

const db = admin.firestore();

async function backupMunicipiosVotaciones() {
  console.log('📦 Starting backup of municipios_votaciones...');
  
  const collectionRef = db.collection('municipios_votaciones');
  const snapshot = await collectionRef.get();
  
  if (snapshot.empty) {
    console.log('⚠️ Collection is empty');
    return;
  }
  
  const backupData = {};
  let count = 0;
  
  snapshot.forEach(doc => {
    backupData[doc.id] = doc.data();
    count++;
  });
  
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(__dirname, '..', 'data', 'backups');
  
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  
  const backupFile = path.join(backupDir, `municipios_votaciones_backup_${timestamp}.json`);
  fs.writeFileSync(backupFile, JSON.stringify(backupData, null, 2));
  
  console.log(`✅ Backed up ${count} documents to ${backupFile}`);
  console.log(`📁 Also saving to data/backup_municipios_votaciones.json as latest backup`);
  
  // Also save as the standard backup name
  const standardBackup = path.join(__dirname, '..', 'data', 'backup_municipios_votaciones.json');
  fs.writeFileSync(standardBackup, JSON.stringify(backupData, null, 2));
  
  return { count, backupFile };
}

backupMunicipiosVotaciones()
  .then(() => {
    console.log('🎉 Backup completed successfully');
    process.exit(0);
  })
  .catch(err => {
    console.error('❌ Backup failed:', err);
    process.exit(1);
  });