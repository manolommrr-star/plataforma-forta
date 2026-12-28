/* ==========================================================================
   Dashboard.js — Panel de Fortalecimiento Interno
   Todas las funciones interactivas del dashboard.
   Datos: municipios_info + municipios_votaciones + municipios_contactos + usuarios desde Firestore
   Build: 2b01d28 — 2026-11-25
   ========================================================================== */

let allData = [];
let filteredData = [];
let charts = {};
const activeFilters = {
    distrito_local: new Set(),
    distrito_federal: new Set(),
    estatus_estructura: new Set(),
    coordinador: new Set()
};

// Establece texto en el banner de contadores solo si existe (puede no estar en el DOM)
function setSubtitle(text) {
    var el = document.getElementById('subtitle');
    if (el) el.textContent = text;
}

// Cargar datos desde Firestore (municipios_info + municipios_votaciones + municipios_contactos + usuarios).
// Requiere servirse por http(s) (ej. npx serve .). No funciona con file:// por CORS.
// Rol coordinador: solo ve los municipios de su zona (lista en la sesión).
var fortaScope = null; // numeros de municipio permitidos (null = todos)
// Coordinador: solo ve la barra de busqueda general (que ya queda limitada a
// SUS municipios por fortaScope). El buscador de nombres se oculta.
var fortaSoloBusquedaGeneral = false;

// ── HISTORIAL DE VISTA DE COMENTARIOS ──
// Se guarda por usuario en Firestore (comentarios_vistos/{usuario}), así que
// sobrevive a recargas y es el mismo en todos los dispositivos del usuario.
// Por municipio se guarda la marca de tiempo del comentario más reciente ya
// visto: si llega uno posterior, el municipio vuelve a estar pendiente de ver.
var FORTA_VISTOS_COLLECTION = 'comentarios_vistos';
var fortaCommentsVistos = {}; // { numero de municipio: timestamp visto }
var fortaCommentsVistosInit = false;

function fortaCommentsVistosUsuario() {
    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    return sess ? String(sess.usuario || '').toLowerCase().trim() : '';
}

function fortaCommentsVistosRef() {
    var u = fortaCommentsVistosUsuario();
    if (!u || typeof window === 'undefined' || !window.firebaseFirestore) return null;
    // encodeURIComponent: un id de documento no puede contener "/"
    return window.firebaseFirestore.collection(FORTA_VISTOS_COLLECTION).doc(encodeURIComponent(u));
}

// Carga el historial del usuario y lo mantiene sincronizado en tiempo real.
function initCommentsVistos() {
    if (fortaCommentsVistosInit) return;
    var ref = fortaCommentsVistosRef();
    if (!ref) return;
    fortaCommentsVistosInit = true;
    ref.onSnapshot(function(doc) {
        var nube = (doc.exists && doc.data().vistos) || {};
        var cambio = false;
        Object.keys(nube).forEach(function(k) {
            var ts = Number(nube[k]) || 0;
            if (ts > (fortaCommentsVistos[k] || 0)) {
                fortaCommentsVistos[k] = ts;
                cambio = true;
            }
        });
        if (cambio) applyFilters();
    }, function(err) {
        console.error('No se pudo leer el historial de comentarios vistos:', err);
    });
}

function isMuniCommentsVisto(muniNum, stats) {
    return (fortaCommentsVistos[String(muniNum)] || 0) >= stats.newestActivity;
}

function markMuniCommentsVisto(muniNum) {
    var k = String(muniNum);
    var ts = getMuniCommentStats(muniNum).newestActivity;
    if (!ts || ts <= (fortaCommentsVistos[k] || 0)) return;
    fortaCommentsVistos[k] = ts;

    var ref = fortaCommentsVistosRef();
    if (!ref) return;
    var vistos = {};
    vistos[k] = ts;
    // merge: solo toca este municipio, sin pisar lo marcado en otro dispositivo
    ref.set({ usuario: fortaCommentsVistosUsuario(), vistos: vistos }, { merge: true }).catch(function(err) {
        console.error('No se pudo guardar el historial de comentarios vistos:', err);
        showToast('No se pudo guardar el comentario como visto.', 'error');
    });
}

function initData(data) {
    if (Array.isArray(fortaScope) && fortaScope.length) {
        var permitidos = {};
        fortaScope.forEach(function(n) { permitidos[n] = true; });
        data = data.filter(function(m) { return permitidos[m['numero de municipio']]; });
    }
    allData = data;

        // Inicializar secciones extensibles
        allData.forEach(m => {
            if (!m.metricas) m.metricas = {};
            if (!m.etiquetas) m.etiquetas = [];
            if (!m.metadata) m.metadata = {};
        });

        setSubtitle(allData.length + ' municipios cargados · Plataforma Forta 2026');
        initFilters();
        applyFilters();
}

// Alcance de cada coordinador: { nombre: Set de numeros de municipio }.
// Se calcula de los propios municipios, no de listas guardadas en el usuario:
//   coordinador_g20, consulta_g20 -> los que tienen prioridad "g20"
//   Mejía           -> lista fija MUNICIPIOS_MEJIA
//   coordinador     -> aquellos donde aparece como coordinador_zona
var coordinatorScopeMap = {};
var coordinatorNames = [];
var fortaSinMunicipios = false; // rol limitado sin ningún municipio en su alcance

var MUNICIPIOS_MEJIA = [
    'Huatusco', 'Alpatláhuac', 'Calcahualco', 'Chocamán', 'Comapa',
    'Coscomatepec', 'Ixhuatlán del Café', 'Sochiapa', 'Tenampa', 'Tepatlaxco',
    'Tlacotepec de Mejía', 'Tomatlán', 'Totutla', 'Zentla'
];

// Para comparar nombres sin importar acentos, mayúsculas ni espacios de más.
function claveNombre(s) {
    return normText(s == null ? '' : s).trim().replace(/\s+/g, ' ');
}

// Numeros de municipio que puede ver un usuario; null si su rol no los limita.
function alcanceUsuario(user, munis) {
    var rol = claveNombre(user && user.rol);
    var esG20 = rol === 'coordinador_g20' || rol === 'consulta_g20';
    if (rol !== 'coordinador' && !esG20) return null;
    var nombre = claveNombre(user.nombre || user.usuario);
    var incluye;
    if (esG20) {
        incluye = function(m) { return claveNombre(m.prioridad) === 'g20'; };
    } else if (nombre.split(' ').indexOf('mejia') >= 0) {
        var claves = MUNICIPIOS_MEJIA.map(claveNombre);
        incluye = function(m) { return claves.indexOf(claveNombre(m.municipio)) >= 0; };
    } else {
        incluye = function(m) { return claveNombre(m.coordinador_zona) === nombre; };
    }
    return munis.filter(incluye).map(function(m) { return m['numero de municipio']; });
}

function buildCoordinatorScopeMap(data) {
    coordinatorScopeMap = {};
    coordinatorNames = [];
    ((data && data.usuarios) || []).forEach(function(u) {
        if (!fortaIsCoordinador(u)) return;
        var alcance = alcanceUsuario(u, allData);
        var name = nameCase(u.nombre || u.usuario);
        coordinatorScopeMap[name] = new Set(alcance);
        coordinatorNames.push(name);
    });
}

// Devuelve true si el municipio pertenece al alcance de ALGUNO de los
// coordinadores seleccionados (o es de su zona, si no tiene usuario).
function municipioEnCoordinadoresSeleccionados(m, seleccionados) {
    var num = m['numero de municipio'];
    var zona = nameCase(m.coordinador_zona);
    return Array.from(seleccionados).some(function(cn) {
        var sc = coordinatorScopeMap[cn];
        return sc ? sc.has(num) : (!!zona && zona === cn);
    });
}

async function loadData() {
    setSubtitle('Cargando municipios...');
    var munisData = [];

    // Cargar desde Firestore (requerido)
    if (typeof window === 'undefined' || !window.firebaseFirestore) {
        setSubtitle('ERROR: Firebase no inicializado. Verifique la configuración.');
        console.error('Firebase Firestore no disponible');
        return;
    }

    try {
        var firestorePromise = (async function() {
            var [infoSnap, votSnap, contSnap] = await Promise.all([
                window.firebaseFirestore.collection('municipios_info').get(),
                window.firebaseFirestore.collection('municipios_votaciones').get(),
                window.firebaseFirestore.collection('municipios_contactos').get()
            ]);
            var infoMap = {};
            infoSnap.forEach(function(doc) { infoMap[doc.id] = doc.data(); });
            var votMap = {};
            votSnap.forEach(function(doc) { votMap[doc.id] = doc.data(); });
            var contMap = {};
            contSnap.forEach(function(doc) { contMap[doc.id] = doc.data(); });

            var list = [];
            Object.keys(infoMap).forEach(function(id) {
                var m = Object.assign({}, infoMap[id]);
                if (votMap[id]) Object.assign(m, votMap[id]);
                if (contMap[id]) Object.assign(m, contMap[id]);
                if (!m['numero de municipio']) m['numero de municipio'] = Number(id) || null;
                if (!m.municipio) m.municipio = id;
                list.push(m);
            });
            return list;
        })();

        var timeoutPromise = new Promise(function(_, reject) {
            setTimeout(function() { reject(new Error('TIMEOUT_FIRESTORE')); }, 10000);
        });

        munisData = await Promise.race([firestorePromise, timeoutPromise]);
        console.log('Municipios cargados desde Firestore (info+votaciones+contactos) (' + munisData.length + ')');
    } catch (err) {
        console.error('Error cargando municipios de Firestore:', err);
        setSubtitle('ERROR al cargar municipios de Firestore: ' + (err.message || err));
        return;
    }

    // Normalizar numero de municipio como número en todos los registros
    munisData.forEach(function(m, idx) {
        var num = m['numero de municipio'];
        if (num !== undefined && num !== null && num !== '') {
            var n = Number(num);
            if (!isNaN(n)) m['numero de municipio'] = n;
        } else if (m.id && !isNaN(Number(m.id))) {
            m['numero de municipio'] = Number(m.id);
        } else {
            m['numero de municipio'] = idx + 1;
        }
    });

    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var alcance = alcanceUsuario(sess, munisData);
    var limitado = alcance !== null;
    if (limitado) fortaScope = alcance;
    // Si su rol limita municipios y no le toca ninguno, no ve ninguno (nunca todos).
    fortaSinMunicipios = limitado && !alcance.length;

    if (Array.isArray(fortaScope) && (fortaScope.length || limitado)) {
        var permitidos = {};
        fortaScope.forEach(function(n) { permitidos[n] = true; permitidos[String(n)] = true; });
        munisData = munisData.filter(function(m) { return permitidos[m['numero de municipio']]; });
    }

    allData = munisData;



    // Inicializar secciones extensibles
    allData.forEach(function(m) {
        if (!m.metricas) m.metricas = {};
        if (!m.etiquetas) m.etiquetas = [];
        if (!m.metadata) m.metadata = {};
    });

    setSubtitle(allData.length + ' municipios cargados · Plataforma Forta 2026');
    var badge = document.querySelector('.data-source-badge');
    if (badge) {
        badge.innerHTML = '<i data-lucide="database"></i> Firestore';
        try { if (window.lucide) lucide.createIcons(); } catch (e) {}
    }

    initFilters();
    initCommentsVistos();
    initFortaComments();
    applyFilters();

    // 3. Cargar datos de usuarios para coordinadores (zona + compartidos)
    var usersData = { usuarios: [] };
    if (typeof window !== 'undefined' && window.firebaseFirestore) {
        try {
            var usersSnapshot = await window.firebaseFirestore.collection('usuarios').get();
            usersSnapshot.forEach(function(doc) {
                var ud = doc.data();
                if (!ud.usuario) ud.usuario = doc.id;
                usersData.usuarios.push(ud);
            });
            buildCoordinatorScopeMap(usersData);
        } catch (uerr) {
            console.warn('Error cargando usuarios de Firestore:', uerr);
        }
    }
}


// Lista de coordinadores que se ofrecen en el filtro: los que aparecen como
// coordinador_zona de algún municipio visible + los coordinadores usuarios que
// tienen municipios visibles en su alcance. Así un coordinador cuyos municipios
// figuran a nombre de otro (p.ej. Mejía) también aparece y puede filtrarse.
function coordinadoresFiltrables() {
    var visibles = {};
    allData.forEach(function(m) {
        var num = m['numero de municipio'];
        var zona = nameCase(m.coordinador_zona);
        if (zona) visibles[zona] = true;
        coordinatorNames.forEach(function(cn) {
            var sc = coordinatorScopeMap[cn];
            if (sc && sc.has(num)) visibles[cn] = true;
        });
    });
    return Object.keys(visibles).sort();
}

// ===== FILTRO DE ESTATUS DE ESTRUCTURA: "SIN ESTRUCTURA" =====
// Los municipios SIN estructura vienen con `estatus_estructura` vacio (null)
// en data/municipios.json. Para poder filtrarlos desde el mismo desplegable se
// usa un valor centinela (que nunca coincide con un estatus real) con una
// etiqueta visible propia: "Sin estructura".
var ESTATUS_SIN_ESTRUCTURA = '__sin_estructura__';
var ESTATUS_SIN_ESTRUCTURA_LABEL = 'Sin estructura';

// Valor de filtro del estatus de un municipio: el texto real o el centinela.
function estatusFiltroValor(m) {
    var e = (m.estatus_estructura || '').trim();
    return e || 'SE';
}

// Etiqueta visible de un valor de filtro (tags del drawer y chips activos).
function filterValueLabel(key, val) {
    if (key === 'estatus_estructura' && val === ESTATUS_SIN_ESTRUCTURA) {
        return ESTATUS_SIN_ESTRUCTURA_LABEL;
    }
    return val;
}

// Opciones del desplegable "Estatus de Estructura": los estatus reales que
// existen en los datos + la opcion virtual "Sin estructura" (centinela).
function estatusFiltroOpciones() {
    var valores = Array.from(new Set(allData.map(function(m) {
        return estatusFiltroValor(m);
    }))).sort();
    return valores;
}

// Mapa valor -> etiqueta visible para el desplegable de estatus.
function estatusFiltroEtiquetas() {
    return {};
}

// Inicializar filtros (poblar dropdowns)
function initFilters() {
    populateMultiSelect('filter-distrito-local',
        Array.from(new Set(allData.map(m => m.distrito_local))).filter(v => v).sort(),
        'distrito_local');
    populateMultiSelect('filter-distrito-federal',
        Array.from(new Set(allData.map(m => m.distrito_federal))).filter(v => v).sort(),
        'distrito_federal');
    // Estatus reales + la opcion virtual "Sin estructura" (centinela).
    populateMultiSelect('filter-estatus',
        estatusFiltroOpciones(),
        'estatus_estructura',
        estatusFiltroEtiquetas());
    populateMultiSelect('filter-coordinador', coordinadoresFiltrables(), 'coordinador');
}

