# ContaSmart AI

Plataforma web de automatización financiera y contable.
Proyecto de **Contabilidad Financiera I · Universidad Autónoma de Yucatán (UADY)**.

Tres aplicaciones en un solo sitio:

1. **Extractor de facturas PDF a Excel**: PDF digital, PDF escaneado (OCR), imagen o XML CFDI → tabla editable con validación → Excel/CSV.
2. **Dashboard financiero interactivo**: 5 indicadores, 4 gráficas, filtros por fecha, proveedor y categoría; importa Excel, CSV y Google Sheets.
3. **Extractor de estados de cuenta**: PDF bancario (digital o escaneado) → movimientos con cargos y abonos separados, verificados contra el saldo → Excel/CSV.

Todo se procesa **en el navegador**: los documentos no se suben a ningún servidor.

---

## 1. Arquitectura técnica

```
contasmart-ai/
├── index.html              ← Página única: menú lateral + 3 aplicaciones + guía
├── css/styles.css          ← Identidad visual (verde #123B32, #1B5B4B, dorado #C9A96E)
├── js/
│   ├── core.js             ← Estado compartido, lectura PDF (PDF.js), OCR (Tesseract.js),
│   │                         importes/fechas/RFC, exportación Excel/CSV, Google Sheets
│   ├── facturas.js         ← Aplicación 1: extracción, validación, tabla editable
│   ├── dashboard.js        ← Aplicación 2: KPIs, gráficas (Chart.js), filtros, importación
│   ├── banco.js            ← Aplicación 3: columnas, cargos/abonos, verificación de saldo
│   └── app.js              ← Navegación (#inicio, #facturas, #dashboard, #banco) y modo incrustado
├── vendor/                 ← Bibliotecas gratuitas incluidas (no dependen de internet)
│   ├── pdf.min.js, pdf.worker.min.js   (PDF.js 3.11)
│   ├── xlsx.full.min.js                (SheetJS)
│   ├── chart.umd.min.js                (Chart.js 4)
│   └── tesseract/                      (Tesseract.js 5 + modelo en español)
├── muestras/               ← Archivos de prueba con datos ficticios
├── apps-script/Code.gs     ← Script opcional para escribir en Google Sheets
└── img/favicon.svg
```

**Flujo de datos.** Las tres aplicaciones comparten un mismo estado (`CS.state`). Cuando el extractor de facturas agrega o corrige un registro, se emite un evento `cambio` y el dashboard recalcula indicadores y gráficas al instante. El estado de cuenta también alimenta la gráfica “Flujo del estado de cuenta” del dashboard y los indicadores de Inicio.

**Cómo se extraen los datos.**
- *Facturas*: PDF.js obtiene el texto con su posición; si el PDF no tiene texto (escaneado) se renderiza cada página y se aplica OCR en español. Luego se buscan etiquetas típicas de un CFDI (Emisor, RFC, Fecha de emisión, Subtotal, IVA, Total, Descripción). Con el **XML** del CFDI los datos se leen directamente del comprobante (precisión total).
- *Validación*: Subtotal + IVA − retenciones = Total; tasa de IVA 16 % u 8 %; formato de RFC; fecha; duplicados por folio fiscal.
- *Estados de cuenta*: se detecta el renglón de encabezados (Cargos/Retiros, Abonos/Depósitos, Saldo) y cada importe se asigna a la columna más cercana por su posición horizontal. Después se comprueba cada renglón: saldo anterior − cargo + abono = saldo. Si un importe quedó en la columna equivocada, el saldo lo corrige. Si el banco no tiene encabezados, el tipo se deduce del cambio de saldo.

**Privacidad.** Solo se guardan los datos extraídos (no los PDF ni su texto) en el almacenamiento local del navegador para que no se pierdan al recargar. El botón *Limpiar* los borra.

---

## 2. Probar en tu computadora (opcional)

Por seguridad, los navegadores no permiten el OCR si abres `index.html` con doble clic. Usa un servidor local:

- **Con Python** (Windows/Mac): abre una terminal en la carpeta `contasmart-ai` y ejecuta `python -m http.server 8000`. Entra a `http://localhost:8000`.
- **Con VS Code**: instala la extensión *Live Server*, clic derecho en `index.html` → *Open with Live Server*.

---

## 3. Publicar gratis con GitHub Pages (recomendado)

GitHub Pages es gratuito, no expira y da una URL fija que funciona dentro de Google Sites.

1. Crea una cuenta en <https://github.com> (si no tienes).
2. Clic en **+ → New repository**.
   - Repository name: `contasmart-ai`
   - Marca **Public**.
   - Clic en **Create repository**.
3. En la página del repositorio, clic en **uploading an existing file** (o *Add file → Upload files*).
4. Abre la carpeta `contasmart-ai` en tu computadora, **selecciona todo su contenido** (index.html, css, js, vendor, muestras, img, apps-script, README.md) y arrástralo a la página. Importante: arrastra el *contenido*, no la carpeta, para que `index.html` quede en la raíz.
5. Espera a que terminen de subir los archivos y clic en **Commit changes**.
6. Ve a **Settings → Pages**.
   - Source: **Deploy from a branch**
   - Branch: **main** · carpeta **/ (root)** → **Save**.
7. Espera 1–2 minutos y recarga. Aparecerá tu URL pública:
   **`https://TU-USUARIO.github.io/contasmart-ai/`**
8. Ábrela y prueba los tres módulos con los archivos de la sección *Archivos de prueba*.

> **Alternativa: Netlify.** En <https://app.netlify.com/drop> arrastra la carpeta `contasmart-ai` completa. Inicia sesión para que el sitio no se borre y, en *Site configuration → Change site name*, ponle un nombre como `contasmart-ai-uady`.

