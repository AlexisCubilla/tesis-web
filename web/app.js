/* Taller Etapa 1 — frontend.
 *
 * No calcula nada del pipeline: dibuja el árbol de ejecuciones, arma formularios con lo que declara el
 * backend y muestra resultados. Toda la ciencia ocurre en el servidor, llamando al paquete `tesis`.
 *
 * Modelo de la interfaz:
 *   - El MAPA es el árbol real de nodos, dibujado. Las ramas se ven como bifurcaciones.
 *   - Al seleccionar un nodo se abre la vista de esa FASE: qué entró, qué salió, con qué parámetros y
 *     los datos que produjo.
 *   - Desde la fase hay dos acciones explícitas: continuar al paso siguiente, o volver a ejecutar
 *     ESTE paso con otros valores (lo que abre una rama). Nunca queda implícito cuál de las dos pasa.
 */

/** El texto en el idioma de la página: `T('Guardado', 'Saved')`. Ver `i18n.js`. Se llama `T` y no
 *  `t` porque este archivo ya usa `t` como variable local en varios lugares. */
const T = I18n.t;

const S = {
  defs: [], cadena: [], nodos: [],
  sel: null,          // clave del nodo seleccionado (null = todavía nada, arranca desde cero)
  usuario: null,      // quién mira, o null en modo lectura: gobierna qué controles existen
  // Con qué columna se ordena la tabla de eventos. Arranca por prioridad, que es el orden con el
  // que la tabla llega del paquete de la tesis y el que sirve para triaje. Ver `COLUMNAS_ORDENABLES`.
  tabla: { campo: 'n_detectores', dir: -1 },
  form: null,         // {etapa, padre, modo} cuando el formulario está abierto
  sondeo: null,
  vista: 'paso',      // 'paso' | 'analisis' | 'comparar' — qué se está mirando de la fase
  comp: null,         // clave del paso contra el que se compara (null = no hay comparación)
  eligiendo: false,   // true mientras se espera que el usuario elija ese segundo paso en el mapa
  detector: null,     // método elegido para la dispersión del análisis
  // Configuración de referencia de la tesis y segundos entre mediciones: los sirve el backend desde
  // `backend/ajustes.py` (ajustable por .env), para que no estén duplicados acá.
  oficial: {},
  muestreo: 10.6,
};

/* Los gráficos van en <canvas>, que se pinta a mano y no hereda nada de CSS. Los colores se leen de
 * las variables de `estilos.css` para no tener una segunda paleta acá que se desincronice con el
 * tema. Se leen en cada dibujo, no una vez al arrancar, porque cambian al cambiar de tema. */

const $ = (s) => document.querySelector(s);
const api = async (ruta, op) => {
  const r = await fetch(ruta, op);
  /* La sesión venció con la pestaña abierta. Mandar a la pantalla de ingreso acá —y no dejar que
     cada llamada muestre «HTTP 401» por su cuenta— evita el estado en el que media interfaz sigue
     dibujada con datos viejos y ninguna acción funciona, que es de los peores para diagnosticar.
     El destino viaja pegado para volver al mismo nodo después de entrar. */
  if (r.status === 401) {
    /* …salvo en modo lectura, donde un 401 no es un vencimiento sino la respuesta esperada: se
       pidió algo que necesita sesión y nunca hubo una. Redirigir ahí echaría del taller a un
       visitante que sí puede verlo, por una petición que ni siquiera hizo a propósito. La
       diferencia entre «se venció» y «nunca hubo» es exactamente `S.usuario`. */
    if (S.usuario) {
      location.href = 'login?destino=' + encodeURIComponent(location.pathname + location.search);
      throw new Error(T('Sesión vencida', 'Session expired'));
    }
    throw new Error(T('Hace falta iniciar sesión', 'You need to sign in'));
  }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
  return r.json();
};
/** Una línea de qué mirar, y el porqué plegado. Ver `.saber-mas` en taller.html. */
const pista = (corta, larga) => `<p class="pista">${corta}</p>` + (larga
  ? `<details class="saber-mas"><summary>${T('Por qué', 'Why')}</summary><p>${larga}</p></details>` : '');
const miles = (v) => typeof v === 'number' ? v.toLocaleString(I18n.locale) : v;
/* Texto de una persona metido en una plantilla. Hace falta para el comentario de una
   clasificación: sin esto, uno que contenga `</textarea>` cierra el campo antes de tiempo y parte
   el formulario en dos. Lo escribe alguien con sesión, así que no es una vía de ataque, pero sí
   una forma de romperse la pantalla a uno mismo y no entender por qué. */
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* Íconos dibujados, no escritos. Ver la nota de `.ico` en `estilos.css`: un glifo como ★ o → se
   dibuja distinto en cada sistema, no hereda el grosor de la fuente y en algunas plataformas sale
   coloreado como emoji. `ESTRELLA` es el trazo suelto, para meterlo dentro del <svg> del mapa;
   los dos ayudantes devuelven un <svg> completo, para el marcado normal. */
const ESTRELLA = 'M8 0l2 4.2 4.6.6-3.4 3.2.8 4.6L8 10.4 3.9 12.6l.8-4.6L1.4 4.8 6 4.2z';
const icoEstrella = () =>
  `<svg class="ico ico-estrella" viewBox="0 0 16 13" fill="currentColor" aria-hidden="true">
     <path d="${ESTRELLA}"/></svg>`;
const icoFlecha = () =>
  `<svg class="ico ico-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:1.3em;height:1.3em">
     <path d="M4 12h14M12.5 6l6 6-6 6"/></svg>`;

// ============================================================================ arranque
async function iniciar() {
  const def = await api('api/etapas');
  S.defs = def.etapas; S.cadena = def.cadena;

  const est = await api('api/estado');
  /* Quién está mirando, o `null` si nadie inició sesión. El taller se puede ver sin cuenta, pero
     no escribir: sin esto el front dibujaría botones que el backend va a rechazar con 401, que es
     la peor forma de comunicar un permiso —parece que anda hasta que hacés clic—. */
  S.usuario = est.usuario || null;
  S.usuario ? habilitarEscritura() : modoLectura();
  S.oficial = est.config_tesis || {};
  S.muestreo = est.muestreo_segundos || 10.6;
  S.commit = est.commit_tesis;
  $('#sello').textContent = `${T('tesis', 'thesis')} @ ${est.commit_tesis}`;
  $('#sello').title = T(`Paquete de la tesis instalado desde ${est.ruta_tesis}`,
                        `Thesis package installed from ${est.ruta_tesis}`);
  if (!est.datos_listos) {
    $('#alerta-datos').innerHTML = `<div class="aviso" style="margin:16px 0">${T(
      `<strong>Faltan los datos base.</strong> Generalos una vez con
      <span class="mono">mise run datos</span> y recargá la página.`,
      `<strong>The base data is missing.</strong> Generate it once with
      <span class="mono">mise run datos</span> and reload the page.`)}</div>`;
  } else if (est.tabla_cruda_vieja) {
    /* La tabla cruda es local y no se versiona: si la tesis cambia cómo lee el Excel, el taller
       sigue corriendo sobre la vieja sin dar error, solo con otros números (ADR A4). */
    $('#alerta-datos').innerHTML = `<div class="aviso" style="margin:16px 0">${T(
      `<strong>La tabla cruda es anterior a la lectura corregida de la tesis</strong> (ADR-0015 y
      ADR-0019): no decodifica los paquetes ni separa las colas copiadas de los paquetes repetidos.
      Regenerala con <span class="mono">mise run datos</span> y recargá la página.`,
      `<strong>The raw table predates the thesis's corrected reading</strong> (ADR-0015 and
      ADR-0019): it does not decode the packets or separate copied tails from repeated packets.
      Regenerate it with <span class="mono">mise run datos</span> and reload the page.`)}</div>`;
  }

  /* Los <canvas> no heredan las variables CSS: `grafico.js` se repinta solo al cambiar de tema,
     pero lo que arma `cargarVisual` incluye gradientes y colores leídos al construir la opción, así
     que se rehace entero. Los datos se vuelven a pedir al backend, que es local y contesta de
     memoria: no vale la pena cachearlos para esto. */
  addEventListener('tema-cambiado', () => { if (S.sel) cargarVisual(); });

  await recargar();

  // Compatibilidad con los enlaces de la pantalla de análisis, que ahora es una pestaña de acá.
  const url = new URLSearchParams(location.search);
  const pedido = url.get('nodo');
  if (pedido && S.nodos.some((n) => n.clave === pedido)) {
    S.sel = pedido;
    if (url.get('vista') === 'analisis') S.vista = 'analisis';
    pintar();
    cargarVisual();
  } else {
    /* SIN NODO PEDIDO SE ABRE EL PASO 6 DE LA TESIS: los eventos de la rama ★. Es a lo que viene
       casi todo el que entra —a clasificar—, y antes había que encontrar ese círculo en el mapa en
       cada visita. «La de la tesis» es `ramaOficial`, el mismo criterio que pone la ★ en el mapa.
       Si no existe todavía, o no tiene resultado, se arranca como antes: sin nada elegido. */
    const tesis = S.nodos.find((n) => n.etapa === 'eventos' && n.tiene_resultado
                                      && ramaOficial(n.clave));
    if (tesis) {
      S.sel = tesis.clave;
      pintar();
      cargarVisual();
    }
  }
  $('#btn-nueva').addEventListener('click', () => { S.sel = null; pintar(); abrirForm('datos', null, 'nueva'); });
  $('#btn-oficial').addEventListener('click', correrOficial);
  $('#btn-cancelar').addEventListener('click', () => { S.form = null; pintar(); });
  $('#btn-ejecutar').addEventListener('click', ejecutarForm);
  $('#btn-borrar').addEventListener('click', borrarSeleccion);
  $('#btn-nombrar').addEventListener('click', nombrarSeleccion);
  addEventListener('resize', dibujarMapa);
}

async function recargar() {
  S.nodos = (await api('api/arbol')).nodos;
  if (S.sel && !S.nodos.find((n) => n.clave === S.sel)) S.sel = null;
  pintar();
}

function pintar() { dibujarMapa(); pintarFase(); pintarForm(); }


/** Texto en dos niveles: una línea siempre visible y el desarrollo detrás de un desplegable.
 *
 * La explicación completa sirve la primera vez y estorba la número treinta. En vez de elegir entre
 * explicar de más o de menos, se muestra el resumen y se deja el resto a un clic. El estado abierto
 * NO se recuerda a propósito: al cambiar de fase se vuelve a plegar, que es lo que mantiene la
 * pantalla corta. */
function escalonado(resumen, desarrollo, etiqueta = T('¿por qué?', 'why?')) {
  if (!desarrollo || desarrollo === resumen) return `<p class="resumen-txt">${resumen}</p>`;
  return `<div class="escalonado">
    <p class="resumen-txt">${resumen}
      <button type="button" class="mas" aria-expanded="false">${etiqueta}</button></p>
    <div class="desarrollo" hidden>${desarrollo}</div>
  </div>`;
}


/** La ayuda de un parámetro, escalonada igual que las descripciones de etapa. */
function ayudaParam(p) {
  if (!p.titular && !p.ayuda) return '';
  return `<div class="ayuda">${escalonado(p.titular || p.ayuda, p.titular ? p.ayuda : '', T('más', 'more'))}</div>`;
}

/** Activa los desplegables de `escalonado()` dentro de un contenedor ya pintado. */
function activarEscalonados(raiz) {
  raiz.querySelectorAll('.escalonado .mas').forEach((b) => b.addEventListener('click', () => {
    const d = b.closest('.escalonado').querySelector('.desarrollo');
    const abierto = !d.hidden;
    d.hidden = abierto;
    b.setAttribute('aria-expanded', String(!abierto));
    b.textContent = abierto ? b.dataset.cerrado || T('¿por qué?', 'why?') : T('ocultar', 'hide');
    if (!b.dataset.cerrado) b.dataset.cerrado = T('¿por qué?', 'why?');
  }));
}

// ============================================================================ mapa
const hijosDe = (clave) => S.nodos.filter((n) => n.padre === clave);
const nodoDe = (clave) => S.nodos.find((n) => n.clave === clave);

function cadenaDe(clave) {
  const c = []; let n = nodoDe(clave);
  while (n) { c.unshift(n); n = nodoDe(n.padre); }
  return c;
}

/** Valor esperado de un parámetro en la configuración de referencia.
 *
 * La config de la tesis sale de `tesis.config.CONFIG` y solo nombra los parámetros que el pipeline
 * de la tesis tiene. El taller agrega perillas propias que allá no existen —hoy `filtrado.descartar`,
 * que apaga el filtrado entero— y para esas el valor esperado es el `defecto` que declara la etapa.
 * Sin este respaldo, apagar una perilla así dejaba la rama marcada como «la de la tesis» aunque
 * salteara un paso que la tesis necesita.
 */
const esperadoOficial = (etapa, k) => {
  const oficial = S.oficial[etapa] || {};
  if (k in oficial) return oficial[k];
  const def = S.defs.find((d) => d.nombre === etapa);
  const p = def && (def.parametros || []).find((x) => x.nombre === k);
  return p ? p.defecto : undefined;
};

// Se recorre la unión de las claves —las de la config de referencia y las que el nodo trae— porque
// mirar solo las primeras deja pasar cualquier parámetro que la tesis no nombre.
const esOficial = (n) => [...new Set([...Object.keys(S.oficial[n.etapa] || {}),
                                      ...Object.keys(n.parametros || {})])]
  .every((k) => JSON.stringify(n.parametros[k]) === JSON.stringify(esperadoOficial(n.etapa, k)));
const ramaOficial = (clave) => cadenaDe(clave).every(esOficial);

/** Ubica cada nodo: columna = etapa, fila = orden en el árbol (hijos consecutivos, padres centrados). */
function ubicar() {
  const pos = new Map();
  let fila = 0;
  const recorrer = (n) => {
    const hijos = hijosDe(n.clave);
    if (!hijos.length) { pos.set(n.clave, fila++); return pos.get(n.clave); }
    const filas = hijos.map(recorrer);
    const f = (Math.min(...filas) + Math.max(...filas)) / 2;
    pos.set(n.clave, f);
    return f;
  };
  S.nodos.filter((n) => !n.padre).forEach(recorrer);
  return { pos, filas: Math.max(1, fila) };
}

function dibujarMapa() {
  const svg = $('#mapa');
  const COL = Math.max(150, Math.min(210, ($('#mapa-caja').clientWidth - 40) / 6));
  const FILA = 62, MT = 34, ML = 30;
  const { pos, filas } = ubicar();
  const alto = MT + filas * FILA + 14;
  const ancho = ML + S.cadena.length * COL;
  svg.setAttribute('height', alto);
  svg.setAttribute('width', ancho);
  svg.setAttribute('viewBox', `0 0 ${ancho} ${alto}`);

  const x = (etapa) => ML + S.cadena.indexOf(etapa) * COL + COL / 2 - 30;
  const y = (clave) => MT + pos.get(clave) * FILA;

  const partes = [];
  // encabezados de columna
  S.cadena.forEach((e, i) => {
    const def = S.defs.find((d) => d.nombre === e);
    const cx = ML + i * COL + COL / 2 - 30;
    partes.push(`<text class="col-t" x="${cx}" y="14" text-anchor="middle">${i + 1}. ${def.titulo}</text>`);
    partes.push(`<line class="col-l" x1="${cx}" y1="22" x2="${cx}" y2="${alto - 6}"/>`);
  });

  const enRama = new Set(S.sel ? cadenaDe(S.sel).map((n) => n.clave) : []);

  // aristas
  S.nodos.filter((n) => n.padre).forEach((n) => {
    const x1 = x(nodoDe(n.padre).etapa), y1 = y(n.padre), x2 = x(n.etapa), y2 = y(n.clave);
    const m = (x1 + x2) / 2;
    const viva = enRama.has(n.clave) && enRama.has(n.padre);
    partes.push(`<path class="arista ${viva ? 'viva' : ''}"
      d="M ${x1 + 13} ${y1} C ${m} ${y1}, ${m} ${y2}, ${x2 - 13} ${y2}"/>`);
  });

  // nodos
  S.nodos.forEach((n) => {
    const cx = x(n.etapa), cy = y(n.clave);
    const sel = n.clave === S.sel ? 'sel'
              : n.clave === S.comp ? 'comp'
              : (S.eligiendo && comparable(n.clave)) ? 'elegible' : '';
    partes.push(`<g class="nodo-g" data-clave="${n.clave}">
      <circle class="nodo-c ${n.estado} ${sel}" cx="${cx}" cy="${cy}" r="13"/>
      ${ramaOficial(n.clave) && n.etapa === 'eventos' ? `<path class="estrella" transform="translate(${cx + 9} ${cy - 20})" d="${ESTRELLA}"/>` : ''}
      <text class="nodo-t" x="${cx}" y="${cy + 3.5}" text-anchor="middle">${S.cadena.indexOf(n.etapa) + 1}</text>
      <text class="nodo-s" x="${cx}" y="${cy + 27}" text-anchor="middle">${etiqueta(n)}</text>
      ${n.etiqueta ? `<text class="nodo-nombre" x="${cx}" y="${cy + 38}" text-anchor="middle">${n.etiqueta}</text>` : ''}
      <title>${n.etapa} · ${etiqueta(n)} · ${n.estado}${n.duracion_s ? ` · ${n.duracion_s}s` : ''}</title>
    </g>`);
  });

  // nodo fantasma: dónde caería el próximo paso
  const sig = etapaSiguiente();
  if (sig) {
    const cy = S.sel ? y(S.sel) : MT;
    partes.push(`<circle class="fantasma" cx="${x(sig)}" cy="${cy}" r="13"/>
      <text class="nodo-t" x="${x(sig)}" y="${cy + 4}" text-anchor="middle"
        style="fill:var(--acento)">+</text>`);
    if (S.sel) {
      const m = (x(nodoDe(S.sel).etapa) + x(sig)) / 2;
      partes.push(`<path class="arista" style="stroke-dasharray:4 4;stroke:var(--acento)"
        d="M ${x(nodoDe(S.sel).etapa) + 13} ${cy} C ${m} ${cy}, ${m} ${cy}, ${x(sig) - 13} ${cy}"/>`);
    }
  }

  svg.innerHTML = partes.join('');
  svg.querySelectorAll('.nodo-g').forEach((g) => g.addEventListener('click', () => {
    const clave = g.dataset.clave;
    // Con la comparación activa, el clic elige el segundo término en vez de cambiar de paso.
    // Sólo valen los pasos de la MISMA etapa: comparar un ventaneo contra una detección no
    // significaría nada, porque no comparten ni parámetros ni métricas.
    if (S.eligiendo && comparable(clave)) {
      S.comp = clave; S.eligiendo = false; S.vista = 'comparar';
      pintar(); pintarComparacion();
      return;
    }
    S.sel = clave; S.form = null; S.vista = 'paso'; S.detector = null;
    S.comp = null; S.eligiendo = false;
    pintar(); cargarVisual();
  }));

  $('#cuenta').textContent = T(`${S.nodos.length} pasos · ${hojas().length} ramas`,
                               `${S.nodos.length} steps · ${hojas().length} branches`);
  $('#pista-mapa').textContent = S.eligiendo
    ? T('Elegí en el mapa el otro paso a comparar: están resaltados los que sirven (misma etapa).',
        'Pick the other step to compare on the map: the ones that qualify (same stage) are highlighted.')
    : S.nodos.length
    ? T('Clic en un círculo para ver ese paso en detalle. El círculo punteado es dónde caería el próximo.',
        'Click a circle to see that step in detail. The dotted circle is where the next one would go.')
    : T('Todavía no hay nada. Empezá de cero o corré la configuración de la tesis.',
        'Nothing here yet. Start from scratch or run the thesis configuration.');
}

const hojas = () => {
  const padres = new Set(S.nodos.map((n) => n.padre).filter(Boolean));
  return S.nodos.filter((n) => !padres.has(n.clave));
};

function etiqueta(n) {
  const p = n.parametros || {};
  return ({
    datos: () => p.limpiar ? T('limpio', 'clean') : T('sin limpiar', 'not cleaned'),
    ventaneo: () => `${p.tamano_ventana}/${p.paso}${p.deduplicar ? ` · ${p.umbral_dedup}` : T(' · sin dedup', ' · no dedup')}`,
    features: () => T(`${p.rezagos_autocorr} rezagos`, `${p.rezagos_autocorr} lags`),
    // Con el descarte apagado los umbrales no se aplican, así que mostrarlos en el
    // mapa haría creer que sí. El nodo dice qué hizo, no qué tenía configurado.
    filtrado: () => (p.descartar === false ? T('sin descartar', 'no discard') : `corr ${p.umbral_correlacion}`),
    deteccion: () => T(`${(p.detectores || []).length} métodos`, `${(p.detectores || []).length} methods`),
    eventos: () => `${(p.fraccion_candidatos * 100).toFixed(1)}% · ${T('tope', 'cap')} ${p.max_ventanas_evento || '∞'}`,
  }[n.etapa] || (() => n.etapa))();
}