// optionLabels: mapa opcional valor -> etiqueta visible (por defecto, el valor).
function populateMultiSelect(containerId, options, filterKey, optionLabels) {
    var container = document.getElementById(containerId);
    var optionsList = container.querySelector('.options-list');
    var tagsContainer = container.querySelector('.tags-container');
    var trigger = container.querySelector('.multi-select__trigger');
    var countSpan = container.querySelector('.selected-count');
    var placeholder = container.querySelector('.placeholder');
    var searchBox = container.querySelector('.option-search');

    optionsList.innerHTML = '';
    var labels = optionLabels || {};
    options.forEach(function(opt) {
        var div = document.createElement('div');
        div.className = 'multi-select__option';
        div.innerHTML = '<label class="opt-row"><input type="checkbox" value="' + escapeHtml(opt) + '" data-filter="' + filterKey + '"><span class="opt-label">' + escapeHtml(labels[opt] || opt) + '</span></label>';
        div.querySelector('input').addEventListener('change', onFilterChange);
        optionsList.appendChild(div);
    });

    container.querySelector('.multi-select__options').addEventListener('click', function(e) {
        e.stopPropagation();
    });

        trigger.addEventListener('click', function(e) {
        e.stopPropagation();
        container.querySelector('.multi-select__options').classList.toggle('show');
    });
    if (searchBox) {
        searchBox.addEventListener('input', function(e) {
            // Coincidencia por palabras (AND) en lugar de subcadena contigua:
            // permite escribir "carlos mejia" y encontrar
            // "Carlos Alberto Mejía Covarrubias" (las palabras pueden ir en
            // cualquier orden). Con una sola palabra se comporta igual que antes.
            var tokens = normText(e.target.value).split(/\s+/).filter(Boolean);
            container.querySelectorAll('.multi-select__option').forEach(function(opt) {
                var txt = normText(opt.textContent);
                var visible = tokens.every(function(t) { return txt.indexOf(t) >= 0; });
                opt.style.display = visible ? '' : 'none';
            });
        });
    }
    document.addEventListener('click', function(e) {
        if (!container.contains(e.target) && !container.querySelector('.multi-select__options').classList.contains('show')) {
            return;
        }
        if (!container.contains(e.target)) {
            container.querySelector('.multi-select__options').classList.remove('show');
        }
    });
    container._filterKey = filterKey;
    container._updateTags = function() {
        var selected = activeFilters[filterKey];
        tagsContainer.innerHTML = '';
        selected.forEach(function(val) {
            var tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = filterValueLabel(filterKey, val);
            tag.addEventListener('click', function(e) {
                e.stopPropagation();
                activeFilters[filterKey].delete(val);
                updateFilterUI();
                applyFilters();
            });
            tagsContainer.appendChild(tag);
        });
        var checkboxes = container.querySelectorAll('.options-list input[type="checkbox"]');
        checkboxes.forEach(function(cb) { cb.checked = selected.has(cb.value); });
        countSpan.textContent = selected.size;
        placeholder.textContent = selected.size ? selected.size + ' seleccionados' : 'Seleccionar...';
    };
}


// Actualizar UI de todos los filtros (tags del drawer + chips + badge)
var FILTER_GROUP_LABELS = {
    distrito_local: 'D. Local',
    distrito_federal: 'D. Federal',
    estatus_estructura: 'Estatus',
    coordinador: 'Coordinador'
};

function renderActiveFilterChips() {
    var bar = document.getElementById('active-filters-bar');
    if (!bar) return;
    bar.innerHTML = '';
    var total = 0;
    Object.keys(activeFilters).forEach(function(key) {
        var values = activeFilters[key];
        values.forEach(function(val) {
            total++;
            var chip = document.createElement('span');
            chip.className = 'af-chip';
            chip.innerHTML = '<span class="af-group">' + FILTER_GROUP_LABELS[key] + ':</span>' +
                escapeHtml(filterValueLabel(key, val)) + '<span class="af-x">×</span>';
            chip.title = 'Quitar filtro';
            chip.addEventListener('click', function() {
                activeFilters[key].delete(val);
                updateFilterUI();
                applyFilters();
            });
            bar.appendChild(chip);
        });
    });
    var badge = document.getElementById('menu-badge');
    if (badge) {
        badge.textContent = total;
        badge.classList.toggle('show', total > 0);
    }
}

function updateFilterUI() {
    document.querySelectorAll('.multi-select').forEach(function(container) {
        if (container._updateTags) container._updateTags();
    });
    var total = Object.keys(activeFilters).reduce(function(sum, k) { return sum + activeFilters[k].size; }, 0);
    document.getElementById('clear-all-filters').style.display = total > 0 ? 'flex' : 'none';
    renderActiveFilterChips();
}

// Cambio en checkbox de filtro
function onFilterChange(e) {
    var cb = e.target;
    var key = cb.getAttribute('data-filter');
    var val = cb.value;
    if (cb.checked) { activeFilters[key].add(val); }
    else { activeFilters[key].delete(val); }
    updateFilterUI();
    applyFilters();
}

// Limpiar todos los filtros
document.getElementById('clear-all-filters').addEventListener('click', function() {
    Object.keys(activeFilters).forEach(function(k) { activeFilters[k].clear(); });
    document.querySelectorAll('.multi-select__options').forEach(function(o) { o.classList.remove('show'); });
    updateFilterUI();
    applyFilters();
});

// Aplicar filtros a los datos
function applyFilters() {
    filteredData = allData.filter(function(m) {
        if (activeFilters.distrito_local.size > 0 && !activeFilters.distrito_local.has(m.distrito_local)) return false;
        if (activeFilters.distrito_federal.size > 0 && !activeFilters.distrito_federal.has(m.distrito_federal)) return false;
        if (activeFilters.estatus_estructura.size > 0 && !activeFilters.estatus_estructura.has(estatusFiltroValor(m))) return false;
        if (activeFilters.coordinador.size > 0 && !municipioEnCoordinadoresSeleccionados(m, activeFilters.coordinador)) return false;
        return true;
    });
    // Orden: municipios con comentarios (aprobados o pendientes según rol) primero, luego alfabético
    filteredData.sort(function(a, b) {
        var numA = a['numero de municipio'];
        var numB = b['numero de municipio'];
        var statsA = (typeof getMuniCommentStats === 'function') ? getMuniCommentStats(numA) : { total: 0, pending: 0, newestTimestamp: 0, newestActivity: 0 };
        var statsB = (typeof getMuniCommentStats === 'function') ? getMuniCommentStats(numB) : { total: 0, pending: 0, newestTimestamp: 0, newestActivity: 0 };

        // Municipios con comentarios PENDIENTES DE APROBACION SIEMPRE van primero,
        // incluso si ya fueron vistos, para evitar perderlos de vista.
        var hasPendingA = statsA.pending > 0 ? 1 : 0;
        var hasPendingB = statsB.pending > 0 ? 1 : 0;
        if (hasPendingA !== hasPendingB) {
            return hasPendingB - hasPendingA;
        }

        // Solo suben a la cima los municipios con comentarios que AÚN NO han sido vistos.
        // Una vez vistos (y sin pendientes), vuelven a su lugar (orden alfabético).
        var hasA = (statsA.total > 0 && !isMuniCommentsVisto(numA, statsA)) ? 1 : 0;
        var hasB = (statsB.total > 0 && !isMuniCommentsVisto(numB, statsB)) ? 1 : 0;

        // Municipios con comentarios pendientes de ver van primero
        if (hasA !== hasB) {
            return hasB - hasA;
        }

        // Si ambos tienen comentarios:
        if (hasA && hasB) {
            // Luego el más recientemente comentado primero
            if (statsA.newestTimestamp !== statsB.newestTimestamp) {
                return statsB.newestTimestamp - statsA.newestTimestamp;
            }
        }

        // Orden alfabético secundario por nombre de municipio
        return (a.municipio || '').localeCompare(b.municipio || '', 'es', { sensitivity: 'base' });
    });
        visibleCount = 20;
    renderList();
}


    // ===== DETAIL VIEW =====
function getTableKeys() {
    if (filteredData.length === 0) return [];
    return Object.keys(filteredData[0]).filter(function(k) {
        return ['metricas', 'etiquetas', 'metadata', 'votos_partidos'].indexOf(k) === -1;
    });
}

var tableSearchTerm = '';
var personSearchTerm = '';
var visibleCount = 20;

// Normaliza texto: minúsculas + sin acentos (búsqueda tolerante)
function normText(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// ===== MAPEOS Y FORMATOS =====
// ESTATUS DE ESTRUCTURA: el Excel nuevo trae el nombre completo
// ("Comité Directivo Municipal", "Delegación Municipal", "Comisión Organizadora").
// Se clasifica por palabra clave para no depender del acento ni del orden.
var ESTATUS_COLORES = [
    ['directivo',    'b-cdm'],   // Comité Directivo Municipal  (verde)
    ['delegacion',   'b-dm'],    // Delegación Municipal        (naranja)
    ['organizadora', 'b-co']     // Comisión Organizadora       (azul)
];
function estatusClass(v) {
    var s = normText(v || '');
    if (!s) return 'none';
    for (var i = 0; i < ESTATUS_COLORES.length; i++) {
        if (s.indexOf(ESTATUS_COLORES[i][0]) >= 0) return ESTATUS_COLORES[i][1];
    }
    return 'b-x';
}
// Clave corta para la tarjeta (el nombre completo va en el titulo y el detalle)
var ESTATUS_CORTO = [
    ['directivo',      'CDM'],
    ['delegacion',     'DM'],
    ['organizadora',   'CO'],
    ['sin estructura', 'SE']
];
function estatusShort(v) {
    var s = normText(v || '');
    if (!s) return 'Sin estatus';
    if (s === 'se') return 'SE';
    for (var i = 0; i < ESTATUS_CORTO.length; i++) {
        if (s.indexOf(ESTATUS_CORTO[i][0]) >= 0) return ESTATUS_CORTO[i][1];
    }
    return String(v).trim();
}
function estatusFull(v) {
    var raw = String(v || '').trim();
    if (!raw) return '';
    if (normText(raw) === 'se') return 'SE · Sin Estructura';
    var short = estatusShort(raw);
    return short !== raw ? short + ' · ' + raw : raw;
}

// En data/municipios.json los porcentajes ya vienen SIEMPRE en porcentaje real
// (0-100): build-data.js decide la unidad de cada numero leyendo el formato de la
// celda en el Excel, asi que aqui no hay que escalar nada. Ojo: un 0.39 guardado
// en el JSON es 0.39%, no 39%.
function pctValue(v) {
    var n = Number(v);
    if (v === null || v === undefined || v === '' || !isFinite(n)) return null;
    return n;
}
function formatPct(v) {
    var p = pctValue(v);
    if (p === null) return '\u2014';
    return (Math.round(p * 100) / 100).toLocaleString('es-MX') + '%';
}

// Formatea fechas con guiones DD-MM-YYYY (ej. 09-10-2028).
// Tolera fechas ISO (YYYY-MM-DD), números seriales de Excel (ej. 47035),
// fechas con diagonales (DD/MM/YYYY) y objetos Date.
function formatDate(v) {
    if (v === null || v === undefined || v === '') return '';
    if (v instanceof Date && !isNaN(v.getTime())) {
        var dy = (v.getUTCDate() < 10 ? '0' : '') + v.getUTCDate();
        var dm = (v.getUTCMonth() + 1 < 10 ? '0' : '') + (v.getUTCMonth() + 1);
        return dy + '-' + dm + '-' + v.getUTCFullYear();
    }
    var s = String(v).trim();
    if (!s) return '';

    // Si viene como número serial de Excel (ej. 47035 o "47035")
    var num = Number(s);
    if (!isNaN(num) && num > 1000 && num < 100000) {
        if (typeof XLSX !== 'undefined' && XLSX.SSF && XLSX.SSF.parse_date_code) {
            var p = XLSX.SSF.parse_date_code(num);
            if (p) {
                var pd = (p.d < 10 ? '0' : '') + p.d;
                var pm = (p.m < 10 ? '0' : '') + p.m;
                return pd + '-' + pm + '-' + p.y;
            }
        }
        var ms = Math.round((num - 25569) * 86400 * 1000);
        var dt = new Date(ms);
        if (!isNaN(dt.getTime())) {
            var sdy = (dt.getUTCDate() < 10 ? '0' : '') + dt.getUTCDate();
            var sdm = (dt.getUTCMonth() + 1 < 10 ? '0' : '') + (dt.getUTCMonth() + 1);
            return sdy + '-' + sdm + '-' + dt.getUTCFullYear();
        }
    }

    // Si viene en formato ISO YYYY-MM-DD -> DD-MM-YYYY con guiones
    var isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
        var iy = isoMatch[1];
        var im = (isoMatch[2].length < 2 ? '0' : '') + isoMatch[2];
        var id = (isoMatch[3].length < 2 ? '0' : '') + isoMatch[3];
        return id + '-' + im + '-' + iy;
    }

    // Si ya viene con guiones DD-MM-YYYY
    var dashMatch = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (dashMatch) {
        var dd = (dashMatch[1].length < 2 ? '0' : '') + dashMatch[1];
        var dm2 = (dashMatch[2].length < 2 ? '0' : '') + dashMatch[2];
        return dd + '-' + dm2 + '-' + dashMatch[3];
    }

    // Si viene con diagonales DD/MM/YYYY
    var slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slashMatch) {
        var sd = (slashMatch[1].length < 2 ? '0' : '') + slashMatch[1];
        var sm = (slashMatch[2].length < 2 ? '0' : '') + slashMatch[2];
        var sy = slashMatch[3].length === 2 ? ('20' + slashMatch[3]) : slashMatch[3];
        return sd + '-' + sm + '-' + sy;
    }

    return s;
}

