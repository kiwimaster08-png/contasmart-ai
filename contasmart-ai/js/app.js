/* =========================================================
   ContaSmart AI — Arranque y navegación
   ========================================================= */
(function () {
  'use strict';
  const CS = window.CS;
  const $ = id => document.getElementById(id);
  const RUTAS = ['inicio', 'facturas', 'dashboard', 'banco', 'acerca'];

  // Modo incrustado: ?embed=1 (para Google Sites). Oculta el menú lateral.
  const params = new URLSearchParams(location.search);
  if (params.get('embed') === '1' || params.get('modo') === 'incrustado') document.body.classList.add('incrustado');

  function ruta() {
    let r = (location.hash || '').replace('#', '') || params.get('modulo') || 'inicio';
    return RUTAS.includes(r) ? r : 'inicio';
  }
  function navegar() {
    const r = ruta();
    document.querySelectorAll('.vista').forEach(v => v.classList.toggle('activa', v.id === 'vista-' + r));
    document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('activo', a.dataset.ruta === r));
    const v = $('vista-' + r);
    $('titulo-vista').textContent = v.dataset.titulo;
    $('ruta-vista').textContent = v.dataset.rutaTexto;
    document.title = (r === 'inicio' ? '' : v.dataset.titulo + ' · ') + 'ContaSmart AI';
    $('btn-pantalla-completa').href = location.pathname + '#' + r;
    document.body.classList.remove('menu-abierto');
    if (r === 'dashboard') requestAnimationFrame(() => CS.mostrarDashboard());
    window.scrollTo({ top: 0 });
  }

  function indicadoresInicio() {
    const f = CS.state.facturas, m = CS.state.movimientos;
    $('h-facturas').textContent = f.length;
    const nRev = f.filter(x => CS.validarFactura(x, f).estado !== 'ok').length;
    $('h-facturas-nota').textContent = f.length ? `${f.length - nRev} correctas · ${nRev} por revisar` : 'Sin registros aún';
    $('h-gastos').textContent = CS.mxn(CS.r2(f.reduce((a, x) => a + (+x.total || 0), 0)));
    $('h-proveedores').textContent = new Set(f.map(x => x.rfc || x.emisor).filter(Boolean)).size;
    $('h-movs').textContent = m.length;
    $('h-movs-nota').textContent = m.length ? `${CS.state.banco.nombre || 'Estado de cuenta'} · ${m.filter(x => +x.cargo).length} cargos, ${m.filter(x => +x.abono).length} abonos` : 'Sin estado de cuenta cargado';
    const bf = $('badge-facturas'), bb = $('badge-banco');
    bf.textContent = f.length; bf.classList.toggle('oculto', !f.length);
    bb.textContent = m.length; bb.classList.toggle('oculto', !m.length);
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('pie-autor').textContent = CS.config.autor;
    CS.cargar();
    const faltan = ['pdfjsLib', 'XLSX', 'Chart'].filter(l => !window[l]);
    if (faltan.length) CS.toast('No se cargaron algunas bibliotecas (' + faltan.join(', ') + '). Verifica que la carpeta “vendor” esté publicada junto a index.html.', 'err', 12000);
    CS.iniciarFacturas();
    CS.iniciarDashboard();
    CS.iniciarBanco();
    CS.on('cambio', indicadoresInicio);
    indicadoresInicio();
    navegar();
    window.addEventListener('hashchange', navegar);
    $('btn-menu').addEventListener('click', () => document.body.classList.toggle('menu-abierto'));
    document.addEventListener('click', e => {
      if (document.body.classList.contains('menu-abierto') && !e.target.closest('.sidebar') && !e.target.closest('#btn-menu')) document.body.classList.remove('menu-abierto');
    });
    // Datos de otra pestaña (por ejemplo, otro módulo incrustado en Google Sites)
    window.addEventListener('storage', e => {
      if (e.key !== CS.config.claveAlmacen) return;
      CS.cargar(); CS.renderFacturas(); CS.renderBanco(); CS.emit('cambio', 'externo');
    });
  });
})();