function etapaSiguiente() {
  if (!S.sel) return S.cadena[0];
  const i = S.cadena.indexOf(nodoDe(S.sel).etapa);
  return i + 1 < S.cadena.length ? S.cadena[i + 1] : null;
}

// ============================================================================ fase
/** Qué entra y qué sale de cada etapa, en números, para la tira de flujo. */
/* Lo que el recuadro «entra → sale» ya dice, y por lo tanto no se repite abajo en los recuadros
   de números. La regla es esa y no el gusto: el resumen del backend trae todo, y volcarlo entero
   hacía que cada etapa dijera el mismo número tres veces —en el flujo, en un recuadro y en el pie
   de un gráfico—. Cuando todo se repite, nada resalta. */
const YA_EN_EL_FLUJO = {
  datos: ['filas_entrada', 'filas_salida', 'hojas', 'limpieza'],   // «limpieza» ya es una pastilla de parámetro
  ventaneo: ['ventanas_generadas', 'ventanas_conservadas', 'reduccion_pct'],
  features: ['filas', 'features', 'rezagos'],                       // «rezagos» ya es una pastilla
  filtrado: ['features_entrada', 'features_salida', 'descartadas'], // «descartadas» es la suma de los dos motivos
  deteccion: ['detectores', 'ventanas_puntuadas'],
  eventos: ['eventos', 'ventanas_candidatas'],
};

/** El estado de un paso, tal como lo guarda el backend, en el idioma de la página. */
const ESTADO_NODO = {
  listo: T('listo', 'done'), error: T('error', 'error'),
  corriendo: T('corriendo', 'running'), pendiente: T('pendiente', 'pending'),
};

/** El rótulo de un número del resumen. Las claves las pone el paquete de la tesis en español con
 *  guiones bajos; en español basta con sacarlos, en inglés hace falta el nombre. Una clave que no
 *  esté acá sale como en español: se ve, aunque sin traducir. */
const ROTULOS_RESUMEN_EN = {
  filas_entrada: 'input rows', filas_salida: 'output rows', hojas: 'sheets', limpieza: 'cleaning',
  ventanas_generadas: 'windows generated', ventanas_conservadas: 'windows kept',
  reduccion_pct: 'reduction %', eliminadas_por_dedup: 'removed by dedup',
  filas: 'rows', features: 'features', rezagos: 'lags',
  features_entrada: 'input features', features_salida: 'output features', descartadas: 'discarded',
  detectores: 'detectors', ventanas_puntuadas: 'windows scored',
  eventos: 'events', ventanas_candidatas: 'candidate windows',
  filas_descartadas: 'rows discarded', segmentos: 'segments', forma_tensor: 'tensor shape',
  eventos_una_ventana: 'single-window events', en_el_limite: 'at the limit', alta_prioridad: 'high priority',
};
const rotuloResumen = (k) => (I18n.idioma === 'en' && ROTULOS_RESUMEN_EN[k]) || k.replace(/_/g, ' ');

function flujoDe(nodo) {
  const r = nodo.resumen || {};
  return ({
    datos: () => [T(`${miles(r.filas_entrada)} mediciones`, `${miles(r.filas_entrada)} measurements`),
                  T(`${miles(r.filas_salida)} mediciones · ${r.hojas} hojas`,
                    `${miles(r.filas_salida)} measurements · ${r.hojas} sheets`)],
    ventaneo: () => [T(`${miles(r.ventanas_generadas)} tramos generados`,
                       `${miles(r.ventanas_generadas)} windows generated`),
                     T(`${miles(r.ventanas_conservadas)} tramos`, `${miles(r.ventanas_conservadas)} windows`) +
                     (r.eliminadas_por_dedup ? ` (−${r.reduccion_pct} %)` : '')],
    features: () => [T(`${miles(r.filas)} tramos`, `${miles(r.filas)} windows`),
                     T(`${miles(r.filas)} × ${r.features} características`, `${miles(r.filas)} × ${r.features} features`)],
    filtrado: () => [T(`${r.features_entrada} características`, `${r.features_entrada} features`),
                     T(`${r.features_salida} características`, `${r.features_salida} features`)],
    deteccion: () => [T(`${miles(r.ventanas_puntuadas)} tramos`, `${miles(r.ventanas_puntuadas)} windows`),
                      T(`${miles(r.ventanas_puntuadas)} × ${(r.detectores || []).length} puntajes`,
                        `${miles(r.ventanas_puntuadas)} × ${(r.detectores || []).length} scores`)],
    eventos: () => [T(`${miles(r.ventanas_candidatas)} tramos sospechosos`, `${miles(r.ventanas_candidatas)} suspicious windows`),
                    T(`${r.eventos} eventos`, `${r.eventos} events`)],
  }[nodo.etapa] || (() => ['—', '—']))();
}

function pintarFase() {
  const panel = $('#panel-fase');
  if (!S.sel) {
    panel.style.display = 'block';
    $('#fase-num').textContent = '0';
    $('#fase-num').className = 'num-fase pendiente';
    $('#fase-titulo').textContent = T('Sin ningún paso seleccionado', 'No step selected');
    $('#fase-estado').textContent = '';
    $('#fase-desc').textContent = S.nodos.length
      ? T('Elegí un círculo del mapa para ver qué produjo ese paso, o empezá una rama nueva desde cero.',
          'Pick a circle on the map to see what that step produced, or start a new branch from scratch.')
      : T('El pipeline tiene 6 pasos. Arrancá por el primero, o corré de una la configuración con la que la tesis reporta sus resultados.',
          'The pipeline has 6 steps. Start with the first one, or run straight away the configuration the thesis reports its results with.');
    ['#fase-procedencia', '#fase-flujo', '#fase-params', '#fase-resumen', '#fase-visual'].forEach((s) => $(s).innerHTML = '');
    $('#btn-borrar').style.display = 'none';
    $('#btn-nombrar').style.display = 'none';
    $('#fase-acciones').innerHTML = (S.nodos.length || !S.usuario) ? '' :
      `<button class="boton primario" onclick="document.getElementById('btn-oficial').click()">${icoEstrella()} ${T('Ejecutar tesis', 'Run the thesis')}</button>
       <button class="boton" onclick="document.getElementById('btn-nueva').click()">${T('Configurar el paso 1 a mano', 'Configure step 1 by hand')}</button>`;
    return;
  }

  const n = nodoDe(S.sel);
  const i = S.cadena.indexOf(n.etapa);
  const def = S.defs.find((d) => d.nombre === n.etapa);

  $('#fase-num').textContent = i + 1;
  $('#fase-num').className = 'num-fase';
  $('#fase-titulo').innerHTML = n.etiqueta
    ? `${def.titulo} <span class="nombre-rama">${n.etiqueta}</span>` : def.titulo;
  $('#fase-estado').className = `chip ${n.estado}`;
  $('#fase-estado').textContent = n.estado === 'listo'
    ? T(`paso ${i + 1} de 6 · ${n.duracion_s ?? 0}s`, `step ${i + 1} of 6 · ${n.duracion_s ?? 0}s`)
    : (ESTADO_NODO[n.estado] || n.estado);
  $('#fase-desc').innerHTML = escalonado(def.resumen || def.descripcion, def.descripcion);
  activarEscalonados($('#fase-desc'));
  const escribe = S.usuario ? 'inline-flex' : 'none';
  $('#btn-borrar').style.display = escribe;
  $('#btn-nombrar').style.display = escribe;
  $('#btn-nombrar').textContent = n.etiqueta ? T('Cambiar el nombre', 'Rename') : T('Ponerle nombre', 'Give it a name');

  /* EL CACHÉ NO CONOCE EL COMMIT (ADR A20). La clave de un nodo es etapa + parámetros + padre, así
     que un paso calculado con otra versión de la tesis se sigue mostrando tal cual después de que
     el código cambia. No se invalida —se perdería el trabajo humano colgado de esa clave—: se avisa. */
  const otroCommit = n.estado === 'listo' && n.commit_tesis && S.commit
    && n.commit_tesis !== 'desconocido' && S.commit !== 'desconocido' && n.commit_tesis !== S.commit;
  $('#fase-procedencia').innerHTML = otroCommit
    ? `<div class="aviso info" style="margin:12px 0 0;font-size:.85rem">
        <strong>Calculado con otra versión de la tesis.</strong> Este paso salió de
        <span class="mono">tesis @ ${n.commit_tesis}</span> y el taller corre ahora con
        <span class="mono">tesis @ ${S.commit}</span>. El resultado guardado no se recalcula solo:
        si el cambio tocó el pipeline o los datos, estos números no son los que daría hoy.</div>`
    : '';

  if (n.estado === 'listo') {
    const [entra, sale] = flujoDe(n);
    $('#fase-flujo').innerHTML = `
      <div class="caja-f"><div class="et">${T('entra', 'in')}</div><div class="vl">${entra}</div></div>
      ${icoFlecha()}
      <div class="caja-f sale"><div class="et">${T('sale', 'out')}</div><div class="vl">${sale}</div></div>`;
  } else $('#fase-flujo').innerHTML = '';

  $('#fase-params').innerHTML = def.parametros.map((p) => {
    const v = n.parametros[p.nombre];
    return `<span class="par" title="${p.ayuda.slice(0, 180)}">${p.etiqueta}
      <b>${Array.isArray(v) ? `${v.length}` : (v === true ? T('sí', 'yes') : v === false ? 'no' : v)}</b></span>`;
  }).join('');

  $('#fase-resumen').innerHTML = Object.entries(n.resumen || {})
    .filter(([k]) => !(YA_EN_EL_FLUJO[n.etapa] || []).includes(k))
    .filter(([, v]) => typeof v !== 'object' || Array.isArray(v))
    .map(([k, v]) => `<div class="celda"><div class="v">${Array.isArray(v) ? v.length
      : miles(v === true ? T('sí', 'yes') : v === false ? 'no' : v)}</div>
      <div class="r">${rotuloResumen(k)}</div></div>`).join('');

  if (n.estado === 'error') {
    $('#fase-visual').innerHTML =
      `<pre class="mono" style="white-space:pre-wrap;color:var(--peligro);font-size:.78rem">${n.error}</pre>`;
  }

  // acciones: las dos rutas posibles, dichas con todas las letras
  const sig = etapaSiguiente();
  const defSig = sig && S.defs.find((d) => d.nombre === sig);
  const yaHecho = sig && hijosDe(S.sel).length;
  // El análisis es una pestaña de esta misma vista, no otra pantalla: el nodo ya está elegido
  // sobre el mapa, que es donde una rama se ve como lo que es —una bifurcación con su historia—
  // y no como una línea de texto en un desplegable.
  const analizable = n.estado === 'listo' && ['deteccion', 'eventos'].includes(n.etapa);
  $('#fase-acciones').innerHTML = `
    ${sig ? `<button class="boton primario" id="a-seguir">${T('Paso', 'Step')} ${i + 2}: ${defSig.titulo} ${icoFlecha()}</button>` : ''}
    <button class="boton" id="a-ramificar">${T('Repetir este paso con otros valores', 'Rerun this step with other values')}</button>
    ${analizable && S.vista !== 'analisis'
        ? `<button class="boton" id="a-analizar">${T('Analizar esta rama', 'Analyze this branch')} ${icoFlecha()}</button>` : ''}
    ${hayComparables() ? `<button class="boton" id="a-comparar">${
        S.eligiendo ? T('Elegí el otro en el mapa…', 'Pick the other one on the map…')
                    : T('Comparar con otra rama', 'Compare with another branch')}</button>` : ''}
    <span class="tenue" style="font-size:.82rem">
      ${sig ? (yaHecho ? T('Ya hay pasos más adelante; si cambiás algo, se abre una rama.',
                           'There are later steps already; if you change something, a branch opens.')
                       : T('Continúa esta rama.', 'Continues this branch.'))
            : T('Este es el último paso del pipeline.', 'This is the last step of the pipeline.')}
    </span>`;
  if (sig) $('#a-seguir').addEventListener('click', () => abrirForm(sig, S.sel, 'seguir'));
  $('#a-ramificar').addEventListener('click', () => abrirForm(n.etapa, n.padre, 'rama'));
  if ($('#a-analizar')) $('#a-analizar').addEventListener('click', () => verPestana('analisis'));
  if ($('#a-comparar')) $('#a-comparar').addEventListener('click', () => {
    S.eligiendo = !S.eligiendo; S.comp = null; pintar();
  });
  pintarPestanas(analizable);
}

/** Saca de la pantalla todo lo que sin sesión no se puede hacer.
 *
 *  Se ocultan y no se deshabilitan. Un botón gris invita a preguntarse qué falta; acá la respuesta
 *  siempre sería la misma —«ingresá»— y para eso está el enlace de la barra, que `cuenta.js` pinta.
 *  El aviso va una sola vez y arriba, no repetido al lado de cada control ausente.
 */
/** Enciende los controles de escritura, que en el HTML nacen apagados.
 *
 *  El sentido importa. Antes venían visibles y se apagaban al descubrir que no había sesión, así
 *  que un visitante sin cuenta veía «Empezar de cero» y «Ejecutar tesis» un instante y después
 *  desaparecían — controles que no puede usar, ofrecidos y retirados. Naciendo apagados, lo que
 *  puede pasar es que aparezcan tarde, que es lo correcto: nada se ofrece hasta saber que se
 *  puede usar.
 */
function habilitarEscritura() {
  ['#btn-nueva', '#btn-oficial'].forEach((s) => { const b = $(s); if (b) b.style.display = ''; });
}

function modoLectura() {
  document.documentElement.classList.add('sin-sesion');

  const tarjeta = $('#mapa-caja')?.closest('.tarjeta');
  if (tarjeta && !$('#aviso-lectura')) {
    const p = document.createElement('div');
    p.id = 'aviso-lectura';
    p.className = 'aviso info';
    p.style.cssText = 'margin:0 0 14px';
    p.innerHTML = T('<strong>Modo lectura.</strong> Los resultados, los gráficos y los entregables '
                    + 'están todos acá. Para ejecutar el pipeline, tocar las ramas o clasificar '
                    + 'eventos hace falta <a href="login">ingresar</a>.',
                    '<strong>Read-only mode.</strong> The results, charts and deliverables are all '
                    + 'here. To run the pipeline, change branches or classify events you need to '
                    + '<a href="login">sign in</a>.');
    tarjeta.parentElement.insertBefore(p, tarjeta);
  }
}

/** Le pone nombre a un paso. No entra en el hash: renombrar no crea una rama ni invalida el caché. */
async function nombrarSeleccion() {
  const n = nodoDe(S.sel);
  if (!n) return;
  const nombre = prompt(T('Nombre para esta rama (vacío lo saca):', 'Name for this branch (empty removes it):'),
                        n.etiqueta || '');
  if (nombre === null) return;
  await api(`api/nodo/${S.sel}/etiqueta`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ etiqueta: nombre }),
  });
  await recargar();
}

async function borrarSeleccion() {
  const n = nodoDe(S.sel);
  const cuantos = 1 + S.nodos.filter((x) => cadenaDe(x.clave).some((y) => y.clave === S.sel)
                                            && x.clave !== S.sel).length;
  if (!confirm(T(`Se borran ${cuantos} paso(s) desde acá en adelante, con sus resultados en disco.\n` +
                 `¿Seguir?`,
                 `${cuantos} step(s) from here onward will be deleted, with their results on disk.\n` +
                 `Continue?`))) return;

  let r = await borrar(S.sel, false);

  /* El backend se planta si hay trabajo humano colgando: documentos comentados por el experto,
     clasificaciones de eventos, o las dos cosas. Es lo único del taller que no se puede volver a
     calcular, así que la segunda pregunta dice exactamente qué se estaría perdiendo en vez de
     repetir «¿seguro?».

     LAS DOS CLASES SE NOMBRAN, y antes no. Este bloque leía solo `detalle.documentos` e ignoraba
     `detalle.clasificaciones`, que el backend ya mandaba: borrar una rama con cuarenta juicios y
     ningún documento anunciaba «0 documento(s) …» y prometía que los documentos no se borraban —de
     documentos que no existían—, sin mencionar lo único que estaba realmente en juego.

     Y AHORA LAS DOS SE BORRAN, así que el aviso dice eso y no otra cosa. Durante un tiempo el
     documento se conservaba huérfano y esta frase lo prometía; era verdad a medias, porque ninguna
     pantalla listaba documentos sin filtrar por rama y a ese archivo no se podía volver. Prometer
     una conservación que no se puede usar es peor que avisar que se borra. */
  if (r.bloqueado) {
    const docs = r.detalle.documentos || [];
    const clas = r.detalle.clasificaciones || 0;
    const partes = [];
    if (docs.length) {
      partes.push(
        T(`${docs.length} documento(s) con comentarios del experto:\n`,
          `${docs.length} document(s) with expert comments:\n`) +
        docs.map((d) => T(`  · ${d.nombre} (v${d.version}, por ${d.ultimo_autor || 'el experto'})`,
                          `  · ${d.nombre} (v${d.version}, by ${d.ultimo_autor || 'the expert'})`))
          .join('\n'));
    }
    if (clas) {
      partes.push(T(`${clas} clasificación(es) de eventos.`, `${clas} event classification(s).`) +
        (S.usuario && S.usuario.rol === 'admin'
          ? T(`\n  Si querés verlas antes de decidir, están en el Catálogo.`,
              `\n  If you want to see them before deciding, they are in the Catalog.`) : ''));
    }
    const seguir = confirm(T(
      `Esta rama tiene trabajo que NO SE PUEDE RECALCULAR ni recuperar después:\n\n` +
      `${partes.join('\n\n')}\n\n` +
      `Todo eso se borra junto con la rama. Los pasos se pueden volver a correr; esto no.\n\n` +
      `¿Borrar igual?`,
      `This branch has work that CANNOT BE RECOMPUTED or recovered afterwards:\n\n` +
      `${partes.join('\n\n')}\n\n` +
      `All of it is deleted along with the branch. The steps can be run again; this cannot.\n\n` +
      `Delete anyway?`));
    if (!seguir) return;
    r = await borrar(S.sel, true);
    if (r.bloqueado) { alert(T('No se pudo borrar.', 'Could not delete.')); return; }
  }

  S.sel = n.padre;
  await recargar();
  if (S.sel) cargarVisual();
  // Y al terminar, qué se llevó de trabajo humano. Se dice aunque sea cero: lo que se acaba de
  // perder no debería quedar solo en el diálogo que ya se cerró.
  const extra = [
    r.documentos_borrados ? T(`${r.documentos_borrados} documento(s) del experto`,
                              `${r.documentos_borrados} expert document(s)`) : '',
    r.clasificaciones_borradas ? T(`${r.clasificaciones_borradas} clasificación(es)`,
                                   `${r.clasificaciones_borradas} classification(s)`) : '',
  ].filter(Boolean).map((t) => T(` · ${t} borradas`, ` · ${t} deleted`)).join('');
  $('#estado-ejecucion').textContent =
    T(`Borrados ${r.borrados} pasos · ${(r.bytes_liberados / 1e6).toFixed(1)} MB liberados${extra}`,
      `Deleted ${r.borrados} steps · ${(r.bytes_liberados / 1e6).toFixed(1)} MB freed${extra}`);
}

/** DELETE de un nodo, distinguiendo el 409 del guardia de cualquier otro error. */
async function borrar(clave, forzar) {
  const resp = await fetch(`api/nodo/${clave}${forzar ? '?forzar=true' : ''}`, { method: 'DELETE' });
  if (resp.status === 409) {
    const cuerpo = await resp.json().catch(() => ({}));
    /* Se pregunta por el `mensaje` y no por `documentos`: el guardia se dispara por documentos, por
       clasificaciones o por las dos, y mirar una sola de las listas hacía que el 409 se tomara por
       un error genérico cuando lo que colgaba era la otra. `mensaje` está siempre. */
    if (cuerpo.detail && cuerpo.detail.mensaje) return { bloqueado: true, detalle: cuerpo.detail };
  }
  if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).detail || `HTTP ${resp.status}`);
  return resp.json();
}

