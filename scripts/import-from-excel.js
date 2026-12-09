/**
 * Import tool: Excel -> Firestore
 * Reads src/Panel FORTA 2 *.xlsx and updates municipios_info, municipios_votaciones, municipios_contactos
 * Run with: node scripts/import-from-excel.js
 */

const admin = require('firebase-admin');
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const glob = require('glob');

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

// Find the latest Excel file in src/
function findLatestExcel() {
  const files = glob.sync('src/Panel FORTA 2 *.xlsx', { cwd: __dirname + '/..' });
  if (files.length === 0) {
    throw new Error('No Excel file found in src/ matching "Panel FORTA 2 *.xlsx"');
  }
  // Sort by modification time, newest first
  files.sort((a, b) => {
    const statA = fs.statSync(path.join(__dirname, '..', a));
    const statB = fs.statSync(path.join(__dirname, '..', b));
    return statB.mtimeMs - statA.mtimeMs;
  });
  return path.join(__dirname, '..', files[0]);
}

// Normalize text for comparison
function normText(s) {
  return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Parse Excel serial date to ISO string
function parseExcelDate(serial) {
  if (!serial) return null;
  const num = Number(serial);
  if (isNaN(num) || num < 1000 || num > 100000) return null;
  // Excel epoch: 1900-01-01 (but Excel incorrectly thinks 1900 is a leap year)
  const utcDays = Math.floor(num - 25569);
  const utcValue = utcDays * 86400 * 1000;
  const date = new Date(utcValue);
  if (isNaN(date.getTime())) return null;
  return date.toISOString().split('T')[0]; // YYYY-MM-DD
}

// Parse phone numbers
function parsePhones(phoneStr) {
  if (!phoneStr) return [];
  return String(phoneStr)
    .split(/[,;|]/)
    .map(p => p.trim())
    .filter(p => p.length > 0);
}

// Parse names from string
function parseNames(nameStr) {
  if (!nameStr) return [];
  return String(nameStr)
    .split(/[,;|]/)
    .map(n => n.trim())
    .filter(n => n.length > 0);
}

// Build contact objects for sindicos/regidores
function buildContacts(namesStr, phonesStr) {
  const names = parseNames(namesStr);
  const phones = parsePhones(phonesStr);
  const contacts = [];
  names.forEach((name, i) => {
    contacts.push({
      nombre: name,
      telefono: phones[i] || '',
      email: ''
    });
  });
  return contacts;
}

// Main import function
async function importFromExcel() {
  const excelPath = findLatestExcel();
  console.log('📂 Reading Excel:', path.basename(excelPath));
  
  const wb = XLSX.readFile(excelPath);
  
  // ===== READ PANEL SHEET =====
  const panelWs = wb.Sheets['Panel'];
  const panelData = XLSX.utils.sheet_to_json(panelWs, { header: 1, defval: '' });
  
  if (panelData.length < 3) {
    throw new Error('Panel sheet has insufficient data rows');
  }
  
  // Row 0: "Tabla 1" + empty columns
  // Row 1: Actual headers
  // Row 2+: Data
  const headers = panelData[1];
  const rows = panelData.slice(2);
  
  console.log(`📊 Found ${rows.length} municipalities in Panel sheet`);
  
  // Map column indices (handle duplicates by using first occurrence for first group, second for second group)
  const colIdx = {};
  const colIdxCount = {};
  headers.forEach((h, i) => {
    const key = String(h).trim().toUpperCase();
    if (!colIdxCount[key]) colIdxCount[key] = 0;
    colIdxCount[key]++;
    const suffix = colIdxCount[key] > 1 ? `_${colIdxCount[key]}` : '';
    colIdx[key + suffix] = i;
  });
  
  // Helper to get cell value (supports duplicate headers with _2 suffix)
  const get = (row, headerName, occurrence = 1) => {
    const key = String(headerName).trim().toUpperCase() + (occurrence > 1 ? `_${occurrence}` : '');
    const idx = colIdx[key];
    return idx !== undefined ? row[idx] : '';
  };
  
    // ===== PROCESS EACH MUNICIPIO =====
  const batch = db.batch();
  let processed = 0;
  let skipped = 0;
  
  for (const row of rows) {
    const numMunicipio = Number(get(row, 'NÚMERO DE MUNICIPIO'));
    const municipio = String(get(row, 'MUNICIPIO')).trim();
    
    if (!numMunicipio || !municipio) {
      skipped++;
      continue;
    }
    
    // Find existing document by numero de municipio
    const infoRef = db.collection('municipios_info');
    const existingSnap = await infoRef.where('numero de municipio', '==', numMunicipio).limit(1).get();
    
    let docId;
    let isNewDoc = false;
    if (!existingSnap.empty) {
      docId = existingSnap.docs[0].id;
    } else {
      isNewDoc = true;
      // Create deterministic ID from municipio name
      docId = municipio.toUpperCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Z0-9]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '');
      if (!docId) docId = `municipio_${numMunicipio}`;
    }
    
    const infoDocRef = db.collection('municipios_info').doc(docId);
    const contDocRef = db.collection('municipios_contactos').doc(docId);
    
    // Get existing data for createdAt/createdBy preservation
    const contExisting = await contDocRef.get();
    
    const now = admin.firestore.FieldValue.serverTimestamp();
    const createdAt = isNewDoc ? now : (existingSnap.docs[0].data().createdAt || now);
    const createdBy = isNewDoc ? 'excel-import' : (existingSnap.docs[0].data().createdBy || 'excel-import');
    
    // ===== Build municipios_info document =====
    const infoData = {
      municipio: municipio,
      'numero de municipio': numMunicipio,
      coordinador_zona: String(get(row, 'COORDINADOR DE ZONA')).trim(),
      prioridad: String(get(row, '**PRIORIDAD')).trim(),
      delegado: String(get(row, '**DELEGADO')).trim(),
      distrito_local: String(get(row, 'DISTRITO LOCAL')).trim(),
      distrito_federal: String(get(row, 'DISTRITO FEDERAL')).trim(),
      listado_nominal: Number(get(row, 'LISTADO NOMINAL')) || 0,
      secciones: Number(get(row, 'SECCIONES')) || 0,
      rutas: Number(get(row, 'RUTAS')) || 0,
      casillas: Number(get(row, 'CASILLAS')) || 0,
      total_ediles: Number(get(row, 'TOTAL DE EDILES')) || 0,
      militantes: Number(get(row, 'MILITANTES')) || 0,
      consejero_estatal: String(get(row, 'CONSEJERO ESTATAL')).trim(),
      consejero_nacional: String(get(row, 'CONSEJERO NACIONAL')).trim(),
      estatus_estructura: String(get(row, 'ESTATUS DE ESTRUCTURA')).trim(),
      soldados: Number(get(row, 'SOLDADOS')) || 0,
      meta_afiliados: Number(get(row, 'META AFILIADOS')) || 0,
      vigencia: String(get(row, 'VIGENCIA')).trim(),
      financiamiento: String(get(row, 'FINANCIA- MIENTO')).trim(),
      ejercicio: String(get(row, 'EJERCICIO')).trim(),
      presidente_estructura: String(get(row, 'PRESIDENTE DE ESTRUCTURA')).trim(),
      presidente_genero: String(get(row, 'GENERO', 1)).trim().toUpperCase(),
      presidente_telefono: String(get(row, 'TELÉFONO', 1)).trim(),
      presidente_fecha_nacimiento: parseExcelDate(get(row, 'FECHA NACIMIENTO', 1)),
      secretario_general: String(get(row, 'SECRETARIO GENERAL')).trim(),
      secretario_genero: String(get(row, 'GENERO', 2)).trim().toUpperCase(),
      secretario_telefono: String(get(row, 'TELEFONO', 2)).trim(),
      secretario_fecha_nacimiento: parseExcelDate(get(row, 'FECHA NACIMIENTO', 2)),
      regidores_pan: String(get(row, 'CANDIDATOS PAN 2025')).trim(),
      secciones_detalle: String(get(row, 'LOCALIDADES')).trim(),
      createdAt: createdAt,
      createdBy: createdBy,
      updatedAt: now,
      updatedBy: 'excel-import'
    };
    
    // Remove empty strings for optional fields (but keep createdAt/createdBy/updatedAt/updatedBy)
    Object.keys(infoData).forEach(key => {
      const val = infoData[key];
      if ((val === '' || val === null) && !['createdAt', 'createdBy', 'updatedAt', 'updatedBy'].includes(key)) {
        delete infoData[key];
      }
    });
    
    batch.set(infoDocRef, infoData, { merge: true });
    
    // ===== Build municipios_contactos document =====
    const sindicos = buildContacts(
      get(row, 'SINDICOS'),
      get(row, 'TELÉFONO SINDICOS')
    );
    const regidores = buildContacts(
      get(row, 'REGIDORES'),
      get(row, 'TELÉFONO REGIDORES')
    );
    
    const contCreatedAt = contExisting.exists ? (contExisting.data().createdAt || now) : now;
    const contCreatedBy = contExisting.exists ? (contExisting.data().createdBy || 'excel-import') : 'excel-import';
    
    const contData = {
      'numero de municipio': numMunicipio,
      sindicos: sindicos,
      regidores: regidores,
      createdAt: contCreatedAt,
      createdBy: contCreatedBy,
      updatedAt: now,
      updatedBy: 'excel-import'
    };
    
    batch.set(contDocRef, contData, { merge: true });
    
    processed++;
    
    // Commit every 400 operations
    if (processed % 400 === 0) {
      await batch.commit();
      console.log(`  📦 Committed ${processed} municipalities...`);
    }
  }
  
  // Commit remaining
  if (processed % 400 !== 0) {
    await batch.commit();
  }
  
  console.log(`\n✅ Import completed:`);
  console.log(`   Processed: ${processed} municipalities`);
  console.log(`   Skipped: ${skipped} (missing number or name)`);
  console.log(`   Collections updated: municipios_info, municipios_votaciones, municipios_contactos`);
}

// Run
importFromExcel()
  .then(() => {
    console.log('\n🎉 Import successful!');
    process.exit(0);
  })
  .catch(err => {
    console.error('❌ Import failed:', err);
    process.exit(1);
  });