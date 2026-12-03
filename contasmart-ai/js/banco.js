/* =========================================================
   ContaSmart AI — Aplicación 3: Extractor de estados de cuenta
   Detección de columnas, separación de cargos/abonos y
   verificación de saldo renglón por renglón.
   ========================================================= */
(function () {
  'use strict';
  const CS = window.CS;
  const $ = id => document.getElementById(id);

  const RE_CARGO = /^(cargos?|retiros?|d[eé]bitos?|egresos?|salidas?|retiro\/cargo)$/i;
  const RE_ABONO = /^(abonos?|dep[oó]sitos?|cr[eé]ditos?|ingresos?|entradas?)$/i;
  const RE_SALDO = /^(saldos?|operaci[oó]n|liquidaci[oó]n)$/i;
  const PAL_ABONO = /dep[oó]sito|abono|spei\s+recibido|transferencia\s+recibida|traspaso\s+(?:a\s+favor|recibido)|pago\s+recibido|intereses?\s+(?:a\s+favor|ganados)|devoluci[oó]n|n[oó]mina|cobro|bonificaci[oó]n/i;
  const PAL_CARGO = /retiro|cargo|comisi[oó]n|compra|pago\s+(?:de|a|tarjeta|servicio)|spei\s+enviado|transferencia\s+enviada|traspaso\s+a\s+(?:terceros|cuenta)|domiciliaci[oó]n|iva\s+comisi|disposici[oó]n|cheque\s+pagado|isr\s+retenido/i;
  const FIN_TABLA = /^(total(es)?\s+(de\s+)?(movimientos|cargos|abonos)|saldo\s+final|resumen\s+(del\s+)?periodo|saldo\s+al\s+corte|total\s+retiros)/i;
  const RUIDO = /p[aá]gina\s+\d+\s*(de\s+\d+)?|estado\s+de\s+cuenta|este\s+documento|www\.|\.com\b|unidad\s+especializada|condusef|n[uú]mero\s+de\s+cliente/i;

  const BANCOS = [['BBVA', /bbva|bancomer/i], ['Banorte', /banorte/i], ['Santander', /santander/i], ['Citibanamex', /banamex|citibanamex/i],
    ['HSBC', /hsbc/i], ['Scotiabank', /scotiabank/i], ['Inbursa', /inbursa/i], ['BanCoppel', /bancoppel/i], ['Banco Azteca', /banco azteca/i],
    ['Banregio', /banregio/i], ['Afirme', /afirme/i], ['BanBajío', /baj[ií]o/i], ['Nu', /\bnu m[eé]xico\b/i], ['Mercado Pago', /mercado pago/i]];

  /* ================= EXTRACCIÓN ================= */
  function extraerMovimientos(paginas) {
    const lineas = paginas.flat();
    const texto = lineas.map(l => l.text).join('\n');
    const banco = (BANCOS.find(b => b[1].test(texto)) || ['Banco no identificado'])[0];

    // Año del periodo (para fechas como "05/NOV")
    const anios = (texto.match(/\b20\d{2}\b/g) || []).reduce((a, y) => (a[y] = (a[y] || 0) + 1, a), {});
    const anio = +(Object.entries(anios).sort((a, b) => b[1] - a[1])[0] || [new Date().getFullYear()])[0];

    // Saldo inicial y final reportados
    const saldoDe = re => {
      for (let i = 0; i < lineas.length; i++) {
        const m = lineas[i].text.match(re);
        if (!m) continue;
        let ms = CS.montosEn(lineas[i].text.slice(m.index + m[0].length));
        if (!ms.length && lineas[i + 1]) ms = CS.montosEn(lineas[i + 1].text);
        if (ms.length) return { valor: ms[0], linea: i };
      }
      return null;
    };
    const sIni = saldoDe(/saldo\s+(?:anterior|inicial)(?:\s+al\s+[\d/\-a-z ]+?)?|saldo\s+al\s+inicio(?:\s+del\s+periodo)?/i);
    const sFin = saldoDe(/saldo\s+(?:final|actual|al\s+corte|nuevo)(?:\s+del\s+periodo)?/i);

    let columnas = null; // {cargo:{c,r}, abono:{c,r}, saldo:[{c,r}]}
    let enTabla = false;
    const movs = [];
    let actual = null;
    let saldoPrev = sIni ? sIni.valor : null;

    const detectarEncabezado = l => {
      const col = { cargo: null, abono: null, saldo: [] };
      l.items.forEach(it => {
        const palabras = it.str.trim().split(/\s{2,}|\s+(?=(?:cargos?|abonos?|retiros?|dep[oó]sitos?|saldos?)\b)/i);
        palabras.forEach(p => {
          const s = p.trim().replace(/[:.*]/g, '').replace(/\s*\(.*\)$/, '');
          const pos = { c: it.x + it.w / 2, r: it.x + it.w, l: it.x };
          if (RE_CARGO.test(s) || /^(cargos?|retiros?)\s*\/\s*(cargos?|retiros?)$/i.test(s)) col.cargo = col.cargo || pos;
          else if (RE_ABONO.test(s) || /^(abonos?|dep[oó]sitos?)\s*\/\s*(abonos?|dep[oó]sitos?)$/i.test(s)) col.abono = col.abono || pos;
          else if (RE_SALDO.test(s) || /^saldo\s+(operaci[oó]n|liquidaci[oó]n|final|disponible)$/i.test(s)) col.saldo.push(pos);
        });
      });
      return (col.cargo && col.abono) || ((col.cargo || col.abono) && col.saldo.length) ? col : null;
    };

    const clasificarPorColumna = (it) => {
      const cand = [];
      const ac = it.x + it.w / 2, ar = it.x + it.w;
      const dist = p => Math.min(Math.abs(ac - p.c), Math.abs(ar - p.r));
      if (columnas.cargo) cand.push(['cargo', dist(columnas.cargo)]);
      if (columnas.abono) cand.push(['abono', dist(columnas.abono)]);
      columnas.saldo.forEach((s, i) => cand.push([i === 0 ? 'saldo' : 'saldo2', dist(s)]));
      cand.sort((a, b) => a[1] - b[1]);
      return cand.length ? cand[0][0] : null;
    };

    const cerrar = () => {
      if (!actual) return;
      if (actual.cargo !== null || actual.abono !== null || actual.monto !== null) movs.push(actual);
      actual = null;
    };

    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      const t = l.text.trim();
      if (!t) continue;

      const enc = detectarEncabezado(l);
      if (enc) { cerrar(); columnas = enc; enTabla = true; continue; }
      // Segunda línea de encabezado con solo "SALDO" (p. ej. SALDO OPERACIÓN / LIQUIDACIÓN)
      if (columnas && !actual && /^(saldos?\s*)+$/i.test(t.replace(/\s+/g, ' ').trim())) {
        if (!columnas.saldo.length) l.items.forEach(it => columnas.saldo.push({ c: it.x + it.w / 2, r: it.x + it.w, l: it.x }));
        continue;
      }
      if (FIN_TABLA.test(t)) { cerrar(); enTabla = false; continue; }
      if (/saldo\s+(anterior|inicial)/i.test(t) && !CS.fechaInicial(t, anio)) { continue; }

      const fi = CS.fechaInicial(t, anio);
      const montoItems = l.items.filter(it => CS.esSoloMonto(it.str));
      const textoSinMontos = l.items.filter(it => !CS.esSoloMonto(it.str)).map(it => it.str).join(' ');

      if (fi && (enTabla || !columnas)) {
        cerrar();
        // Descripción: texto sin la fecha inicial (y sin una 2a fecha de liquidación) ni importes
        let desc = textoSinMontos.trim();
        const f1 = CS.fechaInicial(desc, anio); if (f1) desc = f1.resto;
        const f2 = CS.fechaInicial(desc, anio); if (f2) desc = f2.resto;
        actual = { id: CS.uid(), fecha: fi.fecha, descripcion: desc.replace(/\s{2,}/g, ' ').trim(), cargo: null, abono: null, saldo: null, monto: null, montos: [], metodo: '' };
        asignarMontos(actual, montoItems);
        continue;
      }
      if (!actual) continue;
      // Renglón de continuación
      if (RUIDO.test(t) || /^(fecha|descripci[oó]n|concepto)\b/i.test(t)) { cerrar(); continue; }
      if (montoItems.length && actual.cargo === null && actual.abono === null && actual.monto === null) {
        asignarMontos(actual, montoItems);
        if (textoSinMontos.trim()) actual.descripcion += ' ' + textoSinMontos.trim();
      } else if (!montoItems.length && textoSinMontos.trim() && actual.descripcion.length < 220) {
        actual.descripcion += ' ' + textoSinMontos.trim().replace(/\s{2,}/g, ' ');
      } else if (montoItems.length) {
        cerrar(); // importes sueltos que no pertenecen al movimiento
      }
    }
    cerrar();

    function asignarMontos(mov, items) {
      if (!items.length) return;
      if (columnas) {
        items.forEach(it => {
          const v = Math.abs(CS.parseMonto(it.str));
          const col = clasificarPorColumna(it);
          if (col === 'cargo' && mov.cargo === null) mov.cargo = v;
          else if (col === 'abono' && mov.abono === null) mov.abono = v;
          else if (col === 'saldo' && mov.saldo === null) mov.saldo = CS.parseMonto(it.str);
          else if (col === 'saldo2') { /* saldo de liquidación: se ignora */ }
        });
        mov.metodo = 'columnas';
      } else {
        const vals = items.map(it => CS.parseMonto(it.str));
        if (vals.length >= 2) { mov.saldo = vals[vals.length - 1]; mov.monto = Math.abs(vals[vals.length - 2]); }
        else mov.monto = Math.abs(vals[0]);
        mov.metodo = 'saldo';
      }
    }

    // Resolver tipo (cargo/abono) donde falte y corregir con el saldo
    movs.forEach(m => {
      const monto = m.monto ?? m.cargo ?? m.abono;
      if (saldoPrev !== null && m.saldo !== null && monto !== null) {
        const comoCargo = Math.abs(saldoPrev - monto - m.saldo) < 0.02;
        const comoAbono = Math.abs(saldoPrev + monto - m.saldo) < 0.02;
        if (m.monto !== null) {
          if (comoAbono && !comoCargo) { m.abono = monto; m.cargo = null; }
          else if (comoCargo && !comoAbono) { m.cargo = monto; m.abono = null; }
        } else if (m.cargo !== null && m.abono === null && comoAbono && !comoCargo) { m.abono = m.cargo; m.cargo = null; m.corregido = true; }
        else if (m.abono !== null && m.cargo === null && comoCargo && !comoAbono) { m.cargo = m.abono; m.abono = null; m.corregido = true; }
      }
      if (m.cargo === null && m.abono === null && monto !== null) {
        if (PAL_ABONO.test(m.descripcion) && !PAL_CARGO.test(m.descripcion)) m.abono = monto; else m.cargo = monto;
        m.porPalabras = true;
      }
      if (m.saldo !== null) saldoPrev = m.saldo;
      else if (saldoPrev !== null) saldoPrev = CS.r2(saldoPrev - (m.cargo || 0) + (m.abono || 0));
      delete m.monto; delete m.montos;
    });

    return { banco, anio, saldoInicial: sIni ? sIni.valor : null, saldoFinal: sFin ? sFin.valor : null, movimientos: movs, columnasDetectadas: !!columnas };
  }
  CS._extraerMovimientos = extraerMovimientos;

  /* ================= VERIFICACIÓN ================= */
  function verificar() {
    let prev = CS.state.banco.saldoInicial;
    return CS.state.movimientos.map((m, i) => {
      const msgs = [];
      let estado = 'ok';
      if (!m.fecha) { msgs.push('Falta la fecha.'); estado = 'warn'; }
      if ((m.cargo || 0) && (m.abono || 0)) { msgs.push('Tiene cargo y abono a la vez.'); estado = 'warn'; }
      if (!(m.cargo || 0) && !(m.abono || 0)) { msgs.push('Sin importe.'); estado = 'warn'; }
      if (prev === null || prev === undefined) {
        if (i === 0 && m.saldo !== null && m.saldo !== undefined) prev = CS.r2(m.saldo + (m.cargo || 0) - (m.abono || 0)); // se infiere del primer renglón
      }
      const esperado = (prev !== null && prev !== undefined) ? CS.r2(prev - (m.cargo || 0) + (m.abono || 0)) : null;
      if (m.saldo !== null && m.saldo !== undefined && m.saldo !== '' && esperado !== null) {
        const dif = CS.r2(m.saldo - esperado);
        if (Math.abs(dif) > 0.02) { msgs.push(`El saldo esperado era ${CS.mxn(esperado)} (diferencia ${CS.mxn(dif)}). Revisa el importe o si es cargo/abono.`); estado = 'warn'; }
        prev = m.saldo;
      } else {
        if (esperado !== null) msgs.push(`Saldo calculado: ${CS.mxn(esperado)} (el documento no muestra saldo en este renglón).`);
        prev = esperado;
      }
      if (m.corregido) msgs.push('Se movió de columna porque el saldo indicaba el tipo contrario.');
      if (m.porPalabras) msgs.push('Tipo asignado por la descripción (sin saldo para comprobar).');
      return { estado, msgs, esperado };
    });
  }

  /* ================= TABLA ================= */
  function totales() {
    const cargos = CS.r2(CS.state.movimientos.reduce((a, m) => a + (+m.cargo || 0), 0));
    const abonos = CS.r2(CS.state.movimientos.reduce((a, m) => a + (+m.abono || 0), 0));
    return { cargos, abonos, nC: CS.state.movimientos.filter(m => +m.cargo).length, nA: CS.state.movimientos.filter(m => +m.abono).length };
  }

  function render() {
    const tb = $('tabla-banco').querySelector('tbody'), tf = $('tabla-banco').querySelector('tfoot');
    const movs = CS.state.movimientos, b = CS.state.banco;
    const ver = verificar();
    const t = totales();
    const ini = b.saldoInicial ?? (movs.length && movs[0].saldo != null ? CS.r2(movs[0].saldo + (movs[0].cargo || 0) - (movs[0].abono || 0)) : null);
    const finCalc = ini !== null ? CS.r2(ini - t.cargos + t.abonos) : null;

    $('b-movs').textContent = movs.length;
    $('b-movs-nota').textContent = movs.length ? `${ver.filter(v => v.estado === 'ok').length} verificados · ${ver.filter(v => v.estado !== 'ok').length} por revisar` : (b.archivo ? '—' : 'Sin estado de cuenta');
    $('b-cargos').textContent = CS.mxn(t.cargos); $('b-cargos-n').textContent = `${t.nC} cargo(s)`;
    $('b-abonos').textContent = CS.mxn(t.abonos); $('b-abonos-n').textContent = `${t.nA} abono(s)`;
    $('b-saldo').textContent = finCalc !== null ? CS.mxn(finCalc) : '—';

    const conc = $('ban-conciliacion');
    if (movs.length && finCalc !== null && b.saldoFinal !== null && b.saldoFinal !== undefined) {
      const dif = CS.r2(finCalc - b.saldoFinal);
      const ok = Math.abs(dif) <= 0.02;
      conc.className = 'conciliacion ' + (ok ? 'ok' : 'warn');
      conc.innerHTML = ok
        ? `<svg><use href="#i-ok"/></svg>El estado de cuenta cuadra: saldo inicial ${CS.mxn(ini)} − cargos ${CS.mxn(t.cargos)} + abonos ${CS.mxn(t.abonos)} = saldo final reportado ${CS.mxn(b.saldoFinal)}.`
        : `<svg><use href="#i-alerta"/></svg>Diferencia de ${CS.mxn(dif)} contra el saldo final reportado (${CS.mxn(b.saldoFinal)}). Revisa los renglones marcados en ámbar.`;
    } else if (movs.length) {
      const nOk = ver.filter(v => v.estado === 'ok').length;
      conc.className = 'conciliacion ' + (nOk === movs.length ? 'ok' : 'warn');
      conc.innerHTML = `<svg><use href="#${nOk === movs.length ? 'i-ok' : 'i-alerta'}"/></svg>${nOk} de ${movs.length} movimientos verificados contra el saldo. ${b.saldoFinal == null ? 'No se encontró el saldo final en el documento; puedes escribirlo arriba para conciliar.' : ''}`;
    } else conc.className = 'conciliacion oculto';

    if (!movs.length) {
      tb.innerHTML = `<tr><td class="vacio" colspan="8">Aún no hay movimientos. Carga un estado de cuenta en PDF.</td></tr>`;
      tf.innerHTML = ''; return;
    }
    const q = $('ban-buscar').value.trim().toLowerCase(), tipo = $('ban-tipo').value;
    const icono = { ok: 'i-ok', warn: 'i-alerta' }, etq = { ok: 'Cuadra', warn: 'Revisar' };
    let visibles = 0;
    tb.innerHTML = movs.map((m, i) => {
      const v = ver[i];
      if (q && !(m.descripcion || '').toLowerCase().includes(q)) return '';
      if (tipo === 'cargo' && !+m.cargo) return '';
      if (tipo === 'abono' && !+m.abono) return '';
      if (tipo === 'revisar' && v.estado === 'ok') return '';
      visibles++;
      return `<tr data-id="${m.id}" class="${v.estado === 'ok' ? '' : 'fila-warn'}">
        <td style="padding-left:10px;color:var(--gris-500)">${i + 1}</td>
        <td class="w-fecha"><input type="date" class="celda ${m.fecha ? '' : 'invalida'}" data-campo="fecha" value="${m.fecha || ''}" aria-label="Fecha"></td>
        <td class="w-desc"><input class="celda" data-campo="descripcion" value="${CS.esc(m.descripcion)}" title="${CS.esc(m.descripcion)}" aria-label="Descripción"></td>
        <td class="w-monto"><input class="celda num" data-campo="cargo" value="${CS.num(m.cargo)}" inputmode="decimal" aria-label="Cargo" style="color:${+m.cargo ? 'var(--err)' : 'inherit'}"></td>
        <td class="w-monto"><input class="celda num" data-campo="abono" value="${CS.num(m.abono)}" inputmode="decimal" aria-label="Abono" style="color:${+m.abono ? 'var(--ok)' : 'inherit'}"></td>
        <td class="w-monto"><input class="celda num" data-campo="saldo" value="${CS.num(m.saldo)}" inputmode="decimal" aria-label="Saldo"></td>
        <td><span class="estado estado-${v.estado}" title="${CS.esc(v.msgs.join('\n') || 'Saldo anterior − cargo + abono = saldo')}"><svg><use href="#${icono[v.estado]}"/></svg>${etq[v.estado]}</span></td>
        <td style="white-space:nowrap"><button class="btn-icono" data-accion="cambiar" title="Cambiar entre cargo y abono"><svg><use href="#i-intercambiar"/></svg></button><button class="btn-icono" data-accion="borrar" title="Eliminar"><svg><use href="#i-basura"/></svg></button></td>
      </tr>`;
    }).join('') || `<tr><td class="vacio" colspan="8">Ningún movimiento coincide con el filtro.</td></tr>`;
    tf.innerHTML = `<tr><td colspan="3">${visibles === movs.length ? movs.length + ' movimientos' : `${visibles} de ${movs.length} movimientos (totales de todos)`}</td><td class="num" style="color:var(--err)">${CS.mxn(t.cargos)}</td><td class="num" style="color:var(--ok)">${CS.mxn(t.abonos)}</td><td class="num">${finCalc !== null ? CS.mxn(finCalc) : ''}</td><td colspan="2"></td></tr>`;
  }
  CS.renderBanco = render;

  function renderMeta() {
    const b = CS.state.banco;
    $('ban-meta').classList.toggle('oculto', !b.archivo && !CS.state.movimientos.length);
    $('ban-nombre').value = b.nombre || '';
    $('ban-saldo-inicial').value = CS.num(b.saldoInicial);
    $('ban-saldo-final').value = CS.num(b.saldoFinal);
  }

  /* ================= PROCESAMIENTO ================= */
  let procesando = false;
  async function procesar(file) {
    if (!file) return;
    if (procesando) return CS.toast('Espera a que termine el procesamiento actual.', 'warn');
    if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return CS.toast('Selecciona un archivo PDF (o una imagen JPG/PNG).', 'err');
    if (CS.state.movimientos.length) {
      const ok = await CS.confirmar('Reemplazar movimientos', `Ya hay ${CS.state.movimientos.length} movimientos cargados. ¿Reemplazarlos con “${CS.esc(file.name)}”?`, 'Reemplazar');
      if (!ok) return;
    }
    procesando = true;
    const prog = CS.progreso('ban'); prog.mostrar();
    prog.set(0, 'Leyendo estado de cuenta…', file.name);
    try {
      const ocrModo = $('ban-ocr-forzar').checked ? 'forzar' : ($('ban-ocr-auto').checked ? 'auto' : 'no');
      const doc = await CS.leerDocumento(file, { ocr: ocrModo, onProgreso: (p, t) => prog.set(p * 0.95, t, file.name) });
      if (doc.sinTexto && !doc.usoOCR) throw new Error('El PDF parece escaneado y el OCR está desactivado. Activa “Usar OCR”.');
      prog.set(96, 'Identificando movimientos…');
      const r = extraerMovimientos(doc.paginas);
      if (!r.movimientos.length) throw new Error('No se encontraron movimientos con fecha e importe. Verifica que sea un estado de cuenta (o prueba “Forzar OCR”).');
      CS.state.movimientos = r.movimientos;
      CS.state.banco = { nombre: r.banco, saldoInicial: r.saldoInicial, saldoFinal: r.saldoFinal, archivo: file.name, ocr: doc.usoOCR };
      renderMeta(); render(); CS.cambio('banco');
      prog.set(100, 'Listo', `${r.movimientos.length} movimientos · ${doc.usoOCR ? 'texto reconocido con OCR' : 'texto digital'} · ${r.columnasDetectadas ? 'columnas detectadas' : 'tipo deducido por saldo'}`);
      const nRev = verificar().filter(v => v.estado !== 'ok').length;
      CS.toast(`Se extrajeron ${r.movimientos.length} movimientos de ${CS.esc(file.name)}${nRev ? ` (${nRev} por revisar)` : ', todos verificados contra el saldo'}.`, nRev ? 'warn' : 'ok', 6500);
    } catch (e) {
      console.error(e);
      prog.set(100, 'No se pudo procesar', e.message);
      CS.toast(CS.esc(e.message || 'Error al leer el documento.'), 'err', 8000);
    } finally {
      procesando = false;
      setTimeout(() => prog.ocultar(), 2500);
    }
  }

  /* ================= EXPORTACIÓN ================= */
  const ENC = ['#', 'Fecha', 'Descripción / concepto', 'Cargo (retiro)', 'Abono (depósito)', 'Saldo', 'Verificación'];
  function filas() {
    const ver = verificar();
    return CS.state.movimientos.map((m, i) => [i + 1, m.fecha || '', m.descripcion || '', m.cargo ?? '', m.abono ?? '', m.saldo ?? '', ver[i].estado === 'ok' ? 'Cuadra' : ver[i].msgs.join(' ')]);
  }
  function exportarExcel() {
    if (!CS.state.movimientos.length) return CS.toast('No hay movimientos para exportar.', 'warn');
    const b = CS.state.banco, t = totales();
    const ini = b.saldoInicial ?? null;
    const resumen = [['Archivo', b.archivo || ''], ['Banco', b.nombre || ''], ['Saldo inicial', ini ?? ''], ['Total cargos (retiros)', t.cargos], ['Número de cargos', t.nC],
      ['Total abonos (depósitos)', t.abonos], ['Número de abonos', t.nA], ['Saldo final calculado', ini !== null ? CS.r2(ini - t.cargos + t.abonos) : ''], ['Saldo final reportado', b.saldoFinal ?? ''],
      ['Diferencia', ini !== null && b.saldoFinal != null ? CS.r2(ini - t.cargos + t.abonos - b.saldoFinal) : '']];
    CS.exportarExcel([
      { nombre: 'Movimientos', encabezados: ENC, filas: filas(), anchos: [5, 12, 60, 16, 16, 16, 40], formatos: { 1: 'fecha', 3: 'moneda', 4: 'moneda', 5: 'moneda' }, totales: { 3: 1, 4: 1 }, etiquetaTotalCol: 2 },
      { nombre: 'Cargos', encabezados: ['Fecha', 'Descripción', 'Importe'], filas: CS.state.movimientos.filter(m => +m.cargo).map(m => [m.fecha || '', m.descripcion, m.cargo]), anchos: [12, 60, 16], formatos: { 0: 'fecha', 2: 'moneda' }, totales: { 2: 1 }, etiquetaTotalCol: 1 },
      { nombre: 'Abonos', encabezados: ['Fecha', 'Descripción', 'Importe'], filas: CS.state.movimientos.filter(m => +m.abono).map(m => [m.fecha || '', m.descripcion, m.abono]), anchos: [12, 60, 16], formatos: { 0: 'fecha', 2: 'moneda' }, totales: { 2: 1 }, etiquetaTotalCol: 1 },
      { nombre: 'Resumen', encabezados: ['Concepto', 'Valor'], filas: resumen, anchos: [28, 40], formatos: { 1: 'moneda' } }
    ], `ContaSmart_EstadoCuenta_${CS.fechaArchivo()}.xlsx`);
    CS.toast(`Se descargó el Excel con ${CS.state.movimientos.length} movimientos.`, 'ok');
  }

  /* ================= EVENTOS ================= */
  CS.iniciarBanco = function () {
    const input = $('input-banco'), zona = $('zona-banco');
    input.addEventListener('change', () => { procesar(input.files[0]); input.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => zona.addEventListener(ev, e => { e.preventDefault(); zona.classList.add('arrastrando'); }));
    ['dragleave', 'drop'].forEach(ev => zona.addEventListener(ev, e => { e.preventDefault(); zona.classList.remove('arrastrando'); }));
    zona.addEventListener('drop', e => procesar(e.dataTransfer.files[0]));
    $('ban-ocr-forzar').addEventListener('change', e => { if (e.target.checked) $('ban-ocr-auto').checked = true; });

    const tabla = $('tabla-banco');
    tabla.addEventListener('change', e => {
      const el = e.target.closest('[data-campo]'); if (!el) return;
      const m = CS.state.movimientos.find(x => x.id === el.closest('tr').dataset.id); if (!m) return;
      const c = el.dataset.campo;
      if (['cargo', 'abono', 'saldo'].includes(c)) {
        const n = CS.parseMonto(el.value);
        if (el.value.trim() && n === null) { CS.toast('Escribe un importe válido, por ejemplo 1,250.00', 'err'); el.classList.add('invalida'); return; }
        m[c] = c === 'saldo' ? n : (n === null ? null : Math.abs(n));
        delete m.corregido; delete m.porPalabras;
      } else m[c] = el.value.trim();
      render(); CS.cambio('banco');
    });
    tabla.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input.celda')) e.target.blur(); });
    tabla.addEventListener('click', e => {
      const b = e.target.closest('[data-accion]'); if (!b) return;
      const id = b.closest('tr').dataset.id;
      const m = CS.state.movimientos.find(x => x.id === id);
      if (b.dataset.accion === 'borrar') CS.state.movimientos = CS.state.movimientos.filter(x => x.id !== id);
      else if (b.dataset.accion === 'cambiar' && m) { [m.cargo, m.abono] = [m.abono, m.cargo]; delete m.corregido; delete m.porPalabras; }
      render(); CS.cambio('banco');
    });
    $('ban-buscar').addEventListener('input', render);
    $('ban-tipo').addEventListener('change', render);
    const metaMonto = (id, campo) => $(id).addEventListener('change', e => {
      const n = CS.parseMonto(e.target.value);
      CS.state.banco[campo] = e.target.value.trim() ? n : null;
      e.target.value = CS.num(CS.state.banco[campo]);
      render(); CS.cambio('banco');
    });
    metaMonto('ban-saldo-inicial', 'saldoInicial'); metaMonto('ban-saldo-final', 'saldoFinal');
    $('ban-nombre').addEventListener('change', e => { CS.state.banco.nombre = e.target.value; CS.guardar(); });

    $('ban-agregar').addEventListener('click', () => {
      const ult = CS.state.movimientos[CS.state.movimientos.length - 1];
      CS.state.movimientos.push({ id: CS.uid(), fecha: ult ? ult.fecha : null, descripcion: '', cargo: null, abono: null, saldo: null });
      $('ban-meta').classList.remove('oculto');
      render(); CS.cambio('banco');
      const fs = tabla.querySelectorAll('tbody tr'); fs[fs.length - 1].querySelector('[data-campo=descripcion]')?.focus();
    });
    $('ban-excel').addEventListener('click', exportarExcel);
    $('ban-csv').addEventListener('click', () => {
      if (!CS.state.movimientos.length) return CS.toast('No hay movimientos para exportar.', 'warn');
      CS.exportarCSV(ENC, filas(), `ContaSmart_EstadoCuenta_${CS.fechaArchivo()}.csv`);
      CS.toast('Se descargó el archivo CSV.', 'ok');
    });
    $('ban-sheets').addEventListener('click', () => {
      if (!CS.state.movimientos.length) return CS.toast('No hay movimientos para enviar.', 'warn');
      CS.enviarASheets('Estado de cuenta', ENC, filas());
    });
    $('ban-limpiar').addEventListener('click', async () => {
      if (!CS.state.movimientos.length) return CS.toast('No hay movimientos cargados.', 'info');
      if (!await CS.confirmar('Limpiar movimientos', 'Se eliminarán todos los movimientos y datos del estado de cuenta. Esta acción no se puede deshacer.', 'Eliminar todo')) return;
      CS.state.movimientos = []; CS.state.banco = { nombre: '', saldoInicial: null, saldoFinal: null, archivo: '' };
      renderMeta(); render(); CS.cambio('banco'); CS.toast('Movimientos eliminados.', 'ok');
    });
    renderMeta(); render();
  };
})();