// ============================================================================ formulario
function abrirForm(etapa, padre, modo) {
  S.form = { etapa, padre, modo };
  pintarForm();
  $('#panel-form').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function pintarForm() {
  const panel = $('#panel-form');
  if (!S.form) { panel.classList.remove('abierto'); return; }
  panel.classList.add('abierto');

  const { etapa, padre, modo } = S.form;
  const def = S.defs.find((d) => d.nombre === etapa);
  const i = S.cadena.indexOf(etapa);
  $('#form-titulo').textContent = `${T('Paso', 'Step')} ${i + 1}: ${def.titulo}`;
  $('#form-desc').innerHTML = escalonado(def.resumen || def.descripcion, def.descripcion);
  activarEscalonados($('#form-desc'));

  const modos = {
    nueva: ['chip pendiente', T('arranca una rama desde cero', 'starts a branch from scratch')],
    seguir: ['chip corriendo', T('continúa la rama actual', 'continues the current branch')],
    rama: ['chip oficial', T('si cambiás algo, se abre una rama nueva', 'if you change anything, a new branch opens')],
  }[modo];
  $('#form-modo').className = modos[0];
  $('#form-modo').textContent = modos[1];

  // Si estamos repitiendo un paso, precargar sus valores para que se vea qué se está cambiando.
  const base = modo === 'rama' ? nodoDe(S.sel).parametros : null;
  /* `p.oculto` sale del formulario, no de la etapa. Un parámetro oculto sigue
     existiendo: el servidor lo completa con su defecto (`main.py`, `etapa.defectos()`)
     y sigue apareciendo en la ficha de la fase como registro de lo que se usó. Lo que
     no hace es ofrecer un control. Ver la nota en `backend/etapas.py`. */
  $('#formulario').innerHTML = def.parametros.filter((p) => !p.oculto).map((p) => {
    const id = `p_${p.nombre}`;
    const val = base && base[p.nombre] !== undefined ? base[p.nombre] : p.defecto;
    if (p.tipo === 'booleano') {
      return `<div class="campo" style="grid-column:1/-1"><label class="interruptor">
        <input type="checkbox" id="${id}" ${val ? 'checked' : ''}> ${p.etiqueta}</label>
        ${ayudaParam(p)}</div>`;
    }
    if (p.tipo === 'multiple') {
      const ops = p.opciones || p.defecto || [];
      const marcadas = new Set(val || []);
      return `<div class="campo" style="grid-column:1/-1"><label>${p.etiqueta}</label>
        <div class="opciones">${ops.map((o) => `<label><input type="checkbox" name="${id}"
          value="${o}" ${marcadas.has(o) ? 'checked' : ''}> ${o}</label>`).join('')}</div>
        ${ayudaParam(p)}</div>`;
    }
    return `<div class="campo"><label for="${id}">${p.etiqueta}</label>
      <input type="number" id="${id}" value="${val}" step="${p.tipo === 'decimal' ? 'any' : '1'}"
       ${p.minimo != null ? `min="${p.minimo}"` : ''} ${p.maximo != null ? `max="${p.maximo}"` : ''}>
      ${ayudaParam(p)}</div>`;
  }).join('');
  activarEscalonados($('#formulario'));
}

function leerForm() {
  const def = S.defs.find((d) => d.nombre === S.form.etapa);
  const params = {};
  // Los ocultos no se leen del formulario porque no tienen control. Se omiten del
  // envío, y el servidor los completa con su defecto — que es exactamente lo que
  // tiene que pasar: si el usuario no puede cambiarlo, el usuario no lo manda.
  def.parametros.filter((p) => !p.oculto).forEach((p) => {
    const id = `p_${p.nombre}`;
    if (p.tipo === 'booleano') params[p.nombre] = $(`#${id}`).checked;
    else if (p.tipo === 'multiple')
      params[p.nombre] = [...document.querySelectorAll(`input[name="${id}"]:checked`)].map((e) => e.value);
    else params[p.nombre] = Number($(`#${id}`).value);
  });
  return params;
}

const ejecutarForm = () => lanzar(S.form.etapa, S.form.padre, leerForm());

// ============================================================================ ejecución
async function lanzar(etapa, padre, parametros) {
  $('#btn-ejecutar').disabled = true;
  $('#estado-ejecucion').textContent = T('Encolando…', 'Queuing…');
  try {
    const r = await api('api/ejecutar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ etapa, padre, parametros }),
    });
    if (r.reutilizado) {
      $('#estado-ejecucion').textContent = T('✓ Ya estaba calculado — se reutilizó', '✓ Already computed — reused');
      S.sel = r.clave; S.form = null;
      await recargar(); cargarVisual();
      $('#btn-ejecutar').disabled = false;
      return r.clave;
    }
    return await sondear(r.clave);
  } catch (e) {
    $('#estado-ejecucion').textContent = `Error: ${e.message}`;
    $('#btn-ejecutar').disabled = false;
    throw e;
  }
}

function sondear(clave) {
  return new Promise((ok, mal) => {
    clearInterval(S.sondeo);
    const t0 = Date.now();
    S.sondeo = setInterval(async () => {
      const n = await api(`api/nodo/${clave}`);
      $('#estado-ejecucion').textContent = `${ESTADO_NODO[n.estado] || n.estado}… ${((Date.now() - t0) / 1000).toFixed(0)}s`;
      S.sel = clave;
      await recargar();
      if (n.estado !== 'listo' && n.estado !== 'error') return;
      clearInterval(S.sondeo);
      $('#btn-ejecutar').disabled = false;
      S.form = null;
      await recargar();
      if (n.estado === 'error') {
        $('#estado-ejecucion').innerHTML = `<span style="color:var(--peligro)">${T('Falló', 'Failed')}</span>`;
        return mal(new Error('falló'));
      }
      $('#estado-ejecucion').textContent = T(`✓ Listo en ${n.duracion_s}s`, `✓ Done in ${n.duracion_s}s`);
      cargarVisual(); ok(clave);
    }, 800);
  });
}

async function correrOficial() {
  $('#btn-oficial').disabled = true;
  S.sel = null; S.form = null; pintar();
  try {
    let padre = null;
    for (const etapa of S.cadena) {
      const def = S.defs.find((d) => d.nombre === etapa);
      const params = { ...Object.fromEntries(def.parametros.map((p) => [p.nombre, p.defecto])),
                       ...(S.oficial[etapa] || {}) };
      $('#estado-ejecucion').textContent = T(`Ejecutando ${def.titulo}…`, `Running ${def.titulo}…`);
      padre = await lanzar(etapa, padre, params);
    }
    $('#estado-ejecucion').textContent = T('✓ Configuración de la tesis completa', '✓ Thesis configuration complete');
  } catch { /* ya se muestra */ }
  $('#btn-oficial').disabled = false;
}


// ============================================================================ comparación
/* Todo el diseño gira alrededor de ramificar —el hash, el caché, el mapa con bifurcaciones— pero
 * hasta acá sólo se podía mirar una rama por vez: para contrastar dos configuraciones había que
 * memorizar los números de una, hacer clic en la otra y comparar de memoria. Esto cierra ese hueco,
 * que es donde el modelo de ramas termina de rendir: elegir, no sólo probar. */

/** ¿Se puede comparar `clave` contra el paso seleccionado? Sólo dentro de la misma etapa. */
function comparable(clave) {
  const a = nodoDe(S.sel), b = nodoDe(clave);
  return !!a && !!b && b.clave !== a.clave && b.etapa === a.etapa && b.estado === 'listo';
}

const hayComparables = () => S.nodos.some((n) => comparable(n.clave));

/** Valor legible de una métrica del resumen (los objetos se resuelven aparte). */
function valorMetrica(v) {
  if (Array.isArray(v)) return v.length;
  if (v === true) return T('sí', 'yes');
  if (v === false) return 'no';
  return v;
}

/** Fila comparada: A, B y la diferencia. Marca las que cambian, que son las únicas que importan. */
function filaComp(rotulo, a, b) {
  const distinto = JSON.stringify(a) !== JSON.stringify(b);
  let delta = '';
  if (distinto && typeof a === 'number' && typeof b === 'number') {
    const d = b - a;
    delta = `<span class="delta ${d > 0 ? 'sube' : 'baja'}">${d > 0 ? '+' : ''}${miles(Math.round(d * 1000) / 1000)}</span>`;
  }
  return `<tr class="${distinto ? 'cambia' : ''}">
    <td class="rot">${rotulo.replace(/_/g, ' ')}</td>
    <td class="num">${miles(valorMetrica(a))}</td>
    <td class="num">${miles(valorMetrica(b))}</td>
    <td class="num">${delta}</td></tr>`;
}

function pintarComparacion() {
  const a = nodoDe(S.sel), b = nodoDe(S.comp);
  const cont = $('#fase-visual');
  if (!a || !b) { S.vista = 'paso'; return; }
  const def = S.defs.find((d) => d.nombre === a.etapa);

  // Parámetros: se listan todos, pero los que difieren quedan marcados. Es lo que hace legible
  // "en qué se diferencian estas dos ramas" sin tener que leer dos fichas completas.
  const params = def.parametros
    .map((p) => filaComp(p.etiqueta, a.parametros[p.nombre], b.parametros[p.nombre])).join('');

  // Resumen: sólo las métricas escalares. Las que son objetos (la distribución por prioridad,
  // los rangos por detector) se muestran aparte porque necesitan su propia tabla.
  const claves = [...new Set([...Object.keys(a.resumen || {}), ...Object.keys(b.resumen || {})])]
    .filter((k) => {
      const v = (a.resumen || {})[k];
      return typeof v !== 'object' || Array.isArray(v);
    });
  const metricas = claves.map((k) => filaComp(rotuloResumen(k), (a.resumen || {})[k], (b.resumen || {})[k])).join('');

  // Distribución por prioridad: la comparación más útil de la última etapa. Cuántos eventos tienen
  // el acuerdo de 5, 4, 3… métodos es justamente lo que decide si una configuración sirve.
  const pa = (a.resumen || {}).por_prioridad, pb = (b.resumen || {}).por_prioridad;
  let prioridad = '';
  if (pa && pb) {
    const ks = [...new Set([...Object.keys(pa), ...Object.keys(pb)])].sort((x, y) => y - x);
    prioridad = `<h4>${T('Eventos por cantidad de métodos que coinciden', 'Events by number of agreeing methods')}</h4>
      <table class="comp"><thead><tr><th>${T('métodos', 'methods')}</th><th>${etiqueta(a)}</th><th>${etiqueta(b)}</th><th></th></tr></thead>
      <tbody>${ks.map((k) => filaComp(`${k}/5`, pa[k] || 0, pb[k] || 0)).join('')}</tbody></table>`;
  }

  cont.innerHTML = `
    <div class="fila-sup">
      <h3 style="font-size:1rem">${T(`Comparando dos ${def.titulo.toLowerCase()}`,
                                       `Comparing two runs of «${def.titulo}»`)}</h3>
      <span class="esp"></span>
      <button class="boton" id="c-salir" style="padding:5px 11px;font-size:.8rem">${T('Salir de la comparación', 'Leave the comparison')}</button>
    </div>
    <p class="tenue" style="font-size:.84rem">${T(`Se resaltan sólo las filas que cambian. Todo lo demás
    es idéntico en las dos ramas, que es lo que hace que la diferencia sea atribuible.`, `Only the rows that change are
    highlighted. Everything else is identical in both branches, which is what makes the difference attributable.`)}</p>
    <h4>${T('Configuración', 'Configuration')}</h4>
    <table class="comp"><thead><tr><th>${T('parámetro', 'parameter')}</th><th>${etiqueta(a)}</th><th>${etiqueta(b)}</th><th></th></tr></thead>
      <tbody>${params}</tbody></table>
    <h4>${T('Resultado', 'Result')}</h4>
    <table class="comp"><thead><tr><th>${T('métrica', 'metric')}</th><th>${etiqueta(a)}</th><th>${etiqueta(b)}</th><th>${T('dif.', 'diff.')}</th></tr></thead>
      <tbody>${metricas}</tbody></table>

    ${prioridad}`;
  $('#c-salir').addEventListener('click', () => {
    S.comp = null; S.eligiendo = false; S.vista = 'paso'; pintar(); cargarVisual();
  });
}

// ============================================================================ visualizaciones
/** Las dos pestañas de la fase. La de análisis solo existe donde hay puntajes. */
function pintarPestanas(analizable) {
  const cont = $('#fase-pestanas');
  if (!analizable) {
    cont.hidden = true;
    cont.innerHTML = '';
    S.vista = 'paso';
    return;
  }
  cont.hidden = false;
  const tabs = [['paso', T('Este paso', 'This step')], ['analisis', T('Análisis de la rama', 'Branch analysis')]];
  cont.innerHTML = tabs.map(([id, t]) =>
    `<button role="tab" data-vista="${id}" aria-selected="${S.vista === id}">${t}</button>`).join('');
  cont.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => verPestana(b.dataset.vista)));
}

function verPestana(vista) {
  if (S.vista === vista) return;
  S.vista = vista;
  S.detector = null;
  const n = nodoDe(S.sel);
  pintarPestanas(n && n.estado === 'listo' && ['deteccion', 'eventos'].includes(n.etapa));
  pintarFase();
  cargarVisual();
}

async function cargarVisual() {
  if (!S.sel) return;
  if (S.vista === 'comparar' && S.comp) { pintarComparacion(); return; }
  const n = nodoDe(S.sel);
  const vis = $('#fase-visual');
  if (!n || n.estado !== 'listo') return;
  Grafico.limpiar(vis);   // si no, quedan ResizeObservers observando nodos ya desprendidos
  // El cartel de carga es mucho más bajo que la visualización que reemplaza: al vaciar el div el
  // documento se encoge, el navegador recorta `scrollY` al nuevo máximo y la página salta sola
  // hacia arriba. Reservar la altura mantiene el largo del documento hasta que entra el contenido
  // nuevo, así el lector no pierde dónde estaba leyendo.
  vis.style.minHeight = `${Math.round(vis.getBoundingClientRect().height)}px`;
  vis.innerHTML = `<p class="tenue" style="font-size:.85rem">${T('Cargando datos…', 'Loading data…')}</p>`;
  try {
    if (S.vista === 'analisis') {
      const url = `api/nodo/${n.clave}/analisis` + (S.detector ? `?detector=${encodeURIComponent(S.detector)}` : '');
      const d = await api(url);
      vis.innerHTML = '';
      Analisis.pintar(vis, d, (det) => { S.detector = det; cargarVisual(); });
      return;
    }
    const d = await api(`api/nodo/${n.clave}/datos`);
    // La tabla de eventos marca lo que YO ya clasifiqué, así que la encuesta tiene que estar
    // cargada antes de dibujarla. Es una sola llamada y solo en la última etapa.
    if (d.tipo === 'eventos') await cargarClasificacion(n.clave);
    vis.innerHTML = '';
    ({ serie: verSerie, ventanas: verVentanas, features: verFeatures, filtrado: verFiltrado,
       scores: verScores, eventos: verEventos }[d.tipo] || (() => {}))(d);
  } catch (e) {
    vis.innerHTML = `<p class="tenue" style="font-size:.85rem">${T('Sin vista para este paso', 'No view for this step')} (${e.message})</p>`;
  } finally {
    // Se libera recién cuando el contenido nuevo ya midió, y en `finally` porque la rama de
    // análisis sale con un `return` temprano.
    vis.style.minHeight = '';
  }
}

function verSerie(d) {
  $('#fase-visual').innerHTML = `<div class="fila-sup"><h4 style="font-size:.92rem">${T('Telemetría de una hoja', 'Telemetry of one sheet')}</h4>
    <span class="esp"></span><select id="sel-hoja">${d.hojas.map((h) =>
      `<option ${h === d.hoja ? 'selected' : ''}>${h}</option>`).join('')}</select></div>
    <div id="caja-serie"></div>
    ${pista(T('Un panel por señal, con su escala y su unidad. El eje horizontal es común a los tres.',
              'One panel per signal, with its own scale and unit. The horizontal axis is shared by all three.'),
      T('Las tres señales tienen unidades distintas —volts, miliamperios, grados—, así que superponerlas ' +
        'obliga a escalar cada una a su propio rango y las alturas dejan de significar algo. En paneles ' +
        'separados se comparan las formas y además se lee el valor.',
        'The three signals have different units —volts, milliamps, degrees—, so overlaying them forces ' +
        'each one onto its own range and the heights stop meaning anything. In separate panels you compare ' +
        'the shapes and can also read the value.'))}
    <h4 style="font-size:.88rem;margin:18px 0 6px">${T('Mediciones por hoja', 'Measurements per sheet')}</h4><div id="caja-hojas"></div>`;
  const dibujar = (dd) => {
    const caja = $('#caja-serie');
    Grafico.limpiar(caja);
    caja.innerHTML = '';
    Grafico.lineas(caja, {
      titulo: T(`${dd.hoja} · ${dd.valores.length} mediciones`, `${dd.hoja} · ${dd.valores.length} measurements`),
      paneles: dd.senales.map((s, i) => ({ nombre: s, valores: dd.valores.map((f) => f[i]) })),
      xNombre: T('medición', 'measurement'),
      sustantivo: T('mediciones', 'measurements'),
    });
  };
  dibujar(d);
  Grafico.barras($('#caja-hojas'), {
    datos: Object.entries(d.por_hoja).map(([etiqueta, valor]) => ({ etiqueta, valor })),
    nota: T('Las 20 hojas con más mediciones.', 'The 20 sheets with the most measurements.'),
  });
  $('#sel-hoja').addEventListener('change', async (e) =>
    dibujar(await api(`api/nodo/${S.sel}/datos?hoja=${encodeURIComponent(e.target.value)}`)));
}

function verVentanas(d) {
  $('#fase-visual').innerHTML = `<h4 style="font-size:.92rem;margin:0 0 4px">${T('Cómo quedó un tramo', 'What a window looks like')}</h4>
    ${pista(T(`Cuatro tramos de ${d.tamano} mediciones (~${Math.round(d.tamano * S.muestreo / 60)} min), ` +
        'tomados de distintas partes del registro.',
        `Four windows of ${d.tamano} measurements (~${Math.round(d.tamano * S.muestreo / 60)} min), ` +
        'taken from different parts of the record.'),
      T('Una falla no es un valor suelto sino un comportamiento a lo largo del tiempo, así que la unidad ' +
        'de análisis no es la fila sino el tramo. Cada uno de estos es lo que los detectores van a puntuar.',
        'A fault is not a single value but a behavior over time, so the unit of analysis is not the row ' +
        'but the window. Each of these is what the detectors will score.'))}
    <div class="mini" id="caja-mini"></div>
    <h4 style="font-size:.88rem;margin:18px 0 6px">${T('Tramos por hoja', 'Windows per sheet')}</h4><div id="caja-hojas"></div>`;
  d.ejemplos.forEach((ej) => {
    const caja = document.createElement('div');
    caja.className = 'caja';
    const t = document.createElement('h5');
    t.textContent = T(`${ej.hoja} · desde la medición ${ej.inicio}`, `${ej.hoja} · from measurement ${ej.inicio}`);
    caja.appendChild(t);
    $('#caja-mini').appendChild(caja);
    Grafico.lineas(caja, {
      compacto: true,
      altoPanel: 52,
      titulo: T(`${ej.hoja} · desde la medición ${ej.inicio}`, `${ej.hoja} · from measurement ${ej.inicio}`),
      xNombre: T('posición', 'position'),
      sustantivo: T('mediciones del tramo', 'measurements in the window'),
      paneles: d.senales.map((s, i) => ({ nombre: s, valores: ej.valores.map((f) => f[i]) })),
    });
  });
  Grafico.barras($('#caja-hojas'), {
    datos: Object.entries(d.por_hoja).map(([etiqueta, valor]) => ({ etiqueta, valor })),
    nota: T('Las 20 hojas con más tramos.', 'The 20 sheets with the most windows.'),
  });
}

