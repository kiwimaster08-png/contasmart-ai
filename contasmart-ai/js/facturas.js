/* =========================================================
   ContaSmart AI — Aplicación 1: Extractor de facturas
   PDF digital · PDF escaneado (OCR) · imagen · XML CFDI
   ========================================================= */
(function () {
  'use strict';
  const CS = window.CS;

  /* ================= EXTRACCIÓN DESDE XML (CFDI 3.3 / 4.0) ================= */
  function extraerXML(texto) {
    const doc = new DOMParser().parseFromString(texto, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('El XML no es válido.');
    const uno = tag => doc.getElementsByTagNameNS('*', tag)[0] || null;
    const comp = uno('Comprobante');
    if (!comp) throw new Error('El XML no es un CFDI (no contiene cfdi:Comprobante).');
    const at = (el, n) => el ? (el.getAttribute(n) ?? el.getAttribute(n.toLowerCase())) : null;
    const emisor = uno('Emisor');
    // Impuestos a nivel comprobante (hijo directo de Comprobante)
    let imp = null;
    for (const ch of comp.children) if (ch.localName === 'Impuestos') imp = ch;
    let iva = 0, ieps = 0, retenciones = 0;
    if (imp) {
      imp.querySelectorAll('*').forEach(el => {
        if (el.localName === 'Traslado') {
          const v = parseFloat(at(el, 'Importe')) || 0;
          if (at(el, 'Impuesto') === '002') iva += v; else if (at(el, 'Impuesto') === '003') ieps += v;
        }
      });
      retenciones = parseFloat(at(imp, 'TotalImpuestosRetenidos')) || 0;
      if (!iva && at(imp, 'TotalImpuestosTrasladados')) iva = parseFloat(at(imp, 'TotalImpuestosTrasladados')) || 0;
    }
    const conceptos = Array.from(doc.getElementsByTagNameNS('*', 'Concepto')).map(c => at(c, 'Descripcion')).filter(Boolean);
    const tfd = uno('TimbreFiscalDigital');
    const subtotal = parseFloat(at(comp, 'SubTotal')) || 0;
    const descuento = parseFloat(at(comp, 'Descuento')) || 0;
    return {
      emisor: (at(emisor, 'Nombre') || '').trim(),
      rfc: (at(emisor, 'Rfc') || '').toUpperCase(),
      fecha: CS.parseFecha(at(comp, 'Fecha')),
      subtotal: CS.r2(subtotal - descuento),
      iva: CS.r2(iva),
      ieps: CS.r2(ieps),
      retenciones: CS.r2(retenciones),
      total: CS.r2(parseFloat(at(comp, 'Total')) || 0),
      concepto: conceptos.slice(0, 3).join('; ') + (conceptos.length > 3 ? ` (+${conceptos.length - 3} más)` : ''),
      uuid: (at(tfd, 'UUID') || '').toUpperCase(),
      folio: [at(comp, 'Serie'), at(comp, 'Folio')].filter(Boolean).join('-'),
      tipo: at(comp, 'TipoDeComprobante') || ''
    };
  }

  /* ================= EXTRACCIÓN DESDE TEXTO (PDF / OCR) ================= */
  const limpiar = s => String(s || '').replace(/\s{2,}/g, ' ').replace(/^[\s:.\-–|]+|[\s:\-–|]+$/g, '').trim();
  const ETIQUETAS_RUIDO = /^(r\.?\s?f\.?\s?c|rfc|regimen|r[eé]gimen|domicilio|direcci[oó]n|c\.?p\.?|lugar de expedici|folio|serie|uso cfdi|receptor|cliente|fecha|tel|correo|e-?mail)/i;

  function montosTrasEtiqueta(lineas, reEtiqueta, reExcluir) {
    const res = [];
    lineas.forEach((l, i) => {
      const t = l.text;
      const m = t.match(reEtiqueta);
      if (!m || (reExcluir && reExcluir.test(t))) return;
      const resto = t.slice(m.index + m[0].length);
      let montos = CS.montosEn(resto);
      if (!montos.length && lineas[i + 1]) {
        const sig = lineas[i + 1].text;
        if (!/[a-záéíóú]{4,}/i.test(sig.replace(CS.RE_MONTO, ''))) montos = CS.montosEn(sig);
      }
      if (montos.length) res.push({ valor: montos[montos.length - 1], todos: montos, linea: i });
    });
    return res;
  }

  function extraerTexto(lineas) {
    const texto = lineas.map(l => l.text).join('\n');
    const r = { emisor: '', rfc: '', fecha: null, subtotal: null, iva: null, retenciones: 0, ieps: 0, total: null, concepto: '', uuid: '', inferidos: [] };

    // ---- UUID (folio fiscal)
    const uuid = texto.match(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i);
    if (uuid) r.uuid = uuid[0].toUpperCase();

    // ---- RFC del emisor
    const rfcs = [];
    lineas.forEach((l, i) => {
      const t = l.text.toUpperCase();
      let m; CS.RE_RFC.lastIndex = 0;
      while ((m = CS.RE_RFC.exec(t))) {
        const rfc = (m[1] + m[2] + m[3] + m[4] + m[5]).replace(/[\s-]/g, '');
        if (CS.rfcValido(rfc)) rfcs.push({ rfc, linea: i });
      }
    });
    const iReceptor = lineas.findIndex(l => /receptor|cliente|facturar a|datos del cliente/i.test(l.text));
    const etqEmisor = rfcs.find(r2 => /emisor/i.test(lineas[r2.linea].text) || (lineas[r2.linea - 1] && /emisor/i.test(lineas[r2.linea - 1].text) && !/receptor/i.test(lineas[r2.linea].text)));
    let rfcEm = etqEmisor || rfcs.find(x => iReceptor < 0 || x.linea < iReceptor || /emisor/i.test(lineas[x.linea].text)) || rfcs[0];
    // Si la misma línea contiene RFC emisor y receptor, el primero suele ser el emisor
    if (rfcEm) r.rfc = rfcEm.rfc;

    // ---- Nombre del emisor
    let emisor = '';
    for (let i = 0; i < lineas.length && !emisor; i++) {
      const t = lineas[i].text;
      let m = t.match(/(?:nombre|raz[oó]n\s+social)(?:\s+(?:del|de)\s+)?(?:\s*emisor)?\s*[:\-]\s*(.+)/i);
      if (m && (iReceptor < 0 || i < iReceptor || /emisor/i.test(t))) { emisor = m[1].split(/\s{3,}/)[0]; break; }
      m = t.match(/^\s*emisor\s*[:\-]?\s*(.*)$/i);
      if (m) {
        let cand = m[1].replace(/r\.?\s?f\.?\s?c\.?.*$/i, '');
        if (limpiar(cand).length < 3 && lineas[i + 1]) cand = lineas[i + 1].text;
        cand = cand.split(/\s{3,}/)[0];
        if (!ETIQUETAS_RUIDO.test(limpiar(cand))) emisor = cand.replace(/^(?:nombre|raz[oó]n social)\s*[:\-]?\s*/i, '');
      }
    }
    if (!emisor && rfcEm) {
      // Texto en la línea del RFC (antes de "RFC") o la línea anterior
      const lt = lineas[rfcEm.linea].text;
      const antes = lt.split(/r\.?\s?f\.?\s?c/i)[0];
      if (limpiar(antes).length > 3 && /[a-z]{3}/i.test(antes)) emisor = antes;
      else if (rfcEm.linea > 0) {
        const prev = lineas[rfcEm.linea - 1].text.split(/\s{3,}/)[0];
        if (!ETIQUETAS_RUIDO.test(limpiar(prev)) && /[a-z]{3}/i.test(prev) && !/factura|comprobante|cfdi/i.test(prev)) emisor = prev;
      }
    }
    if (!emisor) {
      const soc = lineas.find(l => /\b(s\.?\s?a\.?(\s?de\s?c\.?\s?v\.?)?|s\.?\s?de\s?r\.?\s?l\.?|s\.?\s?c\.?|a\.?\s?c\.?|s\.?\s?a\.?\s?p\.?\s?i\.?)\s*$/i.test(l.text.split(/\s{3,}/)[0]));
      if (soc) emisor = soc.text.split(/\s{3,}/)[0];
    }
    r.emisor = limpiar(emisor.replace(/\b(r\.?\s?f\.?\s?c\.?)\s*[:\-]?\s*[A-ZÑ&\d]{12,13}/i, '')).slice(0, 120);

    // ---- Fecha (preferir fecha de emisión / expedición)
    const reFechaEtq = /fecha(?:\s+y\s+hora)?(?:\s+de)?\s*(?:emisi[oó]n|expedici[oó]n|factura(?:ci[oó]n)?|comprobante)?\s*[:\-]?/i;
    for (const l of lineas) {
      if (!reFechaEtq.test(l.text) || /certificaci[oó]n|timbrado|vencimiento|pago|l[ií]mite/i.test(l.text)) continue;
      const f = CS.parseFecha(l.text.slice(l.text.search(reFechaEtq)));
      if (f) { r.fecha = f; break; }
    }
    if (!r.fecha) for (const l of lineas) { const f = CS.parseFecha(l.text); if (f) { r.fecha = f; break; } }

    // ---- Importes
    const sub = montosTrasEtiqueta(lineas, /sub\s*-?\s*total(?:\s*\(?\s*mxn\s*\)?)?/i);
    const ivaR = montosTrasEtiqueta(lineas, /(?:\bI\.?\s?V\.?\s?A\.?\b|\bIVA\b|impuestos?\s+trasladados?|traslados?\s+iva)[^\d$]*?(?:16|8|0)?\s*%?\s*:?/i, /reten|ret\./i);
    const ret = montosTrasEtiqueta(lineas, /(?:i\.?v\.?a\.?|i\.?s\.?r\.?|impuestos?)\s*retenid[oa]s?|retenci[oó]n(?:\s+de)?\s*(?:i\.?v\.?a\.?|i\.?s\.?r\.?)?/i);
    const iepsR = montosTrasEtiqueta(lineas, /\bI\.?E\.?P\.?S\.?\b[^\d$]*/i, /reten/i);
    const tot = montosTrasEtiqueta(lineas, /(?<!sub\s?-?\s?)\b(?:importe\s+)?total(?:\s+a\s+pagar|\s+general|\s+mxn|\s+factura)?\b\s*(?:\(?\s*mxn\s*\)?)?\s*:?/i, /sub\s*-?\s*total|total\s+(?:de\s+)?impuestos|impuestos?\s+total|total\s+(?:de\s+)?(?:art|piezas|productos|retenciones|traslados)|con\s+letra/i);

    r.subtotal = sub.length ? sub[0].valor : null;
    r.iva = ivaR.length ? ivaR[ivaR.length - 1].valor : null;
    r.retenciones = CS.r2(ret.reduce((a, x) => a + Math.abs(x.valor), 0));
    r.ieps = iepsR.length ? iepsR[iepsR.length - 1].valor : 0;

    // Total: el candidato que cuadra con subtotal + IVA; si no, el mayor
    if (tot.length) {
      const cands = tot.map(t => t.valor);
      const esperado = r.subtotal !== null ? r.subtotal + (r.iva || 0) + (r.ieps || 0) - r.retenciones : null;
      r.total = (esperado !== null && cands.find(c => Math.abs(c - esperado) < 0.05)) ?? Math.max(...cands);
    }
    // Si el IVA etiquetado no es coherente, probar otros candidatos
    if (r.subtotal !== null && r.total !== null && ivaR.length > 1) {
      const ok = ivaR.flatMap(x => x.todos).find(v => Math.abs(r.subtotal + v + (r.ieps || 0) - r.retenciones - r.total) < 0.05);
      if (ok !== undefined) r.iva = ok;
    }
    // Inferencias con marca (para que el usuario las revise)
    if (r.subtotal === null && r.total !== null && r.iva !== null) { r.subtotal = CS.r2(r.total - r.iva - (r.ieps || 0) + r.retenciones); r.inferidos.push('subtotal'); }
    if (r.iva === null && r.total !== null && r.subtotal !== null) { r.iva = CS.r2(r.total - r.subtotal - (r.ieps || 0) + r.retenciones); r.inferidos.push('IVA'); }
    if (r.total === null && r.subtotal !== null && r.iva !== null) { r.total = CS.r2(r.subtotal + r.iva + (r.ieps || 0) - r.retenciones); r.inferidos.push('total'); }

    // ---- Concepto (primera descripción de la tabla de conceptos)
    const iCab = lineas.findIndex(l => /descripci[oó]n|concepto/i.test(l.text) && !/concepto\s*:/i.test(l.text) || /^\s*cantidad\b/i.test(l.text));
    const mConc = texto.match(/(?:concepto|descripci[oó]n)\s*:\s*(.+)/i);
    if (mConc && limpiar(mConc[1]).length > 2) r.concepto = mConc[1];
    else if (iCab >= 0) {
      const partes = [];
      for (let i = iCab + 1; i < Math.min(lineas.length, iCab + 12) && partes.length < 2; i++) {
        const t = lineas[i].text;
        if (/sub\s*-?\s*total|importe con letra|total\b/i.test(t)) break;
        // Se separa en columnas y se descartan cantidad, clave SAT, unidad e importes
        const cols = t.split(/\s{3,}/).map(c => limpiar(c.replace(CS.RE_MONTO, ' ')))
          .filter(c => c && !/^[\d.,\s]+$/.test(c) && !/^\d{8}$/.test(c) && !/^(H87|E48|ACT|KGM|LTR|XBX|EA|PZA|PIEZA|SERVICIO|NO APLICA|UNIDAD|KG|LT|LTS|PZ|SER)$/i.test(c));
        let d = cols.sort((a, b) => b.length - a.length)[0] || '';
        d = limpiar(d.replace(/^\d+(?:[.,]\d+)?\s+(?=[a-záéíóúñ])/i, '').replace(/^\d{8}\s+/, ''));
        if (d.length >= 4 && /[a-záéíóúñ]{3}/i.test(d) && !/clave|unidad|valor unitario|importe|cantidad/i.test(d)) partes.push(d);
      }
      r.concepto = partes.join('; ');
    }
    r.concepto = limpiar(r.concepto).slice(0, 160);
    return r;
  }

  /* ================= VALIDACIÓN ================= */
  function validar(f, todas) {
    const err = [], warn = [];
    const n = v => typeof v === 'number' && isFinite(v);
    if (!n(f.total)) err.push('No se detectó el total.');
    else if (f.total <= 0) err.push('El total debe ser mayor que cero.');
    if (!n(f.subtotal)) warn.push('Falta el subtotal.');
    if (!n(f.iva)) warn.push('Falta el IVA.');
    if (n(f.subtotal) && n(f.iva) && n(f.total)) {
      const calc = f.subtotal + f.iva + (f.ieps || 0) - (f.retenciones || 0);
      const dif = CS.r2(f.total - calc);
      if (Math.abs(dif) > 0.05) warn.push(`Subtotal + IVA${f.retenciones ? ' − retenciones' : ''} = ${CS.mxn(calc)}, no coincide con el total (diferencia ${CS.mxn(dif)}).`);
      if (f.subtotal > 0 && f.iva > 0) {
        const tasa = f.iva / f.subtotal;
        if (Math.abs(tasa - 0.16) > 0.006 && Math.abs(tasa - 0.08) > 0.006 && !f.ieps) warn.push(`El IVA equivale al ${(tasa * 100).toFixed(1)}% del subtotal (lo usual es 16% u 8%).`);
      }
      if (f.iva < 0 || f.subtotal < 0) err.push('Hay importes negativos.');
    }
    if (!f.rfc) warn.push('No se detectó el RFC del emisor.');
    else if (!CS.rfcValido(f.rfc)) warn.push('El RFC no tiene un formato válido (12 o 13 caracteres).');
    if (!f.emisor) warn.push('Falta el nombre del emisor.');
    if (!f.fecha) warn.push('No se detectó la fecha.');
    else if (new Date(f.fecha) > new Date(Date.now() + 86400000)) warn.push('La fecha es posterior a hoy.');
    if (f.inferidos && f.inferidos.length) warn.push(`Calculado a partir de los otros importes: ${f.inferidos.join(', ')}.`);
    const dup = todas.find(o => o !== f && ((f.uuid && o.uuid === f.uuid) || (!f.uuid && o.rfc && o.rfc === f.rfc && o.total === f.total && o.fecha === f.fecha)));
    if (dup) warn.push('Posible factura duplicada' + (f.uuid ? ' (mismo folio fiscal).' : ' (mismo RFC, fecha y total).'));
    return { estado: err.length ? 'err' : warn.length ? 'warn' : 'ok', mensajes: [...err, ...warn] };
  }
  CS.validarFactura = validar;

  /* ================= PROCESAMIENTO DE ARCHIVOS ================= */
  const $ = id => document.getElementById(id);
  let procesando = false;

  function registrar(msg, tipo) {
    const el = document.createElement('div');
    el.className = tipo;
    const icon = { ok: 'i-ok', warn: 'i-alerta', err: 'i-error' }[tipo] || 'i-info';
    el.innerHTML = `<svg width="15" height="15" style="flex-shrink:0;margin-top:2px"><use href="#${icon}"/></svg><span>${msg}</span>`;
    $('fac-registro').prepend(el);
  }

  async function procesarArchivos(files) {
    if (procesando) { CS.toast('Espera a que termine el procesamiento actual.', 'warn'); return; }
    files = Array.from(files).filter(f => /\.(pdf|xml|png|jpe?g)$/i.test(f.name) || /pdf|xml|image/.test(f.type));
    if (!files.length) { CS.toast('Selecciona archivos PDF, XML, JPG o PNG.', 'err'); return; }
    procesando = true;
    const prog = CS.progreso('fac');
    prog.mostrar(); $('fac-registro').innerHTML = '';
    let ok = 0, revisar = 0, fallidos = 0;
    const ocrModo = $('fac-ocr-forzar').checked ? 'forzar' : ($('fac-ocr-auto').checked ? 'auto' : 'no');

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const base = (i / files.length) * 100, paso = 100 / files.length;
      prog.set(base, `Archivo ${i + 1} de ${files.length}`, file.name);
      try {
        let datos, origen, textoOriginal = '';
        if (/\.xml$/i.test(file.name) || /xml/.test(file.type)) {
          datos = extraerXML(await file.text());
          origen = 'XML';
          prog.set(base + paso, undefined, file.name + ' · XML leído');
        } else {
          const doc = await CS.leerDocumento(file, {
            ocr: ocrModo,
            onProgreso: (p, t) => prog.set(base + (p / 100) * paso, `Archivo ${i + 1} de ${files.length}`, `${file.name} · ${t}`)
          });
          if (doc.sinTexto && !doc.usoOCR) throw new Error('El PDF parece escaneado y el OCR está desactivado. Activa “Usar OCR”.');
          if (!doc.texto.replace(/\s/g, '').length) throw new Error('No se encontró texto legible en el documento.');
          const lineas = doc.paginas.flat();
          datos = extraerTexto(lineas);
          origen = doc.usoOCR ? 'OCR' : 'PDF';
          textoOriginal = doc.texto;
        }
        if (datos.total === null && datos.subtotal === null && !datos.rfc) throw new Error('No parece una factura: no se encontraron RFC ni importes.');
        const reg = {
          id: CS.uid(), archivo: file.name, origen,
          emisor: datos.emisor, rfc: datos.rfc, fecha: datos.fecha, concepto: datos.concepto,
          categoria: CS.categorizar(datos.concepto, datos.emisor),
          subtotal: datos.subtotal, iva: datos.iva, ieps: datos.ieps || 0, retenciones: datos.retenciones || 0, total: datos.total,
          uuid: datos.uuid || '', inferidos: datos.inferidos || [], textoOriginal
        };
        CS.state.facturas.push(reg);
        const v = validar(reg, CS.state.facturas);
        if (v.estado === 'ok') { ok++; registrar(`<b>${CS.esc(file.name)}</b>: extraída correctamente (${origen}).`, 'ok'); }
        else { revisar++; registrar(`<b>${CS.esc(file.name)}</b>: extraída, revisar → ${CS.esc(v.mensajes[0])}`, 'warn'); }
      } catch (e) {
        fallidos++;
        console.error(e);
        registrar(`<b>${CS.esc(file.name)}</b>: ${CS.esc(e.message || 'error de lectura')}`, 'err');
      }
      render(); CS.cambio('facturas');
    }
    prog.set(100, 'Proceso terminado', `${ok} correctas · ${revisar} por revisar · ${fallidos} con error`);
    setTimeout(() => prog.ocultar(), 1800);
    procesando = false;
    if (fallidos && !ok && !revisar) CS.toast(`No se pudo leer ningún archivo (${fallidos} con error). Revisa el detalle debajo de la zona de carga.`, 'err', 7000);
    else CS.toast(`Listo: ${ok + revisar} factura(s) extraída(s)${revisar ? `, ${revisar} por revisar` : ''}${fallidos ? `, ${fallidos} con error` : ''}.`, fallidos || revisar ? 'warn' : 'ok', 6000);
  }

  /* ================= TABLA EDITABLE ================= */
  const icono = { ok: 'i-ok', warn: 'i-alerta', err: 'i-error' };
  const etiqueta = { ok: 'Correcta', warn: 'Revisar', err: 'Error' };

  function render() {
    const tb = $('tabla-facturas').querySelector('tbody');
    const tf = $('tabla-facturas').querySelector('tfoot');
    const lista = CS.state.facturas;
    const cats = CS.config.categorias;
    if (!lista.length) {
      tb.innerHTML = `<tr><td class="vacio" colspan="11">Aún no hay facturas. Carga archivos arriba o agrega una fila manualmente.</td></tr>`;
      tf.innerHTML = ''; $('fac-resumen').innerHTML = ''; return;
    }
    let cOk = 0, cW = 0, cE = 0;
    tb.innerHTML = lista.map(f => {
      const v = validar(f, lista);
      if (v.estado === 'ok') cOk++; else if (v.estado === 'warn') cW++; else cE++;
      const origenCls = f.origen === 'OCR' ? 'ocr' : f.origen === 'XML' ? 'xml' : '';
      const numCel = (campo) => `<input class="celda num ${f[campo] === null || f[campo] === undefined ? 'invalida' : ''}" data-campo="${campo}" value="${CS.num(f[campo])}" inputmode="decimal" aria-label="${campo}">`;
      return `<tr data-id="${f.id}" class="${v.estado === 'ok' ? '' : 'fila-' + v.estado}">
        <td class="archivo" title="${CS.esc(f.archivo)}"><span class="origen ${origenCls}">${CS.esc(f.origen || 'Manual')}</span><br>${CS.esc(f.archivo || '—')}</td>
        <td class="w-emisor"><input class="celda ${f.emisor ? '' : 'invalida'}" data-campo="emisor" value="${CS.esc(f.emisor)}" aria-label="Emisor"></td>
        <td class="w-rfc"><input class="celda ${CS.rfcValido(f.rfc) ? '' : 'invalida'}" data-campo="rfc" value="${CS.esc(f.rfc)}" maxlength="13" style="text-transform:uppercase" aria-label="RFC"></td>
        <td class="w-fecha"><input type="date" class="celda ${f.fecha ? '' : 'invalida'}" data-campo="fecha" value="${f.fecha || ''}" aria-label="Fecha"></td>
        <td class="w-concepto"><input class="celda" data-campo="concepto" value="${CS.esc(f.concepto)}" title="${CS.esc(f.concepto)}" aria-label="Concepto"></td>
        <td class="w-cat"><select class="celda" data-campo="categoria" aria-label="Categoría">${cats.map(c => `<option ${c === f.categoria ? 'selected' : ''}>${c}</option>`).join('')}</select></td>
        <td class="w-monto">${numCel('subtotal')}</td>
        <td class="w-monto">${numCel('iva')}</td>
        <td class="w-monto">${numCel('total')}</td>
        <td><span class="estado estado-${v.estado}" title="${CS.esc(v.mensajes.join('\n') || 'Importes coherentes y datos completos')}"><svg><use href="#${icono[v.estado]}"/></svg>${etiqueta[v.estado]}</span></td>
        <td style="white-space:nowrap">${f.textoOriginal ? `<button class="btn-icono" data-accion="ver" title="Ver texto extraído"><svg><use href="#i-ojo"/></svg></button>` : ''}<button class="btn-icono" data-accion="borrar" title="Eliminar fila"><svg><use href="#i-basura"/></svg></button></td>
      </tr>`;
    }).join('');
    const suma = k => CS.r2(lista.reduce((a, f) => a + (+f[k] || 0), 0));
    tf.innerHTML = `<tr><td colspan="6">${lista.length} factura(s)</td><td class="num">${CS.mxn(suma('subtotal'))}</td><td class="num">${CS.mxn(suma('iva'))}</td><td class="num">${CS.mxn(suma('total'))}</td><td colspan="2"></td></tr>`;
    $('fac-resumen').innerHTML = `<span><b>${lista.length}</b> registros</span><span style="color:var(--ok)"><b>${cOk}</b> correctas</span><span style="color:var(--warn)"><b>${cW}</b> por revisar</span>${cE ? `<span style="color:var(--err)"><b>${cE}</b> con error</span>` : ''}`;
  }
  CS.renderFacturas = render;

  function onEditar(e) {
    const el = e.target.closest('[data-campo]');
    if (!el) return;
    const tr = el.closest('tr'); const f = CS.state.facturas.find(x => x.id === tr.dataset.id);
    if (!f) return;
    const campo = el.dataset.campo;
    let v = el.value;
    if (['subtotal', 'iva', 'total'].includes(campo)) {
      const n = CS.parseMonto(v);
      if (v.trim() && n === null) { CS.toast('Escribe un importe válido, por ejemplo 1,250.00', 'err'); el.classList.add('invalida'); return; }
      f[campo] = n;
      f.inferidos = (f.inferidos || []).filter(x => x.toLowerCase() !== campo.toLowerCase());
    } else if (campo === 'rfc') f.rfc = v.toUpperCase().replace(/[\s-]/g, '');
    else f[campo] = v.trim();
    render(); CS.cambio('facturas');
  }

  async function onAccion(e) {
    const b = e.target.closest('[data-accion]');
    if (!b) return;
    const id = b.closest('tr').dataset.id;
    const f = CS.state.facturas.find(x => x.id === id);
    if (b.dataset.accion === 'borrar') {
      CS.state.facturas = CS.state.facturas.filter(x => x.id !== id);
      render(); CS.cambio('facturas'); CS.toast('Factura eliminada.', 'info', 2500);
    } else if (b.dataset.accion === 'ver' && f) {
      CS.modal({ titulo: 'Texto extraído · ' + f.archivo, html: `<p class="nota" style="margin-top:0">Este es el texto que ContaSmart leyó del documento${f.origen === 'OCR' ? ' mediante OCR' : ''}. Sirve para verificar o corregir los campos.</p><pre>${CS.esc(f.textoOriginal)}</pre>`, ancho: true });
    }
  }

  /* ================= EXPORTACIÓN ================= */
  const ENC = ['#', 'Archivo', 'Emisor', 'RFC emisor', 'Fecha', 'Concepto', 'Categoría', 'Subtotal', 'IVA', 'Retenciones', 'Total', 'Folio fiscal (UUID)', 'Origen', 'Validación'];
  function filasExport(lista) {
    return lista.map((f, i) => {
      const v = validar(f, lista);
      return [i + 1, f.archivo || '', f.emisor || '', f.rfc || '', f.fecha || '', f.concepto || '', f.categoria || '',
        f.subtotal ?? '', f.iva ?? '', f.retenciones || 0, f.total ?? '', f.uuid || '', f.origen || 'Manual',
        v.estado === 'ok' ? 'Correcta' : v.mensajes.join(' ')];
    });
  }
  CS.filasFacturas = filasExport;
  CS.encabezadosFacturas = ENC;

  function exportarExcel() {
    const lista = CS.state.facturas;
    if (!lista.length) return CS.toast('No hay facturas para exportar.', 'warn');
    // Resumen por proveedor
    const mapa = {};
    lista.forEach(f => {
      const k = f.rfc || f.emisor || 'Sin RFC';
      mapa[k] = mapa[k] || [f.emisor || '', f.rfc || '', 0, 0, 0, 0];
      mapa[k][2] += 1; mapa[k][3] += +f.subtotal || 0; mapa[k][4] += +f.iva || 0; mapa[k][5] += +f.total || 0;
    });
    const resumen = Object.values(mapa).map(r => [r[0], r[1], r[2], CS.r2(r[3]), CS.r2(r[4]), CS.r2(r[5])]).sort((a, b) => b[5] - a[5]);
    CS.exportarExcel([
      { nombre: 'Facturas', encabezados: ENC, filas: filasExport(lista), anchos: [5, 26, 34, 16, 12, 44, 24, 14, 13, 13, 14, 38, 9, 50],
        formatos: { 4: 'fecha', 7: 'moneda', 8: 'moneda', 9: 'moneda', 10: 'moneda' }, totales: { 7: 1, 8: 1, 9: 1, 10: 1 }, etiquetaTotalCol: 6 },
      { nombre: 'Resumen por proveedor', encabezados: ['Proveedor', 'RFC', 'Facturas', 'Subtotal', 'IVA', 'Total'], filas: resumen, anchos: [36, 16, 10, 15, 14, 15],
        formatos: { 3: 'moneda', 4: 'moneda', 5: 'moneda' }, totales: { 2: 1, 3: 1, 4: 1, 5: 1 }, etiquetaTotalCol: 1 }
    ], `ContaSmart_Facturas_${CS.fechaArchivo()}.xlsx`);
    CS.toast(`Se descargó el Excel con ${lista.length} factura(s).`, 'ok');
  }
  function exportarCSV() {
    const lista = CS.state.facturas;
    if (!lista.length) return CS.toast('No hay facturas para exportar.', 'warn');
    CS.exportarCSV(ENC, filasExport(lista), `ContaSmart_Facturas_${CS.fechaArchivo()}.csv`);
    CS.toast('Se descargó el archivo CSV.', 'ok');
  }

  /* ================= EVENTOS ================= */
  CS.iniciarFacturas = function () {
    const input = $('input-facturas'), zona = $('zona-facturas');
    input.addEventListener('change', () => { procesarArchivos(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => zona.addEventListener(ev, e => { e.preventDefault(); zona.classList.add('arrastrando'); }));
    ['dragleave', 'drop'].forEach(ev => zona.addEventListener(ev, e => { e.preventDefault(); zona.classList.remove('arrastrando'); }));
    zona.addEventListener('drop', e => procesarArchivos(e.dataTransfer.files));
    $('fac-ocr-forzar').addEventListener('change', e => { if (e.target.checked) $('fac-ocr-auto').checked = true; });

    const tabla = $('tabla-facturas');
    tabla.addEventListener('change', onEditar);
    tabla.addEventListener('click', onAccion);
    tabla.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input.celda')) e.target.blur(); });

    $('fac-agregar').addEventListener('click', () => {
      CS.state.facturas.push({ id: CS.uid(), archivo: '', origen: 'Manual', emisor: '', rfc: '', fecha: null, concepto: '', categoria: 'Otros', subtotal: null, iva: null, retenciones: 0, total: null, uuid: '' });
      render(); CS.cambio('facturas');
      const filas = tabla.querySelectorAll('tbody tr'); filas[filas.length - 1].querySelector('input').focus();
    });
    $('fac-excel').addEventListener('click', exportarExcel);
    $('fac-csv').addEventListener('click', exportarCSV);
    $('fac-sheets').addEventListener('click', () => {
      if (!CS.state.facturas.length) return CS.toast('No hay facturas para enviar.', 'warn');
      CS.enviarASheets('Facturas', ENC, filasExport(CS.state.facturas));
    });
    $('fac-limpiar').addEventListener('click', async () => {
      if (!CS.state.facturas.length) return CS.toast('La tabla ya está vacía.', 'info');
      const n = CS.state.facturas.filter(f => !/Excel|CSV|Google/.test(f.origen)).length;
      const ok = await CS.confirmar('Limpiar registros', `Se eliminarán las ${CS.state.facturas.length} filas de la tabla (incluidos los datos importados en el Dashboard). Esta acción no se puede deshacer.`, 'Eliminar todo');
      if (!ok) return;
      CS.state.facturas = []; $('fac-registro').innerHTML = '';
      render(); CS.cambio('facturas'); CS.toast('Registros eliminados.', 'ok');
    });
    render();
  };

  // Exponer para pruebas
  CS._extraerTexto = extraerTexto;
  CS._extraerXML = extraerXML;
})();