// Etiquetas legibles para la exportación y para el bloque "Otros datos"
var FIELD_LABELS = {
    'numero de municipio': 'N.º de municipio',
    'coordinador_zona': 'Coordinador de zona',
    'prioridad': 'Prioridad',
    'municipio': 'Municipio',
    'secciones_detalle': 'Secciones (detalle)',
    'distrito_local': 'Distrito local',
    'distrito_federal': 'Distrito federal',
    'listado_nominal': 'Listado nominal',
    'secciones': 'Secciones',
    'rutas': 'Rutas',
    'casillas': 'Casillas',
    'total_ediles': 'Total de ediles',
    'votos_2024_locales': 'Votos 2024 (locales)',
    'pct_2024_locales': '% 2024 (locales)',
    'votos_2024_federales': 'Votos 2024 (federales)',
    'pct_2024_federales': '% 2024 (federales)',
    'votos_2025_alcaldes': 'Votos 2025 (alcaldes)',
    'pct_2025': '% 2025',
    'pp_diputado_federal': '(PP) Diputado federal',
    'pp_diputado_local': '(PP) Diputado local',
    'pp_presidente_municipal': '(PP) Presidente municipal',
    'regidores_pan': 'Regidores del PAN',
    'militantes': 'Militantes',
    'consejero_estatal': 'Consejero estatal',
    'estatus_estructura': 'Estatus de estructura',
    'soldados': 'Meta soldados dic (2026)',
    'meta_afiliados': 'Meta afiliados dic (2026)',
    'vigencia': 'Vigencia',
    'presidente_estructura': 'Presidente de estructura',
    'presidente_genero': 'Género presidente',
    'presidente_telefono': 'Teléfono presidente',
    'secretario_general': 'Secretario general',
    'secretario_genero': 'Género secretario',
    'secretario_telefono': 'Teléfono secretario',
    'secretario_fecha_nacimiento': 'Fecha nacimiento secretario'
};
function fieldLabel(k) { return FIELD_LABELS[k] || k; }


// Busqueda global: revisa TODOS los campos de cada municipio (incluye metricas,
// etiquetas y metadata) sin importar el nivel de anidacion.
// - Tolera acentos y mayúsculas ("panuco" encuentra "PÁNUCO")
// - Varios términos separados por espacio: TODOS deben coincadir
//   en algún campo ("01 panuco" o "vitas tlanepantla")
// - Números en varios formatos: 10728, "10,728", 14.8926 o "14,89"
function matchesGlobalSearch(m, term) {
    if (!term) return true;
    var tokens = normText(term).split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;

    function numberMatches(v, token) {
        var s = String(v);
        if (s.includes(token)) return true;
        if (v.toLocaleString('es-MX').toLowerCase().includes(token)) return true;
        if (token.indexOf(',') >= 0) {
            // formato mexicano: "10,728" (miles) o "14,89" (decimal)
            if (s.includes(token.replace(/,/g, ''))) return true;      // 10728
            if (s.includes(token.replace(',', '.'))) return true;      // 14.8926
        }
        return false;
    }

    function valueMatches(v, token) {
        if (v === null || v === undefined) return false;
        if (typeof v === 'number') return numberMatches(v, token);
        if (typeof v === 'string') return normText(v).includes(token);
        if (Array.isArray(v)) return v.some(function(x) { return valueMatches(x, token); });
        if (typeof v === 'object') return Object.keys(v).some(function(k) {
            return normText(k).includes(token) || valueMatches(v[k], token);
        });
        return false;
    }

    return tokens.every(function(token) { return valueMatches(m, token); });
}

// Busqueda de nombres: solo municipio + personas.
// Revisa nombre del municipio, coordinador de zona, presidente y secretario
// (nombre, telefono), regidores del PAN, consejero estatal y los candidatos
// tras el guion de (PP) diputado local/federal y (PP) presidente municipal.
// Los terminos separados por espacio deben coincidir TODOS (AND) dentro del
// MISMO campo de persona ("garcia lopez" encuentra "JUAN GARCIA LOPEZ").
function matchesNamesSearch(m, term) {
    if (!term) return true;
    var tokens = normText(term).split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;

    // De "MORENA - VERDE - PT - Tania Maria Cruz Mejia" saca el nombre del
    // candidato (lo que va tras el ultimo guion); si no hay guion, todo.
    function candidateName(v) {
        var s = String(v == null ? '' : v);
        var i = s.lastIndexOf('-');
        return (i >= 0 ? s.slice(i + 1) : s).trim();
    }

    var fields = [
        m.municipio,
        m.coordinador_zona,
        m.presidente_estructura,
        m.presidente_telefono,
        m.secretario_general,
        m.secretario_telefono,
        m.regidores_pan,
        m.consejero_estatal,
        candidateName(m.pp_diputado_local),
        candidateName(m.pp_diputado_federal),
        candidateName(m.pp_presidente_municipal)
    ];

    var hay = fields.map(function(f) { return normText(f || ''); });
    return hay.some(function(h) {
        return tokens.every(function(token) { return h.indexOf(token) >= 0; });
    });
}