function verFeatures(d) {
  const nMedidas = Object.values(d.por_senal)[0]?.length ?? 0;
  $('#fase-visual').innerHTML = `<h4 style="font-size:.92rem">${T(`Lo que se calculó para cada tramo
    (${d.total} números)`, `What was computed for each window (${d.total} numbers)`)}</h4>
    <p class="tenue" style="font-size:.8rem">${T(`Las mismas ${nMedidas}
    medidas se calculan por separado para cada una de las tres señales.`,
    `The same ${nMedidas} measures are computed separately for each of the three signals.`)}</p>
    ${Object.entries(d.por_senal).map(([senal, fs]) => `
      <div style="margin-top:12px"><div class="mono tenue" style="font-size:.8rem;margin-bottom:6px">
        ${senal} <span style="color:var(--acento-2)">${fs.length}</span></div>
      <div class="pildoras">${fs.map((f) => `<span class="pildora">${f}</span>`).join('')}</div></div>`).join('')}
    <h4 style="font-size:.88rem;margin:20px 0 4px">${T('Y cómo se reparten esos números', 'And how those numbers are spread')}</h4>
    ${pista(T('Las de <b>cola larga</b> son las que sirven para encontrar tramos raros.',
              'The <b>long-tailed</b> ones are the ones that help find unusual windows.'),
      T('Cada caja abarca la mitad central de los tramos y la línea de adentro es la mediana. El eje va ' +
        'en desvíos estándar porque en sus unidades originales no se pueden poner juntas: una está en ' +
        'volts, otra en miliamperios y otra es una energía de seis cifras.',
        'Each box spans the middle half of the windows and the line inside is the median. The axis is in ' +
        'standard deviations because in their original units they cannot be put together: one is in volts, ' +
        'another in milliamps and another is a six-figure energy.'))}
    <div id="caja-feats"></div>`;
  cajasDeFeatures($('#caja-feats'), d.cajas);
}

/** Caja y bigotes de las 72 características, coloreadas por señal. */
function cajasDeFeatures(destino, cajas) {
  const senal = (n) => (n.includes('__') ? n.split('__')[0] : 'otras');
  const senales = [...new Set(cajas.map((c) => senal(c.nombre)))];
  const corto = (n) => n.replace('__', ' · ');
  const alto = cajas.length * 15 + 70;
  Grafico.medida(destino, {
    titulo: T('Distribución de cada característica', 'Distribution of each feature'),
    alto,
    opcion: (c) => ({
      animation: false,
      textStyle: c.textStyle,
      grid: { left: 200, right: 26, top: 26, bottom: 34 },
      tooltip: Object.assign({}, c.tooltip, {
        trigger: 'item',
        formatter: (p) => {
          const k = cajas[p.dataIndex];
          return `<b>${corto(k.nombre)}</b><br>` +
            `<span style="color:${c.tenue}">` + T(
              `mediana ${k.caja[2]} · cuartiles ${k.caja[1]} a ${k.caja[3]}<br>${k.atipicos} tramos fuera de los bigotes`,
              `median ${k.caja[2]} · quartiles ${k.caja[1]} to ${k.caja[3]}<br>${k.atipicos} windows outside the whiskers`) +
            '</span>';
        },
      }),
      xAxis: Object.assign({}, c.eje, { type: 'value', name: T('desvíos estándar', 'standard deviations'),
        nameLocation: 'middle', nameGap: 22, nameTextStyle: { color: c.tenue } }),
      yAxis: Object.assign({}, c.eje, { type: 'category', data: cajas.map((k) => corto(k.nombre)),
        inverse: true, axisTick: { show: false }, splitLine: { show: false },
        axisLabel: { color: c.tenue, fontSize: 9, interval: 0 } }),
      // Una sola serie con el color puesto caja por caja. Con una serie por señal habría que
      // dejar en `null` las cajas ajenas, y ECharts no acepta nulos en un boxplot: revienta al
      // construir la opción y la etapa entera queda sin vista.
      series: [{
        type: 'boxplot', boxWidth: [4, 11],
        data: cajas.map((k) => ({
          value: k.caja,
          itemStyle: { color: Grafico.paleta.varCss('--fondo-2'), borderWidth: 1.4,
                       borderColor: Grafico.paleta.serie(senales.indexOf(senal(k.nombre))) },
        })),
      }],
    }),
    pie: T(`${cajas.length} características, una por fila y coloreadas por señal (` +
           senales.map((sn, i) => `${sn}`).join(' · ') +
           '). Los bigotes llegan hasta 1,5 veces el rango intercuartílico; lo que queda afuera son ' +
           'los tramos extremos, que es justamente lo que se busca.',
           `${cajas.length} features, one per row and colored by signal (` +
           senales.map((sn, i) => `${sn}`).join(' · ') +
           '). The whiskers reach 1.5 times the interquartile range; what lies outside are the ' +
           'extreme windows, which is exactly what is being looked for.'),
  });
}

function verFiltrado(d) {
  const cuenta = (m) => d.motivo.filter((x) => x === m).length;
  $('#fase-visual').innerHTML = `<div class="resumen-grid" style="margin-top:0">
      <div class="celda"><div class="v">${cuenta('poca variación')}</div><div class="r">${T('se van por poca variación', 'dropped for low variation')}</div></div>
      <div class="celda"><div class="v">${cuenta('repite a otra')}</div><div class="r">${T('se van por repetir a otra', 'dropped for repeating another')}</div></div>
    </div>
    <h4 style="font-size:.88rem;margin:20px 0 4px">${T('Por qué se cae cada una', 'Why each one is dropped')}</h4>
    ${pista(T(`A la izquierda de la línea punteada, lo que se descarta por moverse poco (percentil ${d.percentil}).`,
              `Left of the dashed line, what is discarded for moving too little (percentile ${d.percentil}).`),
      T('El filtro mira el rango intercuartílico: cuánto se mueve la característica entre el tramo típico ' +
        'bajo y el típico alto. Las que casi no se mueven no distinguen un tramo de otro. Los dos filtros ' +
        'van en cadena, así que lo que se cae acá ni siquiera llega a compararse con las demás.',
        'The filter looks at the interquartile range: how much the feature moves between the typical low ' +
        'window and the typical high one. Those that barely move do not tell one window from another. The two ' +
        'filters are chained, so what is dropped here never even gets compared with the others.'))}
    <div id="caja-iqr"></div>
    <h4 style="font-size:.88rem;margin:22px 0 4px">${T('Y cuáles repiten a otra', 'And which ones repeat another')}</h4>
    ${pista(T('Los <b>bloques intensos fuera de la diagonal</b> son familias que repiten información: ' +
              'de cada una sobrevive una.',
              'The <b>intense blocks off the diagonal</b> are families that repeat information: ' +
              'one of each survives.'),
      T(`Cada celda es cuánto se mueven juntas dos características. Con correlación ${d.umbral_correlacion} ` +
        'o más se considera que dicen lo mismo. Los rótulos en negrita son las conservadas.',
        `Each cell is how much two features move together. With correlation ${d.umbral_correlacion} ` +
        'or more they are considered to say the same thing. The labels in bold are the ones kept.'))}
    <div id="caja-corr"></div>`;
  iqrDeFeatures($('#caja-iqr'), d);
  correlacionDeFeatures($('#caja-corr'), d);
}

const COLOR_MOTIVO = { 'conservada': 0, 'poca variación': 4, 'repite a otra': 2 };
/** El motivo como se muestra. Las claves vienen así del backend y se comparan en el código, así
 *  que no cambian: solo se traduce lo que se ve (leyenda y tooltip). */
const TEXTO_MOTIVO = {
  'conservada': T('conservada', 'kept'),
  'poca variación': T('poca variación', 'low variation'),
  'repite a otra': T('repite a otra', 'repeats another'),
};

/** Rango intercuartílico por característica, ordenado, con el corte real marcado. */
function iqrDeFeatures(destino, d) {
  const corto = (n) => n.replace('__', ' · ');
  // Ordenadas por IQR: así las descartadas quedan juntas y el corte se ve como una frontera.
  const orden = d.features.map((n, i) => i).sort((a, b) => d.iqr[a] - d.iqr[b]);
  const nombres = orden.map((i) => corto(d.features[i]));
  const alto = orden.length * 15 + 98;   // +18 por la leyenda
  Grafico.medida(destino, {
    titulo: T('Cuánto se mueve cada característica', 'How much each feature moves'),
    alto,
    opcion: (c) => ({
      animation: false,
      textStyle: c.textStyle,
      grid: { left: 200, right: 30, top: 30, bottom: 46 },
      tooltip: Object.assign({}, c.tooltip, { trigger: 'item',
        // El índice sale del dato y no de `p.dataIndex`: con la serie partida en
        // tres, `dataIndex` es la posición DENTRO de su serie y ya no coincide con
        // la fila del eje. Cada punto lleva su índice como segunda coordenada.
        formatter: (p) => {
          const i = orden[p.value[1]];
          return `<b>${Grafico.paleta.fmt(d.iqr[i], 5)}</b> ${T('de rango intercuartílico', 'interquartile range')}<br>` +
                 `<span style="color:${c.tenue}">${corto(d.features[i])} · ${TEXTO_MOTIVO[d.motivo[i]] || d.motivo[i]}</span>`;
        } }),
      // Escala logarítmica: los rangos van de milésimas a millones y en lineal se aplastan todos
      // contra el cero, que es donde justamente hay que mirar.
      xAxis: Object.assign({}, c.eje, { type: 'log', name: T('rango intercuartílico (escala log)', 'interquartile range (log scale)'),
        nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: c.tenue } }),
      yAxis: Object.assign({}, c.eje, { type: 'category', data: nombres, inverse: true,
        axisTick: { show: false },
        // Guías tenues en vez de barras: en un eje logarítmico una barra codifica un largo desde
        // cero, y el cero no existe ahí, así que el largo no querría decir nada. El punto codifica
        // posición, que es lo único legítimo en esta escala.
        splitLine: { show: true, lineStyle: { color: c.borde, opacity: .35 } },
        axisLabel: { color: c.tenue, fontSize: 9, interval: 0 } }),
      // LEYENDA DE VERDAD, con sus muestras de color, en lugar del pie que había:
      // decía «Azul: conservada · violeta: poca variación · ámbar: repite a otra» y
      // los tres eran falsos —con la paleta de hoy son turquesa, verde pálido y
      // rosa—. Se rompió al cambiar las series y nadie lo notó, porque una prosa
      // que nombra colores no tiene forma de enterarse de que la paleta se movió.
      // Con una leyenda el color sale de la misma ficha que pinta el punto, así
      // que no puede desincronizarse; y además sirve para quien no distingue esos
      // matices, que con los nombres escritos no tenía nada.
      //
      // Eso obliga a partir la serie en tres, una por motivo: ECharts dibuja la
      // leyenda desde los nombres de serie, no desde colores por punto.
      legend: { top: 0, right: 0, textStyle: { color: c.tenue, fontSize: 10 },
                icon: 'circle', itemHeight: 8, itemGap: 14 },
      series: Object.keys(COLOR_MOTIVO).map((motivo) => ({
        name: TEXTO_MOTIVO[motivo],
        type: 'scatter', symbolSize: 9,
        itemStyle: { color: Grafico.paleta.serie(COLOR_MOTIVO[motivo]) },
        // `[valor, índice]` y no solo el valor: al partir en tres series cada una
        // tiene huecos, y sin el índice explícito ECharts las apila desde el
        // principio del eje de categorías en lugar de dejarlas en su fila.
        data: orden.map((i, k) => (d.motivo[i] === motivo
          ? [Math.max(d.iqr[i], 1e-9), k] : null)).filter(Boolean),
        markLine: motivo === 'conservada' && d.corte_percentil ? {
          silent: true, symbol: 'none',
          // `start` y no `end`: el eje de categorías va con `inverse: true`, así que
          // el «final» de la línea es el pie y ahí la etiqueta se encima con el
          // nombre del eje. Con `start` sube al tope. Probé `end` primero y la
          // captura lo desmintió — es el tipo de cosa que no se deduce leyendo.
          label: { formatter: T(`corte · percentil ${d.percentil}`, `cutoff · percentile ${d.percentil}`), color: c.tenue, fontSize: 10,
                   position: 'start', distance: 5 },
          lineStyle: { color: c.tenue, type: 'dashed' },
          data: [{ xAxis: d.corte_percentil }],
        } : undefined,
      })),
    }),
  });
}

/** Mapa de correlación de las 72, con las conservadas destacadas en el rótulo. */
function correlacionDeFeatures(destino, d) {
  const f = d.features;
  const corto = (n) => n.replace('__', ' · ');
  const celdas = [];
  d.correlacion.forEach((fila, i) => fila.forEach((v, j) => celdas.push([j, i, v])));
  Grafico.medida(destino, {
    alto: Math.max(420, Math.min(780, f.length * 9 + 150)),
    opcion: (c) => ({
      animation: false,
      textStyle: c.textStyle,
      grid: { left: 200, right: 18, top: 34, bottom: 12 },
      tooltip: Object.assign({}, c.tooltip, {
        formatter: (p) => `<b>${Grafico.paleta.fmt(p.data[2], 2)}</b> ${T('de correlación', 'correlation')}<br>` +
          `<span style="color:${c.tenue}">${corto(f[p.data[1]])}<br>${corto(f[p.data[0]])}</span>`,
      }),
      // Divergente: dos matices con un neutro en el cero, porque la correlación
      // tiene signo. Los polos son fichas propias y no series de la paleta
      // categórica: acá el color no dice «qué categoría» sino «cuánto y hacia qué
      // lado», y el par verde/violeta está elegido para no colapsar en ninguna de
      // las tres dicromatías. Ver la nota de `--div-mas` en `estilos.css`.
      visualMap: { min: -1, max: 1, calculable: true, orient: 'horizontal', left: 'center', top: 0,
        itemWidth: 12, precision: 2, textStyle: { color: c.tenue, fontSize: 10 },
        inRange: { color: [Grafico.paleta.varCss('--div-menos'),
                           Grafico.paleta.varCss('--fondo-2'),
                           Grafico.paleta.varCss('--div-mas')] } },
      xAxis: { type: 'category', data: f, axisTick: { show: false },
               axisLine: { lineStyle: { color: c.borde } }, axisLabel: { show: false } },
      yAxis: { type: 'category', data: f, inverse: true, axisTick: { show: false },
        axisLine: { lineStyle: { color: c.borde } },
        axisLabel: { fontSize: 9, interval: 0,
          formatter: (v, i) => (d.motivo[i] === 'conservada' ? `{ok|${corto(v)}}` : `{no|${corto(v)}}`),
          rich: { ok: { color: c.tinta, fontWeight: 600, fontSize: 9 },
                  no: { color: c.tenue, opacity: .55, fontSize: 9 } } } },
      series: [{ type: 'heatmap', data: celdas, progressive: 2000 }],
    }),
  });
}

function verScores(d) {
  $('#fase-visual').innerHTML = `<h4 style="font-size:.92rem;margin:0 0 4px">${T('Cómo se reparten los puntajes', 'How the scores are spread')}</h4>
    ${pista(T('Los puntajes <b>no se comparan entre métodos</b>: cada uno tiene su escala.',
              'Scores <b>are not compared across methods</b>: each has its own scale.'),
      T('Cada método ordena los tramos del menos al más raro según su propia idea de «raro». Cómo los ' +
        'reparte cada uno, y dónde cae el corte de candidatos, está en la pestaña Análisis de la rama.',
        'Each method ranks the windows from least to most unusual by its own idea of «unusual». How each one ' +
        'spreads them, and where the candidate cutoff falls, is in the Branch analysis tab.'))}
    <h4 style="font-size:.88rem;margin:18px 0 8px">${T('Los tramos más extremos según cada método', 'The most extreme windows according to each method')}</h4>
    <div class="mini">${d.detectores.map((det, i) => `
      <div class="caja"><h5 style="color:var(--serie-${(i % 5) + 1})">${det}</h5>
      <table style="font-size:.76rem"><tbody>${d.top[det].slice(0, 6).map((t) =>
        `<tr><td>${t.hoja}</td><td class="num">${t.inicio}</td>
         <td class="num" style="color:var(--acento-2)">${t.score.toFixed(2)}</td></tr>`).join('')}
      </tbody></table></div>`).join('')}</div>`;
}

/* ---------------------------------------------------------------- clasificación de eventos
   Lo que una persona opina de cada evento candidato. Se carga junto con la tabla y se guarda en
   `C` para que la marca de «ya lo revisé» no cueste una llamada por fila.

   `C.mias` va indexado por `event_id` en TEXTO: viene de JSON, que no tiene claves numéricas.
   Convertirlo a número al recibirlo era una tentación; se dejó como llegó y se convierte al
   consultar, que es un solo lugar. */
const C = { pregunta: '', escala: [], mias: {}, secciones: {} };

const miRespuesta = (id) => C.mias[String(id)] || null;
/** Mis secciones de un evento, en orden de medición. Mismo criterio de claves en texto que `mias`. */
const misSecciones = (id) => C.secciones[String(id)] || [];
const etiquetaEscala = (codigo) => (C.escala.find((o) => o.codigo === codigo) || {}).etiqueta || codigo;

/** El signo de mi respuesta para un evento: `si`, `no`, `neutral`, o `null` si no la contesté.
 *
 *  Sale del `valor` de la escala (-2 a 2) y no de los códigos, que son cinco y podrían ser otros:
 *  agrupar por signo es la única forma de pasar de cinco opciones a tres colores que siga siendo
 *  correcta si mañana la escala tiene siete. Una respuesta cuyo código no esté en la escala cae en
 *  `neutral` sola, porque `undefined` no es mayor ni menor que cero.
 */
function tonoDeRespuesta(id) {
  const mia = miRespuesta(id);
  // Una nota sin decisión no tiñe la fila: el tinte dice qué se respondió, y ahí no se respondió.
  return mia ? tonoDeCodigo(mia.respuesta) : null;
}

/** El mismo signo para un código suelto de la escala; sirve también para una sección. */
function tonoDeCodigo(codigo) {
  if (!codigo) return null;
  const valor = (C.escala.find((o) => o.codigo === codigo) || {}).valor;
  return valor > 0 ? 'si' : valor < 0 ? 'no' : 'neutral';
}

/** El `data-tono` de una fila de la tabla, o nada si el evento está sin contestar. */
const atributoTono = (id) => {
  const tono = tonoDeRespuesta(id);
  return tono ? ` data-tono="${tono}"` : '';
};

async function cargarClasificacion(clave) {
  // «Lo que respondí yo» no existe sin un yo: en modo lectura ni se pide.
  if (!S.usuario) { C.pregunta = ''; C.escala = []; C.mias = {}; C.secciones = {}; return; }
  try {
    const d = await api(`api/nodo/${clave}/clasificacion`);
    C.pregunta = d.pregunta; C.escala = d.escala; C.mias = d.mias || {};
    C.secciones = d.secciones || {};
  } catch (e) {
    // Que falle la encuesta no puede dejar sin tabla de eventos: son dos cosas independientes.
    C.pregunta = ''; C.escala = []; C.mias = {}; C.secciones = {};
  }
}

/** Lo último que se dibujó en la tabla de eventos.
 *
 *  Existe para poder repintar la línea de tiempo cuando cambia UNA clasificación. La tabla se
 *  arregla sola —es una celda y un atributo—, pero el contorno de la línea lo dibuja ECharts
 *  dentro de un `renderItem`, y eso no se toca desde afuera: hay que volver a pedir el gráfico, y
 *  para eso hacen falta los datos con los que se armó. Rehacer la fase entera en su lugar tiraría
 *  también el detalle del evento que quedó abierto abajo.
 */
let _tablaEventos = null;

/* ---------------------------------------------------------------- orden de los eventos
   La línea de tiempo y la tabla ordenan por SEPARADO, y cada una con el criterio que le
   corresponde. Antes compartían un selector con dos opciones, y eso obligaba a una advertencia en
   el pie del gráfico: «los renglones van por el evento más fuerte de cada hoja, no por el de cada
   renglón». Que un criterio necesite una aclaración para no engañar es la señal de que no
   pertenece ahí. Un renglón de la línea es una HOJA con varios eventos, y ordenar hojas por «su
   evento más fuerte» produce una secuencia que no responde ninguna pregunta.

   LA LÍNEA ES SIEMPRE CRONOLÓGICA. Está dibujada como una línea de tiempo, así que su eje y tiene
   que ser tiempo: de marzo de 2021 a enero de 2022. Sin opciones, y por eso sin advertencia.

   LA TABLA SE ORDENA POR SUS COLUMNAS, haciendo clic en el rótulo. Ahí cada fila SÍ es un evento,
   así que cualquier columna es un criterio legítimo y no hace falta elegir por la persona cuáles
   valen. Es además la interacción que todo el mundo ya conoce.

   Se ordena en el navegador y no en el servidor: los eventos ya están acá, así que reordenar es
   instantáneo y no hay una segunda ronda de peticiones que pueda contestar distinto. El backend
   sigue siendo fuente de DATOS, no de presentación. */

/** Fecha ISO de cada hoja, del backend. Se rellena al dibujar el paso 6. */
const FECHAS = new Map();

