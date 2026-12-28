/* ==========================================================================
   auth.js — Guardia de sesión + permisos por rol para el panel.
   Debe cargarse ANTES que dashboard.js en index.html (sin defer).
   Roles:
     admin        todo (ver + exportar + gestionar)
     capturista   ver + exportar
     consulta     solo ver (sin exportar)
     consulta_g20 ver + exportar, solo municipios con prioridad "g20"
     coordinador  solo los municipios donde es coordinador_zona
                  (excepción: Mejía, lista fija) + exportar directo a Excel
                  (su boton de filtros se convierte en exportar)
     coordinador_g20  igual que coordinador, pero sus municipios son los que
                  tienen prioridad "g20"
   ========================================================================== */
'use strict';

const FORTA_SESSION_KEY = 'forta_session';
const FORTA_SESSION_MAX_MIN = 8 * 60;

function fortaGetSession() {
    try {
        const s = JSON.parse(sessionStorage.getItem(FORTA_SESSION_KEY) || 'null');
        if (!s || !s.usuario) return null;
        if (Date.now() - s.loginAt > FORTA_SESSION_MAX_MIN * 60 * 1000) {
            sessionStorage.removeItem(FORTA_SESSION_KEY);
            return null;
        }
        return s;
    } catch { return null; }
}

function fortaLogout() {
    sessionStorage.removeItem(FORTA_SESSION_KEY);
    location.href = 'login.html';
}

function fortaIsCoordinador(session) {
    var r = String((session && session.rol) || '').toLowerCase().trim();
    return r === 'coordinador' || r === 'coordinador_g20';
}

function fortaCanExport(rol) {
    // consulta = solo lectura sin exportar; todos los demas exportan
    var r = String(rol || '').toLowerCase().trim();
    return r === 'admin' || r === 'presidenta' || r === 'presidente' || r === 'capturista' || r === 'coordinador' || r === 'coordinador_g20' || r === 'consulta_g20';
}

function fortaCanManageUsers(rol) {
    return rol === 'admin';
}

// Guardia: sin sesión válida, fuera al login. Se ejecuta de inmediato.
(function fortaGuard() {
    if (!fortaGetSession()) {
        location.replace('login.html');
    }
})();
