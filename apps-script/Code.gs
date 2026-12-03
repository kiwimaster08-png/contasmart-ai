/**
 * ContaSmart AI — Receptor para Google Sheets (opcional)
 * Permite que los botones "Enviar a Google Sheets" escriban las
 * facturas y los movimientos bancarios en esta hoja de cálculo.
 *
 * Instalación:
 *  1. Abre tu hoja de Google Sheets → Extensiones → Apps Script.
 *  2. Borra el contenido y pega este archivo completo. Guarda.
 *  3. Implementar → Nueva implementación → Tipo: Aplicación web.
 *       Ejecutar como: Yo   ·   Quién tiene acceso: Cualquier usuario
 *  4. Autoriza los permisos y copia la URL que termina en /exec.
 *  5. En ContaSmart AI: Dashboard → Google Sheets → "Enviar datos desde
 *     ContaSmart a Google Sheets" → pega la URL → Guardar.
 */
function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (!d.hoja || !d.encabezados || !d.filas) throw new Error('Datos incompletos');
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var hoja = ss.getSheetByName(d.hoja) || ss.insertSheet(d.hoja);
    hoja.clearContents();
    var n = d.encabezados.length;
    var filas = [d.encabezados].concat(d.filas.map(function (f) {
      var r = f.slice(0, n); while (r.length < n) r.push(''); return r;
    }));
    hoja.getRange(1, 1, filas.length, n).setValues(filas);
    hoja.getRange(1, 1, 1, n).setFontWeight('bold').setBackground('#123B32').setFontColor('#FFFFFF');
    hoja.setFrozenRows(1);
    hoja.autoResizeColumns(1, n);
    return respuesta({ ok: true, filas: d.filas.length, hoja: d.hoja });
  } catch (err) {
    return respuesta({ ok: false, error: String(err) });
  }
}

function doGet() {
  return respuesta({ ok: true, mensaje: 'ContaSmart AI: conexión con Google Sheets activa' });
}

function respuesta(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