---

## 4. Integrar en Google Sites

### 4.1 Crear el sitio
1. Entra a <https://sites.google.com> con tu cuenta (de preferencia personal de Gmail, ver 4.4).
2. Clic en **+ En blanco**. Título del sitio: **ContaSmart AI**. Puedes subir `img/favicon.svg` como logotipo (convertido a PNG) desde *Agregar logotipo*.
3. En **Temas**, elige uno sencillo (por ejemplo *Simple*) y ajusta el color a verde oscuro **#123B32**.

### 4.2 Páginas y módulos
Crea estas páginas (panel derecho → **Páginas → +**) e inserta en cada una la URL correspondiente con **Insertar → Insertar (</>) → Por URL → pegar → “Página completa” → Insertar**. Después arrastra las esquinas del recuadro para que ocupe todo el ancho y unos 900 px de alto.

| Página de Google Sites | URL a insertar |
|---|---|
| Inicio | `https://TU-USUARIO.github.io/contasmart-ai/?embed=1#inicio` |
| Extractor de facturas | `https://TU-USUARIO.github.io/contasmart-ai/?embed=1#facturas` |
| Dashboard financiero | `https://TU-USUARIO.github.io/contasmart-ai/?embed=1#dashboard` |
| Estados de cuenta | `https://TU-USUARIO.github.io/contasmart-ai/?embed=1#banco` |

`?embed=1` oculta el menú lateral (Google Sites ya tiene su propia navegación) y muestra un botón **“Abrir en pantalla completa”**.

En la página **Inicio** de Google Sites agrega, encima del módulo, un cuadro de texto de presentación, por ejemplo:

> **ContaSmart AI** es una plataforma web que automatiza tareas contables: extrae datos de facturas en PDF o XML, genera un dashboard financiero interactivo y convierte estados de cuenta bancarios en tablas de Excel con cargos y abonos separados. Proyecto de Contabilidad Financiera I, UADY.
> Enlace directo a la aplicación: https://TU-USUARIO.github.io/contasmart-ai/

Los datos se comparten entre las páginas: si extraes facturas en la página *Extractor*, el *Dashboard* las muestra.

### 4.3 Publicar
1. Clic en **Publicar** (arriba a la derecha).
2. Escribe la dirección web, por ejemplo `contasmart-ai-uady` → **Publicar**.
3. Tu sitio queda en `https://sites.google.com/view/contasmart-ai-uady`.

### 4.4 Comprobar que cualquier profesor pueda entrar
1. Junto a *Publicar*, abre la flecha **▾ → Configuración de publicación** y verifica que el acceso sea **público / cualquier persona**.
   Si usas una cuenta institucional (@alumnos.uady.mx), el administrador puede limitar los sitios a la universidad. En ese caso aparece “Solo usuarios de UADY”. Si tu profesor entra con cuenta UADY no hay problema; si quieres que sea 100 % público, crea el sitio con una cuenta personal de Gmail.
2. Abre una **ventana de incógnito** y pega la URL del sitio. Debe abrir sin pedir inicio de sesión.
3. Prueba desde el celular con datos móviles.
4. Entrega a tu profesor **las dos URL**: la del sitio de Google Sites y la directa de GitHub Pages.

> **Si una descarga de Excel no inicia dentro de Google Sites:** algunos navegadores bloquean descargas desde recuadros incrustados. Usa el botón **“Abrir en pantalla completa”** de la parte superior: abre la misma aplicación en una pestaña normal, donde todas las descargas funcionan.

---

## 5. Vincular con Google Sheets

### Leer datos de Google Sheets en el Dashboard
1. Crea una hoja con las columnas: **Fecha, Proveedor, RFC, Concepto, Categoría, Subtotal, IVA, Total** (o descarga la plantilla desde el Dashboard y súbela a Google Drive → *Abrir con Google Sheets*).
2. **Compartir → Acceso general → Cualquier persona con el enlace (Lector)**.
3. Copia el enlace del navegador y pégalo en **Dashboard → Google Sheets → Conectar**.
4. Activa **Actualizar automáticamente cada 60 s**: si cambias la hoja, los indicadores y las gráficas se actualizan solos.

### Enviar datos de ContaSmart a Google Sheets (opcional)
1. En tu hoja: **Extensiones → Apps Script**, pega el contenido de `apps-script/Code.gs` y guarda.
2. **Implementar → Nueva implementación → Aplicación web** · Ejecutar como: *Yo* · Acceso: *Cualquier usuario* → Implementar → autoriza.
3. Copia la URL `https://script.google.com/macros/s/…/exec` y pégala en **Dashboard → Google Sheets → Enviar datos desde ContaSmart** → Guardar.
4. Los botones **Enviar a Google Sheets** de las aplicaciones 1 y 3 crean/actualizan las pestañas *Facturas* y *Estado de cuenta*.

Puedes cerrar el ciclo conectando la pestaña *Facturas* (con su `gid`) como fuente del Dashboard.

---

## 6. Personalizar
- **Nombre del autor** en el pie de página: `js/core.js`, línea `autor: '…'`.
- **Categorías de gasto**: `js/core.js`, arreglo `categorias` y reglas `REGLAS_CAT`.

## 7. Limitaciones conocidas
- El OCR depende de la calidad del escaneo; con imágenes borrosas puede confundir dígitos. La tabla es editable y la validación avisa cuando los importes no cuadran.
- Formatos de factura poco comunes pueden requerir corregir algún campo a mano. Con el XML del CFDI la extracción es exacta.
- Los PDF protegidos con contraseña deben desbloquearse antes de cargarlos.
