/* =========================================================
   ContaSmart AI — Aplicación 2: Dashboard financiero
   Indicadores, gráficas (Chart.js), filtros e importación
   (Excel, CSV y Google Sheets).
   ========================================================= */
(function () {
  'use strict';
  const CS = window.CS;
  const $ = id => document.getElementById(id);
  const graficas = {};
  let temporizadorGS = null;

  // Colores: una serie = verde institucional; categorías = orden fijo (el color sigue a la categoría, no a su rango)
  const FUENTE = "Manrope, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";
  const VERDE = '#1B5B4B', ORO = '#B8944F', TEXTO = '#46524D', REJILLA = '#E9EEEB';
  const PALETA_CAT = ['#1B5B4B', '#C9A96E', '#257de0', '#f47230', '#6a4ce2', '#00b894', '#ee7fac', '#8A6D3B', '#5B6B66', '#A3B1AC'];
  const colorCategoria = cat => {
    const i = CS.config.categorias.indexOf(cat);
    return PALETA_CAT[i >= 0 ? i : PALETA_CAT.length - 1];
  };

  /* ================= FILTROS ================= */
  function filtrar() {
    const d = $('f-desde').value, h = $('f-hasta').value, p = $('f-proveedor').value, c = $('f-categoria').value;
    return CS.state.facturas.filter(f => {
      if (d && (!f.fecha || f.fecha < d)) return false;
      if (h && (!f.fecha || f.fecha > h)) return false;
      if (p && claveProv(f) !== p) return false;
      if (c && (f.categoria || 'Otros') !== c) return false;
      return true;
    });
  }
  // Un proveedor se identifica por su RFC (si existe); se muestra con el primer nombre registrado
  let nombresRFC = {};
  const claveProv = f => (f.rfc || f.emisor || 'Sin proveedor').trim().toUpperCase();
  const nombreProveedor = f => nombresRFC[claveProv(f)] || (f.emisor || f.rfc || 'Sin proveedor').trim();
  function indexarNombres() {
    nombresRFC = {};
    CS.state.facturas.forEach(f => { const k = claveProv(f); if (!nombresRFC[k] && f.emisor) nombresRFC[k] = f.emisor.trim(); });
  }

  function actualizarOpciones() {
    const selP = $('f-proveedor'), selC = $('f-categoria');
    const actualP = selP.value, actualC = selC.value;
    indexarNombres();
    const provs = [...new Set(CS.state.facturas.map(claveProv))].sort((a, b) => nombreProveedor({ rfc: a }).localeCompare(nombreProveedor({ rfc: b }), 'es'));
    selP.innerHTML = '<option value="">Todos</option>' + provs.map(p => `<option value="${CS.esc(p)}" ${p === actualP ? 'selected' : ''}>${CS.esc(nombresRFC[p] || p)}</option>`).join('');
    const cats = [...new Set(CS.state.facturas.map(f => f.categoria || 'Otros'))].sort((a, b) => CS.config.categorias.indexOf(a) - CS.config.categorias.indexOf(b));
    selC.innerHTML = '<option value="">Todas</option>' + cats.map(c => `<option ${c === actualC ? 'selected' : ''}>${CS.esc(c)}</option>`).join('');
    if (actualP && !provs.includes(actualP)) selP.value = '';
    if (actualC && !cats.includes(actualC)) selC.value = '';
  }

  /* ================= INDICADORES ================= */
  function kpis(lista) {
    const suma = k => CS.r2(lista.reduce((a, f) => a + (+f[k] || 0), 0));
    $('k-ops').textContent = lista.length.toLocaleString('es-MX');
    $('k-ops-nota').textContent = lista.length === CS.state.facturas.length ? 'operaciones registradas' : `de ${CS.state.facturas.length} registradas`;
    $('k-total').textContent = CS.mxn(suma('total'));
    $('k-subtotal').textContent = CS.mxn(suma('subtotal'));
    $('k-iva').textContent = CS.mxn(suma('iva'));
    const sub = suma('subtotal');
    $('k-iva-nota').textContent = sub ? `${((suma('iva') / sub) * 100).toFixed(1)}% del subtotal` : 'IVA acreditable';
    $('k-prov').textContent = new Set(lista.map(claveProv)).size;
  }

  /* ================= GRÁFICAS ================= */
  const tooltipBase = {
    backgroundColor: '#12211D', titleColor: '#fff', bodyColor: '#E3EFEA', padding: 11, cornerRadius: 8,
    titleFont: { family: FUENTE, weight: '700' }, bodyFont: { family: FUENTE }, boxPadding: 5
  };
  const ejeMoneda = { grid: { color: REJILLA }, border: { display: false }, ticks: { color: TEXTO, callback: v => CS.compacto(v), font: { family: FUENTE, size: 11 } } };
  const ejeCat = { grid: { display: false }, border: { color: '#CDD5D1' }, ticks: { color: TEXTO, font: { family: FUENTE, size: 11 } } };

  function vacio(id, sinDatos) {
    const cont = $(id).parentElement;
    cont.querySelector('.sin-datos')?.classList.toggle('oculto', !sinDatos);
    $(id).style.visibility = sinDatos ? 'hidden' : 'visible';
  }
  function grafica(id, config) {
    if (graficas[id]) {
      graficas[id].data = config.data;
      graficas[id].options = config.options;
      graficas[id].update();
    } else graficas[id] = new Chart($(id), config);
  }

  const mesTexto = k => { const [y, m] = k.split('-'); return ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][+m - 1] + ' ' + y.slice(2); };

  function dibujar(lista) {
    if (!window.Chart) return;
    Chart.defaults.font.family = FUENTE;

    // 1) Gastos por proveedor (barras horizontales, top 10 + Otros)
    const porProv = {};
    lista.forEach(f => { const k = nombreProveedor(f); porProv[k] = (porProv[k] || 0) + (+f.total || 0); }); // nombre unificado por RFC
    let prov = Object.entries(porProv).sort((a, b) => b[1] - a[1]);
    if (prov.length > 10) { const resto = prov.slice(9).reduce((a, x) => a + x[1], 0); prov = [...prov.slice(0, 9), ['Otros proveedores', resto]]; }
    vacio('g-proveedor', !prov.length);
    grafica('g-proveedor', {
      type: 'bar',
      data: { labels: prov.map(p => p[0].length > 28 ? p[0].slice(0, 27) + '…' : p[0]), datasets: [{ label: 'Total facturado', data: prov.map(p => CS.r2(p[1])), backgroundColor: VERDE, hoverBackgroundColor: '#24735F', borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22 }] },
      options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { ...tooltipBase, callbacks: { title: it => prov[it[0].dataIndex][0], label: c => ' ' + CS.mxn(c.parsed.x) } } },
        scales: { x: ejeMoneda, y: { ...ejeCat, border: { display: false } } } }
    });

    // 2) Distribución por categoría (dona, color fijo por categoría)
    const porCat = {};
    lista.forEach(f => { const k = f.categoria || 'Otros'; porCat[k] = (porCat[k] || 0) + (+f.total || 0); });
    const cat = Object.entries(porCat).filter(c => c[1] > 0).sort((a, b) => b[1] - a[1]);
    const totCat = cat.reduce((a, c) => a + c[1], 0);
    vacio('g-categoria', !cat.length);
    grafica('g-categoria', {
      type: 'doughnut',
      data: { labels: cat.map(c => c[0]), datasets: [{ data: cat.map(c => CS.r2(c[1])), backgroundColor: cat.map(c => colorCategoria(c[0])), borderColor: '#fff', borderWidth: 2, hoverOffset: 6 }] },
      options: { maintainAspectRatio: false, cutout: '62%',
        plugins: { legend: { position: 'right', labels: { color: TEXTO, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3, padding: 10, font: { size: 11.5 },
          generateLabels: ch => ch.data.labels.map((l, i) => ({ text: `${l}  ${totCat ? ((ch.data.datasets[0].data[i] / totCat) * 100).toFixed(1) : 0}%`, fillStyle: ch.data.datasets[0].backgroundColor[i], strokeStyle: '#fff', lineWidth: 0, index: i, hidden: !ch.getDataVisibility(i) })) },
          onClick: (e, item, legend) => { legend.chart.toggleDataVisibility(item.index); legend.chart.update(); } },
          tooltip: { ...tooltipBase, callbacks: { label: c => ` ${c.label}: ${CS.mxn(c.parsed)} (${((c.parsed / totCat) * 100).toFixed(1)}%)` } } } }
    });

    // 3) Evolución por fecha (línea; diaria si el rango es corto, mensual si es largo)
    const conFecha = lista.filter(f => f.fecha);
    const fechas = conFecha.map(f => f.fecha).sort();
    const dias = fechas.length ? (new Date(fechas[fechas.length - 1]) - new Date(fechas[0])) / 864e5 : 0;
    const mensual = dias > 62;
    const porFecha = {};
    conFecha.forEach(f => { const k = mensual ? f.fecha.slice(0, 7) : f.fecha; porFecha[k] = (porFecha[k] || 0) + (+f.total || 0); });
    const ser = Object.entries(porFecha).sort((a, b) => a[0].localeCompare(b[0]));
    vacio('g-fecha', !ser.length);
    $('g-fecha').closest('.grafica').querySelector('p').textContent = mensual ? 'Total facturado por mes' : 'Total facturado por día';
    grafica('g-fecha', {
      type: 'line',
      data: { labels: ser.map(s => mensual ? mesTexto(s[0]) : CS.fechaLegible(s[0]).slice(0, 5) + (dias > 300 ? '/' + s[0].slice(2, 4) : '')),
        datasets: [{ label: 'Total', data: ser.map(s => CS.r2(s[1])), borderColor: VERDE, backgroundColor: 'rgba(27,91,75,.08)', fill: true, borderWidth: 2, tension: .25,
          pointRadius: ser.length > 40 ? 0 : 4, pointHoverRadius: 6, pointBackgroundColor: '#fff', pointBorderColor: VERDE, pointBorderWidth: 2 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false }, tooltip: { ...tooltipBase, callbacks: { title: it => mensual ? mesTexto(ser[it[0].dataIndex][0]) : CS.fechaLegible(ser[it[0].dataIndex][0]), label: c => ' Total: ' + CS.mxn(c.parsed.y) } } },
        scales: { x: ejeCat, y: { ...ejeMoneda, beginAtZero: true } } }
    });

    // 4) Comparación de importes: subtotal + IVA por mes (barras apiladas = total)
    const porMes = {};
    conFecha.forEach(f => { const k = f.fecha.slice(0, 7); porMes[k] = porMes[k] || [0, 0]; porMes[k][0] += +f.subtotal || 0; porMes[k][1] += +f.iva || 0; });
    const meses = Object.keys(porMes).sort();
    vacio('g-comparacion', !meses.length);
    grafica('g-comparacion', {
      type: 'bar',
      data: { labels: meses.map(mesTexto), datasets: [
        { label: 'Subtotal', data: meses.map(m => CS.r2(porMes[m][0])), backgroundColor: VERDE, borderRadius: 0, borderSkipped: false, maxBarThickness: 46, stack: 's' },
        { label: 'IVA', data: meses.map(m => CS.r2(porMes[m][1])), backgroundColor: ORO, borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: false, maxBarThickness: 46, stack: 's' }
      ] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top', align: 'end', labels: { color: TEXTO, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3, font: { size: 12 } } },
          tooltip: { ...tooltipBase, callbacks: { label: c => ` ${c.dataset.label}: ${CS.mxn(c.parsed.y)}`, footer: it => 'Total: ' + CS.mxn(it.reduce((a, x) => a + x.parsed.y, 0)) } } },
        scales: { x: { ...ejeCat, stacked: true }, y: { ...ejeMoneda, stacked: true, beginAtZero: true } } }
    });

    // 5) Flujo bancario (si hay estado de cuenta cargado)
    const movs = CS.state.movimientos.filter(m => m.fecha);
    $('bloque-flujo').classList.toggle('oculto', !movs.length);
    if (movs.length) {
      const porDia = {};
      movs.forEach(m => { porDia[m.fecha] = porDia[m.fecha] || [0, 0]; porDia[m.fecha][0] += +m.cargo || 0; porDia[m.fecha][1] += +m.abono || 0; });
      const ds = Object.keys(porDia).sort();
      grafica('g-flujo', {
        type: 'bar',
        data: { labels: ds.map(d => CS.fechaLegible(d).slice(0, 5)), datasets: [
          { label: 'Cargos (retiros)', data: ds.map(d => CS.r2(porDia[d][0])), backgroundColor: '#B3261E', borderRadius: 4, maxBarThickness: 18 },
          { label: 'Abonos (depósitos)', data: ds.map(d => CS.r2(porDia[d][1])), backgroundColor: VERDE, borderRadius: 4, maxBarThickness: 18 }
        ] },
        options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { position: 'top', align: 'end', labels: { color: TEXTO, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } }, tooltip: { ...tooltipBase, callbacks: { title: it => CS.fechaLegible(ds[it[0].dataIndex]), label: c => ` ${c.dataset.label}: ${CS.mxn(c.parsed.y)}` } } },
          scales: { x: ejeCat, y: { ...ejeMoneda, beginAtZero: true } } }
      });
    }
  }

  function tablaDetalle(lista) {
    const tb = $('tabla-dashboard').querySelector('tbody');
    if (!lista.length) {
      tb.innerHTML = `<tr><td class="vacio" colspan="9">${CS.state.facturas.length ? 'Ningún registro coincide con los filtros.' : 'Sin datos. Extrae facturas en la Aplicación 01 o importa un Excel, CSV o Google Sheets.'}</td></tr>`;
      return;
    }
    const orden = [...lista].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    tb.innerHTML = orden.slice(0, 500).map(f => `<tr>
      <td style="padding:8px 10px;white-space:nowrap">${CS.fechaLegible(f.fecha) || '—'}</td><td style="padding:8px 10px">${CS.esc(nombreProveedor(f))}</td>
      <td style="padding:8px 10px">${CS.esc(f.rfc || '')}</td><td style="padding:8px 10px;max-width:280px">${CS.esc(f.concepto || '')}</td>
      <td style="padding:8px 10px">${CS.esc(f.categoria || 'Otros')}</td><td style="padding:8px 10px"><span class="origen">${CS.esc(f.origen || 'Manual')}</span></td>
      <td class="num" style="padding:8px 10px">${CS.mxn(f.subtotal)}</td><td class="num" style="padding:8px 10px">${CS.mxn(f.iva)}</td><td class="num" style="padding:8px 10px;font-weight:700">${CS.mxn(f.total)}</td></tr>`).join('');
  }

  function actualizar() {
    actualizarOpciones();
    const lista = filtrar();
    kpis(lista);
    tablaDetalle(lista);
    if ($('vista-dashboard').classList.contains('activa')) dibujar(lista);
    else pendiente = true;
  }
  let pendiente = true;
  CS.actualizarDashboard = actualizar;
  CS.mostrarDashboard = () => { if (pendiente) { pendiente = false; } dibujar(filtrar()); };

  /* ================= IMPORTACIÓN (Excel / CSV / Sheets) ================= */
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const SINONIMOS = {
    emisor: ['emisor', 'proveedor', 'nombreemisor', 'razonsocial', 'nombre', 'nombredelemisor', 'empresa', 'vendedor'],
    rfc: ['rfc', 'rfcemisor', 'rfcdelemisor', 'rfcproveedor'],
    fecha: ['fecha', 'fechaemision', 'fechadeemision', 'fechafactura', 'date', 'dia'],
    subtotal: ['subtotal', 'importe', 'base', 'subtotalmxn'],
    iva: ['iva', 'ivatrasladado', 'impuesto', 'impuestos', 'iva16'],
    total: ['total', 'totalmxn', 'monto', 'importetotal', 'totalfactura'],
    concepto: ['concepto', 'descripcion', 'detalle', 'conceptos'],
    categoria: ['categoria', 'tipo', 'tipodegasto', 'clasificacion', 'rubro', 'cuenta']
  };
  function mapearColumnas(encabezados) {
    const mapa = {};
    const n = encabezados.map(norm);
    Object.entries(SINONIMOS).forEach(([campo, sins]) => {
      let i = n.findIndex(h => sins.includes(h));
      if (i < 0) i = n.findIndex(h => sins.some(s => s.length > 3 && h.startsWith(s)));
      if (i >= 0 && !Object.values(mapa).includes(i)) mapa[campo] = i;
    });
    if (mapa.subtotal !== undefined && mapa.total === undefined && n[mapa.subtotal] === 'importe') { mapa.total = mapa.subtotal; delete mapa.subtotal; }
    return mapa;
  }
  function filasARegistros(filas, origen) {
    // Busca la fila de encabezados (la primera con al menos 2 columnas reconocidas)
    let iEnc = -1, mapa = null;
    for (let i = 0; i < Math.min(filas.length, 15); i++) {
      const m = mapearColumnas(filas[i] || []);
      if (Object.keys(m).length >= 2 && (m.total !== undefined || m.subtotal !== undefined)) { iEnc = i; mapa = m; break; }
    }
    if (!mapa) throw new Error('No se reconocieron columnas. Incluye al menos “Proveedor” y “Total” (descarga la plantilla).');
    const regs = [];
    const catNorm = Object.fromEntries(CS.config.categorias.map(c => [norm(c), c]));
    for (const fila of filas.slice(iEnc + 1)) {
      if (!fila || !fila.some(c => String(c ?? '').trim())) continue;
      if (fila.some(c => /^total(es)?$/i.test(String(c ?? '').trim()))) continue; // fila de totales
      const g = c => mapa[c] !== undefined ? fila[mapa[c]] : null;
      let subtotal = CS.parseMonto(g('subtotal')), iva = CS.parseMonto(g('iva')), total = CS.parseMonto(g('total'));
      if (total === null && subtotal !== null) total = CS.r2(subtotal + (iva || 0));
      if (subtotal === null && total !== null && iva !== null) subtotal = CS.r2(total - iva);
      if (iva === null && total !== null && subtotal !== null) iva = CS.r2(total - subtotal);
      if (total === null) continue;
      const emisor = String(g('emisor') ?? '').trim();
      if (/^total(es)?$/i.test(emisor)) continue;
      const concepto = String(g('concepto') ?? '').trim();
      const catTxt = String(g('categoria') ?? '').trim();
      const categoria = catNorm[norm(catTxt)] || CS.config.categorias.find(c => norm(c).startsWith(norm(catTxt)) && catTxt.length > 3) || CS.categorizar(concepto, emisor, catTxt);
      const f = g('fecha');
      const fecha = typeof f === 'number' ? CS.parseFecha(new Date(Math.round((f - 25569) * 864e5) + new Date().getTimezoneOffset() * 6e4)) : CS.parseFecha(f);
      regs.push({ id: CS.uid(), archivo: '', origen, emisor, rfc: String(g('rfc') ?? '').toUpperCase().trim(), fecha, concepto, categoria, subtotal, iva, retenciones: 0, total, uuid: '' });
    }
    return regs;
  }
  CS._filasARegistros = filasARegistros;

  async function importarArchivo(file) {
    try {
      const buf = await file.arrayBuffer();
      const esCSV = /\.csv$/i.test(file.name);
      const wb = esCSV ? XLSX.read(new TextDecoder('utf-8').decode(buf).replace(/^﻿/, ''), { type: 'string', raw: true }) : XLSX.read(buf, { type: 'array', cellDates: true });
      let regs = [];
      for (const nombre of wb.SheetNames) {
        const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: !esCSV, defval: '' });
        try { regs = filasARegistros(filas, esCSV ? 'CSV' : 'Excel'); if (regs.length) break; } catch (e) { if (nombre === wb.SheetNames[wb.SheetNames.length - 1] && !regs.length) throw e; }
      }
      if (!regs.length) throw new Error('El archivo no contiene filas con importes.');
      regs.forEach(r => r.archivo = file.name);
      CS.state.facturas.push(...regs);
      CS.cambio('facturas');
      $('nota-importar').textContent = `Último archivo importado: ${file.name} (${regs.length} registros).`;
      CS.toast(`Se importaron ${regs.length} registros de ${CS.esc(file.name)}.`, 'ok');
    } catch (e) {
      console.error(e);
      CS.toast('No se pudo importar: ' + CS.esc(e.message), 'err', 7000);
    }
  }

  async function sincronizarSheets(silencioso) {
    const url = CS.state.ajustes.sheetsUrl;
    const csvUrl = CS.urlSheetsCSV(url);
    if (!csvUrl) { CS.toast('El enlace no parece de Google Sheets.', 'err'); return; }
    const btn = $('gs-actualizar');
    btn.disabled = true;
    try {
      const r = await fetch(csvUrl, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'No se encontró la hoja.' : `Google respondió ${r.status}.`);
      const txt = await r.text();
      if (/^\s*<!DOCTYPE|<html/i.test(txt)) throw new Error('La hoja no es pública. Compártela como “Cualquier persona con el enlace”.');
      const wb = XLSX.read(txt, { type: 'string', raw: true });
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const regs = filasARegistros(filas, 'Google Sheets');
      regs.forEach(x => x.archivo = 'Google Sheets');
      CS.state.facturas = CS.state.facturas.filter(f => f.origen !== 'Google Sheets').concat(regs);
      CS.state.ajustes.sheetsUltima = new Date().toISOString();
      CS.cambio('facturas');
      estadoGS();
      if (!silencioso) CS.toast(`Google Sheets sincronizado: ${regs.length} registros.`, 'ok');
    } catch (e) {
      console.error(e);
      const msg = e instanceof TypeError ? 'No se pudo conectar con Google Sheets. Verifica que la hoja esté compartida como “Cualquier persona con el enlace”.' : e.message;
      CS.toast('Google Sheets: ' + CS.esc(msg), 'err', 8000);
      $('gs-nota').textContent = 'Error: ' + msg;
    } finally { btn.disabled = !CS.state.ajustes.sheetsUrl; }
  }

  function estadoGS() {
    const on = !!CS.state.ajustes.sheetsUrl;
    const el = $('gs-estado');
    el.classList.toggle('on', on);
    el.innerHTML = `<span class="punto"></span>${on ? 'Conectado' : 'Sin conectar'}`;
    $('gs-actualizar').disabled = !on; $('gs-desconectar').disabled = !on;
    if (on) {
      $('gs-url').value = CS.state.ajustes.sheetsUrl;
      const n = CS.state.facturas.filter(f => f.origen === 'Google Sheets').length;
      const u = CS.state.ajustes.sheetsUltima ? new Date(CS.state.ajustes.sheetsUltima).toLocaleString('es-MX') : '—';
      $('gs-nota').textContent = `${n} registros desde Google Sheets · última actualización: ${u}`;
    }
    $('gs-auto').checked = !!CS.state.ajustes.sheetsAuto;
    clearInterval(temporizadorGS);
    if (on && CS.state.ajustes.sheetsAuto) temporizadorGS = setInterval(() => sincronizarSheets(true), 60000);
  }

  function descargarPlantilla() {
    CS.exportarExcel([{ nombre: 'Gastos', encabezados: ['Fecha', 'Proveedor', 'RFC', 'Concepto', 'Categoría', 'Subtotal', 'IVA', 'Total'], filas: [],
      anchos: [12, 32, 16, 40, 26, 14, 12, 14] },
    { nombre: 'Categorías válidas', encabezados: ['Categoría'], filas: CS.config.categorias.map(c => [c]), anchos: [34] }], 'Plantilla_ContaSmart_Gastos.xlsx');
    CS.toast('Plantilla descargada. Llénala y vuelve a importarla (o súbela a Google Sheets).', 'ok');
  }

  function exportarVista() {
    const lista = filtrar();
    if (!lista.length) return CS.toast('No hay datos en la vista actual.', 'warn');
    const filtros = [['Desde', $('f-desde').value || 'Todas'], ['Hasta', $('f-hasta').value || 'Todas'], ['Proveedor', $('f-proveedor').value || 'Todos'], ['Categoría', $('f-categoria').value || 'Todas']];
    const suma = k => CS.r2(lista.reduce((a, f) => a + (+f[k] || 0), 0));
    const ind = [['Total de operaciones', lista.length], ['Total de gastos', suma('total')], ['Subtotal acumulado', suma('subtotal')], ['IVA acumulado', suma('iva')], ['Número de proveedores', new Set(lista.map(f => f.rfc || nombreProveedor(f))).size], ['', ''], ...filtros.map(f => ['Filtro: ' + f[0], f[0] === 'Proveedor' && $('f-proveedor').value ? nombreProveedor({ rfc: f[1] }) : f[1]])];
    const porCat = {}; lista.forEach(f => { const k = f.categoria || 'Otros'; porCat[k] = (porCat[k] || 0) + (+f.total || 0); });
    CS.exportarExcel([
      { nombre: 'Indicadores', encabezados: ['Indicador', 'Valor'], filas: ind, anchos: [30, 20], formatos: { 1: 'moneda' } },
      { nombre: 'Operaciones', encabezados: CS.encabezadosFacturas, filas: CS.filasFacturas(lista), anchos: [5, 26, 34, 16, 12, 44, 24, 14, 13, 13, 14, 38, 12, 40],
        formatos: { 4: 'fecha', 7: 'moneda', 8: 'moneda', 9: 'moneda', 10: 'moneda' }, totales: { 7: 1, 8: 1, 9: 1, 10: 1 }, etiquetaTotalCol: 6 },
      { nombre: 'Por categoría', encabezados: ['Categoría', 'Total', '% del total'], filas: Object.entries(porCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => [c, CS.r2(v), CS.r2((v / suma('total')) * 100)]), anchos: [32, 16, 12], formatos: { 1: 'moneda' } }
    ], `ContaSmart_Dashboard_${CS.fechaArchivo()}.xlsx`);
    CS.toast('Se descargó el Excel con los indicadores y operaciones filtradas.', 'ok');
  }

  /* ================= EVENTOS ================= */
  CS.iniciarDashboard = function () {
    ['f-desde', 'f-hasta', 'f-proveedor', 'f-categoria'].forEach(id => $(id).addEventListener('change', actualizar));
    $('f-limpiar').addEventListener('click', () => { ['f-desde', 'f-hasta', 'f-proveedor', 'f-categoria'].forEach(id => $(id).value = ''); actualizar(); });
    $('dash-excel').addEventListener('click', exportarVista);
    $('input-importar').addEventListener('change', e => { if (e.target.files[0]) importarArchivo(e.target.files[0]); e.target.value = ''; });
    $('btn-plantilla').addEventListener('click', descargarPlantilla);
    $('gs-conectar').addEventListener('click', () => {
      const url = $('gs-url').value.trim();
      if (!CS.urlSheetsCSV(url)) return CS.toast('Pega el enlace completo de tu hoja de Google Sheets.', 'err');
      CS.state.ajustes.sheetsUrl = url; CS.state.ajustes.sheetsDesconectado = false; CS.guardar(); estadoGS(); sincronizarSheets(false);
    });
    $('gs-actualizar').addEventListener('click', () => sincronizarSheets(false));
    $('gs-desconectar').addEventListener('click', async () => {
      const ok = await CS.confirmar('Desconectar Google Sheets', '¿Quitar la conexión y los registros que vinieron de la hoja?', 'Desconectar');
      if (!ok) return;
      CS.state.ajustes.sheetsUrl = ''; CS.state.ajustes.sheetsAuto = false; CS.state.ajustes.sheetsDesconectado = true;
      CS.state.facturas = CS.state.facturas.filter(f => f.origen !== 'Google Sheets');
      $('gs-url').value = ''; $('gs-nota').textContent = 'Conexión eliminada.';
      CS.cambio('facturas'); estadoGS();
    });
    $('gs-auto').addEventListener('change', e => { CS.state.ajustes.sheetsAuto = e.target.checked; CS.guardar(); estadoGS(); if (e.target.checked) CS.toast('Actualización automática activada (cada 60 segundos).', 'info'); });
    $('gs-script').value = CS.state.ajustes.scriptUrl || '';
    $('gs-script-guardar').addEventListener('click', () => {
      const u = $('gs-script').value.trim();
      if (u && !/^https:\/\/script\.google(usercontent)?\.com\//.test(u)) return CS.toast('La URL debe empezar con https://script.google.com/', 'err');
      CS.state.ajustes.scriptUrl = u; CS.guardar();
      CS.toast(u ? 'URL del Apps Script guardada. Ya puedes usar “Enviar a Google Sheets”.' : 'URL eliminada.', 'ok');
    });
    if (!CS.state.ajustes.sheetsUrl && CS.config.sheetsPredeterminado && !CS.state.ajustes.sheetsDesconectado) CS.state.ajustes.sheetsUrl = CS.config.sheetsPredeterminado;
    estadoGS();
    CS.on('cambio', actualizar);
    actualizar();
    if (CS.state.ajustes.sheetsUrl) sincronizarSheets(true);
  };
})();
