/**
 * Clean script for municipios_votaciones collection
 * Keeps ONLY the votos_partidos field (needed for charts)
 * Run with: node scripts/clean-municipios-votaciones.js
 */

const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

// Initialize Firebase Admin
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

const ORDEN_VOTACIONES = ['2025 alcaldes', '2024 locales', '2024 federales'];

async function cleanMunicipiosVotaciones() {
  console.log('🧹 Starting cleanup of municipios_votaciones...');
  console.log('📋 Will keep ONLY votos_partidos field (for charts)');
  
  const collectionRef = db.collection('municipios_votaciones');
  const snapshot = await collectionRef.get();
  
  if (snapshot.empty) {
    console.log('⚠️ Collection is empty');
    return;
  }
  
  const batch = db.batch();
  let processed = 0;
  let withVotosPartidos = 0;
  let withoutVotosPartidos = 0;
  
  snapshot.forEach(doc => {
    const data = doc.data();
    const hasVotosPartidos = data.votos_partidos && typeof data.votos_partidos === 'object';
    
    if (hasVotosPartidos) {
      withVotosPartidos++;
      // Keep only votos_partidos and system fields
      const newData = {
        votos_partidos: data.votos_partidos,
        createdAt: data.createdAt,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        createdBy: data.createdBy,
        updatedBy: 'cleanup-script'
      };
      batch.set(doc.ref, newData);
      console.log(`  ✓ ${doc.id}: Kept votos_partidos`);
    } else {
      withoutVotosPartidos++;
      // Create empty votos_partidos structure for future use
      const emptyVotosPartidos = {};
      ORDEN_VOTACIONES.forEach(key => {
        emptyVotosPartidos[key] = { total: 0, barras: [] };
      });
      
      const newData = {
        votos_partidos: emptyVotosPartidos,
        createdAt: data.createdAt,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        createdBy: data.createdBy,
        updatedBy: 'cleanup-script'
      };
      batch.set(doc.ref, newData);
      console.log(`  ⚠ ${doc.id}: No votos_partidos found, created empty structure`);
    }
    
    processed++;
    
    // Commit batch every 450 operations (Firestore limit is 500)
    if (processed % 450 === 0) {
      await batch.commit();
      console.log(`  📦 Committed batch of ${processed} documents`);
    }
  });
  
  // Commit remaining
  await batch.commit();
  
  console.log(`\n✅ Cleanup completed:`);
  console.log(`   Total processed: ${processed}`);
  console.log(`   With votos_partidos: ${withVotosPartidos}`);
  console.log(`   Without votos_partidos (created empty): ${withoutVotosPartidos}`);
}

cleanMunicipiosVotaciones()
  .then(() => {
    console.log('\n🎉 Cleanup completed successfully');
    process.exit(0);
  })
  .catch(err => {
    console.error('❌ Cleanup failed:', err);
    process.exit(1);
  });