function escapeHtml(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Normaliza un nombre de persona: primera letra mayuscula y el resto minusculas
// por cada palabra (ej. "FELIPE LOPEZ" -> "Felipe Lopez", "MARIA DEL CARMEN" -> "Maria Del Carmen").
function nameCase(s) {
    if (s == null) return '';
    return String(s)
        .trim()
        .split(/\s+/)
        .map(function(p) {
            if (!p) return '';
            return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
        })
        .join(' ');
}

// Extrae solo el nombre de una cadena tipo "PARTIDO - Nombre Apellido" y lo normaliza.
// Si no hay guion, devuelve toda la cadena normalizada.
function personName(v) {
    var s = String(v == null ? '' : v);
    var i = s.lastIndexOf('-');
    var nombre = (i >= 0 ? s.slice(i + 1) : s).trim();
    return nameCase(nombre);
}

// Devuelve "PARTIDO - Nombre" para mostrar el nombre junto con su partido político.
// Ejemplo: "MORENA - Ramon Diaz Avila" -> "MORENA - Ramon Diaz Avila"
// Si no hay guion, devuelve la cadena normalizada completa.
function personParty(v) {
    var s = String(v == null ? '' : v);
    var i = s.lastIndexOf('-');
    if (i < 0) return nameCase(s.trim());
    var partido = s.slice(0, i).trim();
    var nombre = nameCase(s.slice(i + 1).trim());
    return partido + ' - ' + nombre;
}

function formatNum(v) {
    return (typeof v === 'number') ? v.toLocaleString('es-MX') : '\u2014';
}

function renderList() {
    var listEl = document.getElementById('muni-list');
    var loadBtn = document.getElementById('load-more-btn');
    listEl.innerHTML = '';
    // Coordinador: solo la busqueda general (sobre SUS municipios).
    var data = filteredData.filter(function(m) {
        if (!matchesGlobalSearch(m, tableSearchTerm)) return false;
        if (fortaSoloBusquedaGeneral) return true;
        return matchesNamesSearch(m, personSearchTerm);
    });

    if (data.length === 0) {
        listEl.innerHTML = '<div class="list-empty">' + (fortaSinMunicipios
            ? 'Tu cuenta no tiene municipios asignados. Contacta al administrador.'
            : 'No se encontraron municipios con los criterios seleccionados.') + '</div>';
        loadBtn.style.display = 'none';
    } else {
        data.slice(0, visibleCount).forEach(function(m) {
            var est = (m.estatus_estructura || '').trim();
            var muniNum = m['numero de municipio'];
            var card = document.createElement('div');
            card.className = 'muni-card';
            card.setAttribute('data-muni-num', muniNum);

            var pillHtml = getMuniCardCommentPillHtml(muniNum);
            var estTitle = normText(est) === 'se' ? 'Sin estructura' : (est || 'Sin estatus de estructura');

            card.innerHTML =
                '<div class="muni-card__head">' +
                    '<span class="muni-card__name">' + escapeHtml(m.municipio || 'Sin nombre') + '</span>' +
                    pillHtml +
                    '<span class="muni-card__badge ' + estatusClass(est) + '" title="' + escapeHtml(estTitle) + '">' + escapeHtml(estatusShort(est)) + '</span>' +
                '</div>' +
                '<div class="muni-card__districts">DL: <em>' + escapeHtml(m.distrito_local || '\u2014') + '</em> &nbsp;·&nbsp; DF: <em>' + escapeHtml(m.distrito_federal || '\u2014') + '</em></div>';
            card.addEventListener('click', function() { openDetail(m['numero de municipio'], m); });
            listEl.appendChild(card);
        });

        if (data.length > visibleCount) {
            loadBtn.style.display = 'inline-flex';
            loadBtn.innerHTML = '<i data-lucide="chevrons-down" style="width:14px;height:14px;"></i> Mostrar más (' + (data.length - visibleCount) + ' restantes)';
        } else {
            loadBtn.style.display = 'none';
        }
    }
    var countLabel = document.getElementById('subtitle');
    if (countLabel) {
        var busca = [];
        if (tableSearchTerm) busca.push('general: "' + tableSearchTerm + '"');
        if (personSearchTerm) busca.push('nombres: "' + personSearchTerm + '"');
        setSubtitle(data.length + ' municipios' + (busca.length ? ' (búsqueda ' + busca.join(' + ') + ')' : '') + ' · ' + allData.length + ' totales');
    }
    try { if (lucide && typeof lucide.createIcons === 'function') { lucide.createIcons(); } } catch(e) {}
}


// ===== VISTA DE DETALLE =====
function detailItem(label, value, cls, full) {
    var display = (value === null || value === undefined || value === '') ? '\u2014' : value;
    return '<div class="detail-item' + (full ? ' full' : '') + '">' +
        '<div class="dt-label">' + label + '</div>' +
        '<div class="dt-value ' + (cls || '') + '">' + escapeHtml(display) + '</div>' +
    '</div>';
}

// Lista de localidades del municipio como DESPLEGABLE: queda OCULTA hasta que
// el usuario hace clic (si no, la lista larga alargaba el detalle). Al pintar:
//   - se quita la clave numerica del PEL ("1. ACAJETE" -> "ACAJETE");
//   - se quita el numero romano final de seccion (I, II, III, IV) cuando va
//     suelto ("URSULO GALVAN II" -> "URSULO GALVAN"), respetando el parentesis
//     ("ZACATE COLORADO II (FRATERNIDAD)" -> "ZACATE COLORADO (FRATERNIDAD)");
//   - si el romano hacia que la MISMA localidad apareciera dos veces en el
//     municipio (base + variante), se muestra UNA sola vez (ALAMO TEMAPACHE:
//     URSULO GALVAN / URSULO GALVAN II -> un URSULO GALVAN).
// NO se colapsan nombres identicos SIN romano: son localidades distintas y se
// muestran todas. El valor original (con clave y romano) sigue intacto en
// secciones_detalle para la busqueda/exportacion; aqui solo se pinta distinto.
// Se usa <details>/<summary> nativo: se despliega al dar clic sin JS.
function parseLocalidades(detalle) {
    var raw = String(detalle || '').trim();
    if (!raw) return [];
    var items = raw.split('|').map(function(t) {
        return t.trim().replace(/^\d+\.\s*/, '');   // quita la clave inicial
    }).filter(Boolean);
    // quita UN numero romano final suelto (respeta parentesis y fin de cadena)
    var limpios = items.map(function(n) {
        return n.replace(/\s+(?:IV|III|II|I)(?=\s*(?:\(|$))/, '').trim();
    });
    // un nombre colapsa si alguna de sus entradas perdio el romano (existe la
    // base Y la variante en este municipio); esas se muestran una sola vez.
    var col = {};
    limpios.forEach(function(l, i) { if (items[i] !== l) col[l] = true; });
    var vistos = {};
    var nombres = [];
    limpios.forEach(function(l) {
        if (col[l]) { if (!vistos[l]) { vistos[l] = 1; nombres.push(l); } }
        else { nombres.push(l); }
    });
    return nombres;
}

function renderLocalidadesPanel(muniNum, detalle) {
    var nombres = parseLocalidades(detalle);
    var out = '<div class="localidades-panel" id="localidades-panel-' + muniNum + '">';
    out += '<div class="localidades-panel__title"><i data-lucide="map"></i>Localidades (' + nombres.length + ')</div>';
    out += '<div class="localidades-panel__content">';
    if (!nombres.length) {
        out += '<div class="comments-empty">Sin localidades registradas.</div>';
    } else {
        out += '<div class="loc-list">';
        nombres.forEach(function(n, i) {
            out += '<div class="loc-pill"><span class="loc-num">' + (i + 1) + '</span>' + escapeHtml(n) + '</div>';
        });
        out += '</div>';
    }
    out += '</div></div>';
    return out;
}

// Lista compacta/discreta (Regidores, Consejero): mismo desplegable que
// Localidades pero en version mini. El valor viene como "A - B - C" o
// "A, B, C"; se parte en nombres y se pinta en pills numeradas dentro de un
// <details> cerrado. Sin valor muestra el MISMO boton plegado pero atenuado
// (dim) con contador 0 y sin lista.
function detailPeopleList(label, raw, icon) {
    var txt = String(raw || '').trim();
    if (!txt) {
        var out = '<div class="detail-item full loc-details people-details people-empty">';
        out += '<details>';
        out += '<summary class="loc-toggle people-toggle"><i data-lucide="' + icon + '"></i><span class="loc-toggle__t">' + label + '</span> <span class="loc-count">0</span></summary>';
        out += '</details></div>';
        return out;
    }
    var nombres = txt.split(/\s*[|,;]\s*|\s+-\s+/).map(function(t) { return t.trim(); }).filter(Boolean);
    if (!nombres.length) nombres = [txt];
    var out = '<div class="detail-item full loc-details people-details">';
    out += '<details>';
    out += '<summary class="loc-toggle people-toggle"><i data-lucide="' + icon + '"></i><span class="loc-toggle__t">' + label + '</span> <span class="loc-count">' + nombres.length + '</span></summary>';
    out += '<div class="loc-list">';
    nombres.forEach(function(n, i) { out += '<div class="loc-pill"><span class="loc-num">' + (i + 1) + '</span>' + escapeHtml(nameCase(n)) + '</div>'; });
    out += '</div></details></div>';
    return out;
}

// Normaliza un telefono para enlaces tel: / WhatsApp (solo digitos, +52 si son 10)
function phoneTel(phone) {
    if (!phone) return '';
    var d = String(phone).replace(/\D/g, '');
    if (d.length === 10) return '+52' + d;
    if (d.length === 11 && d.charAt(0) === '1') return '+' + d;
    if (d.length > 0) return '+' + d;
    return '';
}
function phoneWa(phone) { var t = phoneTel(phone).replace(/\+/g, ''); return t; }
// Abre el menu Marcar / WhatsApp para el numero tocado
function openCallSheet(name, phone, tel) {
    var ov = document.getElementById('call-sheet-overlay');
    if (!ov) { if (tel) window.location.href = 'tel:' + tel; return; }
    var nEl = document.getElementById('call-sheet-name');
    var pEl = document.getElementById('call-sheet-num');
    var tEl = document.getElementById('call-sheet-tel');
    var wEl = document.getElementById('call-sheet-wa');
    if (nEl) nEl.textContent = name || 'Contacto';
    if (pEl) pEl.textContent = phone || '';
    if (tEl) tEl.href = tel ? ('tel:' + tel) : '#';
    if (wEl) wEl.href = tel ? ('https://wa.me/' + String(tel).replace(/\+/g, '')) : '#';
    ov.classList.add('open');
    try { if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') { lucide.createIcons(); } } catch(e) {}
}
function closeCallSheet() {
    var ov = document.getElementById('call-sheet-overlay');
    if (ov) ov.classList.remove('open');
}

function openDetail(id, municipioObj, autoOpenComments) {
    var m = municipioObj || allData.find(function(x) {
        return x['numero de municipio'] === id ||
               String(x['numero de municipio']) === String(id) ||
               (Number(x['numero de municipio']) === Number(id) && !isNaN(Number(id))) ||
               (x.municipio && id && String(x.municipio).toLowerCase().trim() === String(id).toLowerCase().trim());
    });
    if (!m) return;
    var content = document.getElementById('detail-content');
    var est = (m.estatus_estructura || '').trim();

    var html = '';
    var jsMun = String(m.municipio || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    var muniNum = m['numero de municipio'];
    window.__fortaActiveMuniNum = muniNum;
    var estBadgeCls = estatusClass(est);

    // ── HERO ──
    html += '<div class="detail-hero">';
    html += '<div class="detail-hero-main">';
    html += '<div class="detail-hero-txt">';
        html += '<div class="detail-title">' + escapeHtml(m.municipio || 'Sin nombre') + '</div>';
    html += '<div class="detail-sub">';
    if (est) {
        html += '<span class="hero-status-badge ' + estBadgeCls + '">' + escapeHtml(estatusFull(est)) + '</span>';
    } else {
        html += '<span style="opacity:.7">Sin estatus de estructura</span>';
    }
    html += '</div>';
    html += '</div>';
    html += '</div>';

    // Chips de distrito
    html += '<div class="detail-hero-chips">';
    if (m.distrito_local)   html += '<span class="hero-chip"><i data-lucide="landmark" style="width:9px;height:9px;"></i>DL: ' + escapeHtml(String(m.distrito_local)) + '</span>';
    if (m.distrito_federal) html += '<span class="hero-chip"><i data-lucide="flag" style="width:9px;height:9px;"></i>DF: ' + escapeHtml(String(m.distrito_federal)) + '</span>';
    if (m.coordinador_zona) html += '<span class="hero-chip"><i data-lucide="user-round-cog" style="width:9px;height:9px;"></i>' + escapeHtml(nameCase(m.coordinador_zona)) + '</span>';
    html += '</div>';

    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var userRol = sess ? String(sess.rol || '').toLowerCase().trim() : 'consulta';
    var allExistingComments = loadComments(muniNum);
    var visibleComments = allExistingComments.filter(function(c) {
        if (c.estado === 'rechazado') return false;
        return (typeof puedeVerComentario === 'function') ? puedeVerComentario(sess, c) : true;
    });
    var isAdminUser = (typeof puedeAprobarComentarios === 'function') && puedeAprobarComentarios(userRol);
    var pendingAdminCount = isAdminUser ? allExistingComments.filter(function(c) { return c.estado === 'pendiente'; }).length : 0;

    var cCountLabel = '';
    if (pendingAdminCount > 0) {
        cCountLabel = ' (' + visibleComments.length + ' · ' + pendingAdminCount + ' pend.)';
    } else if (visibleComments.length > 0) {
        cCountLabel = ' (' + visibleComments.length + ')';
    }

    // Barra de acciones: Mapa · Localidades · Comentarios
    html += '<div class="hero-actions">';
    html += '<button type="button" class="hero-action-btn" onclick="verUbicacion(\'' + jsMun + '\')" title="Ver en Google Maps">'
          + '<i data-lucide="map-pin"></i>Mapa</button>';
    html += '<button type="button" class="hero-action-btn btn-localidades" id="btn-loc-' + muniNum + '" '
          + 'onclick="toggleLocalidades(' + muniNum + ')" title="Ver localidades">'
          + '<i data-lucide="map"></i>Localidades</button>';
    html += '<button type="button" class="hero-action-btn btn-comments" id="btn-comments-' + muniNum + '" '
          + 'onclick="toggleComments(' + muniNum + ')" title="Comentarios">'
          + '<i data-lucide="message-circle"></i><span id="btn-comments-label-' + muniNum + '">Comentarios' + cCountLabel + '</span></button>';
    html += '</div>';
    html += '</div>'; // .detail-hero

    // ── PANELES DESPLEGABLES DEL HERO (ocultos por defecto) ──
    html += renderLocalidadesPanel(muniNum, m.secciones_detalle);

    // ── PANEL DE COMENTARIOS (oculto por defecto) ──
    var canAddComment = (typeof puedeComentar === 'function') ? puedeComentar(userRol, muniNum) : false;
    var commentInputBlockHtml = '';
    if (canAddComment) {
        var placeholderText = (userRol === 'admin' || userRol === 'presidenta' || userRol === 'presidente')
            ? 'Escribe una nota institucional sobre este municipio…'
            : 'Escribe un reporte de trabajo (pasará a revisión del administrador)…';
        commentInputBlockHtml = '<div class="comment-input-row">'
            + '<textarea id="comment-input-' + muniNum + '" placeholder="' + escapeHtml(placeholderText) + '" rows="2" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();addComment(' + muniNum + ');}"></textarea>'
            + '<button type="button" class="comment-send-btn" onclick="addComment(' + muniNum + ')" title="Enviar comentario"><i data-lucide="send"></i></button>'
            + '</div>';
    } else {
        var noticeText = (userRol === 'consulta' || userRol === 'consulta_g20')
            ? 'Tu perfil de Consulta tiene acceso de solo lectura para los comentarios.'
            : 'Este municipio no está asignado a tu zona de trabajo para publicar notas.';
        commentInputBlockHtml = '<div class="comment-permission-notice"><i data-lucide="shield-alert"></i><span>' + escapeHtml(noticeText) + '</span></div>';
    }

    html += '<div class="comments-panel" id="comments-panel-' + muniNum + '">';
    html += '<div class="comments-panel__title" id="comments-title-' + muniNum + '"><i data-lucide="message-circle"></i>Notas y comentarios' + cCountLabel + '</div>';
    html += commentInputBlockHtml;
    html += '<div class="comments-list" id="comments-list-' + muniNum + '">';
    html += '<div class="comments-empty">Sin comentarios aún.</div>';
    html += '</div>';
    html += '</div>';

    // ── SECCIÓN 1: VOTACIONES ──
    // Pasteles de votos por partido (una rebanada por partido en su color).
    // Fuente: SEE. El total del pastel es data.total (votos a partidos).
    var vp = m.votos_partidos || {};
    html += '<div class="detail-section ds-votaciones">';
    html += '<h3><span class="sec-icon si-vote"><i data-lucide="pie-chart"></i></span>Votaciones · Votos por partido</h3>';
    html += '<div class="chart-hero pie-hero" data-pie-track>';
    ORDEN_VOTACIONES.forEach(function(et, i) {
        var v = vp[et];
        var cid = 'pie-' + i + '-' + m['numero de municipio'];
        html += '<div class="chart-pie-card">';
        html += '<div class="chart-pie-label">' + et + '<br>' + formatNum(v ? v.total : 0) + ' votos a partidos</div>';
        html += '<canvas class="chart-pie" id="' + cid + '"></canvas>';
        html += '<div class="chart-pie-legend">';
        if (v && v.barras && v.total) {
            v.barras.slice().sort(function(a, b) { return b.votos - a.votos; }).forEach(function(b) {
                var col = PARTIDO_COLOR[b.partido] || '#7a8aa8';
                html += '<span class="bl-item" style="--c:' + col + '">' + escapeHtml(b.partido) + ' <b>' + b.pct.toFixed(1) + '%</b></span>';
            });
        } else {
            html += '<span class="bl-item">Sin datos</span>';
        }
        html += '</div></div>';
    });
    html += '</div>';
    html += '<div class="pie-dots" data-pie-dots><i class="on"></i><i></i><i></i></div>';
    html += '</div>';

    // Genero legible (el Excel trae "F"/"M")
    function generoLabel(g) {
        var s = normText(g);
        return s === 'f' ? 'Femenino' : (s === 'm' ? 'Masculino' : (g || ''));
    }
    // Fila de contacto — diseño compacto para móvil (tarjeta con icono de rol)
    function contactRow(role, name, gender, phone) {
        var tel = phoneTel(phone || '');
        var safeName = escapeHtml(nameCase(name) || 'Sin asignar');
        var safePhone = escapeHtml((phone || '').replace(/\s+/g, ''));
        var jsName = String(name || role).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        var jsPhone = String(phone || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        var roleLower = normText(role);
        var iconName, roleClass;
        if (roleLower.indexOf('presidente') >= 0) { iconName = 'user-round'; roleClass = 'role-presidente'; }
        else if (roleLower.indexOf('secretario') >= 0) { iconName = 'notebook-pen'; roleClass = 'role-secretario'; }
        else if (roleLower.indexOf('sindico') >= 0 || roleLower.indexOf('síndico') >= 0) { iconName = 'scale'; roleClass = 'role-sindico'; }
        else { iconName = 'users'; roleClass = 'role-regidor'; }
        var out = '<div class="contact-row">';
        out += '<span class="contact-row__icon ' + roleClass + '"><i data-lucide="' + iconName + '"></i></span>';
        out += '<span class="contact-row__txt">';
        out += '<span class="contact-role">' + escapeHtml(role) + (gender ? ' · ' + escapeHtml(gender) : '') + '</span>';
        out += '<span class="contact-name">' + safeName + '</span>';
        out += '</span>';
        if (tel) {
            out += '<button type="button" class="contact-phone" onclick="openCallSheet(\'' + jsName + '\',\'' + jsPhone + '\',\'' + escapeHtml(tel) + '\')">'
                 + '<i data-lucide="phone"></i>'
                 + '<span class="contact-phone__num">' + safePhone + '</span>'
                 + '</button>';
        } else {
            out += '<span class="contact-nophone">Sin núm.</span>';
        }
        out += '</div>';
        return out;
    }

    // ── helper: fila de dato con icono ──
    function infoRow(icon, iconCls, label, value, isBig, isFull) {
        var valCls = isBig ? 'big' : ((value === '' || value === '—' || value == null) ? 'dim' : '');
        var display = (value === null || value === undefined || value === '') ? '—' : value;
        return '<div class="info-row' + (isFull ? ' full' : '') + '">'
            + '<span class="info-row__icon ' + iconCls + '"><i data-lucide="' + icon + '"></i></span>'
            + '<span class="info-row__txt">'
            + '<span class="info-row__label">' + escapeHtml(label) + '</span>'
            + '<span class="info-row__value ' + valCls + '">' + escapeHtml(String(display)) + '</span>'
            + '</span></div>';
    }

    // helper: encabezado de sección con icono y badge opcional
    function secHeader(icon, iconCls, title, badge) {
        return '<h3><span class="sec-icon ' + iconCls + '"><i data-lucide="' + icon + '"></i></span>'
            + escapeHtml(title)
            + (badge != null ? '<span class="sec-badge">' + badge + '</span>' : '')
            + '</h3>';
    }

    // ── SECCIÓN 2: ORGANIZACIÓN PARTIDISTA ──
    // Orden: contactos dirigentes → info general → expandible consejeros
    var vigenciaFmt = formatDate(m.vigencia);
    var presTel0 = m.presidente_telefono || '';
    var secTel0  = m.secretario_telefono || '';
    var consejero = m.consejero_estatal || '';
    html += '<div class="detail-section ds-org">';
    html += secHeader('network', 'si-org', 'Organización partidista', null);
    // 2a) Contactos: Presidente y Secretario
    html += '<div class="contact-list sec-contacts">';
    html += contactRow('Presidente de estructura', m.presidente_estructura || '', '', presTel0);
    html += contactRow('Secretario general', m.secretario_general || '', '', secTel0);
    html += '</div>';
    // 2b) Info general
    html += '<div class="info-list sec-info">';
    html += infoRow('user-round-cog', 'ii-green', 'Coordinador de zona', nameCase(m.coordinador_zona) || null, false, true);
    html += infoRow('shield-check', 'ii-blue', 'Estatus de estructura', est ? estatusFull(est) : null, false, true);
    html += infoRow('calendar-check', 'ii-teal', 'Vigencia de la estructura', vigenciaFmt || null, false, true);
    html += infoRow('target', 'ii-amber', 'Meta soldados dic (2026)', m.soldados != null ? formatNum(m.soldados) : null, m.soldados != null, true);
    html += infoRow('users-round', 'ii-purple', 'Meta afiliados dic (2026)', m.meta_afiliados != null ? formatNum(m.meta_afiliados) : null, m.meta_afiliados != null, true);
    html += '</div>';
    // 2c) Expandible: Consejeros
    if (consejero) html += detailPeopleList('Consejero estatal', consejero, 'badge-check');
    html += '</div>';

    // ── SECCIÓN 3: ELECTORAL ──
    html += '<div class="detail-section ds-electoral">';
    html += secHeader('check-square', 'si-electoral', 'Electoral', null);
    html += '<div class="info-grid">';
    html += infoRow('users', 'ii-blue', 'Listado Nominal', formatNum(m.listado_nominal), true);
    html += infoRow('layers', 'ii-sky', 'Secciones', formatNum(m.secciones), true);
    html += infoRow('square', 'ii-teal', 'Casillas', formatNum(m.casillas), true);
    html += infoRow('route', 'ii-green', 'Rutas', m.rutas != null ? formatNum(m.rutas) : null, m.rutas != null);
    html += infoRow('award', 'ii-purple', 'Total de Ediles', m.total_ediles != null ? formatNum(m.total_ediles) : null, m.total_ediles != null);
    html += infoRow('id-card', 'ii-amber', 'Militantes', m.militantes != null ? formatNum(m.militantes) : null, m.militantes != null);
    html += infoRow('landmark', 'ii-blue', 'Distrito Local', m.distrito_local || null, false, false);
    html += infoRow('flag', 'ii-sky', 'Distrito Federal', m.distrito_federal || null, false, false);
    html += '</div></div>';

    // ── SECCIÓN 4: GOBIERNO ──
    // Orden: contactos Síndico/Regidores → datos PP (diputados, presidente municipal)
    var ppFed = m.pp_diputado_federal || '';
    var ppLoc = m.pp_diputado_local || '';
    var ppPre = m.pp_presidente_municipal || '';
    var hasSindicos  = Array.isArray(m.sindicos)  && m.sindicos.length > 0;
    var hasRegidores = Array.isArray(m.regidores) && m.regidores.length > 0;
    var hasGobInfo   = ppFed || ppLoc || ppPre || hasSindicos || hasRegidores;
    if (hasGobInfo) {
        html += '<div class="detail-section ds-gobierno">';
        html += secHeader('gavel', 'si-gov', 'Gobierno', null);
        // 4a) Datos PP (nombres)
        if (ppPre || ppFed || ppLoc) {
            html += '<div class="info-list sec-info">';
            if (ppPre) html += infoRow('star',     'ii-amber',  '(PP) Presidente Municipal',   personParty(ppPre), false, true);
            if (ppFed) html += infoRow('globe',    'ii-blue',   '(PP) Diputado Federal',      personParty(ppFed), false, true);
            if (ppLoc) html += infoRow('landmark', 'ii-purple', '(PP) Diputado Local',         personParty(ppLoc), false, true);
            html += '</div>';
        }
        // 4b) Contactos: Síndico y Regidores
        if (hasSindicos || hasRegidores) {
            html += '<div class="contact-list sec-contacts">';
            if (hasSindicos) {
                m.sindicos.forEach(function(s) {
                    var name  = (typeof s === 'string') ? s : (s.nombre || s.name || '');
                    var phone = (typeof s === 'string') ? '' : (s.telefono || s.phone || '');
                    html += contactRow('Síndico', name, '', phone);
                });
            }
            if (hasRegidores) {
                m.regidores.forEach(function(r) {
                    var name  = (typeof r === 'string') ? r : (r.nombre || r.name || '');
                    var phone = (typeof r === 'string') ? '' : (r.telefono || r.phone || '');
                    var rid   = (typeof r === 'string') ? '' : (r.identificador || r.id || '');
                    html += contactRow('Regidor' + (rid ? ' ' + rid : ''), name, '', phone);
                });
            }
            html += '</div>';
        }
        html += '</div>';
    }

    html += '<div class="detail-footer">' +
        '<span>Plataforma Forta 2026</span>' +
        '<span class="detail-footer-sep">·</span>' +
        '<span>Municipio ' + m['numero de municipio'] + ' de 212</span>' +
        '</div>';

    content.innerHTML = html;
    document.getElementById('detail-overlay').classList.add('open');
    document.body.style.overflow = 'hidden';
    renderCommentsList(m['numero de municipio']);
    if (autoOpenComments) {
        toggleComments(m['numero de municipio']);
    }
    try { if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') { lucide.createIcons(); } } catch(e) {}

    // Dibujar los 3 pasteles por partido (uno por votacion, tras tener el canvas en el DOM)
    var vp = m.votos_partidos || {};
    ORDEN_VOTACIONES.forEach(function(et, i) {
        renderDetailPie('pie-' + i + '-' + m['numero de municipio'], vp[et]);
    });

    // Carrusel movil (<=640px): las graficas se deslizan y se AUTO-CENTRAN solas.
    // Sencillo, sin clones ni teleports.
    // - Auto-play: avanza una tarjeta cada 3.2s y, al pasar de la ultima,
    //   vuelve a la primera. Los puntitos siguen siempre la tarjeta centrada.
    // - Al tocar se pausa; al soltar el dedo la tarjeta mas cercana se centra
    //   con una animacion suave (easing). En escritorio van las 3 en fila.
    try {
        var mq = window.matchMedia ? window.matchMedia('(max-width:640px)') : { matches: false };
        var track = content.querySelector('[data-pie-track]');
        var dotsBox = content.querySelector('[data-pie-dots]');
        if (mq.matches && track && dotsBox) {
            var dots = dotsBox.querySelectorAll('i');
            var cards = track.querySelectorAll('.chart-pie-card');
            var n = cards.length;
            if (n && dots.length) {
                var idx = 0;   // tarjeta actualmente centrada

                // Centro en px de scroll que deja la tarjeta k centrada.
                var centerOf = function(k) {
                    if (k < 0) k = 0;
                    if (k > n - 1) k = n - 1;
                    var tb = track.getBoundingClientRect();
                    var cb = cards[k].getBoundingClientRect();
                    var target = (cb.left - tb.left + track.scrollLeft) + cb.width / 2 - track.clientWidth / 2;
                    var max = track.scrollWidth - track.clientWidth;
                    if (target < 0) target = 0;
                    if (target > max) target = max;
                    return target;
                };
                // Tarjeta (0..n-1) cuyo centro queda mas centrado ahora.
                var nearestIndex = function() {
                    var tb = track.getBoundingClientRect();
                    var center = tb.left + tb.width / 2;
                    var best = 0, bestD = Infinity;
                    for (var k = 0; k < n; k++) {
                        var cb = cards[k].getBoundingClientRect();
                        var d = Math.abs((cb.left + cb.width / 2) - center);
                        if (d < bestD) { bestD = d; best = k; }
                    }
                    return best;
                };

                // --- 3) Motor de animacion (rAF + easing easeInOutCubic) ---
                var rafId = 0;
                var anim = null;   // {from,to,t0,dur} mientras anima
                var EASE = function(p) { // arranca y frena suave
                    return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
                };
                var paint = function() {
                    idx = nearestIndex();
                    for (var j = 0; j < dots.length; j++) {
                        if (dots[j].classList) dots[j].classList.toggle('on', j === idx);
                    }
                };
                var frame = function(t) {
                    if (!anim) return;
                    if (!anim.t0) anim.t0 = t;
                    var p = Math.min((t - anim.t0) / anim.dur, 1);
                    track.scrollLeft = anim.from + (anim.to - anim.from) * EASE(p);
                    paint();
                    if (p < 1) rafId = requestAnimationFrame(frame);
                    else anim = null;
                };
                var goTo = function(k) {
                    if (k < 0) k = 0;
                    if (k > n - 1) k = n - 1;
                    if (rafId) cancelAnimationFrame(rafId);
                    anim = { from: track.scrollLeft, to: centerOf(k), t0: 0, dur: 620 };
                    rafId = requestAnimationFrame(frame);
                };

                // --- 4) Auto-play: avanza y, tras la ultima, vuelve a la primera ---
                var autoId = 0, paused = false, dragging = false, snapT = 0;
                var stopAuto = function() { if (autoId) { clearInterval(autoId); autoId = 0; } };
                var step = function() { goTo(idx + 1 > n - 1 ? 0 : idx + 1); };
                var startAuto = function() {
                    stopAuto();
                    if (!paused) autoId = setInterval(function() { if (!dragging) step(); }, 3200);
                };
                // Centra la tarjeta mas cercana cuando el dedo ya no se mueve.
                var scheduleSnap = function() {
                    clearTimeout(snapT);
                    snapT = setTimeout(function() { if (!dragging) goTo(nearestIndex()); }, 140);
                };

                // --- 5) Interaccion del usuario ---
                // Toque: pausa el auto-play y cancela la animacion en curso.
                track.addEventListener('pointerdown', function() {
                    dragging = true; paused = true; stopAuto();
                    if (rafId) cancelAnimationFrame(rafId); anim = null; clearTimeout(snapT);
                });
                // Al soltar: auto-centra la tarjeta mas cercana y reanuda.
                track.addEventListener('pointerup', function() {
                    dragging = false; paused = false;
                    goTo(nearestIndex());
                    startAuto();
                });
                track.addEventListener('pointercancel', function() { dragging = true; paused = true; stopAuto(); });

                // Mientras se desliza a mano sigue los puntitos y, al detenerse,
                // auto-centra (solo si no hay animacion del auto-play en curso).
                track.addEventListener('scroll', function() {
                    if (rafId) cancelAnimationFrame(rafId);
                    rafId = requestAnimationFrame(paint);
                    if (!anim) scheduleSnap();
                }, { passive: true });

                window.addEventListener('resize', function() { goTo(nearestIndex()); });

                // Arranque en la primera grafica.
                goTo(0);
                startAuto();
            }
        }
    } catch (e) {
        // Sin afectar el resto de la ficha si el carrusel falla.
    }
}

// Orden fijo de las votaciones en el detalle y color de cada partido.
// El pastel usa el color del partido, asi que aqui vive la paleta.
var ORDEN_VOTACIONES = ['2025 alcaldes', '2024 locales', '2024 federales'];
var PARTIDO_COLOR = {
    'PAN': '#003f87',    // azul PAN
    'PRI': '#006341',    // verde bandera de Mexico
    'PRD': '#f2c200',    // amarillo PRD
    'PVEM': '#8bc34a',   // verde claro PVEM
    'PT': '#C8102E',     // rojo PT / rojo bandera
    'MC': '#f07d13',     // naranja MC
    'MORENA': '#5C0C2D'  // guinda oscuro MORENA
};

// Pastel de una votacion: una rebanada por partido, en el color del partido.
// El total del pastel es data.total (suma de votos A PARTIDOS del municipio,
// ya sin coaliciones, ni candidatos independientes, ni votos nulos); Chart.js
// calcula cada rebanada como votos/total, o sea el mismo % de la leyenda.
function renderDetailPie(canvasId, data) {
    if (!window.Chart) return;
    var canvas = document.getElementById(canvasId);
    if (!canvas || !data || !data.barras || !data.barras.length) return;
    var barras = data.barras.slice().sort(function(a, b) { return b.votos - a.votos; });
    var ctx = canvas.getContext('2d');
    new Chart(ctx, {
        type: 'pie',
        data: {
            labels: barras.map(function(b) { return b.partido; }),
            datasets: [{
                data: barras.map(function(b) { return b.votos; }),
                backgroundColor: barras.map(function(b) { return PARTIDO_COLOR[b.partido] || '#7a8aa8'; }),
                borderColor: '#ffffff',
                borderWidth: 2,
                hoverOffset: 4
            }]
        },
        options: {
            responsive: false,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                datalabels: { display: false },
                tooltip: {
                    enabled: true,
                    callbacks: {
                        label: function(c) {
                            var b = barras[c.dataIndex];
                            return ' ' + b.partido + ': ' + b.votos.toLocaleString('es-MX') + ' votos · ' + b.pct.toFixed(2) + '%';
                        }
                    }
                }
            }
        }
    });
}


// Boton "Ver ubicacion": abre Google Maps con la busqueda del municipio en
// Veracruz. Usa la API universal de Maps (https://www.google.com/maps/search/?
// api=1&query=...), que no necesita coordenadas: basta con el nombre del lugar.
// En movil abre la app si esta instalada; si no, la version web. Se suma
// ", Veracruz" para desambiguar de municipios homonimos de otros estados.
function verUbicacion(municipio) {
    var nombre = (municipio || '').toString().trim();
    if (!nombre) return;
    var query = nombre + ', Veracruz, Mexico';
    var url = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
    window.open(url, '_blank', 'noopener');
}


function closeDetail() {
    window.__fortaActiveMuniNum = null;
    document.getElementById('detail-overlay').classList.remove('open');
    document.body.style.overflow = '';
}
document.getElementById('detail-close').addEventListener('click', closeDetail);
document.getElementById('detail-overlay').addEventListener('click', function(e) {
    if (e.target === this) closeDetail();
});
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') { closeDetail(); closeCallSheet(); closeExportSheet(); }
});
// Menu Marcar / WhatsApp: cerrar al tocar fuera o Cancelar
try {
    var _csOv = document.getElementById('call-sheet-overlay');
    var _csCancel = document.getElementById('call-sheet-cancel');
    if (_csOv) _csOv.addEventListener('click', function(e) { if (e.target === this) closeCallSheet(); });
    if (_csCancel) _csCancel.addEventListener('click', closeCallSheet);
} catch(e) {}
// Menu Exportar: cerrar al tocar fuera o Cancelar
try {
    var _exOv = document.getElementById('export-sheet-overlay');
    var _exCancel = document.getElementById('export-sheet-cancel');
    if (_exOv) _exOv.addEventListener('click', function(e) { if (e.target === this) closeExportSheet(); });
    if (_exCancel) _exCancel.addEventListener('click', closeExportSheet);
} catch(e) {}

// Mostrar mas municipios
document.getElementById('load-more-btn').addEventListener('click', function() {
    visibleCount += 20;
    renderList();
});

// Busqueda general (lista): revisa todos los campos de cada municipio
document.getElementById('table-search').addEventListener('input', function(e) {
    tableSearchTerm = e.target.value.toLowerCase().trim();
    visibleCount = 20;
    renderList();
});

// Busqueda de nombres (lista): solo municipios y personas
document.getElementById('person-search').addEventListener('input', function(e) {
    personSearchTerm = e.target.value.toLowerCase().trim();
    visibleCount = 20;
    renderList();
});


// ===== EXPORTAR EXCEL (móvil: descargar o compartir por WhatsApp) =====
// Construye el Excel/CSV de los datos visibles y abre el menú de exportar
// (descargar, compartir .xlsx, compartir .csv por WhatsApp).
// filenameBase: prefijo del archivo (ej. 'municipios_filtrados' o 'municipios_felipe_lopez').
function formatContactArrayForExport(arr, prefix) {
    if (!Array.isArray(arr) || !arr.length) return '';
    return arr.map(function(item) {
        if (typeof item === 'string') return nameCase(item);
        var name = nameCase(item.nombre || item.name || '');
        var phone = (item.telefono || item.phone || '').trim();
        var id = (item.identificador || item.id || '').trim();
        var label = prefix ? (prefix + (id ? ' ' + id : '') + ': ') : '';
        return label + name + (phone ? ' (' + phone + ')' : '');
    }).filter(Boolean).join(' | ');
}

function buildAndOpenExport(filenameBase) {
    if (!filteredData.length) { alert('No hay datos para exportar.'); return; }

    // Columnas exactas que se muestran en las tarjetas municipales (en orden)
    var columns = [
        { header: 'N.º de municipio',        get: function(m) { return m['numero de municipio'] ?? ''; } },
        { header: 'Municipio',               get: function(m) { return m.municipio || ''; } },
        // Organización partidista
        { header: 'Presidente de estructura', get: function(m) { return nameCase(m.presidente_estructura) || ''; } },
        { header: 'Teléfono presidente',     get: function(m) { return m.presidente_telefono || ''; } },
        { header: 'Secretario general',      get: function(m) { return nameCase(m.secretario_general) || ''; } },
        { header: 'Teléfono secretario',     get: function(m) { return m.secretario_telefono || ''; } },
        { header: 'Coordinador de zona',     get: function(m) { return nameCase(m.coordinador_zona) || ''; } },
        { header: 'Estatus de estructura',   get: function(m) { return m.estatus_estructura || ''; } },
        { header: 'Vigencia',                get: function(m) { return formatDate(m.vigencia) || ''; } },
        { header: 'Meta soldados dic (2026)', get: function(m) { return m.soldados ?? ''; } },
        { header: 'Meta afiliados dic (2026)', get: function(m) { return m.meta_afiliados ?? ''; } },
        { header: 'Consejero estatal',       get: function(m) { return m.consejero_estatal || ''; } },
        // Electoral
        { header: 'Listado Nominal',         get: function(m) { return m.listado_nominal ?? ''; } },
        { header: 'Secciones',               get: function(m) { return m.secciones ?? ''; } },
        { header: 'Casillas',                get: function(m) { return m.casillas ?? ''; } },
        { header: 'Rutas',                   get: function(m) { return m.rutas ?? ''; } },
        { header: 'Total de Ediles',         get: function(m) { return m.total_ediles ?? ''; } },
        { header: 'Militantes',              get: function(m) { return m.militantes ?? ''; } },
        { header: 'Distrito Local',          get: function(m) { return m.distrito_local || ''; } },
        { header: 'Distrito Federal',        get: function(m) { return m.distrito_federal || ''; } },
        // Gobierno
        { header: 'Síndico(s)',              get: function(m) { return formatContactArrayForExport(m.sindicos, ''); } },
        { header: 'Regidor(es)',             get: function(m) { return formatContactArrayForExport(m.regidores, 'Regidor'); } },
        { header: '(PP) Diputado Federal',   get: function(m) { return m.pp_diputado_federal ? personParty(m.pp_diputado_federal) : ''; } },
        { header: '(PP) Diputado Local',     get: function(m) { return m.pp_diputado_local ? personParty(m.pp_diputado_local) : ''; } },
        { header: '(PP) Presidente Municipal', get: function(m) { return m.pp_presidente_municipal ? personParty(m.pp_presidente_municipal) : ''; } },
        // Votaciones (totales de votos a partidos de las gráficas)
        { header: 'Votos 2025 (alcaldes)',   get: function(m) { return (m.votos_partidos && m.votos_partidos['2025 alcaldes']) ? m.votos_partidos['2025 alcaldes'].total : (m.votos_2025_alcaldes ?? ''); } },
        { header: 'Votos 2024 (locales)',    get: function(m) { return (m.votos_partidos && m.votos_partidos['2024 locales']) ? m.votos_partidos['2024 locales'].total : (m.votos_2024_locales ?? ''); } },
        { header: 'Votos 2024 (federales)',  get: function(m) { return (m.votos_partidos && m.votos_partidos['2024 federales']) ? m.votos_partidos['2024 federales'].total : (m.votos_2024_federales ?? ''); } }
    ];

    var headers = columns.map(function(c) { return c.header; });
    var rows = filteredData.map(function(m) {
        var row = {};
        columns.forEach(function(c) {
            var v = c.get(m);
            row[c.header] = (v === null || v === undefined) ? '' : v;
        });
        return row;
    });

    // CSV: SIEMPRE se genera. text/csv SÍ está en la lista blanca de tipos
    // compartibles de Android/Chromium (el .xlsx NO), así que sirve de respaldo
    // para "Compartir por WhatsApp" en Android. Se abre en Excel/Sheets/Numbers.
    var csvRows = [];
    // Delimitador ';' (punto y coma): Excel de escritorio en configuración regional
    // española/mexicana usa ';' como separador de lista. Con ',' Excel en español NO
    // parte las columnas y junta toda la fila en una sola celda (el "pierde el formato").
    // Google Sheets y Numbers detectan el delimitador automáticamente, así que ';'
    // funciona en los tres. Todo campo de texto va entrecomillado, así que un ';'
    // interno queda protegido.
    csvRows.push(headers.map(function(h) { return '"' + String(h).replace(/"/g, '""') + '"'; }).join(';'));
    rows.forEach(function(row) {
        csvRows.push(headers.map(function(h) {
            var v = row[h];
            if (v === '' || v === null || v === undefined) return '';
            if (typeof v === 'number') return String(v);
            return '"' + String(v).replace(/"/g, '""') + '"';
        }).join(';'));
    });
    // MIME "pelado" text/csv (SIN ;charset): Chromium compara el tipo EXACTO contra su
    // lista blanca de tipos compartibles; con el parámetro charset la comparación falla
    // y Android no deja compartir. El BOM (\uFEFF) hace que Excel muestre bien los acentos
    // y respete el ';' como separador de columnas.
    var csvBlob = new Blob(['\uFEFF' + csvRows.join('\r\n')], { type: 'text/csv' });

    // Archivo principal en memoria (Blob). Se prefiere .xlsx para descargar (si la
    // librería cargó); si no hay conexión al CDN, el CSV también descarga bien.
    var filename, blob;
    if (typeof XLSX !== 'undefined') {
        var ws = XLSX.utils.json_to_sheet(rows, { header: headers });
        // Ancho de columnas acorde al contenido (legibilidad al abrir en PC).
        var widths = headers.map(function(h) {
            var max = String(h).length;
            for (var r = 0; r < rows.length; r++) {
                var val = rows[r][h];
                if (val === null || val === undefined) continue;
                var len = String(val).length;
                if (len > max) max = len;
            }
            // 'Secciones (detalle)' puede ser larguísimo: se acota para no desbordar.
            return { wch: Math.min(Math.max(max + 2, 10), 60) };
        });
        ws['!cols'] = widths;
        // Congela la fila de encabezados y habilita filtro (metadata pura, sin estilos).
        ws['!freeze'] = { ySplit: '1' };
        ws['!autofilter'] = { ref: ws['!ref'] };
        var wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Municipios');
        var ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        filename = filenameBase + '.xlsx';
        blob = new Blob([ab], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    } else {
        filename = filenameBase + '.csv';   // sin conexión al CDN de XLSX
        blob = csvBlob;
    }
    openExportSheet(blob, filename, filteredData.length, csvBlob);
}

function buildExportFilenameFromFilters() {
    var parts = [];
    ['distrito_local', 'distrito_federal', 'estatus_estructura', 'coordinador'].forEach(function(k) {
        if (activeFilters[k] && activeFilters[k].size > 0) {
            activeFilters[k].forEach(function(val) { parts.push(val); });
        }
    });
    if (tableSearchTerm && tableSearchTerm.trim()) parts.push(tableSearchTerm.trim());
    if (personSearchTerm && personSearchTerm.trim()) parts.push(personSearchTerm.trim());

    if (!parts.length) return 'municipios_todos';

    var slug = normText(parts.join('_'))
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 80);
    return slug ? ('municipios_' + slug) : 'municipios_filtrados';
}

// Botón original (drawer de filtros): exporta lo filtrado.
document.getElementById('export-excel-btn').addEventListener('click', function() {
    buildAndOpenExport(buildExportFilenameFromFilters());
});

// Coordinador: su botón de filtros abre el MISMO menú de exportar
// (descargar, compartir .xlsx, compartir .csv por WhatsApp), pero con
// sus municipios y nombre de archivo propio.
function coordinadorExportDirecto() {
    var user = (typeof fortaGetSession === 'function' && fortaGetSession()) ? fortaGetSession().usuario : 'zona';
    buildAndOpenExport('municipios_' + String(user).replace(/[^a-z0-9]+/gi, '_'));
}

// Abre el menú Exportar: descargar o compartir por WhatsApp (móvil)
function openExportSheet(blob, filename, count, csvBlob) {
    var ov = document.getElementById('export-sheet-overlay');
    if (!ov) { downloadBlob(blob, filename); return; }   // respaldo si no hay menú
    // Detectamos el sistema para los mensajes (NO para decidir si se puede: eso
    // lo decide navigator.canShare con cada archivo en concreto).
    var ua = navigator.userAgent || '';
    var isAndroid = /Android/i.test(ua);
    var isIOS = /iPhone|iPad|iPod/i.test(ua);

    var xlsxFile = null, csvFile = null;
    try { xlsxFile = new File([blob], filename, { type: blob.type }); } catch (e) { xlsxFile = null; }
    try {
        if (csvBlob) {
            var csvName = filename.replace(/\.xlsx$/i, '') + '.csv';
            // Tipo exacto text/csv para que Chromium lo acepte en su lista blanca.
            csvFile = new File([csvBlob], csvName, { type: 'text/csv' });
        }
    } catch (e) { csvFile = null; }

    function canShare(f) {
        try { return !!(window.navigator.share && f && window.navigator.canShare && window.navigator.canShare({ files: [f] })); }
        catch (e) { return false; }
    }
    var xOk = canShare(xlsxFile);   // iPhone: sí · Android: no (.xlsx fuera de la lista blanca)
    var cOk = canShare(csvFile);    // iPhone y Android: sí (text/csv está permitido)

    var xBtn = document.getElementById('export-share-xlsx-btn');
    var cBtn = document.getElementById('export-share-csv-btn');
    var hint = document.getElementById('export-share-hint');
    var num = document.getElementById('export-sheet-num');
    if (num) num.textContent = count + (count === 1 ? ' municipio listo' : ' municipios listos') + ' · ' + filename;

    // Cada botón de compartir solo aparece si ESE formato concreto se puede enviar.
    if (xBtn) {
        xBtn.style.display = xOk ? '' : 'none';
        xBtn.onclick = function() { shareExport(xlsxFile, csvFile); };
        var xs = document.getElementById('export-xlsx-sub');
        if (xs) xs.textContent = isIOS ? 'Recomendado en iPhone · formato original del panel'
                                       : 'Formato original · en Android puede no estar disponible';
    }
    if (cBtn) {
        cBtn.style.display = cOk ? '' : 'none';
        cBtn.onclick = function() { shareExport(csvFile, null); };
        var cs = document.getElementById('export-csv-sub');
        if (cs) cs.textContent = isAndroid ? 'Recomendado en Android · abre en Excel, Sheets o Numbers'
                                           : 'Compatible con WhatsApp en cualquier teléfono';
    }

    // Aviso según lo que el navegador permita.
    if (hint) {
        if (!xOk && !cOk) {
            hint.style.display = '';
            hint.textContent = 'Tu navegador no permite compartir archivos desde la web. Usa "Descargar" y adjunta el archivo desde WhatsApp.';
        } else if (isAndroid && !xOk) {
            hint.style.display = '';
            hint.textContent = 'En Android, WhatsApp recibe el CSV (se abre igual en Excel). El Excel (.xlsx) solo se puede Descargar.';
        } else {
            hint.style.display = 'none';
        }
    }

    var dl = document.getElementById('export-download-btn');
    if (dl) dl.onclick = function() { closeExportSheet(); downloadBlob(blob, filename); };

    ov.classList.add('open');
    document.body.style.overflow = 'hidden';
    try { if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') { lucide.createIcons(); } } catch (e) {}
}
function closeExportSheet() {
    var ov = document.getElementById('export-sheet-overlay');
    if (ov) ov.classList.remove('open');
    document.body.style.overflow = '';
}
// Comparte un archivo por el menú nativo (WhatsApp, etc.). Si el sistema rechaza
// el tipo (Android/Chromium bloquea .xlsx), descarga el archivo como respaldo
// para que el usuario lo adjunte a mano desde WhatsApp.
function shareExport(file, fallbackFile) {
    if (!window.navigator.share) {
        if (file) downloadBlob(file, file.name);
        return;
    }
    function doShare(f, fb) {
        return window.navigator.share({ files: [f], title: 'Panel FORTA', text: 'Municipios del panel' })
            .then(function() { closeExportSheet(); })
            .catch(function(err) {
                if (err && err.name === 'AbortError') return;   // el usuario canceló
                if (fb) { doShare(fb, null); }                  // reintenta con el otro formato
                else {
                    // No se pudo compartir: descargamos y avisamos.
                    closeExportSheet();
                    downloadBlob(file, file.name);
                    alert('No se pudo abrir el menú para compartir en este navegador.\n\nSe descargó el archivo "' + file.name + '".\nÁbrelo y adjúntalo desde WhatsApp.');
                }
            });
    }
    doShare(file, fallbackFile);
}
// Fuerza la descarga del archivo generado
function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

// ===== INICIALIZACION =====
// (el document click handler se registra dentro de cada multi-select para evitar
//  que cierre el menú al interactuar dentro del mismo)
(function() {
    // Sesión: pinta usuario/rol, botón salir y permisos por rol.
    // El guardia auth.js ya redirigió al login si no hay sesión.
    var fortaSession = null;
    try {
        fortaSession = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
        if (fortaSession) {
            fortaScope = Array.isArray(fortaSession.municipios) ? fortaSession.municipios : null;
            var nameEl = document.getElementById('user-chip-name');
            var rolEl = document.getElementById('user-chip-rol');
            if (nameEl) {
                var fullName = fortaSession.nombre || fortaSession.usuario || '';
                nameEl.textContent = fullName;
                // La barra compacta trunca el nombre: el title conserva el valor completo.
                nameEl.title = fullName;
            }
            if (rolEl) rolEl.textContent = fortaSession.rol || '';
            var exitBtn = document.getElementById('logout-btn');
            if (exitBtn) exitBtn.addEventListener('click', function() { fortaLogout(); });
            // Badge municipios.json: SOLO admins (oculto por defecto en HTML).
            var srcBadge = document.querySelector('.data-source-badge');
            if (srcBadge) srcBadge.style.display = (fortaSession.rol === 'admin') ? 'inline-flex' : 'none';
            // Rol consulta: sin exportar (se oculta el botón del drawer).
            if (typeof fortaCanExport === 'function' && !fortaCanExport(fortaSession.rol)) {
                var expBtn = document.getElementById('export-excel-btn');
                if (expBtn) expBtn.style.display = 'none';
            }
            // Rol coordinador: su boton de filtros se vuelve EXPORTAR.
            // Abre el MISMO menú de exportar (descargar + WhatsApp).
            // Oculta el drawer de filtros y el boton exportar del drawer.
            var isCoord = (typeof fortaIsCoordinador === 'function') && fortaIsCoordinador(fortaSession);
            // Coordinador: solo la barra de busqueda general. Se oculta el
            // buscador de nombres (municipios o personas) COMPLETO: la caja y
            // su input, para que no quede un campo de busqueda inutilizable.
            if (isCoord) {
                fortaSoloBusquedaGeneral = true;
                var nameBox = document.getElementById('person-search-box');
                if (nameBox) nameBox.style.display = 'none';
                var nameInput = document.getElementById('person-search');
                if (nameInput) {
                    nameInput.value = '';
                    nameInput.disabled = true;
                    nameInput.setAttribute('aria-hidden', 'true');
                }
                personSearchTerm = '';
                // El buscador general queda acotado a sus municipios: se avisa
                // en el placeholder para que quede claro el alcance.
                var generalInput = document.getElementById('table-search');
                if (generalInput) {
                    generalInput.placeholder = 'Buscar en mis municipios...';
                    generalInput.title = 'Busca en los municipios de tu zona';
                }
            }
            var toggle = document.getElementById('menu-toggle');
            if (isCoord && toggle) {
                toggle.innerHTML = '<i data-lucide="file-down"></i><span>Exportar Excel</span>';
                toggle.setAttribute('aria-label', 'Exportar mis municipios a Excel');
                toggle.setAttribute('title', 'Exporta tus municipios (descargar o WhatsApp)');
                try { if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') { lucide.createIcons(); } } catch (e2) {}
                var badge = document.getElementById('menu-badge');
                if (badge) badge.style.display = 'none';
                // Marca el botón para que el handler del drawer lo ignore
                // (si no, el clic abriría/cerraría el drawer oculto en vez de exportar).
                toggle.setAttribute('data-coord-export', '1');
                toggle.addEventListener('click', function(e) {
                    e.stopPropagation();
                    coordinadorExportDirecto();
                });
                // Sin drawer para el coordinador: no hay filtros que abrir.
                var sb = document.getElementById('filters-sidebar');
                if (sb) sb.style.display = 'none';
                var bd = document.getElementById('drawer-backdrop');
                if (bd) bd.style.display = 'none';
                var expInDrawer = document.getElementById('export-excel-btn');
                if (expInDrawer) expInDrawer.style.display = 'none';
            }
            // Expone si es coordinador para que el drawer no robe el clic.
            window.__fortaIsCoord = isCoord;
        }
    } catch (e) { console.error('session UI:', e); }
    // Drawer de filtros: abre/cierra el cajon lateral
    var sidebar = document.getElementById('filters-sidebar');
    var toggle = document.getElementById('menu-toggle');
    var backdrop = document.getElementById('drawer-backdrop');
    var closeBtn = document.getElementById('drawer-close');

    function openDrawer() {
        sidebar.classList.add('open');
        backdrop.classList.add('open');
        toggle.setAttribute('aria-expanded', 'true');
    }
    function closeDrawer() {
        sidebar.classList.remove('open');
        backdrop.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
    }

    if (sidebar && toggle && backdrop) {
        toggle.addEventListener('click', function(e) {
            e.stopPropagation();
            // Coordinador: su botón es EXPORTAR, no filtros. El otro handler
            // ya abrió el menú; aquí no se toca el drawer.
            if (toggle.getAttribute('data-coord-export') === '1') return;
            if (sidebar.classList.contains('open')) { closeDrawer(); } else { openDrawer(); }
        });
        closeBtn.addEventListener('click', closeDrawer);
        backdrop.addEventListener('click', closeDrawer);
        // Cerrar al seleccionar filtros (toque outside en movil)
        document.addEventListener('keydown', function(e) {
            if (e.key === 'Escape' && sidebar.classList.contains('open')) closeDrawer();
        });
    }
    // Cargar datos (Firestore con fallback automático a local)
    // Obtener sesión y configurar fortaScope ANTES de cargar datos
    // para que el filtrado por municipios del coordinador funcione
    var fortaSessionInit = null;
    try {
        fortaSessionInit = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
        if (fortaSessionInit) {
            fortaScope = Array.isArray(fortaSessionInit.municipios) ? fortaSessionInit.municipios : null;
        }
    } catch (e) { console.error('session init:', e); }

    if (window.initFirebasePromise) {
        window.initFirebasePromise.then(function() {
            loadData().catch(function(e) { console.error('loadData error:', e); });
        }).catch(function() {
            loadData().catch(function(e) { console.error('loadData error:', e); });
        });
    } else {
        loadData().catch(function(e) { console.error('loadData error:', e); });
    }
    try { if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') { lucide.createIcons(); } } catch(e) {}
})();

/* ===================================================================
   COMENTARIOS POR MUNICIPIO
   Persistencia en Firebase Firestore (colección 'comentarios')
   con respaldo y caché local (localStorage) en tiempo real.
   =================================================================== */

// Estado global de comentarios
var fortaCommentsState = {
    byMuni: {},
    unsubscribe: null,
    initialized: false
};

function _commentsKey(muniNum) {
    return 'forta_comments_' + muniNum;
}

// Normaliza un comentario existente o nuevo
function _normalizeComment(c, defaultMuniId) {
    if (!c) return null;
    var now = new Date();
    var obj = (typeof c === 'string') ? { texto: c } : Object.assign({}, c);
    if (!obj.id) {
        obj.id = 'c_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
    }
    if (!obj.municipio_id && defaultMuniId) {
        obj.municipio_id = Number(defaultMuniId);
    }
    if (!obj.autor) {
        obj.autor = obj.usuario || 'Usuario';
    }
    if (!obj.fecha) {
        obj.fecha = now.toLocaleDateString('es-MX', { day:'2-digit', month:'short', year:'numeric' })
                  + ' ' + now.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' });
    }
    if (!obj.timestamp) {
        obj.timestamp = Date.now();
    }
    if (!obj.estado) {
        obj.estado = 'aprobado';
    }
    return obj;
}

function loadCommentsFromStorage() {
    return [];
}

function saveCommentsToStorage() {
    // Deshabilitado: los comentarios solo viven en Firestore (sin caché local).
}

// Leer comentarios (solo desde estado en memoria sincronizado con Firestore)
function loadComments(muniNum) {
    var key = String(muniNum);
    if (!fortaCommentsState.byMuni[key]) {
        fortaCommentsState.byMuni[key] = [];
    }
    return fortaCommentsState.byMuni[key];
}

// Carga inicial de comentarios desde Firestore (una sola vez)
async function loadInitialCommentsFromFirestore() {
    if (typeof window === 'undefined' || !window.firebaseFirestore) return;
    try {
        var snapshot = await window.firebaseFirestore.collection('comentarios').get();
        var map = {};
        snapshot.forEach(function(doc) {
            var c = doc.data();
            if (!c.id) c.id = doc.id;
            var mId = String(c.municipio_id);
            if (!map[mId]) map[mId] = [];
            map[mId].push(c);
        });
        Object.keys(map).forEach(function(mId) {
            map[mId].sort(function(a, b) {
                return (b.timestamp || 0) - (a.timestamp || 0);
            });
        });
        fortaCommentsState.byMuni = map;
    } catch(err) {
        console.warn('Firestore get inicial comentarios error:', err);
    }
}

// Mezcla comentarios locales y de Firestore por id (no sobrescribe locales pendientes)
function mergeComments(locales, nube) {
    var porId = {};
    (locales || []).forEach(function(c) { if (c.id) porId[c.id] = c; });
    (nube || []).forEach(function(c) {
        if (c.id && porId[c.id]) {
            // Si existe en ambos, priorizar el de la nube a menos que el local tenga cambios pendientes sin subir
            if (!porId[c.id]._synced) porId[c.id] = c;
        } else if (c.id) {
            porId[c.id] = c;
        }
    });
    var out = Object.values(porId);
    out.sort(function(a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
    return out;
}

// Notificación visual al usuario (toast simple)
function showToast(msg, tipo) {
    var el = document.getElementById('forta-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'forta-toast';
        el.style.position = 'fixed';
        el.style.bottom = '16px';
        el.style.right = '16px';
        el.style.padding = '10px 16px';
        el.style.borderRadius = '8px';
        el.style.color = '#fff';
        el.style.fontSize = '14px';
        el.style.zIndex = '9999';
        el.style.boxShadow = '0 4px 12px rgba(0,0,0,.15)';
        document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.background = tipo === 'error' ? '#d32f3f' : tipo === 'ok' ? '#1e7e34' : '#003f87';
    el.style.opacity = '1';
    setTimeout(function() { el.style.opacity = '0'; }, 3000);
}

// Inicialización de comentarios y sincronización con Firestore
function initFortaComments() {
    if (fortaCommentsState.initialized) return;
    fortaCommentsState.initialized = true;

    // Limpiar cualquier caché vieja de comentarios en localStorage
    try {
        var keysToRemove = [];
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf('forta_comments_') === 0) keysToRemove.push(k);
        }
        keysToRemove.forEach(function(k) { localStorage.removeItem(k); });
    } catch(e) {}

    // 1. Carga inicial desde Firestore
    loadInitialCommentsFromFirestore();

    // 2. Suscribirse a Firestore en tiempo real si está disponible
    if (typeof window !== 'undefined' && window.firebaseFirestore) {
        try {
            fortaCommentsState.unsubscribe = window.firebaseFirestore
                .collection('comentarios')
                .onSnapshot(function(snapshot) {
                    var map = {};
                    snapshot.forEach(function(doc) {
                        var c = doc.data();
                        if (!c.id) c.id = doc.id;
                        var mId = String(c.municipio_id);
                        if (!map[mId]) map[mId] = [];
                        map[mId].push(c);
                    });

                    Object.keys(map).forEach(function(mId) {
                        map[mId].sort(function(a, b) {
                            return (b.timestamp || 0) - (a.timestamp || 0);
                        });
                    });
                    fortaCommentsState.byMuni = map;

                    // Actualizar orden de la lista principal e insignias
                    if (typeof applyFilters === 'function') {
                        applyFilters();
                    } else {
                        refreshAllCommentBadges();
                    }

                    // Si hay un modal de detalle abierto, actualizar su vista
                    if (window.__fortaActiveMuniNum) {
                        renderCommentsList(window.__fortaActiveMuniNum);
                    }
                }, function(err) {
                    console.warn('Firestore onSnapshot comentarios error:', err);
                });
        } catch(err) {
            console.warn('No se pudo inicializar listener de Firestore comentarios:', err);
        }
    }
}

// Obtiene estadísticas de comentarios visibles para ordenamiento e insignias
function getMuniCommentStats(muniNum) {
    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var all = loadComments(muniNum);
    if (!all || !all.length) return { total: 0, pending: 0, newestTimestamp: 0, newestActivity: 0 };

    var visible = all.filter(function(c) {
        if (c.estado === 'rechazado') return false;
        return (typeof puedeVerComentario === 'function') ? puedeVerComentario(sess, c) : true;
    });
    if (!visible.length) return { total: 0, pending: 0, newestTimestamp: 0, newestActivity: 0 };

    var userRol = sess ? String(sess.rol || '').toLowerCase().trim() : 'consulta';
    var isAdmin = (typeof puedeAprobarComentarios === 'function') && puedeAprobarComentarios(userRol);
    var pendingCount = isAdmin ? all.filter(function(c) { return c.estado === 'pendiente'; }).length : 0;

    var newest = 0;
    var newestActivity = 0; // incluye la aprobación: ahí se vuelve visible para los demás
    visible.forEach(function(c) {
        var t = c.timestamp || 0;
        if (t > newest) newest = t;
        newestActivity = Math.max(newestActivity, t, c.aprobado_timestamp || 0);
    });

    return {
        total: visible.length,
        pending: pendingCount,
        newestTimestamp: newest,
        newestActivity: newestActivity
    };
}

// Genera el HTML de la insignia de comentarios para la tarjeta de municipio
function getMuniCardCommentPillHtml(muniNum) {
    var stats = getMuniCommentStats(muniNum);
    if (!stats.total) return '';

    if (stats.pending > 0) {
        return '<span class="muni-card__comment-pill has-pending" title="' + stats.pending + ' comentario(s) pendiente(s) de revisión (clic para ver)" onclick="event.stopPropagation(); openDetail(' + muniNum + ', null, true);">'
            + '<i data-lucide="clock"></i>' + stats.pending + ' pend.</span>';
    }
    return '<span class="muni-card__comment-pill has-comments" title="' + stats.total + ' comentario(s) (clic para ver)" onclick="event.stopPropagation(); openDetail(' + muniNum + ', null, true);">'
        + '<i data-lucide="message-circle"></i>' + stats.total + '</span>';
}

// Actualiza la insignia en las tarjetas visibles de un municipio específico
function updateMuniCardCommentBadge(muniNum) {
    var cards = document.querySelectorAll('.muni-card[data-muni-num="' + muniNum + '"]');
    var pillHtml = getMuniCardCommentPillHtml(muniNum);
    cards.forEach(function(card) {
        var existing = card.querySelector('.muni-card__comment-pill');
        if (existing) existing.remove();
        if (pillHtml) {
            var badge = card.querySelector('.muni-card__badge');
            if (badge) {
                badge.insertAdjacentHTML('beforebegin', pillHtml);
            } else {
                var head = card.querySelector('.muni-card__head');
                if (head) head.insertAdjacentHTML('beforeend', pillHtml);
            }
        }
    });
    try { if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons(); } catch(e) {}
}

// Actualiza las insignias de todas las tarjetas renderizadas
function refreshAllCommentBadges() {
    var cards = document.querySelectorAll('.muni-card[data-muni-num]');
    cards.forEach(function(card) {
        var mNum = card.getAttribute('data-muni-num');
        var existing = card.querySelector('.muni-card__comment-pill');
        if (existing) existing.remove();
        var pillHtml = getMuniCardCommentPillHtml(mNum);
        if (pillHtml) {
            var badge = card.querySelector('.muni-card__badge');
            if (badge) {
                badge.insertAdjacentHTML('beforebegin', pillHtml);
            } else {
                var head = card.querySelector('.muni-card__head');
                if (head) head.insertAdjacentHTML('beforeend', pillHtml);
            }
        }
    });
    try { if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons(); } catch(e) {}
}

// Estado de edición activo
var editingCommentId = null;

// Renderiza la lista de comentarios en el panel de detalle
function renderCommentsList(muniNum) {
    var listEl = document.getElementById('comments-list-' + muniNum);
    if (!listEl) return;

    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var userRol = sess ? String(sess.rol || '').toLowerCase().trim() : 'consulta';
    var allComments = loadComments(muniNum);

    // Comentarios visibles sin rechazados (para contadores)
    var visibleCommentsForCount = allComments.filter(function(c) {
        if (c.estado === 'rechazado') return false;
        return (typeof puedeVerComentario === 'function') ? puedeVerComentario(sess, c) : true;
    });

    // Todos los comentarios visibles (incluyendo rechazados) para renderizar la lista
    var visibleCommentsForList = allComments.filter(function(c) {
        return (typeof puedeVerComentario === 'function') ? puedeVerComentario(sess, c) : true;
    });

    var isAdmin = (typeof puedeAprobarComentarios === 'function') && puedeAprobarComentarios(userRol);
    var pendingCount = isAdmin ? allComments.filter(function(c) { return c.estado === 'pendiente'; }).length : 0;

    // Actualizar contadores en la UI del hero (sin rechazados)
    var countLabel = '';
    if (pendingCount > 0) {
        countLabel = ' (' + visibleCommentsForCount.length + ' · ' + pendingCount + ' pend.)';
    } else if (visibleCommentsForCount.length > 0) {
        countLabel = ' (' + visibleCommentsForCount.length + ')';
    }

    var btnLabel = document.getElementById('btn-comments-label-' + muniNum);
    if (btnLabel) btnLabel.textContent = 'Comentarios' + countLabel;
    var titleEl = document.getElementById('comments-title-' + muniNum);
    if (titleEl) titleEl.innerHTML = '<i data-lucide="message-circle"></i>Notas y comentarios' + countLabel;

    if (!visibleCommentsForList.length) {
        listEl.innerHTML = '<div class="comments-empty">Sin comentarios aún.</div>';
        try { if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons(); } catch(e) {}
        return;
    }

    listEl.innerHTML = visibleCommentsForList.map(function(c) {
        var inicial = (c.autor || '?').trim().charAt(0).toUpperCase();
        var isEditing = (editingCommentId === c.id);
        var isPending = (c.estado === 'pendiente');

        // Status tag
        var statusTagHtml = '';
        if (c.estado === 'pendiente') {
            statusTagHtml = '<span class="comment-status-tag tag-pending"><i data-lucide="clock"></i> En revisión</span>';
        } else if (c.estado === 'rechazado') {
            statusTagHtml = '<span class="comment-status-tag tag-rejected"><i data-lucide="x"></i> Rechazado</span>';
        } else if (c.estado === 'aprobado') {
            statusTagHtml = '<span class="comment-status-tag tag-approved"><i data-lucide="check"></i> Aprobado</span>';
        }

        // Subtítulo con rol si existe
        var rolLabel = c.rol ? ' <span class="c-role">· ' + escapeHtml(c.rol) + '</span>' : '';
        var editedLabel = c.editado ? '<span class="c-edited" title="Editado ' + escapeHtml(c.fecha_edicion || '') + '">(editado)</span>' : '';

        // Botones de moderación (admin sobre pendientes)
        var modButtonsHtml = '';
        if (isAdmin && c.estado === 'pendiente') {
            modButtonsHtml = '<button type="button" class="comment-btn-approve" onclick="approveComment(' + muniNum + ', \'' + c.id + '\')" title="Aprobar comentario para que sea visible públicamente"><i data-lucide="check"></i> Aprobar</button>'
                           + '<button type="button" class="comment-btn-reject" onclick="deleteComment(' + muniNum + ', \'' + c.id + '\', true)" title="Rechazar comentario"><i data-lucide="x"></i> Rechazar</button>';
        }

        // Botones de editar y borrar según permisos
        var canEditOrDelete = (typeof puedeEditarOEliminarComentario === 'function') && puedeEditarOEliminarComentario(sess, c);
        var editDeleteButtonsHtml = '';
        if (canEditOrDelete && !isEditing) {
            editDeleteButtonsHtml = '<button type="button" class="comment-btn-action" onclick="startEditComment(' + muniNum + ', \'' + c.id + '\')" title="Editar comentario"><i data-lucide="pencil"></i></button>'
                                  + '<button type="button" class="comment-btn-action btn-del" onclick="deleteComment(' + muniNum + ', \'' + c.id + '\')" title="Eliminar comentario"><i data-lucide="trash-2"></i></button>';
        }

        var actionsHtml = '';
        if (!isEditing && (modButtonsHtml || editDeleteButtonsHtml)) {
            actionsHtml = '<div class="comment-actions">' + modButtonsHtml + editDeleteButtonsHtml + '</div>';
        }

        var bodyHtml = '';
        if (isEditing) {
            bodyHtml = '<div class="comment-edit-box">'
                + '<textarea class="comment-edit-textarea" id="comment-edit-input-' + c.id + '" rows="2" '
                + 'onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();saveEditComment(' + muniNum + ',\'' + c.id + '\');}else if(event.key===\'Escape\'){cancelEditComment(' + muniNum + ');}">'
                + escapeHtml(c.texto) + '</textarea>'
                + '<div class="comment-edit-buttons">'
                + '<button type="button" class="comment-btn-cancel" onclick="cancelEditComment(' + muniNum + ')">Cancelar</button>'
                + '<button type="button" class="comment-btn-save" onclick="saveEditComment(' + muniNum + ', \'' + c.id + '\')">Guardar</button>'
                + '</div></div>';
        } else {
            bodyHtml = '<div class="comment-item__text">' + escapeHtml(c.texto) + '</div>';
        }

        return '<div class="comment-item' + (isEditing ? ' is-editing' : '') + (isPending ? ' is-pending' : '') + '">'
            + '<div class="comment-item__avatar">' + inicial + '</div>'
            + '<div class="comment-item__body">'
            + '<div class="comment-item__meta">'
            + '<span class="c-author">' + escapeHtml(c.autor || 'Usuario') + rolLabel + '</span>'
            + '<span>' + escapeHtml(c.fecha || '') + '</span>'
            + statusTagHtml
            + editedLabel
            + actionsHtml
            + '</div>'
            + bodyHtml
            + '</div></div>';
    }).join('');

    try { if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons(); } catch(e) {}
}

// Iniciar edición de un comentario
function startEditComment(muniNum, id) {
    editingCommentId = id;
    renderCommentsList(muniNum);
    var ta = document.getElementById('comment-edit-input-' + id);
    if (ta) {
        ta.focus();
        var val = ta.value;
        ta.value = '';
        ta.value = val;
    }
}

// Cancelar edición
function cancelEditComment(muniNum) {
    editingCommentId = null;
    renderCommentsList(muniNum);
}

// Guardar edición
async function saveEditComment(muniNum, id) {
    var ta = document.getElementById('comment-edit-input-' + id);
    if (!ta) return;
    var nuevoTexto = (ta.value || '').trim();
    if (!nuevoTexto) return;

    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var list = loadComments(muniNum);
    var item = list.find(function(c) { return c.id === id; });
    if (!item) return;

    if (typeof puedeEditarOEliminarComentario === 'function' && !puedeEditarOEliminarComentario(sess, item)) {
        alert('No tienes permiso para editar este comentario.');
        return;
    }

    var ahora = new Date();
    var fechaEd = ahora.toLocaleDateString('es-MX', { day:'2-digit', month:'short', year:'numeric' })
                + ' ' + ahora.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' });

    item.texto = nuevoTexto;
    item.editado = true;
    item.fecha_edicion = fechaEd;

    saveCommentsToStorage(muniNum, list);
    editingCommentId = null;
    renderCommentsList(muniNum);

    if (typeof window !== 'undefined' && window.firebaseFirestore) {
        try {
            await window.firebaseFirestore.collection('comentarios').doc(id).update({
                texto: nuevoTexto,
                editado: true,
                fecha_edicion: fechaEd
            });
        } catch(err) {
            console.warn('Error al actualizar comentario en Firestore:', err);
        }
    }
}

// Aprobar comentario pendiente (administrador)
async function approveComment(muniNum, id) {
    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var userRol = sess ? String(sess.rol || '').toLowerCase().trim() : 'consulta';
    if (typeof puedeAprobarComentarios === 'function' && !puedeAprobarComentarios(userRol)) {
        alert('Solo los administradores pueden aprobar comentarios.');
        return;
    }

    var list = loadComments(muniNum);
    var target = list.find(function(c) { return c.id === id; });
    if (!target) return;

    var ahora = new Date();
    var fechaStr = ahora.toLocaleDateString('es-MX', { day:'2-digit', month:'short', year:'numeric' })
                 + ' ' + ahora.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' });

    target.estado = 'aprobado';
    target.aprobado_por = sess ? (sess.usuario || sess.nombre || 'admin') : 'admin';
    target.fecha_aprobacion = fechaStr;
    target.aprobado_timestamp = ahora.getTime();
    markMuniCommentsVisto(muniNum); // quien aprueba ya lo leyó

    saveCommentsToStorage(muniNum, list);
    renderCommentsList(muniNum);
    updateMuniCardCommentBadge(muniNum);
    applyFilters();

    if (typeof window !== 'undefined' && window.firebaseFirestore) {
        try {
            await window.firebaseFirestore.collection('comentarios').doc(id).update({
                estado: 'aprobado',
                aprobado_por: target.aprobado_por,
                fecha_aprobacion: fechaStr,
                aprobado_timestamp: target.aprobado_timestamp
            });
        } catch(err) {
            console.warn('Error al actualizar aprobación en Firestore:', err);
        }
    }
}

// Eliminar o descartar comentario
async function deleteComment(muniNum, id, isReject) {
    var msg = isReject ? '¿Deseas rechazar este comentario pendiente?' : '¿Deseas eliminar este comentario?';
    if (!confirm(msg)) return;

    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var list = loadComments(muniNum);
    var item = list.find(function(c) { return c.id === id; });
    if (!item) return;

    var ahora = new Date();
    var fechaStr = ahora.toLocaleDateString('es-MX', { day:'2-digit', month:'short', year:'numeric' })
                 + ' ' + ahora.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' });

    if (isReject) {
        // Rechazar: cambiar estado a rechazado (no borrar)
        if (item && typeof puedeAprobarComentarios === 'function' && !puedeAprobarComentarios(sess ? String(sess.rol || '') : 'consulta')) {
            alert('Solo los administradores pueden rechazar comentarios.');
            return;
        }
        item.estado = 'rechazado';
        item.rechazado_por = sess ? (sess.usuario || sess.nombre || 'admin') : 'admin';
        item.fecha_rechazo = fechaStr;
        saveCommentsToStorage(muniNum, list);
        if (editingCommentId === id) editingCommentId = null;
        renderCommentsList(muniNum);
        updateMuniCardCommentBadge(muniNum);
        applyFilters();
        if (typeof window !== 'undefined' && window.firebaseFirestore) {
            try {
                await window.firebaseFirestore.collection('comentarios').doc(id).update({
                    estado: 'rechazado',
                    rechazado_por: item.rechazado_por,
                    fecha_rechazo: fechaStr
                });
            } catch(err) {
                console.warn('Error al rechazar comentario en Firestore:', err);
            }
        }
        return;
    }

    // Eliminar físicamente (solo moderador/admin o autor)
    if (item && typeof puedeEditarOEliminarComentario === 'function' && !puedeEditarOEliminarComentario(sess, item)) {
        alert('No tienes permiso para eliminar este comentario.');
        return;
    }
    list = list.filter(function(c) { return c.id !== id; });
    fortaCommentsState.byMuni[String(muniNum)] = list;
    saveCommentsToStorage(muniNum, list);

    if (editingCommentId === id) editingCommentId = null;
    renderCommentsList(muniNum);
    updateMuniCardCommentBadge(muniNum);
    applyFilters();

    if (typeof window !== 'undefined' && window.firebaseFirestore) {
        try {
            await window.firebaseFirestore.collection('comentarios').doc(id).delete();
        } catch(err) {
            console.warn('Error al eliminar comentario de Firestore:', err);
        }
    }
}

// Abrir/cerrar panel de localidades
function toggleLocalidades(muniNum) {
    var panel = document.getElementById('localidades-panel-' + muniNum);
    var btn   = document.getElementById('btn-loc-' + muniNum);
    if (!panel) return;
    var isOpen = panel.classList.toggle('open');
    if (btn) btn.classList.toggle('active', isOpen);
    if (isOpen) {
        var cPanel = document.getElementById('comments-panel-' + muniNum);
        var cBtn   = document.getElementById('btn-comments-' + muniNum);
        if (cPanel && cPanel.classList.contains('open')) {
            cPanel.classList.remove('open');
            if (cBtn) cBtn.classList.remove('active');
        }
        try { if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons(); } catch(e) {}
    }
}

// Abrir/cerrar panel de comentarios
function toggleComments(muniNum) {
    var panel = document.getElementById('comments-panel-' + muniNum);
    var btn   = document.getElementById('btn-comments-' + muniNum);
    if (!panel) return;
    var isOpen = panel.classList.toggle('open');
    if (btn) btn.classList.toggle('active', isOpen);
    if (isOpen) {
        // Al abrir el panel de comentarios, el municipio pasa a estar "visto"
        // y deja de aparecer arriba de la lista.
        markMuniCommentsVisto(muniNum);
        applyFilters();

        var lPanel = document.getElementById('localidades-panel-' + muniNum);
        var lBtn   = document.getElementById('btn-loc-' + muniNum);
        if (lPanel && lPanel.classList.contains('open')) {
            lPanel.classList.remove('open');
            if (lBtn) lBtn.classList.remove('active');
        }
        renderCommentsList(muniNum);
        try { if (typeof lucide !== 'undefined' && lucide && lucide.createIcons) lucide.createIcons(); } catch(e) {}
        var ta = document.getElementById('comment-input-' + muniNum);
        if (ta) setTimeout(function() { ta.focus(); }, 80);
    }
}

// Agregar un nuevo comentario
async function addComment(muniNum) {
    var ta = document.getElementById('comment-input-' + muniNum);
    if (!ta) return;
    var texto = (ta.value || '').trim();
    if (!texto) return;
    if (texto.length > 1000) { showToast('El comentario es demasiado largo (máx. 1000 caracteres).', 'error'); return; }

    var sess = (typeof fortaGetSession === 'function') ? fortaGetSession() : null;
    var userRol = sess ? String(sess.rol || '').toLowerCase().trim() : 'consulta';

    // Validar permiso de inserción
    if (typeof puedeComentar === 'function' && !puedeComentar(userRol, muniNum)) {
        alert('No tienes permisos para agregar comentarios en este municipio.');
        return;
    }

    var permisos = (typeof getPermisosComentario === 'function') ? getPermisosComentario(userRol) : { comentar_sin_revision: true };
    var estadoInicial = permisos.comentar_sin_revision ? 'aprobado' : 'pendiente';

    var autorNombre = (sess && (sess.nombre || sess.usuario)) ? (sess.nombre || sess.usuario) : 'Usuario';
    var autorUsuario = sess ? (sess.usuario || '') : '';

    var ahora = new Date();
    var fechaStr = ahora.toLocaleDateString('es-MX', { day:'2-digit', month:'short', year:'numeric' })
                 + ' ' + ahora.toLocaleTimeString('es-MX', { hour:'2-digit', minute:'2-digit' });

    var newId = 'c_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);

    var mMun = (allData || []).find(function(x) { return Number(x['numero de municipio']) === Number(muniNum); });
    var nombreMuni = mMun ? (mMun.municipio || '') : '';

    var nuevoComentario = {
        id: newId,
        municipio_id: Number(muniNum),
        municipio_nombre: nombreMuni,
        texto: texto,
        autor: autorNombre,
        usuario: autorUsuario,
        rol: userRol,
        fecha: fechaStr,
        timestamp: Date.now(),
        estado: estadoInicial,
        editado: false,
        fecha_edicion: null,
        aprobado_por: null,
        fecha_aprobacion: null
    };

    var list = loadComments(muniNum);
    list.unshift(nuevoComentario);
    fortaCommentsState.byMuni[String(muniNum)] = list;
    saveCommentsToStorage(muniNum, list);

    ta.value = '';
    editingCommentId = null;
    renderCommentsList(muniNum);
    updateMuniCardCommentBadge(muniNum);

    // El comentario nuevo es posterior a lo ya visto: el municipio vuelve a estar
    // "pendiente de ver" y sube de nuevo a la cima de la lista.
    applyFilters();

    if (typeof window !== 'undefined' && window.firebaseFirestore) {
        try {
            await window.firebaseFirestore.collection('comentarios').doc(newId).set(nuevoComentario);
            nuevoComentario._synced = true;
            saveCommentsToStorage(muniNum, list);
        } catch(err) {
            showToast('Guardado localmente. Se subirá a la nube cuando se restablezca la conexión.', 'ok');
        }
    }
}