/** Los eventos en orden cronológico: por fecha de la hoja y, dentro de una, por dónde empiezan. */
const cronologico = (a, b) =>
  String(FECHAS.get(a.SheetName) || '9999').localeCompare(String(FECHAS.get(b.SheetName) || '9999'))
  || a.start - b.start;

/* Cómo se ordena cada columna de la tabla, y hacia dónde la primera vez que se la toca.
   `dir: -1` = descendente primero. Es lo que uno quiere en «métodos» y «tramos» —lo más fuerte
   arriba— mientras que en un id o una posición lo natural es empezar de menor a mayor. Que el
   primer clic haga lo esperado ahorra el segundo.

   `hoja` NO se ordena alfabéticamente: se ordena por fecha. Alfabético pondría April antes de
   March, que sobre nombres de meses es simplemente incorrecto.

   `features_top` no está: es una cadena larga de features y ordenarla alfabéticamente no significa
   nada. Un rótulo que se puede tocar y no sirve para nada es peor que uno que no se puede tocar. */
const COLUMNAS_ORDENABLES = {
  event_id:     { dir: 1,  cmp: (a, b) => a.event_id - b.event_id },
  SheetName:    { dir: 1,  cmp: cronologico },
  start:        { dir: 1,  cmp: (a, b) => a.start - b.start },
  end:          { dir: 1,  cmp: (a, b) => a.end - b.end },
  n_ventanas:   { dir: -1, cmp: (a, b) => a.n_ventanas - b.n_ventanas },
  n_detectores: { dir: -1, cmp: (a, b) => a.n_detectores - b.n_detectores || a.n_ventanas - b.n_ventanas },
  // «Mi juicio» por el valor de la escala (-2 a +2). Lo sin clasificar va al final en los dos
  // sentidos: no es una respuesta más baja que «definitivamente no», es la ausencia de respuesta.
  juicio:       { dir: -1, cmp: (a, b) => valorDeJuicio(a.event_id) - valorDeJuicio(b.event_id) },
};

function valorDeJuicio(id) {
  const mia = miRespuesta(id);
  // `null` también para una nota sin decisión: al ordenar va junto a lo sin contestar, que es lo
  // que es. Un cero la pondría entre los «neutral», que sí son una respuesta.
  if (!mia || !mia.respuesta) return null;
  const o = (C.escala || []).find((x) => x.codigo === mia.respuesta);
  return o ? o.valor : 0;
}

/** El comparador de la tabla según `S.tabla`, con lo no clasificado siempre al final. */
function comparadorDeTabla() {
  const { campo, dir } = S.tabla;
  const col = COLUMNAS_ORDENABLES[campo];
  if (!col) return (a, b) => b.n_detectores - a.n_detectores || b.n_ventanas - a.n_ventanas;
  return (a, b) => {
    if (campo === 'juicio') {
      const va = valorDeJuicio(a.event_id), vb = valorDeJuicio(b.event_id);
      if (va === null && vb === null) return a.event_id - b.event_id;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * dir || a.event_id - b.event_id;
    }
    return col.cmp(a, b) * dir;
  };
}

/** Un `<th>`, ordenable si su columna lo admite.
 *
 *  El rótulo va dentro de un `<button>` y no con un `onclick` en el `<th>`: así se llega con
 *  Tab y se activa con Enter sin escribir nada de manejo de teclado. `aria-sort` en el `<th>` es
 *  lo que un lector de pantalla anuncia; la flecha es para el resto.
 *
 *  La flecha ocupa lugar SIEMPRE, aunque esté invisible, para que activar un orden no corra el
 *  ancho de la columna y con él toda la tabla.
 */
const COLUMNAS_NUMERICAS = new Set(['event_id', 'start', 'end', 'n_ventanas', 'n_detectores']);

function cabeceraOrdenable(campo, rotulo) {
  const col = COLUMNAS_ORDENABLES[campo];
  const num = COLUMNAS_NUMERICAS.has(campo) ? ' num' : '';
  if (!col) return `<th class="${num.trim()}">${rotulo}</th>`;
  const activa = S.tabla.campo === campo;
  const asc = S.tabla.dir === 1;
  return `<th data-campo="${campo}" class="ordenable${num}${activa ? ' ordenando' : ''}"
    aria-sort="${activa ? (asc ? 'ascending' : 'descending') : 'none'}">
    <button type="button" title="${activa
      ? T(`Ordenado por ${rotulo}, ${asc ? 'de menor a mayor' : 'de mayor a menor'}. Volvé a tocar para invertir.`,
          `Sorted by ${rotulo}, ${asc ? 'ascending' : 'descending'}. Click again to reverse.`)
      : T(`Ordenar por ${rotulo}`, `Sort by ${rotulo}`)}">${rotulo}<span class="flecha" aria-hidden="true">${
      activa ? (asc ? '▲' : '▼') : ''}</span></button></th>`;
}

function verEventos(d) {
  const cols = ['event_id', 'SheetName', 'start', 'end', 'n_ventanas', 'n_detectores', 'features_top']
    .filter((c) => d.columnas.includes(c));

  FECHAS.clear();
  for (const p of (d.pistas || [])) if (p.fecha) FECHAS.set(p.hoja, p.fecha);

  const filas = [...d.filas].sort(comparadorDeTabla());
  const rot = { n_detectores: T('métodos', 'methods'), n_ventanas: T('tramos', 'windows'),
                SheetName: T('hoja', 'sheet'), event_id: 'id', start: T('desde', 'from'),
                end: T('hasta', 'to'), features_top: T('qué se desvió', 'what deviated') };
  $('#fase-visual').innerHTML = `
    <div class="aviso info" style="font-size:.82rem;margin-bottom:12px">${T(`
      <strong>Cómo leer «métodos».</strong> «4/5» quiere decir que cuatro de los cinco marcaron
      <em>al menos un tramo</em> dentro del evento — no que coincidieran en el mismo. Un evento largo
      tiene más chances de juntar métodos distintos. En «qué se desvió», el número está en desvíos
      respecto de lo normal: +9 es muchísimo, +2 es notorio pero no extremo.`, `
      <strong>How to read «methods».</strong> «4/5» means four of the five flagged
      <em>at least one window</em> inside the event — not that they agreed on the same one. A long event
      has better odds of gathering different methods. In «what deviated», the number is in deviations
      from normal: +9 is a lot, +2 is noticeable but not extreme.`)}</div>
    <div class="descargas">
      <div>
        <h4 style="font-size:.92rem;margin:0 0 2px">${T('Llevarse el entregable', 'Take the deliverable')}</h4>
        <p class="pista" style="margin:0">${T(`Los mismos Excel del pipeline, con <b>la configuración de esta
        rama</b>. Cada uno abre con una hoja que dice de dónde salió.`, `The same Excel files as the pipeline, with
        <b>this branch's configuration</b>. Each one opens with a sheet saying where it came from.`)}</p>
      </div>
      <span class="esp"></span>
      <a class="boton" download href="api/nodo/${S.sel}/excel/experto"
         title="${T('Candidatos consolidados, con el porqué de cada evento', 'Consolidated candidates, with the reason for each event')}">${T('Para el experto', 'For the expert')}</a>
      <a class="boton" download href="api/nodo/${S.sel}/excel/presentable"
         title="${T('Versión con formato, tiempo real y gráficos', 'Formatted version, with real time and charts')}">${T('Presentable', 'Presentable')}</a>
      <a class="boton" download href="api/nodo/${S.sel}/excel/normales"
         title="${T('Ventanas normales, para contrastar contra las candidatas', 'Normal windows, to contrast with the candidates')}">${T('Contraste normal', 'Normal contrast')}</a>
    </div>
    <div id="caja-revision"></div>
    <div class="fila-sup"><h4 style="font-size:.92rem">${T('Eventos candidatos', 'Candidate events')} (${filas.length})</h4>
      <span class="esp"></span>
      <span class="tenue" style="font-size:.78rem" id="avance-clas"></span>
      <span class="tenue" style="font-size:.78rem">${S.usuario
        ? T('clic en una fila = ver y clasificar', 'click a row = view and classify')
        : T('clic en una fila = ver las señales', 'click a row = view the signals')}</span></div>
    <div id="caja-linea" style="margin-bottom:18px"></div>
    <div class="tabla-scroll"><table><thead><tr>${cols.map((c) =>
      cabeceraOrdenable(c, rot[c] || c)).join('')}${
      S.usuario ? cabeceraOrdenable('juicio', T('mi decisión', 'my decision')) : ''}</tr></thead>
    <tbody>${filas.map((f) => `<tr data-ev="${f.event_id}" style="cursor:pointer"${
      atributoTono(f.event_id)}>${cols.map((c) => {
      const v = f[c];
      if (c === 'n_detectores') return `<td class="num"><strong style="color:${v >= 4 ? 'var(--acento-2)' : 'var(--texto-2)'}">${v}/5</strong></td>`;
      if (c === 'features_top') return `<td class="mono" style="font-size:.71rem;color:var(--texto-2)">${(v || '').slice(0, 60)}</td>`;
      return typeof v === 'number' ? `<td class="num">${v}</td>` : `<td>${v}</td>`;
    }).join('')}${S.usuario
      ? `<td class="celda-clas">${marcaClasificacion(f.event_id)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
`;
  _tablaEventos = { d, filas };
  /* Ordenar por una columna redibuja con los datos que ya están en memoria: no vuelve a pedir
     nada. `S.tabla` vive en el estado y no en el DOM para que sobreviva a un repintado de la fase
     —volver de la pestaña de análisis, por ejemplo— sin perder el orden elegido. */
  $('#fase-visual').querySelectorAll('th[data-campo]').forEach((th) => {
    th.querySelector('button').addEventListener('click', () => {
      const campo = th.dataset.campo;
      // Volver a tocar la misma columna invierte; tocar otra arranca en su sentido natural.
      S.tabla = S.tabla.campo === campo
        ? { campo, dir: -S.tabla.dir }
        : { campo, dir: COLUMNAS_ORDENABLES[campo].dir };
      verEventos(d);
    });
  });
  lineaDeEventos($('#caja-linea'), d, filas);
  /* UN CLIC ABRE EL DIÁLOGO, y eso es todo. Antes había dos gestos: un clic dibujaba las señales
     en un panel debajo de la tabla y el doble clic abría el diálogo para clasificar. Los dos
     mostraban el MISMO gráfico del mismo evento —el panel de abajo era una copia más chica y sin
     encuesta— así que había dos lugares donde mirar lo mismo y uno donde además se podía trabajar.

     Y el doble clic no se descubre: había que leer el rótulo que lo anunciaba al lado de la tabla.

     PARA EL MODO LECTURA ESTO NO ES UN RECORTE, es lo contrario. El panel de abajo era la única
     forma de ver un evento sin cuenta, porque el doble clic se enganchaba solo con sesión; quitarlo
     sin más habría dejado a un visitante sin manera de mirar nada. Ahora el diálogo se abre para
     todos y es la ENCUESTA la que aparece solo con sesión: sin ella se ven las señales, el contexto
     y las features, con una línea que dice dónde se entra para clasificar. */
  document.querySelectorAll('#fase-visual tr[data-ev]').forEach((tr) => {
    tr.addEventListener('click', () =>
      abrirDialogoEvento(Number(tr.dataset.ev), filas.map((f) => f.event_id), 'tabla'));
  });
  pintarAvanceClasificacion(filas.length);
  bloqueDeRevision(S.sel);
}

/** La celda «mi juicio» de una fila: la respuesta si la hay, o un guion si falta. */
/** La celda «mi decisión»: la respuesta, o «sin clasificar» con un ✎ si hay una nota.
 *
 *  TRES ESTADOS Y NO DOS. Un evento puede estar decidido, sin tocar, o con una nota y sin decisión
 *  —alguien lo miró, escribió algo y no se pronunció—. El tercero se lee como los sin clasificar
 *  porque eso es lo que le falta, pero el ✎ dice que hay trabajo empezado; sin esa marca, la única
 *  forma de encontrar la nota sería abrir los cuarenta eventos de a uno.
 */
function marcaClasificacion(id) {
  const mia = miRespuesta(id);
  // Las secciones van como agregado y no como un cuarto estado: no responden la pregunta del
  // evento entero, así que no cambian si está clasificado o no.
  const n = misSecciones(id).length;
  const secc = n ? ` <span class="tenue" title="${T('Secciones marcadas dentro del evento', 'Sections marked inside the event')}">· ${n} ${
    n === 1 ? T('sección', 'section') : T('secciones', 'sections')}</span>` : '';
  // «Raro pero esperado» (D3) también va como agregado: es otro eje, no cambia si está clasificado.
  const raro = mia && mia.raro_esperado ? ` <span class="tenue" title="${T('Marcado como raro pero esperado (operación conocida)',
    'Marked as rare but expected (known operation)')}">· ${T('esperado', 'expected')}</span>` : '';
  if (mia && mia.respuesta) {
    return `<span class="marca-clas si" title="${mia.comentario ? T('Con comentario', 'With comment') : T('Sin comentario', 'No comment')}">${etiquetaEscala(mia.respuesta)}${mia.comentario ? ' ✎' : ''}</span>${raro}${secc}`;
  }
  if (mia && mia.raro_esperado) {
    return `<span class="marca-clas pendiente">${T('sin clasificar', 'unclassified')}${mia.comentario ? ' ✎' : ''}</span>${raro}${secc}`;
  }
  if (mia && mia.comentario) {
    return `<span class="marca-clas pendiente" title="${T('Con una nota, sin decisión', 'With a note, no decision')}">${T('sin clasificar', 'unclassified')} ✎</span>${secc}`;
  }
  return `<span class="marca-clas pendiente">${T('sin clasificar', 'unclassified')}</span>${secc}`;
}

/** «12 de 40 clasificados» arriba de la tabla: lo primero que hace falta al volver a una sesión. */
function pintarAvanceClasificacion(total) {
  const caja = $('#avance-clas');
  if (!caja) return;
  // Cuenta DECISIONES. Una nota sin decisión es trabajo empezado, no un evento clasificado, así
  // que va aparte: sumarla haría que el avance dijera que hay más juzgado de lo que hay.
  const mias = Object.values(C.mias);
  const hechos = mias.filter((m) => m.respuesta).length;
  const notas = mias.length - hechos;
  const partes = [];
  if (hechos) partes.push(T(`${hechos} de ${total} clasificados por vos`, `${hechos} of ${total} classified by you`));
  if (notas) partes.push(T(`${notas} con nota sin decidir`, `${notas} with an undecided note`));
  caja.textContent = partes.length ? `${partes.join(' · ')} ·` : '';
}

/** Repinta una fila después de guardar —su celda y su tinte—, sin rehacer la tabla entera. */
function refrescarMarca(id) {
  const fila = document.querySelector(`#fase-visual tr[data-ev="${id}"]`);
  if (fila) {
    fila.querySelector('.celda-clas').innerHTML = marcaClasificacion(id);
    /* Y el tinte de la respuesta. Se pinta acá y no solo al armar la tabla porque el sentido de la
       marca es barrer la lista con la vista al volver de CADA respuesta, no al recargar. */
    const tono = tonoDeRespuesta(id);
    if (tono) fila.dataset.tono = tono; else delete fila.dataset.tono;
  }
  /* Y el contorno en la línea de tiempo, que hay que redibujar entera: el bloque lo pinta un
     `renderItem` de ECharts, no un estilo que se pueda cambiar desde acá. `limpiar` primero, y no
     solo el `innerHTML`: `medida` AGREGA un gráfico al contenedor, así que sin destruir el anterior
     quedarían dos apilados y una instancia viva sin dueño. */
  const caja = $('#caja-linea');
  if (caja && _tablaEventos) {
    Grafico.limpiar(caja);
    caja.innerHTML = '';
    lineaDeEventos(caja, _tablaEventos.d, _tablaEventos.filas);
  }
  const total = document.querySelectorAll('#fase-visual tr[data-ev]').length;
  pintarAvanceClasificacion(total);
}

/** El acceso a la revisión del experto, debajo de las descargas.
 *
 *  Es lo mismo que se descarga, pero abierto en un editor dentro del navegador y guardado acá: el
 *  archivo no se va a un correo, no se duplica y no queda una copia más nueva en otro lado. Cada
 *  guardado deja una versión, así que lo que el experto escribe no se puede perder.
 *
 *  Si el servidor no tiene Document Server configurado, esto no aparece y el taller sigue igual.
 */
//: Los tres entregables, con el nombre corto que ya usan los botones de descarga de arriba.
const TIPOS_REVISION = [
  ['experto', T('Para el experto', 'For the expert')],
  ['presentable', T('Presentable', 'Presentable')],
  ['normales', T('Contraste normal', 'Normal contrast')],
];

async function bloqueDeRevision(clave) {
  const caja = document.getElementById('caja-revision');
  if (!caja) return;
  // La revisión experta es escritura: abrir un documento entrega su ficha. Sin sesión ni se
  // pregunta, para no gastar dos peticiones que el backend va a contestar 401.
  /* Sin sesión no hay revisión, y sin rol admin tampoco: la revisión de los entregables pasó a ser
     del administrador junto con el catálogo —las dos son actividades de después de clasificar—. Se
     sale ACÁ y no se muestra el bloque en gris: un revisor no tiene nada que hacer con él, y la
     API le contestaría 403 en las dos llamadas de abajo. */
  if (!S.usuario || S.usuario.rol !== 'admin') return;

  let cfg;
  try {
    cfg = await (await fetch('api/revision/config')).json();
  } catch (e) { return; }
  if (!cfg.habilitada) return;

  let docs = [];
  try {
    docs = (await (await fetch(`api/revision?nodo=${encodeURIComponent(clave)}`)).json()).documentos || [];
  } catch (e) { /* todavía no hay ninguno */ }

  const porTipo = Object.fromEntries(docs.map((d) => [d.tipo, d]));

  // Cada entregable dice en qué estado está, porque no es lo mismo uno sin abrir que uno ya
  // comentado: el segundo es trabajo que no se recalcula.
  const estado = (doc) => {
    if (!doc) return T('sin abrir', 'not opened');
    if (!doc.editado) return T('abierto, sin comentarios', 'opened, no comments');
    return `<span style="color:var(--acento-2)">v${doc.version}</span> · ${doc.ultimo_autor || T('el experto', 'the expert')}`;
  };

  caja.innerHTML = `
    <div class="descargas" style="margin-top:10px;align-items:flex-start">
      <div>
        <h4 style="font-size:.92rem;margin:0 0 2px">${T('Revisión del experto', 'Expert review')}</h4>
        <p class="pista" style="margin:0">${T(`Los mismos tres entregables, abiertos en el navegador para
        comentarlos. Cada uno guarda su historial acá — <b>no se mandan por correo ni se duplican</b>.`,
        `The same three deliverables, opened in the browser to comment on them. Each keeps its history
        here — <b>they are not emailed or duplicated</b>.`)}</p>
      </div>
      <span class="esp"></span>
      <div style="display:flex;flex-direction:column;gap:6px;align-items:stretch">
        ${TIPOS_REVISION.map(([tipo, nombre]) => `
          <button class="boton ${tipo === 'experto' ? 'acento' : ''}" data-tipo="${tipo}"
                  style="display:flex;gap:9px;align-items:baseline;justify-content:space-between">
            <span>${nombre}</span>
            <span class="tenue" style="font-size:.72rem">${estado(porTipo[tipo])}</span>
          </button>`).join('')}
      </div>
    </div>`;

  caja.querySelectorAll('button[data-tipo]').forEach((b) => {
    b.addEventListener('click', () => abrirRevision(clave, b.dataset.tipo, b));
  });
}

/** Abre (creando la primera vez) el documento de revisión de un entregable. */
async function abrirRevision(clave, tipo, boton) {
  const antes = boton.innerHTML;
  boton.disabled = true;
  // El presentable son 44 hojas con 80 gráficos: generarlo la primera vez no es instantáneo.
  boton.innerHTML = `<span>${T('Preparando…', 'Preparing…')}</span>`;
  try {
    const r = await fetch(`api/nodo/${encodeURIComponent(clave)}/revision/${tipo}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!r.ok) throw new Error((await r.text()).slice(0, 200));
    const d = await r.json();
    location.href = `revision?doc=${encodeURIComponent(d.id)}`;
  } catch (e) {
    boton.disabled = false;
    boton.innerHTML = antes;
    alert(T(`No se pudo abrir ese entregable.\n\n${e.message}`, `Could not open that deliverable.\n\n${e.message}`));
  }
}

/** Dónde cae cada evento a lo largo del registro de su hoja.
 *
 *  La tabla dice cuántos eventos hay y con qué fuerza, pero no dónde. Y «dónde» es lo primero que
 *  se quiere mirar: si se amontonan en una hoja, si caen al principio de la sesión, si hay hojas
 *  enteras sin nada. Cada hoja es una pista gris con el largo de su registro, y encima los eventos.
 *
 *  Una hoja ocupa más de un renglón cuando tiene eventos que se solapan: van en carriles, y el
 *  rótulo del eje lo lleva solo el primero. Es la única forma de que se puedan abrir de a uno
 *  —ver la nota de los carriles más abajo—, y de paso es la respuesta a «¿acá hay uno o dos?».
 */
function lineaDeEventos(destino, d, filas) {
  const pistas = d.pistas || [];
  if (!pistas.length || !filas.length) return;

  const conEventos = new Set(filas.map((f) => f.SheetName));
  /* Los renglones van SIEMPRE en orden cronológico, sin opción. Este gráfico está dibujado como
     una línea de tiempo, así que su eje y tiene que ser tiempo o no tiene que sugerirlo. Antes el
     backend los mandaba por largo de registro —lo que escalonaba las barras grises y nada más— y
     después hubo un rato en que se podían ordenar por prioridad, que en un renglón que es una HOJA
     solo puede significar «la que contiene el evento más fuerte»: un agregado que obligaba a
     advertirlo en el pie. La tabla es donde cada fila es un evento y donde ordenar por prioridad
     significa algo; acá no. La fecha viene en ISO, donde comparar texto ya es comparar fecha. */
  const usadas = pistas.filter((p) => conEventos.has(p.hoja))
    .sort((p, q) => String(p.fecha || '9999').localeCompare(String(q.fecha || '9999')));
  const vacias = pistas.length - usadas.length;
  const pistaDe = new Map(usadas.map((p) => [p.hoja, p]));
  const maxDet = Math.max(...filas.map((f) => f.n_detectores), 1);

  /* CARRILES: una hoja ocupa tantos renglones como haga falta para que ningún evento tape a otro.
   *
   * Hace falta porque hay eventos que se solapan de verdad —el 6 (237-337) y el 7 (290-340) en
   * «August 26» comparten 47 mediciones— y dibujados en el mismo renglón el de arriba se come al
   * de abajo: no es que se vea mal, es que **no se puede abrir**. El 7 sobresale 3 mediciones del
   * 6, que a esta escala son 2 px, así que no hay dónde hacerle doble clic. Peor todavía el 25 en
   * «May 26», cuya parte libre es UNA medición. La tabla los lista a todos, pero la línea es donde
   * se elige qué mirar, y ahí había eventos inalcanzables.
   *
   * El reparto es el clásico de una agenda: recorrer los eventos de la hoja por dónde empiezan y
   * poner cada uno en el primer carril que ya haya terminado. Los que solo quedan cerca —el 2 y el
   * 3 en «August 07», a 7 mediciones— siguen compartiendo carril: para esos el filete oscuro
   * alcanza, y separarlos costaría un renglón por nada.
   */
  const carrilDe = new Map();    // event_id -> carril dentro de su hoja
  const cuantosCarriles = new Map();
  for (const p of usadas) {
    const suyos = filas.filter((f) => f.SheetName === p.hoja).sort((a, b) => a.start - b.start);
    const finDe = [];            // hasta dónde llega lo último puesto en cada carril
    for (const f of suyos) {
      let i = finDe.findIndex((fin) => fin < f.start);
      if (i === -1) i = finDe.length;
      finDe[i] = f.end;
      carrilDe.set(f.event_id, i);
    }
    cuantosCarriles.set(p.hoja, Math.max(finDe.length, 1));
  }

  /* Un renglón del eje por cada carril de cada hoja, en el orden de las hojas. El rótulo lo lleva
     solo el primero: los de abajo son la misma hoja y repetir el nombre haría pensar que son otra. */
  const renglones = [];
  for (const p of usadas) {
    for (let i = 0; i < cuantosCarriles.get(p.hoja); i++) renglones.push({ hoja: p.hoja, carril: i });
  }
  const y = new Map(renglones.map((r, i) => [`${r.hoja}#${r.carril}`, i]));
  const dondeVa = (f) => y.get(`${f.SheetName}#${carrilDe.get(f.event_id)}`);
  const partidas = [...cuantosCarriles.values()].filter((n) => n > 1).length;
  /* Una sola lectura del CSS para todos los bloques: `renderItem` corre una vez por evento.

     El contorno dice QUÉ se respondió, no solo que se respondió: verde si es anomalía, rojo si no
     lo es, gris si quedó neutral. El gris va el más apagado de los tres a propósito — «neutral» no
     tiene que pesar como una postura.

     Y CADA UNO LLEVA SU TRAZO, no solo su color. Es la regla de la casa: el `.chip` de estado
     lleva un punto además del matiz «para que quien no distinga rojo de verde siga leyendo la
     etiqueta» (ver `estilos.css`), y acá el problema es peor, porque un bloque de la línea no
     tiene etiqueta al lado: el contorno es lo único que hay. Verde/rojo es justo el par que
     colapsa en la deuteranopía, así que el largo del trazo hace la distinción sin depender del
     color. En la tabla no hace falta — ahí la respuesta está escrita en la fila.

     LOS TRES VAN CORTADOS, ninguno entero: es lo que se pidió, y de paso deja los tres tramos en
     una escalera —largo, corto, punto— que se lee como «cuánto se afirma», que es lo que la escala
     mide. Un contorno entero, además, se confundía con el filete de un bloque cualquiera. */
  const contorno = {
    si:      { color: Grafico.paleta.varCss('--ok'),      guion: [9, 3] },
    no:      { color: Grafico.paleta.varCss('--peligro'), guion: [5, 3] },
    neutral: { color: Grafico.paleta.varCss('--texto-2'), guion: [2, 3] },
  };
  const fondo = Grafico.paleta.varCss('--fondo');
  const alto = renglones.length * 26 + 76;

  Grafico.medida(destino, {
    titulo: T('Dónde cae cada evento', 'Where each event falls'),
    alto,
    /* El `event_id` va en la posición 4 del dato de la serie de eventos (ver `data` más abajo).
       La pista gris es la serie 0 y es `silent`, así que nunca llega acá. */
    alClic: (info) => {
      if (info.seriesIndex === 1 && Array.isArray(info.value)) {
        // Desde la línea se avanza en el tiempo, que es lo que la línea muestra. `filas` puede
        // venir ordenada por cualquier columna, así que acá se reordena para este recorrido.
        abrirDialogoEvento(Number(info.value[4]),
                           [...filas].sort(cronologico).map((f) => f.event_id), 'cronologico');
      }
    },
    opcion: (c) => {
      const pista = (params, api) => {
        const y = api.coord([0, api.value(0)])[1];
        const x0 = api.coord([api.value(1), api.value(0)])[0];
        const x1 = api.coord([api.value(2), api.value(0)])[0];
        return { type: 'rect', shape: { x: x0, y: y - 3, width: Math.max(1, x1 - x0), height: 6 },
                 style: { fill: c.borde } };
      };
      const evento = (params, api) => {
        const y = api.coord([0, api.value(0)])[1];
        const x0 = api.coord([api.value(1), api.value(0)])[0];
        const x1 = api.coord([api.value(2), api.value(0)])[0];
        const n = api.value(3);
        const ancho = Math.max(3, x1 - x0);
        /* HAY EVENTOS QUE SE SOLAPAN DE VERDAD, y el filete oscuro está para que se vean.
           Medido sobre la tabla de esta corrida: 3 pares se pisan (el 24 y el 25 en «May 26»
           comparten 49 mediciones; el 26 y el 27 en «May 27», lo mismo; el 6 y el 7 en
           «August 26», 47) y otros 2 quedan a menos de 8 mediciones. Sin borde, dos rellenos
           translúcidos encimados se leen como UN bloque más ancho con una mancha en el medio, y
           quien clasifica no tiene forma de saber que ahí hay dos eventos para responder. */
        const relleno = {
          type: 'rect',
          shape: { x: x0, y: y - 9, width: ancho, height: 18, r: 3 },
          style: { fill: Grafico.paleta.serie(n >= 4 ? 1 : 0),
                   /* El alfa va en `fillOpacity` y no en `opacity`: `opacity` es del elemento
                      entero, así que se llevaba puesto al contorno y en un evento de 1/5 métodos
                      (alfa .35) el verde salía lavado a un marrón sucio —medido:
                      rgba(161,123,76,147) en vez de rgba(101,202,126,255)—, justo donde la marca
                      más tiene que verse. Separados, el relleno conserva su intensidad. */
                   fillOpacity: .35 + .65 * (n / maxDet),
                   stroke: fondo, lineWidth: 1 },
        };
        /* RESPONDIDO EN PARTE: cada sección con respuesta lleva su contorno sobre el tramo que
           ocupa, con el mismo código de color y trazo que el evento entero. Antes solo se miraba
           la respuesta del evento, y un evento juzgado por secciones quedaba igual que uno sin
           tocar.

           Con secciones respondidas el contorno del evento entero NO se dibuja aunque haya
           respuesta guardada: es la misma regla que bloquea la pregunta en el diálogo (la Etapa 2
           toma las secciones y descarta la respuesta de conjunto), y la línea tiene que mostrar lo
           que cuenta. Los dos píxeles hacia afuera solo se agregan en los bordes del evento; por
           dentro, dos secciones pegadas se pisarían el trazo. */
        const conRespuesta = misSecciones(api.value(4)).filter((s) => tonoDeCodigo(s.respuesta));
        if (conRespuesta.length) {
          const marcas = conRespuesta.map((s) => {
            const t = contorno[tonoDeCodigo(s.respuesta)];
            const a = api.coord([s.desde, api.value(0)])[0] - (s.desde <= api.value(1) ? 2 : 0);
            const b = api.coord([s.hasta, api.value(0)])[0] + (s.hasta >= api.value(2) ? 2 : 0);
            return { type: 'rect', z2: 2,
                     shape: { x: a, y: y - 11, width: Math.max(3, b - a), height: 22, r: 4 },
                     style: { fill: 'none', stroke: t.color, lineWidth: 2, lineDash: t.guion } };
          });
          return { type: 'group', children: [relleno, ...marcas] };
        }
        const tono = tonoDeRespuesta(api.value(4));
        if (!tono) return relleno;
        /* Clasificado. Dos decisiones, las dos por lo mismo —que la marca se vea igual sobre
           cualquier bloque— y las dos aprendidas de verlo mal:

           EL CONTORNO VA POR FUERA del relleno, no encima. `--ok` sobre el lila de los eventos de
           4+ métodos da 1,4:1: en la práctica, invisible. Sobre el lienzo da casi 10:1. Corrido
           dos píxeles hacia afuera, el color apoya siempre en el fondo y se lee igual en un bloque
           lila que en uno turquesa.

           Y EL CONTORNO SUBE DE `z2`, solo él. El orden de dibujado es el de la tabla (por
           métodos, después por tramos), así que un evento solapado que cayera después tapaba
           media marca con su relleno: el 7 se dibuja después del 6 y le comía el tercio derecho
           del contorno. Sube el contorno y no el bloque entero para no cambiar qué relleno queda
           arriba —si subiera el grupo, un evento clasificado de 5/5, que va opaco, esconderÍa al
           vecino con el que se solapa.

           OJO: el `z2` va en el rectángulo, NO en el grupo. zrender ordena la lista de dibujado
           por el `z2` de cada elemento hoja e ignora el del grupo que los contiene; puesto en el
           grupo no hace nada, y se comprobó midiendo el píxel (seguía saliendo lila). */
        return { type: 'group', children: [relleno, {
          type: 'rect',
          z2: 2,
          shape: { x: x0 - 2, y: y - 11, width: ancho + 4, height: 22, r: 4 },
          style: { fill: 'none', stroke: contorno[tono].color, lineWidth: 2,
                   lineDash: contorno[tono].guion },
        }] };
      };
      return {
        animation: false,
        textStyle: c.textStyle,
        grid: { left: 130, right: 26, top: 12, bottom: 46 },
        tooltip: Object.assign({}, c.tooltip, {
          formatter: (p) => (p.seriesIndex === 0 ? null
            : T(`<b>Evento ${p.value[4]}</b> · ${p.value[3]} de 5 métodos<br>`,
                `<b>Event ${p.value[4]}</b> · ${p.value[3]} of 5 methods<br>`) +
              `<span style="color:${c.tenue}">${renglones[p.value[0]].hoja} · ${T('mediciones', 'measurements')} ` +
              `${p.value[1]}–${p.value[2]}</span>`),
        }),
        xAxis: Object.assign({}, c.eje, { type: 'value', min: 0,
          name: T('medición dentro de la hoja', 'measurement within the sheet'), nameLocation: 'middle', nameGap: 26,
          nameTextStyle: { color: c.tenue } }),
        /* Las categorías van con una clave `hoja#carril` y NO con el rótulo: dos renglones de la
           misma hoja tendrían el mismo nombre —o los dos vacíos— y un eje de categorías las
           indexa por nombre, así que se colapsarían en una. El nombre visible lo pone el
           `formatter`, que recibe la posición y puede callar los carriles de abajo. */
        yAxis: Object.assign({}, c.eje, { type: 'category',
          data: renglones.map((r) => `${r.hoja}#${r.carril}`), inverse: true,
          axisTick: { show: false }, splitLine: { show: false },
          axisLabel: { color: c.tenue, fontSize: 10,
                       formatter: (v, i) => (renglones[i].carril === 0 ? renglones[i].hoja : '') } }),
        series: [
          // La pista gris se repite en cada carril: es el mismo registro visto en dos renglones, y
          // sin ella el de abajo quedaría flotando sin la referencia de dónde empieza y termina.
          { type: 'custom', renderItem: pista, silent: true,
            encode: { x: [1, 2], y: 0 },
            data: renglones.map((r, i) => [i, pistaDe.get(r.hoja).desde, pistaDe.get(r.hoja).hasta]) },
          { type: 'custom', renderItem: evento,
            encode: { x: [1, 2], y: 0 },
            data: filas.filter((f) => pistaDe.has(f.SheetName))
                       .map((f) => [dondeVa(f), f.start, f.end, f.n_detectores, f.event_id]) },
        ],
      };
    },
    pie: T(`${filas.length} eventos repartidos en ${usadas.length} hojas` +
           (vacias ? `; las otras ${vacias} hojas no tienen ninguno.` : '.') +
           (partidas ? ` ${partidas} ${partidas === 1 ? 'hoja ocupa' : 'hojas ocupan'} más de un` +
             ' renglón: son eventos que se pisan y van en carriles separados para poder abrir cada' +
             ' uno.' : '') +
           ' Los renglones van en orden cronológico, del 28 de marzo de 2021 al 24 de enero de 2022.' +
           ' Cuanto más intenso el bloque, más métodos coinciden.',
           `${filas.length} events spread over ${usadas.length} sheets` +
           (vacias ? `; the other ${vacias} sheets have none.` : '.') +
           (partidas ? ` ${partidas} ${partidas === 1 ? 'sheet takes' : 'sheets take'} more than one` +
             ' row: they are overlapping events placed in separate lanes so each one can be opened.' : '') +
           ' Rows are in chronological order, from March 28, 2021 to January 24, 2022.' +
           ' The more intense the block, the more methods agree.') +
         /* Las dos frases sobre la encuesta solo valen con sesión. Sin ella no hay contornos que
            describir —`C.mias` viene vacía— y el doble clic no engancha nada, así que prometerlo
            era mandar a alguien a hacer clic dos veces sobre algo que no iba a pasar. Es el mismo
            criterio que el resto del modo lectura: no ofrecer lo que no se puede hacer. */
         (S.usuario
           ? T(' El contorno es tu respuesta: verde de trazo largo si lo marcaste como anomalía,' +
               ' rojo de trazo corto si dijiste que no lo es, gris punteado si quedó neutral.' +
               ' Si respondiste por secciones, el contorno va solo sobre cada sección.' +
               ' Clic sobre un evento para verlo y clasificarlo.',
               ' The outline is your answer: long-dash green if you marked it as an anomaly,' +
               ' short-dash red if you said it is not, dotted gray if you stayed neutral.' +
               ' If you answered by sections, the outline goes only over each section.' +
               ' Click an event to view and classify it.')
           : T(' Clic sobre un evento para ver sus señales.', ' Click an event to view its signals.')),
  });
}


/* ================================================================ el diálogo de clasificación
 *
 * Un clic sobre un evento —en la tabla o en la línea de tiempo— y se abre esto: las señales
 * del tramo, y debajo la pregunta con su escala y un comentario.
 *
 * POR QUÉ UN DIÁLOGO Y NO UN PANEL MÁS. Clasificar cuarenta eventos es una tarea repetitiva que se
 * hace en varias sesiones. Lo que la hace llevadera es que cada evento sea un ciclo cerrado: se
 * abre, se mira, se responde, se cierra y se vuelve a la lista en el mismo lugar. Un panel al pie
 * de la página obligaría a desplazarse arriba y abajo por cada uno.
 *
 * POR QUÉ NO HAY OPCIÓN PREMARCADA. Ninguna de las cinco viene elegida de entrada, ni siquiera
 * «Neutral». Una respuesta por defecto se convierte en la respuesta de quien duda, y acá lo que se
 * está midiendo es justamente el juicio de esa persona: un default lo contaminaría de forma
 * invisible en el reporte, que no podría distinguir «dijo neutral» de «no contestó».
 */

/** El diálogo abierto, si hay uno. Se guarda para no apilar dos con un doble clic apurado. */
let _dlgEvento = null;

/** El recorrido que sigue «anterior/siguiente», y de dónde sale.
 *
 *  CADA VISUAL LLEVA EL SUYO. La tabla se ordena por la columna que se haya tocado y la línea de
 *  tiempo es siempre cronológica, así que un recorrido único habría hecho que abrir un evento desde
 *  el gráfico y tocar «siguiente» saltara a un evento que en ese gráfico está en otro lado. Quien
 *  abrió desde la línea espera avanzar en el tiempo; quien abrió desde la tabla, seguir la lista
 *  que tiene delante. Por eso el recorrido se pasa al abrir el diálogo y no se deduce adentro.
 *
 *  `RECORRIDOS` solo pone nombre a cada uno, para que el contador pueda decir en qué orden va.
 */
const RECORRIDOS = { tabla: T('el orden de la tabla', 'table order'),
                     cronologico: T('orden cronológico', 'chronological order') };


/** Lo tipeado y todavía sin guardar, por evento.
 *
 *  Existe para que moverse entre eventos no pueda perder trabajo. Sin esto haría falta preguntar
 *  «¿seguro que querés salir?» en cada flecha —una interrupción por evento, cuarenta por sesión—
 *  o perder lo escrito en silencio, que es peor. Guardando el borrador no hay nada que preguntar.
 *
 *  Vive en memoria y muere al recargar la página. Es deliberado: un borrador que sobreviviera a la
 *  recarga sería indistinguible de una respuesta guardada sin serlo, y lo que la Etapa 2 cuenta son
 *  respuestas emitidas, no intenciones.
 */
const BORRADORES = new Map();

async function abrirDialogoEvento(id, recorrido, comoSeLlama = 'tabla') {
  if (_dlgEvento) return;
  const clave = S.sel;
  /* El recorrido llega de quien abre. Si no llega —una llamada vieja o un botón nuevo que se
     olvide de pasarlo— se cae al orden de la tabla, que es lo que había antes y sigue siendo
     razonable; lo que no puede pasar es quedarse sin flechas por eso. */
  const orden = (recorrido && recorrido.length ? recorrido
                 : (_tablaEventos && _tablaEventos.filas || []).map((f) => f.event_id));
  const nombreOrden = RECORRIDOS[comoSeLlama] || RECORRIDOS.tabla;

  const dlg = document.createElement('dialog');
  dlg.className = 'dlg-evento';
  dlg.innerHTML = `<div class="cuerpo"><p class="tenue" style="font-size:.85rem">${T('Cargando…', 'Loading…')}</p></div>`;
  document.body.appendChild(dlg);
  _dlgEvento = dlg;

  /* La limpieza NO cuelga del evento `close`, y eso es a propósito.
     `dialog.close()` dispara `close` en una tarea encolada, no en el acto, y hay motores donde no
     llega nunca (se comprobó en uno: el diálogo quedaba con `open=false` pero sin desmontarse, y
     cada apertura dejaba un ECharts vivo y un elemento muerto en el DOM). Al colgar la limpieza de
     una función síncrona e idempotente, el camino normal no depende de nadie, y `close` queda solo
     como red para los cierres nativos —Escape— que no pasan por acá. */
  let cerrado = false;
  const limpiar = () => {
    if (cerrado) return;
    cerrado = true;
    Grafico.limpiar(dlg);
    dlg.remove();
    _dlgEvento = null;
  };
  /* SALIR ES EL ÚLTIMO MOMENTO PARA GUARDAR, y hay cuatro formas de salir: la ✕, un clic en el
     fondo, Escape y el `close` del propio diálogo. Sin botón de guardar, cualquiera de las cuatro
     puede llevarse una frase escrita hace medio segundo, así que las cuatro pasan por acá.

     `asegurar` va sin `await`: los valores del formulario se leen sincrónicamente al entrar a
     `guardar`, antes de su primer `await`, así que la petición sale con lo que había en pantalla
     aunque el diálogo se cierre en el mismo cuadro. Y `guardarBorrador` queda como red: si la
     petición falla, el texto sigue en memoria y reaparece con «Sin guardar».

     Escape merece la mención aparte: dispara `cancel` y NO pasaba por `cerrar`, así que antes de
     esto era la única salida que no guardaba ni el borrador. */
  let asegurado = false;
  const asegurar = () => {
    if (asegurado) return;
    asegurado = true;
    if (guardarAlSalir) guardarAlSalir({ silencioso: true });
    guardarBorrador();
  };
  const cerrar = () => { asegurar(); dlg.close(); limpiar(); };
  dlg.addEventListener('click', (e) => { if (e.target === dlg) cerrar(); });
  dlg.addEventListener('close', () => { asegurar(); limpiar(); });
  dlg.addEventListener('cancel', () => { asegurar(); limpiar(); });   // Escape

  /* LA RUEDA SOBRE EL FONDO DESPLAZA EL DIÁLOGO. Con la página trabada mientras hay un modal
     abierto (`html:has(dialog[open])` en `estilos.css`), la rueda fuera del recuadro no tenía nada
     que mover, y había que llevar el cursor adentro para seguir bajando: un viaje de ratón por
     evento, en una tarea que se repite cuarenta veces. El fondo es el propio `<dialog>` —su
     `::backdrop` no es un elemento—, así que `e.target === dlg` es exactamente «fuera del recuadro»,
     el mismo criterio que usa el clic para cerrar. Ctrl+rueda se deja pasar: es el zoom del
     navegador. */
  dlg.addEventListener('wheel', (e) => {
    if (e.target !== dlg || e.ctrlKey) return;
    const cuerpo = dlg.querySelector('.cuerpo');
    if (!cuerpo) return;
    // `deltaMode` dice en qué viene la cifra: píxeles, renglones (Firefox, a veces) o páginas.
    const escala = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? cuerpo.clientHeight : 1;
    cuerpo.scrollBy({ top: e.deltaY * escala });
  }, { passive: true });
  dlg.showModal();

  /* El diálogo se abre UNA vez y después solo se repinta por dentro. Cerrarlo y volver a abrirlo en
     cada «siguiente» perdería el foco, haría parpadear el fondo y volvería a animar la apertura
     cuarenta veces en una sesión de revisión. */
  let actual = id;

  /* `pintar()` crea el formulario de cada evento y con él su propia función de guardar; esto la
     deja al alcance de `irA` y `cerrar`, que viven afuera y tienen que poder asegurar lo escrito
     antes de irse. Sin botón de guardar, salir del evento ES el momento de guardar. */
  let guardarAlSalir = null;

  /** Guarda en memoria lo que haya en el formulario, si difiere de lo ya registrado. */
  function guardarBorrador() {
    const form = dlg.querySelector('#form-clas');
    if (!form) return;
    const elegida = form.querySelector('input[name="respuesta"]:checked');
    const comentario = form.querySelector('#comentario').value;
    const raro = form.querySelector('#raro-esperado').checked;
    const mia = miRespuesta(actual);
    const igual = mia && mia.respuesta === (elegida && elegida.value)
                      && (mia.comentario || '') === comentario
                      && !!mia.raro_esperado === raro;
    if (!elegida && !comentario.trim() && !raro) { BORRADORES.delete(actual); return; }
    if (igual) { BORRADORES.delete(actual); return; }
    BORRADORES.set(actual, { respuesta: elegida ? elegida.value : null, comentario, raro_esperado: raro });
  }

  async function irA(otro) {
    if (otro == null || otro === actual) return;
    if (guardarAlSalir) await guardarAlSalir({ silencioso: true });
    guardarBorrador();
    asegurado = false;   // el evento siguiente tiene su propia salida que asegurar
    Grafico.limpiar(dlg);
    dlg.querySelector('.cuerpo').innerHTML =
      `<p class="tenue" style="font-size:.85rem">${T('Cargando…', 'Loading…')}</p>`;
    actual = otro;
    await pintar(otro);
  }

  /* Flechas del teclado para moverse, que es lo que uno intenta sin pensarlo cuando hay un «‹ ›»
     en pantalla. No se roban la tecla mientras se escribe el comentario ni mientras se recorren las
     cinco opciones con el teclado, que son los dos lugares donde la flecha ya significa otra cosa. */
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const foco = document.activeElement;
    // Los campos de las secciones también: en un número o un desplegable la flecha es suya.
    if (foco && ['TEXTAREA', 'INPUT', 'SELECT'].includes(foco.tagName)) return;
    const i = orden.indexOf(actual);
    if (i < 0) return;
    e.preventDefault();
    irA(e.key === 'ArrowLeft' ? orden[i - 1] : orden[i + 1]);
  });

  await pintar(id);

  async function pintar(id) {
    let d;
    try {
      d = await api(`api/nodo/${clave}/evento/${id}`);
    } catch (e) {
      dlg.querySelector('.cuerpo').innerHTML =
        `<p class="tenue" style="font-size:.85rem">No se pudo cargar el evento: ${e.message}</p>
         <button class="boton" id="cerrar-dlg">Cerrar</button>`;
      dlg.querySelector('#cerrar-dlg').addEventListener('click', cerrar);
      return;
    }

    const ev = d.evento;
    const mia = miRespuesta(id);
    const borrador = BORRADORES.get(id) || null;
    // El borrador manda sobre lo guardado: es lo último que la persona escribió.
    const puesta = borrador ? borrador.respuesta : (mia ? mia.respuesta : null);
    const comentario = borrador ? borrador.comentario : (mia ? (mia.comentario || '') : '');
    const raroPuesto = borrador ? !!borrador.raro_esperado : !!(mia && mia.raro_esperado);

    const i = orden.indexOf(id);
    const anterior = i > 0 ? orden[i - 1] : null;
    const siguiente = i >= 0 && i < orden.length - 1 ? orden[i + 1] : null;

    dlg.querySelector('.cuerpo').innerHTML = `
      <div class="cab">
        <h4>${T('Evento', 'Event')} ${id} · ${ev.SheetName}</h4>
        <span class="chip ${ev.n_detectores >= 4 ? 'listo' : 'pendiente'}">${ev.n_detectores}/5 ${T('métodos', 'methods')}</span>
        <span class="esp"></span>
        <span class="meta">${T(`mediciones ${ev.start}–${ev.end} · ${ev.n_ventanas} tramos`,
                               `measurements ${ev.start}–${ev.end} · ${ev.n_ventanas} windows`)}</span>
        ${i >= 0 ? `<div class="nav-ev">
          <button class="paso" id="ev-anterior" ${anterior === null ? 'disabled' : ''}
                  title="${T('Evento anterior (←)', 'Previous event (←)')}" aria-label="${T('Evento anterior', 'Previous event')}">‹</button>
          <span class="cuantos" title="${T(`${i + 1} de ${orden.length}, en ${nombreOrden}`, `${i + 1} of ${orden.length}, in ${nombreOrden}`)}">${
            i + 1} ${T('de', 'of')} ${orden.length}</span>
          <button class="paso" id="ev-siguiente" ${siguiente === null ? 'disabled' : ''}
                  title="${T('Evento siguiente (→)', 'Next event (→)')}" aria-label="${T('Evento siguiente', 'Next event')}">›</button>
        </div>` : ''}
        <button class="boton plano" id="cerrar-dlg" title="${T('Cerrar (Esc)', 'Close (Esc)')}">✕</button>
      </div>
      <div id="caja-dlg-ev"></div>
      ${leyendaContexto(d)}
      <p class="porque">${ev.features_top || ''}</p>

      ${!S.usuario ? `
        <p class="pista" style="margin-top:14px">${T('Para clasificar este evento hace falta', 'To classify this event you need to')}
          <a href="login?destino=${encodeURIComponent(location.pathname.split('/').pop() + location.search)}">${T('iniciar sesión', 'sign in')}</a>.
          ${T(`El juicio se guarda con el nombre de quien lo emite, así que sin cuenta no hay a quién
          atribuirlo.`, `The judgment is saved under the name of whoever makes it, so without an account there
          is no one to attribute it to.`)}</p>` : `
      <form class="encuesta" id="form-clas">
        <!-- Un fieldset para poder bloquear la pregunta del evento entera de una vez: ver
             bloquearConjunto. -->
        <fieldset id="conjunto">
          <p class="pregunta">${C.pregunta || T('¿Este evento representa un comportamiento anómalo?', 'Does this event represent anomalous behavior?')}</p>
          <div class="escala">${C.escala.map((o) => `
            <label><input type="radio" name="respuesta" value="${o.codigo}"
              ${puesta === o.codigo ? 'checked' : ''}>${o.etiqueta}</label>`).join('')}</div>
          <!-- RARO PERO ESPERADO (D3 de la tesis): otro eje, no un sexto punto de la escala. La
               escala dice cuánto se cree que es anómalo; esto, si se reconoce una operación
               conocida. Un «No» junta los dos casos, y sin esta marca no se pueden separar. -->
          <label class="raro-esperado">
            <input type="checkbox" id="raro-esperado" ${raroPuesto ? 'checked' : ''}>
            <span>${T('Es raro pero esperado: reconozco una operación conocida (eclipse, maniobra, encendido de una carga…)',
                      'It is rare but expected: I recognize a known operation (eclipse, manoeuvre, switching a load on…)')}</span>
          </label>
          <textarea id="comentario" placeholder="${T('Comentarios (opcional): qué viste, con qué lo compararías, qué te haría dudar.',
            'Comments (optional): what you saw, what you would compare it with, what would make you doubt.')}"
            maxlength="4000">${esc(comentario)}</textarea>
        </fieldset>
        <p class="aviso info" id="aviso-conjunto" hidden></p>
        <!-- SECCIONES: si la anomalía ocupa solo una parte del evento, cada parte con su respuesta.
             Mientras alguna tenga respuesta, mandan ellas y la pregunta de arriba queda bloqueada. -->
        <div class="secciones">
          <p class="pregunta-secc">${T('Secciones', 'Sections')} <span class="tenue">· ${T('opcional', 'optional')}</span></p>
          <p class="pista" style="margin:0 0 8px">${T(`Si lo anómalo es solo una parte del evento,
            arrastrá sobre las señales para marcarla, dentro de la zona sombreada. Cada sección
            lleva su propia respuesta. <b>En cuanto respondas una, lo que quede fuera de tus
            secciones cuenta como «No»</b>, y la pregunta de arriba deja de usarse.`, `If only part of the
            event is anomalous, drag over the signals to mark it, inside the shaded area. Each section
            gets its own answer. <b>As soon as you answer one, whatever lies outside your sections
            counts as «No»</b>, and the question above is no longer used.`)}</p>
          <div id="lista-secc"></div>
          <span class="tenue" style="font-size:.78rem" id="estado-secc"></span>
        </div>
        <!-- SIN BOTONES. Guardar, cerrar y seguir ya estaban en otra parte: la respuesta se
             guarda al elegirla, la ✕ del encabezado cierra —y Escape—, y para moverse hay dos
             flechas ahí arriba más las del teclado. Tres botones que repiten lo que la pantalla
             ya sabe hacer solo suman lugares donde mirar.

             Lo que queda es el estado, y ahora es la ÚNICA señal de que algo se guardó, así que
             dice qué pasó y cuándo. -->
        <div class="pie">
          <span class="tenue" style="font-size:.78rem" id="estado-clas">${
            borrador ? T('Sin guardar', 'Not saved')
            /* «Respondido» solo si hay respuesta. Una nota sin decisión no es una respuesta, y
               decirle así haría creer que el evento ya quedó juzgado. */
            : mia ? `${mia.respuesta ? T('Respondido', 'Answered') : T('Nota guardada', 'Note saved')} ${T('el', 'on')} ${
                      new Date(mia.actualizado_en).toLocaleString(I18n.locale,
                      { dateStyle: 'short', timeStyle: 'short' })}` : ''}</span>
        </div>
      </form>`}`;

    dlg.querySelector('#cerrar-dlg').addEventListener('click', cerrar);

    /* UN CLIC EN LA OPCIÓN YA MARCADA RETIRA LA RESPUESTA. Un `radio` no se desmarca solo: una
       vez elegido, la única forma de cambiarlo es elegir otro, y no hay ninguna de volver a «no
       contesté». Eso está bien donde algo hay que responder, y acá justamente no: la escala no
       tiene opción premarcada para poder distinguir «dijo neutral» de «no contestó» (ADR A17), así
       que la interfaz tiene que dejar volver a ese segundo estado.

       Y DESMARCAR RETIRA DE UNA, sin pasar por otro botón. Hubo una versión con un «Retirar» en el
       pie, y desmarcar solo limpiaba la pantalla: eran dos gestos para una intención, y encima
       dejaban un estado que había que explicar con una frase —«sin marcar acá, pero guardado
       allá»—. «Sin marcar» y «sin clasificar» son lo mismo, así que la interfaz los trata igual.

       No pide confirmación porque es reversible en un clic: la escala sigue ahí, se vuelve a
       elegir y se guarda.

       `marcado` recuerda qué estaba elegido ANTES de este clic, porque cuando el manejador corre el
       navegador ya puso `checked = true`: sin esa memoria no hay forma de saber si el clic fue para
       elegir algo nuevo o para insistir sobre lo mismo.

       SE ESCUCHA EN CADA INPUT y no delegado en `.escala`: un clic en el texto de un `<label>`
       genera además un clic sintético en su input, así que un manejador en el contenedor recibiría
       los dos y el toggle se cancelaría solo. */
    let marcado = (dlg.querySelector('input[name="respuesta"]:checked') || {}).value || null;
    let retirando = false;
    for (const radio of dlg.querySelectorAll('input[name="respuesta"]')) {
      radio.addEventListener('click', async (e) => {
        const estado = dlg.querySelector('#estado-clas');
        if (radio.value !== marcado) {
          marcado = radio.value;
          /* ELEGIR CON EL RATÓN SUELTA EL FOCO, y no es un detalle. Con el foco dentro del grupo de
             radios, las flechas del teclado cambian la opción —es el comportamiento nativo, y el
             manejador de navegación las ignora ahí justamente para no pisarlo—. Eso era inocuo
             mientras nada se guardaba hasta apretar un botón; con guardado automático, alguien que
             acaba de marcar con el ratón y toca la flecha para pasar al evento siguiente
             sobrescribe su respuesta sin querer, y la petición sale antes de que se dé cuenta.

             `e.detail > 0` distingue el clic del ratón del que sintetiza el teclado: quien llegó
             acá con Tab y flechas conserva el foco, que es lo que necesita para seguir usándolas. */
          if (e.detail > 0) radio.blur();
          await guardar();     // elegir ES guardar: no hay botón que lo confirme después
          return;
        }

        radio.checked = false;
        marcado = null;
        BORRADORES.delete(id);

        // Sin nada guardado no hay a qué mandar un DELETE: el evento nunca se contestó y el clic
        // solo deshizo una marca que todavía no había salido del navegador.
        if (!miRespuesta(id)) {
          if (estado) estado.textContent = T('Sin marcar.', 'Unmarked.');
          return;
        }
        if (retirando) return;
        retirando = true;
        if (estado) estado.textContent = T('Retirando…', 'Withdrawing…');
        try {
          await api(`api/nodo/${clave}/evento/${id}/clasificacion`, { method: 'DELETE' });
          delete C.mias[String(id)];
          refrescarMarca(id);
          pintarAvanceClasificacion((_tablaEventos && _tablaEventos.filas || []).length);
          /* El comentario NO se borra: si había texto, queda como nota sin decisión. Retirar es
             quitar el juicio, no tirar lo que la persona escribió; y ahora hay dónde guardarlo. */
          const nota = dlg.querySelector('#comentario').value.trim();
          // La marca de raro pero esperado tampoco se tira: es un dato aparte de la decisión.
          const raro = dlg.querySelector('#raro-esperado').checked;
          if (estado) {
            estado.textContent = nota
              ? T('Decisión retirada. El comentario queda como nota.', 'Decision withdrawn. The comment stays as a note.')
              : raro
                ? T('Decisión retirada. La marca de raro pero esperado queda guardada.',
                    'Decision withdrawn. The rare-but-expected mark stays saved.')
                : T('Retirada: el evento quedó sin clasificar.', 'Withdrawn: the event is now unclassified.');
          }
          if (nota || raro) await guardar({ silencioso: true });
        } catch (err) {
          // Se vuelve a marcar: la pantalla no puede quedar diciendo que no hay respuesta cuando en
          // la base sigue habiendo una.
          radio.checked = true;
          marcado = radio.value;
          if (estado) estado.textContent = T(`No se pudo retirar: ${err.message}`, `Could not withdraw: ${err.message}`);
        } finally {
          retirando = false;
        }
      });
    }

    const bAnt = dlg.querySelector('#ev-anterior');
    const bSig = dlg.querySelector('#ev-siguiente');
    if (bAnt) bAnt.addEventListener('click', () => irA(anterior));
    if (bSig) bSig.addEventListener('click', () => irA(siguiente));

    /* Las secciones se guardan en mediciones del tramo continuo —las coordenadas de `start`/`end`
       del evento— y el gráfico cuenta desde el borde de lo dibujado. `origen` es la conversión, y
       vale también sin contexto: ahí lo dibujado empieza justo en el evento. */
    const origen = d.contexto ? d.contexto.desde : ev.start;
    const conSesion = !!dlg.querySelector('#form-clas');
    let activa = null;     // la sección elegida en la lista, que se resalta en el gráfico
    const aDibujo = () => misSecciones(id).map((s, k) => ({
      desde: s.desde - origen, hasta: s.hasta - origen, etiqueta: `#${k + 1}`, activa: s.id === activa,
    }));

    const grafo = Grafico.lineas(dlg.querySelector('#caja-dlg-ev'), {
      // Sin título propio: el encabezado del diálogo ya dice de qué evento es, y repetirlo dos
      // renglones más abajo sería la misma frase dos veces. Pero al agrandarlo el gráfico sale de
      // ese contexto y necesita nombrarse — de eso se ocupa `tituloAgrandado`.
      titulo: null,
      tituloAgrandado: T(`Señales del evento ${id} · ${ev.SheetName}`, `Signals of event ${id} · ${ev.SheetName}`),
      xNombre: T('medición', 'measurement'),
      sustantivo: T('mediciones', 'measurements'),
      paneles: d.senales.map((s, k) => ({ nombre: s, valores: d.valores.map((f) => f[k]) })),
      ...conContexto(d),
      secciones: aDibujo(),
      // Solo con sesión: sin un yo no hay a quién atribuir la sección.
      ...(conSesion ? {
        alSeleccionar: (r) => agregarSeccion(r),
        limitesSeleccion: { desde: ev.start - origen, hasta: ev.end - origen },
      } : {}),
    });
    /* No hace falta forzar un `resize`: el diálogo ya está abierto y con tamaño cuando se crea el
       gráfico —`showModal()` corre antes, con el «Cargando…»— y el `ResizeObserver` del propio
       gráfico cubre cualquier cambio posterior. */

    /* SIN SESIÓN EL DIÁLOGO TERMINA ACÁ: se ve el gráfico, el contexto y las features, y nada más.
       El `return` va DESPUÉS de dibujar y no antes —el primer intento lo puso arriba y el diálogo
       salía vacío en modo lectura, que es exactamente lo que este cambio venía a evitar—. Lo que
       falta abajo es todo de la encuesta, así que se sale de una vez en lugar de proteger quince
       `querySelector` con la misma comprobación. */
    if (!dlg.querySelector('#form-clas')) return;

    /* Guardar es una función y no el submit de un botón, porque ahora la dispara cualquiera de
       tres cosas: elegir una opción, dejar de escribir el comentario, o irse del evento. Devuelve
       si quedó todo guardado, para que quien se va sepa si perdió algo. */
    async function guardar({ silencioso = false } = {}) {
      const elegida = dlg.querySelector('input[name="respuesta"]:checked');
      const caja = dlg.querySelector('#comentario');
      const estado = dlg.querySelector('#estado-clas');
      if (!caja) return true;

      const respuesta = elegida ? elegida.value : null;
      const texto = caja.value;
      const raro = dlg.querySelector('#raro-esperado').checked;
      /* SIN DECISIÓN Y SIN TEXTO no hay nada que registrar. El backend rechaza esa fila —no sería
         el registro de nada— así que acá se sale antes en vez de provocar un error que la persona
         no causó: pasa cada vez que se abre un evento nuevo y no se toca nada. */
      if (!respuesta && !texto.trim() && !raro) {
        /* Destildar la marca en una fila que solo tenía la marca la deja vacía, y el backend no
           acepta una fila vacía: se retira, igual que desmarcar la escala. Solo en ese caso —la
           fila guardada tenía la marca—, para no cambiar qué pasa con las notas que se vacían. */
        const ya = miRespuesta(id);
        if (ya && ya.raro_esperado) {
          try {
            await api(`api/nodo/${clave}/evento/${id}/clasificacion`, { method: 'DELETE' });
            delete C.mias[String(id)];
            refrescarMarca(id);
            pintarAvanceClasificacion((_tablaEventos && _tablaEventos.filas || []).length);
            if (!silencioso && estado) estado.textContent = T('Sin marcar.', 'Unmarked.');
          } catch (err) {
            if (estado) estado.textContent = T(`No se pudo guardar: ${err.message}`, `Could not save: ${err.message}`);
            return false;
          }
        }
        return true;
      }

      const ya = miRespuesta(id);
      if (ya && (ya.respuesta || null) === respuesta && (ya.comentario || '') === texto
          && !!ya.raro_esperado === raro) {
        return true;    // nada cambió: no se molesta al servidor ni se parpadea el estado
      }
      if (!silencioso && estado) estado.textContent = T('Guardando…', 'Saving…');
      try {
        const guardada = await api(`api/nodo/${clave}/evento/${id}/clasificacion`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ respuesta, comentario: texto, raro_esperado: raro }),
        });
        C.mias[String(id)] = guardada;
        BORRADORES.delete(id);
        refrescarMarca(id);
        pintarAvanceClasificacion((_tablaEventos && _tablaEventos.filas || []).length);
        if (!silencioso && estado) {
          estado.textContent = `${T('Guardado', 'Saved')} ${new Date(guardada.actualizado_en)
            .toLocaleTimeString(I18n.locale, { hour: '2-digit', minute: '2-digit' })}`;
        }
        return true;
      } catch (err) {
        /* Falló: el texto se queda en BORRADORES —lo puso `guardarBorrador`— así que al volver al
           evento reaparece con «Sin guardar». Es la red que hace tolerable que no haya botón. */
        guardarBorrador();
        if (estado) estado.textContent = T(`No se pudo guardar: ${err.message}`, `Could not save: ${err.message}`);
        return false;
      }
    }
    // Salir del evento asegura las dos cosas: la respuesta de conjunto y lo tipeado en las secciones.
    // Las dos arrancan antes del primer `await`, por lo mismo que explica `asegurar`: cada una lee
    // sus campos al entrar, y el diálogo puede estar cerrándose en ese mismo cuadro.
    guardarAlSalir = async (opciones) => {
      const a = guardar(opciones);
      const b = asegurarSecciones();
      return (await a) && (await b);
    };

    /* EL COMENTARIO SE GUARDA SOLO, un segundo después de la última tecla. Con un botón esto no
       hacía falta; sin él, cada palabra escrita es trabajo que hay que asegurar sin pedir un gesto.
       El segundo es a propósito: más corto manda una petición por palabra, más largo hace que
       cerrar rápido pierda la última frase. Y además se guarda al salir del campo y al irse del
       evento, que son los dos momentos en que la espera ya no importa.

       TAMBIÉN SIN OPCIÓN ELEGIDA. Un comentario sin decisión es una nota —«esto conviene verlo con
       alguien»— y se guarda como tal: la fila queda con `respuesta` en NULL. Antes la API pedía las
       dos cosas juntas, así que ese texto vivía en un borrador en memoria y se perdía al recargar
       la página, que es lo que se venía a arreglar. */
    // Tildar o destildar la marca guarda en el acto, como elegir un punto de la escala.
    const casillaRaro = dlg.querySelector('#raro-esperado');
    if (casillaRaro) casillaRaro.addEventListener('change', () => guardar());

    const caja = dlg.querySelector('#comentario');
    if (caja) {
      let reloj = null;
      caja.addEventListener('input', () => {
        const estado = dlg.querySelector('#estado-clas');
        clearTimeout(reloj);
        if (estado) estado.textContent = T('Sin guardar…', 'Not saved…');
        reloj = setTimeout(guardar, 1000);
      });
      caja.addEventListener('blur', () => { clearTimeout(reloj); guardar(); });
    }

    /* ---- Secciones -----------------------------------------------------------------------
       Mismo régimen que la respuesta de conjunto: sin botón de guardar. Arrastrar sobre el gráfico
       CREA la sección ya guardada —sin respuesta, que se elige después—; cambiar rango o respuesta
       guarda en el acto, y el comentario un segundo después de la última tecla.

       NI ARRASTRAR NI LOS NÚMEROS ACEPTAN UNA SECCIÓN AFUERA DEL EVENTO O ENCIMADA. Lo decide el
       backend (`clasificacion._validar_seccion`); acá el arrastre solo se recorta al borde para no
       hacer fallar a quien se pasó por dos mediciones. */
    const lista = dlg.querySelector('#lista-secc');
    const estadoSecc = (t) => {
      const e = dlg.querySelector('#estado-secc');
      if (e) e.textContent = t;
    };
    /** Comentarios tipeados que todavía esperan su segundo, por sección. */
    const pendientes = new Map();

    function ponerSecciones(nuevas) {
      nuevas.sort((a, b) => a.desde - b.desde);
      if (nuevas.length) C.secciones[String(id)] = nuevas;
      else delete C.secciones[String(id)];
      refrescarMarca(id);
      bloquearConjunto();
    }

    /* CON UNA SECCIÓN RESPONDIDA, LA PREGUNTA DEL EVENTO SE BLOQUEA. Es lo que hace la Etapa 2
       (ADR-0012 de la tesis): si hay secciones con respuesta, cada ventana toma la de la sección
       que toca, las que no tocan ninguna valen «No», y la respuesta del evento no se usa. Dejar la
       pregunta editable invitaba a contestarla creyendo que contaba —o que cubría lo que quedó
       afuera de las secciones—.

       Bloquear y no borrar: lo que ya se había respondido sigue guardado y a la vista, como
       opinión de conjunto. Las secciones sin respuesta no bloquean nada, igual que allá no
       cuentan. Se desbloquea sola al dejarlas todas sin decisión o quitarlas. */
    function bloquearConjunto() {
      const campo = dlg.querySelector('#conjunto');
      const aviso = dlg.querySelector('#aviso-conjunto');
      if (!campo || !aviso) return;
      const n = misSecciones(id).filter((s) => s.respuesta).length;
      campo.disabled = n > 0;
      aviso.hidden = n === 0;
      aviso.textContent = n === 0 ? '' : T(`Respondiste ${n === 1 ? 'una sección' : `${n} secciones`}: `
        + 'mandan ellas, y lo que queda fuera cuenta como «No». La pregunta del evento queda '
        + 'bloqueada' + (miRespuesta(id) ? ', con lo que ya habías puesto guardado como opinión '
        + 'general' : '') + '. Para volver a usarla, dejá las secciones sin decisión o quitalas.',
        `You answered ${n === 1 ? 'one section' : `${n} sections`}: `
        + 'they take precedence, and whatever lies outside counts as «No». The event question is '
        + 'locked' + (miRespuesta(id) ? ', with what you had already answered kept as an overall '
        + 'opinion' : '') + '. To use it again, leave the sections undecided or remove them.');
    }

    /** Rehace la lista y el sombreado. Solo al agregar, quitar o mover una: rehacer la lista
     *  mientras se escribe en otra fila le sacaría el foco a quien escribe. */
    function pintarSecciones() {
      lista.innerHTML = '';
      misSecciones(id).forEach((s, k) => lista.appendChild(filaSeccion(s, k)));
      grafo.marcarSecciones(aDibujo());
    }

    function filaSeccion(s, k) {
      const f = document.createElement('div');
      f.className = 'seccion' + (s.id === activa ? ' activa' : '');
      f.dataset.sid = s.id;
      // Enfocable sin entrar al orden del Tab: así un clic en el fondo de la fila también la elige.
      f.tabIndex = -1;
      f.innerHTML = `
        <button type="button" class="num" title="${T(`Ver la sección #${k + 1} en el gráfico`, `Show section #${k + 1} on the chart`)}"
                aria-label="${T(`Ver la sección #${k + 1} en el gráfico`, `Show section #${k + 1} on the chart`)}">#${k + 1}</button>
        <label title="${T('Primera medición de la sección', 'First measurement of the section')}">${T('de', 'from')} <input type="number" class="s-desde" step="1"></label>
        <label title="${T('La medición «hasta» no se incluye, igual que en el rango del evento', 'The «to» measurement is not included, same as in the event range')}">${T('hasta', 'to')}
          <input type="number" class="s-hasta" step="1"></label>
        <select class="s-resp" aria-label="${T(`Respuesta para la sección #${k + 1}`, `Answer for section #${k + 1}`)}">
          <option value="">${T('— sin decisión —', '— no decision —')}</option>
          ${C.escala.map((o) => `<option value="${o.codigo}">${esc(o.etiqueta)}</option>`).join('')}
        </select>
        <label class="s-raro" title="${T('Raro pero esperado: reconozco una operación conocida en esta sección',
                                         'Rare but expected: I recognize a known operation in this section')}">
          <input type="checkbox" class="s-raro-c">${T('esperado', 'expected')}</label>
        <input type="text" class="s-com" maxlength="4000" placeholder="${T('Comentario (opcional)', 'Comment (optional)')}"
               aria-label="${T(`Comentario de la sección #${k + 1}`, `Comment for section #${k + 1}`)}">
        <button type="button" class="boton plano s-quitar" title="${T('Quitar la sección', 'Remove the section')}"
                aria-label="${T(`Quitar la sección #${k + 1}`, `Remove section #${k + 1}`)}">✕</button>`;
      // Los valores van por propiedad y no en el HTML: un comentario con comillas rompería el atributo.
      const [iD, iH] = [f.querySelector('.s-desde'), f.querySelector('.s-hasta')];
      for (const i of [iD, iH]) { i.min = ev.start; i.max = ev.end; }
      iD.value = s.desde;
      iH.value = s.hasta;
      f.querySelector('.s-resp').value = s.respuesta || '';
      f.querySelector('.s-com').value = s.comentario || '';
      f.querySelector('.s-raro-c').checked = !!s.raro_esperado;
      f.querySelector('.s-raro-c').addEventListener('change', () => guardarSeccion(s.id));

      iD.addEventListener('change', () => guardarSeccion(s.id));
      iH.addEventListener('change', () => guardarSeccion(s.id));
      f.querySelector('.s-resp').addEventListener('change', () => guardarSeccion(s.id));
      const com = f.querySelector('.s-com');
      com.addEventListener('input', () => {
        clearTimeout((pendientes.get(s.id) || {}).reloj);
        estadoSecc(T('Sin guardar…', 'Not saved…'));
        pendientes.set(s.id, { reloj: setTimeout(() => guardarSeccion(s.id), 1000) });
      });
      com.addEventListener('blur', () => guardarSeccion(s.id));
      f.querySelector('.s-quitar').addEventListener('click', () => quitarSeccion(s.id, k));

      /* Tocar cualquier parte de la fila la ELIGE, y queda elegida hasta que se elija otra: el
         gráfico la resalta y la fila también. No cuelga del foco, como la primera versión, porque
         lo natural después de elegirla es subir a mirarla en el gráfico, y cualquier clic ahí
         —para acercar, para leer un valor— le sacaba el foco a la fila y apagaba el resaltado
         justo cuando hacía falta. */
      f.addEventListener('focusin', () => elegirSeccion(s.id));
      // `#k` además lleva al gráfico: con la lista a la vista, el gráfico suele quedar arriba,
      // fuera de pantalla, y es lo que la persona quiere ver al elegir.
      f.querySelector('.num').addEventListener('click', () => {
        elegirSeccion(s.id);
        dlg.querySelector('#caja-dlg-ev').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return f;
    }

    function elegirSeccion(sid) {
      if (activa === sid) return;
      activa = sid;
      for (const fila of lista.querySelectorAll('.seccion')) {
        fila.classList.toggle('activa', Number(fila.dataset.sid) === sid);
      }
      grafo.marcarSecciones(aDibujo());
    }

    async function agregarSeccion(r) {
      if (r.vacia) {
        estadoSecc(T('Una sección tiene que caer dentro de la zona sombreada: es el rango que '
                     + 'marcaron los métodos.',
                     'A section has to fall inside the shaded area: it is the range the methods flagged.'));
        return;
      }
      estadoSecc(T('Guardando la sección…', 'Saving the section…'));
      try {
        const nueva = await api(`api/nodo/${clave}/evento/${id}/seccion`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ desde: r.desde + origen, hasta: r.hasta + origen }),
        });
        ponerSecciones([...misSecciones(id), nueva]);
        activa = nueva.id;
        pintarSecciones();
        const k = misSecciones(id).findIndex((s) => s.id === nueva.id);
        estadoSecc(T(`Sección #${k + 1} marcada: mediciones ${nueva.desde}–${nueva.hasta}`
                     + `${r.recortada ? ', recortada al borde del evento' : ''}. Falta su respuesta.`,
                     `Section #${k + 1} marked: measurements ${nueva.desde}–${nueva.hasta}`
                     + `${r.recortada ? ', trimmed to the edge of the event' : ''}. It still needs an answer.`));
        const sel = lista.querySelector(`[data-sid="${nueva.id}"] .s-resp`);
        if (sel) sel.focus();
      } catch (e) {
        estadoSecc(T(`No se pudo marcar: ${e.message}`, `Could not mark it: ${e.message}`));
      }
    }

    /** Guarda una sección con lo que haya en su fila. Devuelve si quedó guardada. */
    async function guardarSeccion(sid) {
      clearTimeout((pendientes.get(sid) || {}).reloj);
      pendientes.delete(sid);
      const f = lista.querySelector(`[data-sid="${sid}"]`);
      const ya = misSecciones(id).find((s) => s.id === sid);
      if (!f || !ya) return true;
      // Se lee todo antes del primer `await`: ver la nota de `guardarAlSalir`.
      const pedido = {
        desde: parseInt(f.querySelector('.s-desde').value, 10),
        hasta: parseInt(f.querySelector('.s-hasta').value, 10),
        respuesta: f.querySelector('.s-resp').value || null,
        comentario: f.querySelector('.s-com').value,
        raro_esperado: f.querySelector('.s-raro-c').checked,
      };
      if (pedido.desde === ya.desde && pedido.hasta === ya.hasta
          && pedido.respuesta === (ya.respuesta || null)
          && pedido.comentario === (ya.comentario || '')
          && pedido.raro_esperado === !!ya.raro_esperado) return true;
      const movida = pedido.desde !== ya.desde || pedido.hasta !== ya.hasta;
      estadoSecc(T('Guardando…', 'Saving…'));
      try {
        const hecha = await api(`api/nodo/${clave}/evento/${id}/seccion/${sid}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pedido),
        });
        ponerSecciones(misSecciones(id).map((s) => (s.id === sid ? hecha : s)));
        if (movida) pintarSecciones();
        estadoSecc(`${T('Guardado', 'Saved')} ${new Date(hecha.actualizado_en)
          .toLocaleTimeString(I18n.locale, { hour: '2-digit', minute: '2-digit' })}`);
        return true;
      } catch (e) {
        /* El rango vuelve a lo guardado: un rango rechazado —encimado, fuera del evento— no puede
           quedar en pantalla como si valiera. El comentario y la respuesta se quedan como están,
           para no tirar lo escrito; se reintentan al próximo cambio o al salir. */
        f.querySelector('.s-desde').value = ya.desde;
        f.querySelector('.s-hasta').value = ya.hasta;
        estadoSecc(T(`No se pudo guardar: ${e.message}`, `Could not save: ${e.message}`));
        return false;
      }
    }

    /** Lo que `guardarAlSalir` necesita: que ningún comentario quede esperando su segundo. */
    async function asegurarSecciones() {
      if (!lista) return true;
      const ids = misSecciones(id).map((s) => s.id);
      const hechas = await Promise.all(ids.map((sid) => guardarSeccion(sid)));
      return hechas.every(Boolean);
    }

    async function quitarSeccion(sid, k) {
      const s = misSecciones(id).find((x) => x.id === sid);
      if (!s) return;
      /* Pide confirmación solo si hay algo que perder además del rango. A diferencia de retirar la
         respuesta del evento, esto no se rehace con un clic: el rango habría que volver a
         arrastrarlo y el comentario volver a escribirlo. */
      const f = lista.querySelector(`[data-sid="${sid}"]`);
      const conAlgo = s.respuesta || s.comentario || (f && f.querySelector('.s-com').value.trim());
      if (conAlgo && !confirm(T(`¿Quitar la sección #${k + 1}? Se pierden su respuesta y su comentario.`,
                                `Remove section #${k + 1}? Its answer and comment will be lost.`))) return;
      clearTimeout((pendientes.get(sid) || {}).reloj);
      pendientes.delete(sid);
      try {
        await api(`api/nodo/${clave}/evento/${id}/seccion/${sid}`, { method: 'DELETE' });
        if (activa === sid) activa = null;
        ponerSecciones(misSecciones(id).filter((x) => x.id !== sid));
        pintarSecciones();
        estadoSecc(T(`Sección #${k + 1} quitada.`, `Section #${k + 1} removed.`));
      } catch (e) {
        estadoSecc(T(`No se pudo quitar: ${e.message}`, `Could not remove it: ${e.message}`));
      }
    }

    pintarSecciones();
    bloquearConjunto();
  }
}

/** Las opciones de `Grafico.lineas` que agregan el contexto alrededor de un evento.
 *
 *  Dos cosas, y las dos hacen falta juntas. El SOMBREADO dice qué parte de la curva es el tramo
 *  que marcaron los métodos; sin él, con contexto alrededor no se sabría dónde mirar. Y el EJE
 *  pasa a numerar con la posición real dentro del tramo contiguo en vez de con un cero: antes el
 *  eje arrancaba en 0 en el borde del evento, un origen que no existe en el registro y que hacía
 *  imposible relacionar dos eventos de la misma hoja.
 *
 *  Si el backend no pudo traer el contexto —el nodo `datos` de la rama perdió su caché— devuelve
 *  `sin_contexto` y acá no se agrega nada: el gráfico queda como antes, que sigue siendo correcto.
 */
function conContexto(d) {
  const c = d.contexto;
  if (!c || c.sin_contexto) return {};
  return {
    // Sin rótulo dentro del gráfico: cae justo sobre la curva de la primera señal, que es la
    // que más veces sube ahí. Lo dice `leyendaContexto()` debajo, donde no compite con nada.
    marca: { desde: c.evento_desde, hasta: c.evento_hasta },
    formatoX: (i) => String(c.desde + i),
  };
}

/** La frase que explica el sombreado. Sin ella el gráfico muestra dos cosas y nombra ninguna. */
function leyendaContexto(d) {
  const c = d.contexto;
  if (!c || c.sin_contexto) return '';
  const antes = c.evento_desde;
  const despues = (c.hasta - c.desde) - c.evento_hasta;
  return `<p class="pista" style="margin:6px 0 0">` + T(
    `La <b>zona sombreada</b> es el tramo que marcaron `
       + `los métodos. A los lados hay ${antes} y ${despues} mediciones de contexto: son señal del `
       + `mismo tramo continuo que nadie marcó, para poder comparar contra lo que el pipeline `
       + `considera normal.`,
    `The <b>shaded area</b> is the range the methods flagged. On either side there are ${antes} and `
       + `${despues} measurements of context: signal from the same continuous stretch that nobody flagged, `
       + `to compare against what the pipeline considers normal.`) + '</p>';
}

iniciar().catch((e) => document.querySelector('.envoltorio').insertAdjacentHTML('afterbegin',
  `<div class="aviso" style="margin:20px 0"><strong>${T('No se pudo iniciar:', 'Could not start:')}</strong> ${e.message}</div>`));
