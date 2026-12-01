import { create } from 'zustand';
import type {
  Alineacion,
  Balon,
  ColorObjeto,
  EstadoGuardado,
  FichaJugador,
  Jugador,
  JugadorEnCampo,
  JugadorRival,
  ObjetoCampo,
  PuntoNormalizado,
  TipoObjeto,
  Trazo,
} from '../types';
import { alineacionRepository, type ResumenAlineacion } from '../data/repositorio';
import { programarSincronizacion } from '../data/sincronizacion';
import type { CambioBajado } from '../data/sincronizacion/bajarCambios';
import { copiaPorConflicto } from '../utils/copias';
import { numeroRivalDeZona, obtenerFormacion, FORMACIONES } from '../data/formaciones';
import {
  actualizarHistorial,
  crearHistorial,
  deshacerHistorial,
  rehacerHistorial,
  reiniciarHistorial,
  saltarAFuturo,
  saltarAPasado,
  type Historial,
} from './historial';
import { generarId } from '../utils/id';
import { CAPACIDAD_BANQUILLO, DEBOUNCE_AUTOGUARDADO_MS, ETIQUETAS_OBJETO, LIMITE_BALONES, LIMITE_OBJETOS } from '../utils/constantes';
import {
  canchaVacia,
  claveCelda,
  cuadriculaVacia,
  equipoEnSuMitad,
  hayJugadoresEnCampoRival,
  recortarAMitad,
  seVeSoloNuestroEquipo,
  seVenAmbosEquipos,
  siguienteColorCelda,
  ubicarZonaEnLado,
} from '../utils/anexoA';
import { posicionEfectivaBalon } from '../utils/balon';
import { fichasActualizadas } from '../utils/fichas';
import { AVISO_ACTUALIZAR_APP, conJugadasEnLista, esDeUnaVersionMasNueva, FORMATO_ALINEACION } from '../utils/formatoAlineacion';
import { PESO_AVISO, PESO_TOPE, pesoEnServidor, porcentajeOcupado, TOPE_SERVIDOR } from '../utils/pesoAlineacion';
import { destinoDeTrayectoria, trayectoriaDe } from '../utils/trayectorias';
import { DURACION_MAXIMA_MS, DURACION_MINIMA_MS } from '../utils/interpolacion';
import { useUiStore } from './uiStore';
import { usePlantillaStore } from './plantillaStore';
import type { JugadaRepertorio, Repertorio } from '../data/repertorio';
import { candidatosDeLaAlineacion, emparejarPuestos, fichaGenerica, jugadaDesdeRepertorio, puestosDeLaJugada } from '../utils/repertorio';
import type {
  CuadriculaCampo,
  EquipoRival,
  FrameTactico,
  IdentidadCancha,
  Marcaje,
  ModoOrientacion,
  Posicion,
  SecuenciaTactica,
  TableroTactico,
  TipoDestinoRuta,
  TipoEasing,
  TipoInterpolacionRuta,
  VistaCampo,
  ZonaFormacion,
} from '../types';

export interface DocumentoTactico {
  formacionId: string;
  titulares: JugadorEnCampo[];
  banquillo: string[];
  trazos: Trazo[];
  notas: string;
  objetos: ObjetoCampo[];
  balones: Balon[];
  cuadricula: CuadriculaCampo;
  rival: EquipoRival | null;
  marcajes: Marcaje[];
  cancha: IdentidadCancha;
  /**
   * Jugadores creados a mano desde el selector, que no están en la plantilla del
   * club. Viven en el documento (como los del rival) para que viajen con la
   * alineación al guardarla o exportarla: si estuvieran solo en la plantilla, un
   * JSON abierto en otro dispositivo dejaría su hueco vacío en el campo.
   */
  jugadoresPersonalizados: Jugador[];
  /**
   * Jugada animada. `null` mientras el tablero sea una pizarra fija: así todo lo
   * anterior sigue comportándose igual hasta que el entrenador crea una jugada.
   */
  secuencia: SecuenciaTactica | null;
  /**
   * Las jugadas cerradas, en su orden (F5.4b). Guardadas aparte para que la
   * pizarra se edite sin tocar sus fases (F5.4a). La abierta no está aquí: vive
   * en `secuencia` y recuerda su sitio en `posicion`.
   */
  jugadas: SecuenciaTactica[];
}

function balonInicial(): Balon {
  return { id: generarId(), x: 50, y: 50, jugadorPoseedorId: null };
}

function documentoVacio(formacionId: string): DocumentoTactico {
  return {
    formacionId,
    titulares: [],
    banquillo: [],
    trazos: [],
    notas: '',
    objetos: [],
    balones: [balonInicial()],
    cuadricula: cuadriculaVacia(),
    rival: null,
    marcajes: [],
    cancha: canchaVacia(),
    jugadoresPersonalizados: [],
    secuencia: null,
    jugadas: [],
  };
}

/** Lo que hay ahora en el campo, para guardarlo aparte mientras la jugada está abierta (F5.4a). */
function tableroDesdeDocumento(doc: DocumentoTactico): TableroTactico {
  return {
    titulares: doc.titulares,
    jugadoresRival: doc.rival?.jugadores ?? [],
    balones: doc.balones,
    objetos: doc.objetos,
    trazos: doc.trazos,
    celdasPintadas: doc.cuadricula.celdasPintadas,
  };
}

/**
 * Toma del documento vivo lo que se anima en una jugada. `base` es el frame que
 * se está reemplazando: de él se heredan los datos que NO viven en el documento
 * (nombre, duración y trayectorias). Sin esto, cada recaptura del frame activo
 * borraría lo que el entrenador acaba de definir.
 */
function frameDesdeDocumento(
  doc: DocumentoTactico,
  id: string,
  base?: Pick<FrameTactico, 'nombre' | 'duracionMs' | 'trayectorias'>,
): FrameTactico {
  return {
    id,
    nombre: base?.nombre,
    duracionMs: base?.duracionMs,
    trayectorias: base?.trayectorias,
    titulares: doc.titulares,
    jugadoresRival: doc.rival?.jugadores ?? [],
    balones: doc.balones,
    objetos: doc.objetos,
    trazos: doc.trazos,
    celdasPintadas: doc.cuadricula.celdasPintadas,
  };
}

/** Vuelca un frame (o la pizarra guardada) sobre el documento vivo, dejando intacto todo lo que no se anima. */
function aplicarFrameADocumento(doc: DocumentoTactico, frame: TableroTactico): void {
  doc.titulares = frame.titulares;
  doc.balones = frame.balones;
  doc.objetos = frame.objetos;
  doc.trazos = frame.trazos;
  doc.cuadricula.celdasPintadas = frame.celdasPintadas;
  if (doc.rival) doc.rival.jugadores = frame.jugadoresRival;
}

/**
 * Captura automática (decisión de diseño): antes de movernos a otro frame se
 * vuelca lo que hay en pantalla al frame activo, para que nadie pierda cambios
 * por no haber pulsado un botón de guardar. Devuelve si escribió algo: es lo
 * único de moverse por la jugada que hay que guardar (mirar no guarda).
 */
function capturarFrameActivo(doc: DocumentoTactico): boolean {
  const secuencia = doc.secuencia;
  if (!secuencia) return false;
  const activo = secuencia.frames[secuencia.indiceActivo];
  if (!activo) return false;
  const candidato = frameDesdeDocumento(doc, activo.id, activo);
  // Solo se escribe si de verdad cambió algo. `frameDesdeDocumento` devuelve
  // siempre un objeto nuevo, y asignarlo a ciegas haría que Immer marcase el
  // documento como modificado y el historial se llenase de pasos vacíos cada
  // vez que se pulsa play o se toca un chip de la timeline.
  if (mismoContenidoFrame(candidato, activo)) return false;
  secuencia.frames[secuencia.indiceActivo] = candidato;
  return true;
}

/** Compara dos frames por su contenido táctico; el id y el nombre no cuentan. */
function mismoContenidoFrame(a: FrameTactico, b: FrameTactico): boolean {
  // Campo a campo y no la fase entera serializada: JSON.stringify depende del
  // orden de las claves, y las fases que bajan de Supabase (jsonb no lo
  // conserva) o vienen de un JSON lo traen distinto. Comparando la fase entera,
  // la primera vez que se pasaba por cada una parecía cambiada, se reescribía y
  // se guardaba (una versión nueva solo por mirarla). Sin editar, el documento
  // comparte los arrays con la fase, así que casi siempre basta con la referencia.
  const claves = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof FrameTactico)[]);
  claves.delete('id');
  claves.delete('nombre');
  for (const clave of claves) {
    if (a[clave] !== b[clave] && JSON.stringify(a[clave]) !== JSON.stringify(b[clave])) return false;
  }
  return true;
}

// --- F5.4b: varias jugadas por alineación -------------------------------------

/** «Jugada N» con el primer número que no use ya otra jugada de la alineación. */
function nombreParaJugadaNueva(doc: DocumentoTactico): string {
  const usados = new Set([...doc.jugadas, ...(doc.secuencia ? [doc.secuencia] : [])].map((j) => j.nombre));
  let n = doc.jugadas.length + (doc.secuencia ? 1 : 0) + 1;
  while (usados.has(`Jugada ${n}`)) n += 1;
  return `Jugada ${n}`;
}

/**
 * La vista que se guarda con la jugada abierta al cerrarla o copiarla: la que
 * tenga el campo si la jugada ya tenía una o si se cambió estando abierta; si
 * no, ninguna (sigue la de la pizarra).
 */
function vistaDeLaAbierta(doc: DocumentoTactico): VistaCampo | undefined {
  const secuencia = doc.secuencia;
  if (!secuencia || secuencia.vistaPizarra === undefined) return secuencia?.vista;
  return secuencia.vista !== undefined || doc.cancha.vista !== secuencia.vistaPizarra ? doc.cancha.vista : undefined;
}

/**
 * Cierra la jugada abierta dentro de una mutación: lo de la fase en pantalla se
 * vuelca a la jugada, la jugada vuelve a su sitio de la lista con su vista, y el
 * campo vuelve a la pizarra y a la vista de la pizarra. Devuelve si había algo
 * editado en la fase (entonces hay que guardar).
 */
function cerrarAbiertaEn(doc: DocumentoTactico): boolean {
  if (!doc.secuencia) return false;
  const capturado = capturarFrameActivo(doc);
  const vista = vistaDeLaAbierta(doc);
  const { pizarra, posicion, vistaPizarra, ...jugada } = doc.secuencia;
  if (vista !== undefined) jugada.vista = vista;
  if (vistaPizarra !== undefined) doc.cancha.vista = vistaPizarra;
  if (pizarra) aplicarFrameADocumento(doc, pizarra);
  const sitio = Math.min(Math.max(0, posicion ?? doc.jugadas.length), doc.jugadas.length);
  doc.jugadas.splice(sitio, 0, jugada);
  doc.secuencia = null;
  return capturado;
}

/** Abre la jugada que está en `posicion` de la lista, en la fase en que se dejó y con su vista. */
function abrirEnPosicionEn(doc: DocumentoTactico, posicion: number): boolean {
  const jugada = doc.jugadas[posicion];
  if (!jugada || doc.secuencia) return false;
  const indiceActivo = Math.min(Math.max(0, jugada.indiceActivo), jugada.frames.length - 1);
  const activo = jugada.frames[indiceActivo];
  const vista = jugada.vista;
  doc.secuencia = { ...jugada, indiceActivo, posicion, pizarra: tableroDesdeDocumento(doc), vistaPizarra: doc.cancha.vista };
  doc.jugadas.splice(posicion, 1);
  if (vista) doc.cancha.vista = vista;
  if (activo) aplicarFrameADocumento(doc, activo);
  return true;
}

/** Quita la jugada abierta sin guardarla en la lista: el campo vuelve a la pizarra y a su vista. */
function quitarAbiertaEn(doc: DocumentoTactico): void {
  const secuencia = doc.secuencia;
  if (!secuencia) return;
  if (secuencia.pizarra) aplicarFrameADocumento(doc, secuencia.pizarra);
  if (secuencia.vistaPizarra !== undefined) doc.cancha.vista = secuencia.vistaPizarra;
  doc.secuencia = null;
}

/** La jugada con ese id, sea la abierta o una de la lista. */
function buscarJugada(doc: DocumentoTactico, id: string): SecuenciaTactica | undefined {
  return doc.secuencia?.id === id ? doc.secuencia : doc.jugadas.find((j) => j.id === id);
}

/** Jugada nueva desde lo que hay en el campo (la pizarra), abierta y al final de la lista. */
function crearJugadaEn(doc: DocumentoTactico): void {
  const nombre = nombreParaJugadaNueva(doc);
  doc.secuencia = {
    id: generarId(),
    nombre,
    posicion: doc.jugadas.length,
    frames: [frameDesdeDocumento(doc, generarId(), { nombre: 'Inicio' })],
    indiceActivo: 0,
    pizarra: tableroDesdeDocumento(doc),
    vistaPizarra: doc.cancha.vista,
  };
}

/** Copia de una jugada con ids nuevos (la jugada y sus fases), sin lo que solo tiene la abierta. */
function copiaDeJugada(jugada: SecuenciaTactica, vista: VistaCampo | undefined): SecuenciaTactica {
  const copia = JSON.parse(JSON.stringify(jugada)) as SecuenciaTactica;
  delete copia.pizarra;
  delete copia.posicion;
  delete copia.vistaPizarra;
  if (vista !== undefined) copia.vista = vista;
  copia.id = generarId();
  copia.nombre = `${jugada.nombre ?? 'Jugada'} (copia)`;
  copia.frames = copia.frames.map((frame) => ({ ...frame, id: generarId() }));
  return copia;
}

/**
 * El cambio «entra B por A» en un tablero (la pizarra o una fase): B ocupa el
 * sitio de A, con lo que colgaba de él (balón pegado y sus recorridos). Si B ya
 * estaba en ese tablero no se toca: no puede estar dos veces.
 */
function cambiarJugadorEnTablero(
  tablero: Pick<FrameTactico, 'titulares' | 'balones'> & { trayectorias?: FrameTactico['trayectorias'] },
  saleId: string,
  entraId: string,
): 'cambiado' | 'no-estaba' | 'ya-estaba' {
  const titular = tablero.titulares.find((t) => t.jugadorId === saleId);
  if (!titular) return 'no-estaba';
  if (tablero.titulares.some((t) => t.jugadorId === entraId)) return 'ya-estaba';
  titular.jugadorId = entraId;
  titular.esCapitan = false;
  delete titular.nota;
  for (const balon of tablero.balones) if (balon.jugadorPoseedorId === saleId) balon.jugadorPoseedorId = entraId;
  for (const ruta of tablero.trayectorias ?? []) if (ruta.jugadorId === saleId) ruta.jugadorId = entraId;
  return 'cambiado';
}

/** Mete un frame nuevo con el estado actual justo detrás del activo, y se planta en él. */
function insertarFrameTrasActivo(doc: DocumentoTactico): void {
  const secuencia = doc.secuencia;
  if (!secuencia) return;
  secuencia.frames.splice(secuencia.indiceActivo + 1, 0, frameDesdeDocumento(doc, generarId()));
  secuencia.indiceActivo += 1;
}

/** Convierte una `Alineacion` guardada a `DocumentoTactico`, rellenando con valores por
 * defecto los campos del Anexo A que no existían en tableros guardados antes de esa versión. */
function documentoDesdeAlineacion(guardada: Alineacion): DocumentoTactico {
  // Formatos 1 y 2 (y JSON o respaldos de antes): la jugada cerrada pasa a la lista.
  const alineacion = conJugadasEnLista(guardada);
  return {
    formacionId: alineacion.formacionId,
    titulares: alineacion.titulares,
    banquillo: alineacion.banquillo,
    trazos: alineacion.trazos,
    notas: alineacion.notas,
    objetos: alineacion.objetos ?? [],
    balones: alineacion.balones ?? [balonInicial()],
    cuadricula: alineacion.cuadricula ?? cuadriculaVacia(),
    rival: alineacion.rival ?? null,
    marcajes: alineacion.marcajes ?? [],
    cancha: alineacion.cancha ?? canchaVacia(),
    jugadoresPersonalizados: alineacion.jugadoresPersonalizados ?? [],
    secuencia: alineacion.secuencia ?? null,
    jugadas: alineacion.jugadas ?? [],
  };
}

/** Los nombres que pone la app sola: el del arranque y el de "+ Nueva alineación" (con la fecha). */
const NOMBRE_AUTOMATICO = /^Alineación (inicial|\d{1,2}\/\d{1,2}\/\d{4})$/;

/** JSON con las claves ordenadas: compara contenidos sin depender del orden en que se guardaron. */
function jsonOrdenado(valor: unknown): string {
  return JSON.stringify(valor, (_clave, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v,
  );
}

/**
 * Igual que una recién creada y con el nombre que puso la app (S1.8): la
 * migración no la sube, se queda en el dispositivo. El balón inicial tiene un
 * id al azar, así que no cuenta.
 */
export function esAlineacionVaciaSinTocar(alineacion: Alineacion): boolean {
  if (!NOMBRE_AUTOMATICO.test(alineacion.nombre.trim())) return false;
  const comparable = (doc: DocumentoTactico) => jsonOrdenado({ ...doc, balones: doc.balones.map(({ id: _id, ...resto }) => resto) });
  return comparable(documentoDesdeAlineacion(alineacion)) === comparable(documentoVacio(FORMACIONES[0]!.id));
}

/**
 * Reacomoda a los jugadores RIVALES según el modo de vista (FA4): con los dos
 * equipos en pantalla se recogen en su mitad, y solos vuelven a desplegarse por
 * todo el campo. Se parte de la zona de origen de cada uno (no de su posición
 * actual) para que alternar de modo sea siempre reversible; quien no tiene zona
 * solo se recorta a su mitad. Los nuestros no se tocan aquí: de ellos se
 * encarga `recolocarNuestroEquipo` (F5.3), en un paso aparte con su aviso.
 */
/**
 * La zona fantasma sobre la que se soltó a un jugador, si puede ocuparla: es
 * de la formación actual, nadie la ocupa y es de SU posición (la natural o
 * cualquiera de las secundarias).
 */
function zonaQueOcupa(doc: DocumentoTactico, jugadorId: string, zonaId: string | undefined): ZonaFormacion | undefined {
  if (!zonaId) return undefined;
  const zona = obtenerFormacion(doc.formacionId)?.zonas.find((z) => z.id === zonaId);
  if (!zona || doc.titulares.some((t) => t.zonaOrigenId === zonaId)) return undefined;
  const jugador = usePlantillaStore.getState().obtenerPorId(jugadorId);
  const esSuPosicion = jugador?.posicionNatural === zona.posicion || Boolean(jugador?.posicionesSecundarias.includes(zona.posicion));
  return esSuPosicion ? zona : undefined;
}

/**
 * Los 11 del rival en las zonas de su formación, con la numeración clásica
 * (F5.2). Las coordenadas son las de la formación: `recolocarPorModo` los pone
 * en su lado y, con los dos equipos a la vista, en su mitad.
 */
function rivalesNumerados(formacionId: string): JugadorRival[] {
  return (obtenerFormacion(formacionId)?.zonas ?? []).map((zona, indice) => ({
    id: generarId(),
    dorsal: numeroRivalDeZona(formacionId, zona.id) ?? indice + 1,
    posicion: zona.posicion,
    x: zona.x,
    y: zona.y,
    zonaOrigenId: zona.id,
  }));
}

function recolocarPorModo(doc: DocumentoTactico): void {
  const enAmbos = Boolean(doc.rival?.visible) && doc.rival?.modoVista === 'ambos';

  if (!doc.rival) return;
  const formacionRival = obtenerFormacion(doc.rival.formacionId);
  for (const jugador of doc.rival.jugadores) {
    const zona = formacionRival?.zonas.find((z) => z.id === jugador.zonaOrigenId);
    if (zona) {
      const destino = ubicarZonaEnLado(zona, { espejo: true, mediaCancha: enAmbos });
      jugador.x = destino.x;
      jugador.y = destino.y;
    } else if (enAmbos) {
      jugador.y = recortarAMitad(jugador.y, true);
    }
  }
}

export function alineacionDesdeDocumento(
  base: { id: string; nombre: string; creadaEn: string; categoriaId?: string | null; fichas?: FichaJugador[] },
  doc: DocumentoTactico,
  modificadaEn: string,
): Alineacion {
  return {
    id: base.id,
    // Se guarda con el formato de esta app: una versión anterior no la sobrescribirá.
    formato: FORMATO_ALINEACION,
    nombre: base.nombre,
    categoriaId: base.categoriaId ?? null,
    fichas: base.fichas ?? [],
    formacionId: doc.formacionId,
    titulares: doc.titulares,
    banquillo: doc.banquillo,
    trazos: doc.trazos,
    notas: doc.notas,
    objetos: doc.objetos,
    balones: doc.balones,
    cuadricula: doc.cuadricula,
    rival: doc.rival,
    marcajes: doc.marcajes,
    cancha: doc.cancha,
    jugadoresPersonalizados: doc.jugadoresPersonalizados,
    secuencia: doc.secuencia,
    jugadas: doc.jugadas,
    creadaEn: base.creadaEn,
    modificadaEn,
  };
}

function etiquetaJugador(jugadorId: string): string {
  const jugador = usePlantillaStore.getState().obtenerPorId(jugadorId);
  return jugador ? jugador.apellido.toUpperCase() : 'jugador';
}

function etiquetaJugadorRival(doc: DocumentoTactico, jugadorRivalId: string): string {
  const jugador = doc.rival?.jugadores.find((j) => j.id === jugadorRivalId);
  return jugador?.apellido?.toUpperCase() || (jugador ? `#${jugador.dorsal}` : 'rival');
}

const ETIQUETAS_TRAZO: Record<Trazo['tipo'], string> = {
  libre: 'Trazo libre dibujado',
  flecha: 'Flecha dibujada',
  discontinua: 'Línea discontinua dibujada',
  zona: 'Zona dibujada',
  texto: 'Texto añadido',
};

interface AlineacionState {
  id: string;
  nombre: string;
  creadaEn: string;
  modificadaEn: string;
  /** Categoría activa al crear la alineación (`null` si no había ninguna). No cambia después. */
  categoriaId: string | null;
  /**
   * Ficha de cada jugador de la plantilla que aparece en la alineación. Vive fuera
   * del historial: es una copia de datos para pintar, no algo que se deshace.
   */
  fichas: FichaJugador[];
  historial: Historial<DocumentoTactico>;
  listado: ResumenAlineacion[];
  estadoGuardado: EstadoGuardado;
  cargando: boolean;
  /**
   * La alineación abierta tal como se leyó, si se guardó con una versión más
   * nueva de la app: entonces se muestra en solo lectura y nunca se guarda
   * (perdería lo que esta versión no conoce). `null` en cualquier otro caso. El
   * JSON exportado sale de aquí, entero.
   */
  alineacionSoloLectura: Alineacion | null;

  inicializar: () => Promise<void>;
  refrescarListado: () => Promise<void>;
  nuevaAlineacion: (nombre?: string) => void;
  cargarAlineacion: (id: string) => Promise<void>;
  guardarAhora: () => Promise<void>;
  renombrar: (nombre: string) => void;
  duplicarActual: () => Promise<void>;
  eliminarAlineacion: (id: string) => Promise<void>;
  reemplazarDocumentoCompleto: (alineacion: Alineacion) => void;
  /** S1.7: muestra lo que bajó de otros dispositivos sin pisar lo que se está editando. */
  aplicarCambiosDelServidor: (cambios: CambioBajado[]) => Promise<void>;
  /** S1.8: trae las alineaciones de un respaldo como copias nuevas. Devuelve cuántas. */
  importarRespaldo: (alineaciones: Alineacion[]) => Promise<number>;

  seleccionarFormacion: (formacionId: string) => void;
  vaciarCampo: () => void;
  agregarJugadorPersonalizado: (jugador: Jugador) => void;
  actualizarJugadorPersonalizado: (jugadorId: string, datos: Partial<Jugador>) => void;
  asignarJugador: (zonaId: string, x: number, y: number, jugadorId: string) => void;
  /** `zonaId`: zona fantasma sobre la que se soltó; solo la ocupa un jugador de esa posición. */
  moverJugador: (jugadorId: string, x: number, y: number, zonaId?: string) => void;
  intercambiarPosiciones: (jugadorIdA: string, jugadorIdB: string) => void;
  quitarDelCampo: (jugadorId: string) => void;
  enviarABanquillo: (jugadorId: string) => void;
  quitarDeBanquillo: (jugadorId: string) => void;
  moverDesdeBanquilloACampo: (jugadorId: string, x: number, y: number, zonaId?: string) => void;
  sustituirEnCampo: (jugadorEnCampoId: string, jugadorDesdeBanquilloId: string) => void;
  toggleCapitan: (jugadorId: string) => void;
  actualizarNotaJugador: (jugadorId: string, nota: string) => void;

  agregarTrazo: (trazo: Trazo) => void;
  eliminarTrazo: (id: string) => void;
  limpiarTrazos: () => void;
  actualizarNotas: (texto: string) => void;

  // Anexo A — FA1 objetos
  agregarObjeto: (tipo: TipoObjeto, x: number, y: number, color: ColorObjeto) => void;
  agregarObjetosMultiples: (tipo: TipoObjeto, puntos: PuntoNormalizado[], color: ColorObjeto) => void;
  moverObjeto: (id: string, x: number, y: number) => void;
  rotarObjeto: (id: string, rotacion: number) => void;
  duplicarObjeto: (id: string) => void;
  duplicarObjetoEnPosicion: (id: string, x: number, y: number) => void;
  eliminarObjeto: (id: string) => void;
  limpiarObjetos: () => void;

  // Anexo A — FA2 balón
  agregarBalon: () => void;
  moverBalon: (id: string, x: number, y: number) => void;
  anclarBalon: (id: string, jugadorId: string) => void;
  liberarBalon: (id: string) => void;
  devolverBalonCentro: (id: string) => void;
  eliminarBalon: (id: string) => void;

  // Anexo A — FA3 cuadrícula
  actualizarCuadricula: (cambios: Partial<CuadriculaCampo>) => void;
  pintarCelda: (columna: number, fila: number) => void;

  // Anexo A — FA4 rival
  activarRival: (formacionId: string) => void;
  desactivarRival: () => void;
  actualizarRival: (cambios: Partial<Omit<EquipoRival, 'jugadores'>>) => void;
  seleccionarFormacionRival: (formacionId: string) => void;
  acomodarEnMiMitad: () => void;
  extenderPorTodoElCampo: () => void;
  asignarJugadorRivalAZona: (zonaId: string, x: number, y: number, posicion: Posicion, dorsal: number, apellido?: string) => void;
  moverJugadorRival: (id: string, x: number, y: number) => void;
  /** Cambia el dorsal y el apellido de un rival ya colocado (F5.2); apellido vacío lo quita. */
  actualizarJugadorRival: (id: string, dorsal: number, apellido: string) => void;
  eliminarJugadorRival: (id: string) => void;
  agregarMarcaje: (jugadorPropioId: string, jugadorRivalId: string) => void;
  eliminarMarcaje: (id: string) => void;

  // Anexo A — FA5 identidad de cancha
  actualizarCancha: (cambios: Partial<IdentidadCancha>) => void;

  // Jugadas animadas (secuencia de frames)
  /** Jugada nueva desde la pizarra («Jugada N»), si no hay otra abierta. */
  iniciarSecuencia: () => void;
  /** F5.4b: jugada nueva desde la pizarra; si había otra abierta, la cierra antes, guardándola en su sitio. */
  nuevaJugada: () => void;
  /** Borra la jugada abierta o, si no hay, la primera cerrada; si estaba abierta, el campo vuelve a la pizarra. */
  descartarSecuencia: () => void;
  /** Guarda la jugada abierta y vuelve a la pizarra (F5.4a). */
  cerrarJugada: () => void;
  /** Abre una jugada de la lista (por defecto la primera), en la fase en que se dejó; si había otra abierta, la cierra antes. */
  abrirJugada: (id?: string) => void;
  /** F5.4b: lo que ocuparía ahora la alineación en el servidor, en bytes (tope: 1 MB; ver utils/pesoAlineacion). */
  pesoAlineacion: () => number;
  /** F5.4b: nombre, descripción, copia y borrado de cualquier jugada, abierta o cerrada. */
  renombrarJugada: (id: string, nombre: string) => void;
  describirJugada: (id: string, descripcion: string) => void;
  duplicarJugada: (id: string) => void;
  /**
   * F5.4c: copia una jugada del repertorio del club como una jugada más, con los
   * jugadores de esta alineación (cada ficha, a quien hace su puesto) y la abre.
   */
  usarJugadaDelRepertorio: (jugada: JugadaRepertorio, repertorio: Repertorio) => void;
  borrarJugada: (id: string) => void;
  agregarFrame: () => void;
  /** Cierra un frame con lo que hay en pantalla sin tocar el activo (modo grabación). */
  grabarFrame: () => void;
  duplicarFrame: (indice: number) => void;
  /** Duración de la transición que arranca en ese frame. */
  setDuracionFrame: (indice: number, duracionMs: number) => void;
  setEasingSecuencia: (easing: TipoEasing) => void;
  /** Cambia una fase de sitio dentro de la jugada. */
  moverFrame: (desde: number, hasta: number) => void;
  renombrarSecuencia: (nombre: string) => void;
  agregarFrameAlFinal: () => void;
  /** Añade un nodo a la ruta de un elemento en ese frame, creándola si no existía. */
  agregarNodoTrayectoria: (
    indiceFrame: number,
    tipo: TipoDestinoRuta,
    id: string,
    punto: PuntoNormalizado,
    indiceInsercion?: number,
  ) => void;
  moverNodoTrayectoria: (indiceFrame: number, trayectoriaId: string, nodoId: string, x: number, y: number) => void;
  eliminarNodoTrayectoria: (indiceFrame: number, trayectoriaId: string, nodoId: string) => void;
  eliminarTrayectoria: (indiceFrame: number, trayectoriaId: string) => void;
  setInterpolacionTrayectoria: (indiceFrame: number, trayectoriaId: string, tipo: TipoInterpolacionRuta) => void;
  /** Duración propia de una ruta; `undefined` la devuelve a la de la fase. */
  setDuracionTrayectoria: (indiceFrame: number, trayectoriaId: string, duracionMs: number | undefined) => void;
  setOrientacionTrayectoria: (indiceFrame: number, trayectoriaId: string, modo: ModoOrientacion) => void;
  /** Enciende o apaga una de las tres cosas visibles de una ruta. */
  alternarVisibilidadTrayectoria: (
    indiceFrame: number,
    trayectoriaId: string,
    que: 'ruta' | 'nodos' | 'estela',
  ) => void;
  eliminarFrame: (indice: number) => void;
  irAFrame: (indice: number) => void;
  renombrarFrame: (indice: number, nombre: string) => void;

  deshacer: () => void;
  rehacer: () => void;
  puedeDeshacer: () => boolean;
  puedeRehacer: () => boolean;
  irAPasado: (indice: number) => void;
  irAFuturo: (indice: number) => void;
}

let temporizadorAutoguardado: ReturnType<typeof setTimeout> | null = null;
/**
 * Revisión local de la alineación abierta cuando se abrió o se guardó por última
 * vez. Se guarda "desde ella": si la copia local cambió por debajo (bajó una
 * versión del servidor u otra ventana guardó), lo de aquí pasa a copia (S1.7).
 */
let revisionAbierta = 0;
/** Hay cambios en la pizarra que todavía no empezaron a guardarse. */
let sinGuardar = false;
/**
 * La jugada se abrió solo para mirar y lo guardado todavía la tiene cerrada.
 * Cerrarla entonces no guarda nada; si entretanto se guardó (porque se editó),
 * cerrarla sí, para que lo guardado no se quede con la jugada abierta.
 */
let aperturaSinGuardar = false;
/** Los guardados van de uno en uno: cada uno parte de la revisión que dejó el anterior. */
let colaDeGuardado: Promise<void> = Promise.resolve();
/** Cuándo se avisó por última vez de que la abierta es de solo lectura, para no repetir el aviso en cada toque. */
let ultimoAvisoSoloLectura = 0;
let ultimoAvisoPeso = 0;

export const useAlineacionStore = create<AlineacionState>((set, get) => {
  function marcarPendiente(): void {
    // De solo lectura: nada que guardar, nunca (se perdería lo que esta versión no conoce).
    if (get().alineacionSoloLectura) return;
    sinGuardar = true;
    set({ estadoGuardado: 'pendiente' });
    if (temporizadorAutoguardado) clearTimeout(temporizadorAutoguardado);
    temporizadorAutoguardado = setTimeout(() => {
      void get().guardarAhora();
    }, DEBOUNCE_AUTOGUARDADO_MS);
  }

  /**
   * Copia a las fichas los datos vivos de los jugadores de la plantilla que usa
   * la alineación. Se hace al cambiar el documento, no solo al guardar: si el
   * entrenador cambia de categoría antes del autoguardado, el jugador que acaba
   * de poner ya tiene su ficha y no desaparece del campo.
   */
  function capturarFichas(): void {
    const { historial, fichas } = get();
    const nuevas = fichasActualizadas(historial.presente, fichas, usePlantillaStore.getState().jugadores);
    if (nuevas !== fichas) set({ fichas: nuevas });
  }

  function avisarSoloLectura(): void {
    const ahora = Date.now();
    if (ahora - ultimoAvisoSoloLectura < 4000) return;
    ultimoAvisoSoloLectura = ahora;
    useUiStore.getState().mostrarToast({ tipo: 'info', mensaje: AVISO_ACTUALIZAR_APP });
  }

  /** Lo que ocuparía ahora la alineación en el servidor (ver utils/pesoAlineacion). */
  function pesoActual(): number {
    const estado = get();
    return pesoEnServidor(alineacionDesdeDocumento(estado, estado.historial.presente, estado.modificadaEn));
  }

  /**
   * F5.4b: lo que hace crecer la alineación (una fase o una jugada más) solo se
   * hace si no ha llegado al tope de 900 KB; al pasar de 700 KB se avisa una vez.
   * Editar, mover y borrar nunca se bloquean. Si una sola acción la llevara por
   * encima de 1 MB (el servidor ya no la aceptaría), se deshace.
   */
  function crecer(accion: () => void, que: 'fases' | 'jugadas'): void {
    const antes = pesoActual();
    if (antes >= PESO_TOPE) {
      const ahora = Date.now();
      // Grabando, cada movimiento intenta añadir una fase: un aviso cada 4 s basta.
      if (ahora - ultimoAvisoPeso >= 4000) {
        ultimoAvisoPeso = ahora;
        useUiStore.getState().mostrarToast({
          tipo: 'error',
          mensaje: `La alineación está llena (${porcentajeOcupado(antes)} %): no caben más ${que}. Borra fases o jugadas que no uses, o sigue en una alineación nueva.`,
        });
      }
      return;
    }
    const historialAntes = get().historial;
    accion();
    const despues = pesoActual();
    if (despues > TOPE_SERVIDOR) {
      set({ historial: historialAntes });
      useUiStore.getState().mostrarToast({
        tipo: 'error',
        mensaje: 'No cabe: con esto la alineación se pasaría de su espacio. Borra fases o jugadas que no uses.',
      });
      return;
    }
    if (antes < PESO_AVISO && despues >= PESO_AVISO) {
      useUiStore.getState().mostrarToast({
        tipo: 'info',
        mensaje: `La alineación ya está al ${porcentajeOcupado(despues)} % de su espacio. Al llegar al 100 % no se podrán añadir más fases ni jugadas.`,
      });
    }
  }

  /**
   * Aplica un cambio al documento y lo deja por guardar. Devuelve `false` si no
   * se aplicó porque la abierta es de solo lectura (formato más nuevo): quien
   * avisa de lo hecho no debe avisar entonces. `soloVer` es para lo que solo
   * cambia lo que se mira (ir a otra fase de la jugada): se permite, pero
   * tampoco se guarda. `guardar: false` aplica el cambio sin dejarlo por guardar:
   * mirar una jugada no es editarla, y guardarla haría una versión nueva en cada
   * vista (en producción, una subida a Supabase y posibles copias por conflicto).
   * Quien la usa decide después si hubo algo que guardar.
   */
  function mutar(receta: (doc: DocumentoTactico) => void, etiqueta: string, { soloVer = false, guardar = true } = {}): boolean {
    const soloLectura = get().alineacionSoloLectura !== null;
    if (soloLectura && !soloVer) {
      avisarSoloLectura();
      return false;
    }
    set((estado) => ({ historial: actualizarHistorial(estado.historial, receta, etiqueta) }));
    if (soloLectura) return true;
    capturarFichas();
    if (guardar) marcarPendiente();
    return true;
  }

  // Cuando no se mueve a nadie solo (jugada abierta, o un equipo que la app no
  // acomodó), se OFRECE recolocarlos con un toque, como en el paso 7b.
  function ofrecerRecolocar(antes: DocumentoTactico): void {
    const ahora = get().historial.presente;
    const { mostrarToast } = useUiStore.getState();
    if (!seVenAmbosEquipos(antes.rival) && seVenAmbosEquipos(ahora.rival) && hayJugadoresEnCampoRival(ahora.titulares)) {
      mostrarToast({
        tipo: 'info',
        mensaje: 'Hay jugadores tuyos en campo rival.',
        accion: { etiqueta: 'Acomodar mi equipo en mi mitad', ejecutar: () => get().acomodarEnMiMitad() },
      });
    } else if (seVenAmbosEquipos(antes.rival) && seVeSoloNuestroEquipo(ahora.rival) && equipoEnSuMitad(ahora.titulares)) {
      mostrarToast({
        tipo: 'info',
        mensaje: 'Tu equipo está recogido en tu mitad.',
        accion: { etiqueta: 'Extender mi equipo por todo el campo', ejecutar: () => get().extenderPorTodoElCampo() },
      });
    }
  }

  // F5.3 (cambia el paso 7b): con los dos equipos a la vista, el nuestro se
  // acomoda solo en su mitad (y/2) si alguien estaba en campo rival; al dejar de
  // verse, se extiende (y×2) solo si fue la app quien lo acomodó, para no estirar
  // un bloque que el entrenador colocó a propósito en su campo. Va en un paso
  // aparte del cambio del rival, con aviso y Deshacer: deshacer devuelve a los
  // nuestros y el rival sigue como quedó. Con una jugada abierta no se mueve a
  // nadie solo (sus fases recorren todo el campo): se ofrece, como antes. Solo lo
  // llaman las acciones del rival, así que deshacer o cargar otra alineación no
  // lo dispara.
  function recolocarNuestroEquipo(antes: DocumentoTactico): void {
    const ahora = get().historial.presente;
    const acomodadoAntes = Boolean(antes.rival?.nuestroEquipoAcomodado);
    if (ahora.secuencia) {
      ofrecerRecolocar(antes);
    } else if (acomodadoAntes && seVeSoloNuestroEquipo(ahora.rival) && equipoEnSuMitad(ahora.titulares)) {
      get().extenderPorTodoElCampo();
    } else if (
      !seVenAmbosEquipos(antes.rival) &&
      seVenAmbosEquipos(ahora.rival) &&
      !ahora.rival?.nuestroEquipoAcomodado &&
      hayJugadoresEnCampoRival(ahora.titulares)
    ) {
      get().acomodarEnMiMitad();
    } else if (!acomodadoAntes) {
      ofrecerRecolocar(antes);
    }
  }

  function avisarConDeshacer(mensaje: string): void {
    useUiStore.getState().mostrarToast({ tipo: 'info', mensaje, accion: { etiqueta: 'Deshacer', ejecutar: () => get().deshacer() } });
  }

  /** Nada en la pizarra que no esté ya guardado en este dispositivo. */
  function estaGuardada(): boolean {
    return !sinGuardar && get().estadoGuardado === 'guardado';
  }

  /** Pone en la pizarra una alineación leída de este dispositivo, con el deshacer desde cero. */
  function mostrarAlineacion({ alineacion, revision }: { alineacion: Alineacion; revision: number }, etiqueta: string): void {
    if (temporizadorAutoguardado) clearTimeout(temporizadorAutoguardado);
    revisionAbierta = revision;
    sinGuardar = false;
    aperturaSinGuardar = false;
    const soloLectura = esDeUnaVersionMasNueva(alineacion);
    set({
      id: alineacion.id,
      nombre: alineacion.nombre,
      creadaEn: alineacion.creadaEn,
      modificadaEn: alineacion.modificadaEn,
      categoriaId: alineacion.categoriaId ?? null,
      fichas: alineacion.fichas ?? [],
      historial: reiniciarHistorial(documentoDesdeAlineacion(alineacion), etiqueta),
      estadoGuardado: 'guardado',
      alineacionSoloLectura: soloLectura ? alineacion : null,
    });
    if (soloLectura) {
      ultimoAvisoSoloLectura = Date.now();
      useUiStore.getState().mostrarToast({
        tipo: 'info',
        fijo: true,
        mensaje: `«${alineacion.nombre}» se guardó con una versión más nueva de la app y se muestra en solo lectura. Actualiza la app para editarla.`,
      });
    }
  }

  /**
   * Una alineación vacía que no se guarda hasta el primer cambio (S1.3): si se
   * guardara, cada dispositivo subiría la suya a la lista compartida.
   */
  function abrirVaciaSinGuardar(): void {
    get().nuevaAlineacion('Alineación inicial');
    if (temporizadorAutoguardado) clearTimeout(temporizadorAutoguardado);
    sinGuardar = false;
    set({ estadoGuardado: 'guardado' });
  }

  /** La copia local cambió por debajo mientras se editaba: lo de la pizarra se guarda como copia y se sigue ahí. */
  async function guardarComoCopia(alineacion: Alineacion): Promise<void> {
    const copia = copiaPorConflicto(alineacion);
    const resultado = await alineacionRepository.guardar(copia, 0);
    if (get().id === alineacion.id) {
      revisionAbierta = resultado.guardada ? resultado.revision : 0;
      set({ id: copia.id, nombre: copia.nombre, creadaEn: copia.creadaEn });
    }
    useUiStore.getState().mostrarToast({
      tipo: 'info',
      fijo: true,
      mensaje: `«${alineacion.nombre}» cambió en otra ventana o dispositivo mientras la editabas. Lo tuyo quedó en «${copia.nombre}».`,
    });
  }

  async function guardarUnaVez(): Promise<void> {
    if (get().alineacionSoloLectura) return;
    capturarFichas();
    const estado = get();
    sinGuardar = false;
    set({ estadoGuardado: 'guardando' });
    const alineacion = alineacionDesdeDocumento(estado, estado.historial.presente, new Date().toISOString());
    try {
      const resultado = await alineacionRepository.guardar(alineacion, revisionAbierta);
      if (!resultado.guardada) await guardarComoCopia(alineacion);
      else if (get().id === alineacion.id) revisionAbierta = resultado.revision;
      // Lo guardado ya es lo que se ve, con la jugada abierta si lo estaba.
      if (get().id === alineacion.id) aperturaSinGuardar = false;
      // Si se editó mientras se guardaba, sigue pendiente: lo guarda el autoguardado que ya está programado.
      if (!sinGuardar) set({ estadoGuardado: 'guardado', modificadaEn: alineacion.modificadaEn });
      programarSincronizacion();
      await get().refrescarListado();
    } catch {
      set({ estadoGuardado: 'error' });
      useUiStore.getState().mostrarToast({
        tipo: 'error',
        mensaje: 'No se pudo guardar la alineación. Revisa el espacio de almacenamiento.',
        accion: { etiqueta: 'Reintentar', ejecutar: () => void get().guardarAhora() },
      });
    }
  }

  const ahoraInicial = new Date().toISOString();

  return {
    id: generarId(),
    nombre: 'Nueva alineación',
    creadaEn: ahoraInicial,
    modificadaEn: ahoraInicial,
    categoriaId: null,
    fichas: [],
    historial: crearHistorial(documentoVacio(FORMACIONES[0]!.id), 'Alineación inicial'),
    listado: [],
    estadoGuardado: 'guardado',
    cargando: true,
    alineacionSoloLectura: null,

    inicializar: async () => {
      set({ cargando: true });
      const listado = await alineacionRepository.listar();
      if (listado.length === 0) abrirVaciaSinGuardar();
      else await get().cargarAlineacion(listado[0]!.id);
      set({ cargando: false });
    },

    refrescarListado: async () => {
      const listado = await alineacionRepository.listar();
      set({ listado });
    },

    nuevaAlineacion: (nombre) => {
      if (temporizadorAutoguardado) clearTimeout(temporizadorAutoguardado);
      const ahora = new Date().toISOString();
      revisionAbierta = 0;
      aperturaSinGuardar = false;
      set({
        id: generarId(),
        nombre: nombre ?? `Alineación ${new Date().toLocaleDateString('es-CO')}`,
        creadaEn: ahora,
        modificadaEn: ahora,
        categoriaId: usePlantillaStore.getState().categoriaActiva,
        fichas: [],
        historial: crearHistorial(documentoVacio(FORMACIONES[0]!.id), 'Alineación inicial'),
        estadoGuardado: 'pendiente',
        alineacionSoloLectura: null,
      });
      marcarPendiente();
    },

    cargarAlineacion: async (id) => {
      const abierta = await alineacionRepository.abrir(id);
      if (abierta) mostrarAlineacion(abierta, 'Alineación cargada');
    },

    guardarAhora: () => {
      const turno = colaDeGuardado.then(guardarUnaVez);
      colaDeGuardado = turno.catch(() => undefined);
      return turno;
    },

    renombrar: (nombre) => {
      if (get().alineacionSoloLectura) {
        avisarSoloLectura();
        return;
      }
      set({ nombre });
      marcarPendiente();
    },

    duplicarActual: async () => {
      // Duplicarla aquí la copiaría sin lo que esta versión no conoce.
      if (get().alineacionSoloLectura) {
        avisarSoloLectura();
        return;
      }
      const estado = get();
      const ahora = new Date().toISOString();
      const copia = alineacionDesdeDocumento(
        { id: generarId(), nombre: `${estado.nombre} (copia)`, creadaEn: ahora, categoriaId: estado.categoriaId, fichas: estado.fichas },
        estado.historial.presente,
        ahora,
      );
      await alineacionRepository.guardar(copia);
      programarSincronizacion();
      await get().cargarAlineacion(copia.id);
      await get().refrescarListado();
    },

    eliminarAlineacion: async (id) => {
      await alineacionRepository.eliminar(id);
      programarSincronizacion();
      await get().refrescarListado();
      if (get().id === id) {
        const listado = get().listado;
        // Si era la última, la vacía no se guarda hasta el primer cambio, igual que al arrancar (S1.3).
        if (listado.length > 0) await get().cargarAlineacion(listado[0]!.id);
        else abrirVaciaSinGuardar();
      }
    },

    reemplazarDocumentoCompleto: (alineacion) => {
      if (temporizadorAutoguardado) clearTimeout(temporizadorAutoguardado);
      revisionAbierta = 0;
      aperturaSinGuardar = false;
      set({
        id: alineacion.id,
        nombre: alineacion.nombre,
        creadaEn: alineacion.creadaEn,
        modificadaEn: alineacion.modificadaEn,
        categoriaId: alineacion.categoriaId ?? null,
        fichas: alineacion.fichas ?? [],
        historial: reiniciarHistorial(documentoDesdeAlineacion(alineacion), 'Alineación importada'),
        // Un JSON de formato más nuevo no llega aquí: la importación lo rechaza antes.
        alineacionSoloLectura: null,
      });
      marcarPendiente();
    },

    aplicarCambiosDelServidor: async (cambios) => {
      const { mostrarToast } = useUiStore.getState();
      for (const cambio of cambios) {
        if (cambio.tipo !== 'copia') continue;
        const motivo = cambio.borradaEnServidor
          ? `«${cambio.nombre}» se borró en otro dispositivo`
          : `Otro dispositivo cambió «${cambio.nombre}» antes`;
        mostrarToast({ tipo: 'info', fijo: true, mensaje: `${motivo}. Tus cambios quedaron en «${cambio.copia.nombre}».` });
        // Se sigue trabajando en lo propio, que ahora es la copia: con su deshacer y lo que faltara por guardar.
        if (get().id === cambio.id) {
          revisionAbierta = cambio.copia.revision;
          set({ id: cambio.copia.id, nombre: cambio.copia.nombre, creadaEn: cambio.copia.creadaEn });
        }
      }

      // Si la abierta tiene algo sin guardar, no se toca: al guardarse, la guarda de revisión lo pasa a copia.
      const abierta = cambios.find((c) => c.id === get().id && (c.tipo === 'actualizada' || c.tipo === 'borrada'));
      if (abierta?.tipo === 'actualizada' && estaGuardada()) {
        const leida = await alineacionRepository.abrir(abierta.id);
        if (leida && get().id === abierta.id && estaGuardada()) {
          mostrarAlineacion(leida, 'Cambios de otro dispositivo');
          mostrarToast({ tipo: 'info', mensaje: `«${leida.alineacion.nombre}» se actualizó con cambios de otro dispositivo.` });
        }
      }
      if (abierta?.tipo === 'borrada' && estaGuardada()) {
        const listado = await alineacionRepository.listar();
        if (get().id === abierta.id && estaGuardada()) {
          if (listado.length > 0) await get().cargarAlineacion(listado[0]!.id);
          else abrirVaciaSinGuardar();
          mostrarToast({ tipo: 'info', mensaje: `«${abierta.nombre}» se borró en otro dispositivo.` });
        }
      }
      await get().refrescarListado();
    },

    // Copias con id nuevo, como "Importar JSON": restaurar nunca pisa una que ya exista.
    importarRespaldo: async (alineaciones) => {
      const ahora = new Date().toISOString();
      for (const alineacion of alineaciones) {
        await alineacionRepository.guardar({ ...alineacion, id: generarId(), creadaEn: ahora });
      }
      programarSincronizacion();
      await get().refrescarListado();
      return alineaciones.length;
    },

    // Cambiar de formación no mueve a nadie (CLAUDE.md): solo cambian las zonas
    // fantasma. Cada titular se une, sin moverse, a la zona libre de su misma
    // posición más cercana a la que tenía; quien no encuentra ninguna queda
    // "fuera del esquema", recordando la zona que perdió, y su hueco se ve como
    // zona fantasma. En un cambio posterior vuelve si hay sitio de su posición.
    seleccionarFormacion: (formacionId) => {
      const formacion = obtenerFormacion(formacionId);
      if (!formacion) return;
      mutar((doc) => {
        const formacionAnterior = obtenerFormacion(doc.formacionId);
        const zonasLibres = [...formacion.zonas];
        const tomarZona = (referencia: { posicion: Posicion; x: number; y: number }) => {
          const distancia = (z: { x: number; y: number }) => Math.hypot(z.x - referencia.x, z.y - referencia.y);
          const destino = zonasLibres
            .filter((z) => z.posicion === referencia.posicion)
            .sort((a, b) => distancia(a) - distancia(b))[0];
          if (destino) zonasLibres.splice(zonasLibres.indexOf(destino), 1);
          return destino;
        };
        const dentro = doc.titulares.filter((t) => formacionAnterior?.zonas.some((z) => z.id === t.zonaOrigenId));
        const fuera = doc.titulares.filter((t) => !dentro.includes(t));

        // Primero los que siguen en el esquema, para que conserven su sitio.
        for (const titular of dentro) {
          const zonaAnterior = formacionAnterior!.zonas.find((z) => z.id === titular.zonaOrigenId)!;
          const destino = tomarZona(zonaAnterior);
          if (destino) {
            titular.zonaOrigenId = destino.id;
          } else {
            delete titular.zonaOrigenId;
            titular.fueraDeEsquema = true;
            titular.zonaPerdida = { posicion: zonaAnterior.posicion, x: zonaAnterior.x, y: zonaAnterior.y };
          }
        }
        // Después, quienes quedaron fuera en un cambio anterior. Quien entró
        // desde el panel nunca tuvo zona y sigue igual.
        for (const titular of fuera) {
          delete titular.zonaOrigenId;
          const destino = titular.zonaPerdida ? tomarZona(titular.zonaPerdida) : undefined;
          if (destino) {
            titular.zonaOrigenId = destino.id;
            delete titular.fueraDeEsquema;
            delete titular.zonaPerdida;
          }
        }
        doc.formacionId = formacionId;
      }, `Formación cambiada a ${formacion.nombre}`);
    },

    vaciarCampo: () => {
      mutar((doc) => {
        if (doc.titulares.length > 0) doc.titulares = [];
      }, 'Campo vaciado');
    },

    // Se registra en el documento antes de asignarlo a una zona o al banquillo, para
    // que se guarde y se exporte con la alineación. La plantilla en memoria se
    // sincroniza aparte (ver `sincronizarPersonalizados`), así ninguna vista tiene
    // que cambiar cómo busca un jugador por id.
    agregarJugadorPersonalizado: (jugador) => {
      mutar((doc) => {
        doc.jugadoresPersonalizados.push(jugador);
      }, `${jugador.apellido.toUpperCase() || `#${jugador.dorsal}`} creado`);
    },

    // Los personalizados viven en el documento, así que editarlos es un paso del
    // historial y viaja con la alineación; los de plantilla se editan aparte,
    // en `plantillaStore`, porque deben quedar cambiados en todos los tableros.
    actualizarJugadorPersonalizado: (jugadorId, datos) => {
      mutar((doc) => {
        const jugador = doc.jugadoresPersonalizados.find((j) => j.id === jugadorId);
        if (jugador) Object.assign(jugador, datos);
      }, `${(datos.apellido ?? '').toUpperCase() || 'Jugador'} actualizado`);
    },

    // Nota: la zona conceptual queda "consumida" en zonaOrigenId aunque el jugador
    // se arrastre libremente después; así se evita reabrir el hueco y superar 11 titulares.
    asignarJugador: (zonaId, x, y, jugadorId) => {
      const zona = obtenerFormacion(get().historial.presente.formacionId)?.zonas.find((z) => z.id === zonaId);
      mutar((doc) => {
        doc.banquillo = doc.banquillo.filter((id) => id !== jugadorId);
        doc.titulares = doc.titulares.filter((t) => t.jugadorId !== jugadorId);
        doc.titulares.push({ jugadorId, x, y, zonaOrigenId: zonaId, esCapitan: false });
      }, `${etiquetaJugador(jugadorId)} asignado${zona ? ` (${zona.posicion})` : ''}`);
    },

    // Soltar sobre una zona fantasma libre de su posición la ocupa sin mover al
    // jugador del punto donde se soltó (no hay imantación). Si ya tenía zona,
    // se cambia a esta y la suya vuelve a verse como fantasma. Sobre una zona
    // de otra posición nadie cambia de zona. Todo en un solo paso del historial.
    moverJugador: (jugadorId, x, y, zonaId) => {
      const presente = get().historial.presente;
      const zona = zonaQueOcupa(presente, jugadorId, zonaId);
      const teniaZona = Boolean(presente.titulares.find((t) => t.jugadorId === jugadorId)?.zonaOrigenId);
      mutar(
        (doc) => {
          const titular = doc.titulares.find((t) => t.jugadorId === jugadorId);
          if (titular) {
            titular.x = x;
            titular.y = y;
            if (zona) {
              titular.zonaOrigenId = zona.id;
              delete titular.fueraDeEsquema;
              delete titular.zonaPerdida;
            }
          }
        },
        !zona
          ? `${etiquetaJugador(jugadorId)} movido`
          : `${etiquetaJugador(jugadorId)} ${teniaZona ? 'cambia a' : 'asignado a'} ${zona.posicion}`,
      );
    },

    intercambiarPosiciones: (idA, idB) => {
      mutar((doc) => {
        const a = doc.titulares.find((t) => t.jugadorId === idA);
        const b = doc.titulares.find((t) => t.jugadorId === idB);
        if (!a || !b) return;
        const xA = a.x;
        const yA = a.y;
        a.x = b.x;
        a.y = b.y;
        b.x = xA;
        b.y = yA;
      }, `Posiciones intercambiadas: ${etiquetaJugador(idA)} ↔ ${etiquetaJugador(idB)}`);
    },

    quitarDelCampo: (jugadorId) => {
      mutar((doc) => {
        doc.titulares = doc.titulares.filter((t) => t.jugadorId !== jugadorId);
      }, `${etiquetaJugador(jugadorId)} quitado del campo`);
    },

    enviarABanquillo: (jugadorId) => {
      mutar((doc) => {
        doc.titulares = doc.titulares.filter((t) => t.jugadorId !== jugadorId);
        if (!doc.banquillo.includes(jugadorId) && doc.banquillo.length < CAPACIDAD_BANQUILLO) {
          doc.banquillo.push(jugadorId);
        }
      }, `${etiquetaJugador(jugadorId)} enviado al banquillo`);
    },

    quitarDeBanquillo: (jugadorId) => {
      mutar((doc) => {
        doc.banquillo = doc.banquillo.filter((id) => id !== jugadorId);
      }, `${etiquetaJugador(jugadorId)} quitado del banquillo`);
    },

    moverDesdeBanquilloACampo: (jugadorId, x, y, zonaId) => {
      const zona = zonaQueOcupa(get().historial.presente, jugadorId, zonaId);
      mutar((doc) => {
        doc.banquillo = doc.banquillo.filter((id) => id !== jugadorId);
        doc.titulares = doc.titulares.filter((t) => t.jugadorId !== jugadorId);
        doc.titulares.push({ jugadorId, x, y, ...(zona ? { zonaOrigenId: zona.id } : {}), esCapitan: false });
      }, `${etiquetaJugador(jugadorId)} entra desde el banquillo${zona ? ` (${zona.posicion})` : ''}`);
    },

    // F5.4b: el once es uno solo. El cambio se aplica en el tablero que se ve, en la pizarra y en
    // todas las fases de todas las jugadas, abiertas o cerradas, en un solo paso de Deshacer. Antes
    // solo cambiaba el tablero en pantalla y las jugadas seguían con el que había salido.
    sustituirEnCampo: (jugadorEnCampoId, jugadorDesdeBanquilloId) => {
      if (!get().historial.presente.titulares.some((t) => t.jugadorId === jugadorEnCampoId)) return;
      const entra = etiquetaJugador(jugadorDesdeBanquilloId);
      const etiqueta = `Cambio: entra ${entra} por ${etiquetaJugador(jugadorEnCampoId)}`;
      let sinCambiar = 0;
      mutar((doc) => {
        const titular = doc.titulares.find((t) => t.jugadorId === jugadorEnCampoId);
        if (!titular) return;
        const { x, y, zonaOrigenId, fueraDeEsquema, zonaPerdida } = titular;
        doc.titulares = doc.titulares.filter((t) => t.jugadorId !== jugadorEnCampoId);
        doc.banquillo = doc.banquillo.filter((id) => id !== jugadorDesdeBanquilloId);
        if (doc.banquillo.length < CAPACIDAD_BANQUILLO) doc.banquillo.push(jugadorEnCampoId);
        doc.titulares.push({ jugadorId: jugadorDesdeBanquilloId, x, y, zonaOrigenId, fueraDeEsquema, zonaPerdida, esCapitan: false });
        for (const balon of doc.balones) if (balon.jugadorPoseedorId === jugadorEnCampoId) balon.jugadorPoseedorId = jugadorDesdeBanquilloId;
        for (const marcaje of doc.marcajes) if (marcaje.jugadorPropioId === jugadorEnCampoId) marcaje.jugadorPropioId = jugadorDesdeBanquilloId;

        const tableros = [
          ...(doc.secuencia?.pizarra ? [doc.secuencia.pizarra] : []),
          ...(doc.secuencia?.frames ?? []),
          ...doc.jugadas.flatMap((j) => j.frames),
        ];
        for (const tablero of tableros) {
          if (cambiarJugadorEnTablero(tablero, jugadorEnCampoId, jugadorDesdeBanquilloId) === 'ya-estaba') sinCambiar += 1;
        }
      }, etiqueta);
      if (sinCambiar > 0) {
        useUiStore.getState().mostrarToast({
          tipo: 'info',
          mensaje: `${entra} ya estaba en el campo en ${sinCambiar === 1 ? '1 fase' : `${sinCambiar} fases`} de las jugadas: ahí no se cambió.`,
        });
      }
    },

    toggleCapitan: (jugadorId) => {
      const yaEsCapitan = get().historial.presente.titulares.find((t) => t.jugadorId === jugadorId)?.esCapitan ?? false;
      mutar((doc) => {
        for (const t of doc.titulares) t.esCapitan = t.jugadorId === jugadorId ? !t.esCapitan : false;
      }, yaEsCapitan ? `Brazalete retirado a ${etiquetaJugador(jugadorId)}` : `${etiquetaJugador(jugadorId)} nombrado capitán`);
    },

    actualizarNotaJugador: (jugadorId, nota) => {
      mutar((doc) => {
        const titular = doc.titulares.find((t) => t.jugadorId === jugadorId);
        if (titular) titular.nota = nota.trim() ? nota : undefined;
      }, `Nota de ${etiquetaJugador(jugadorId)} actualizada`);
    },

    agregarTrazo: (trazo) => mutar((doc) => void doc.trazos.push(trazo), ETIQUETAS_TRAZO[trazo.tipo]),
    eliminarTrazo: (id) =>
      mutar((doc) => {
        doc.trazos = doc.trazos.filter((t) => t.id !== id);
      }, 'Trazo borrado'),
    limpiarTrazos: () =>
      mutar((doc) => {
        doc.trazos = [];
      }, 'Pizarra limpiada'),
    actualizarNotas: (texto) =>
      mutar((doc) => {
        doc.notas = texto;
      }, 'Notas editadas'),

    // --- Anexo A — FA1 objetos ---
    agregarObjeto: (tipo, x, y, color) => {
      if (get().historial.presente.objetos.length >= LIMITE_OBJETOS) {
        useUiStore.getState().mostrarToast({ tipo: 'error', mensaje: `Máximo ${LIMITE_OBJETOS} objetos por tablero.` });
        return;
      }
      mutar((doc) => {
        doc.objetos.push({ id: generarId(), tipo, x, y, color, rotacion: 0 });
      }, `${ETIQUETAS_OBJETO[tipo]} colocado`);
    },

    agregarObjetosMultiples: (tipo, puntos, color) => {
      const actuales = get().historial.presente.objetos.length;
      const disponibles = Math.max(0, LIMITE_OBJETOS - actuales);
      const aColocar = puntos.slice(0, disponibles);
      if (aColocar.length === 0) {
        useUiStore.getState().mostrarToast({ tipo: 'error', mensaje: `Máximo ${LIMITE_OBJETOS} objetos por tablero.` });
        return;
      }
      mutar((doc) => {
        for (const punto of aColocar) {
          doc.objetos.push({ id: generarId(), tipo, x: punto.x, y: punto.y, color, rotacion: 0 });
        }
      }, `${aColocar.length} × ${ETIQUETAS_OBJETO[tipo]} distribuidos`);
    },

    moverObjeto: (id, x, y) => {
      mutar((doc) => {
        const objeto = doc.objetos.find((o) => o.id === id);
        if (objeto) {
          objeto.x = x;
          objeto.y = y;
        }
      }, 'Objeto movido');
    },

    rotarObjeto: (id, rotacion) => {
      mutar((doc) => {
        const objeto = doc.objetos.find((o) => o.id === id);
        if (objeto) objeto.rotacion = rotacion;
      }, 'Objeto rotado');
    },

    duplicarObjeto: (id) => {
      if (get().historial.presente.objetos.length >= LIMITE_OBJETOS) {
        useUiStore.getState().mostrarToast({ tipo: 'error', mensaje: `Máximo ${LIMITE_OBJETOS} objetos por tablero.` });
        return;
      }
      mutar((doc) => {
        const objeto = doc.objetos.find((o) => o.id === id);
        if (!objeto) return;
        doc.objetos.push({ ...objeto, id: generarId(), x: Math.min(98, objeto.x + 3), y: Math.min(98, objeto.y + 3) });
      }, 'Objeto duplicado');
    },

    // Alt+arrastre (escritorio, Anexo A §A.1 FA1): la copia queda donde se soltó
    // el puntero y el original no se mueve, a diferencia de duplicarObjeto().
    duplicarObjetoEnPosicion: (id, x, y) => {
      if (get().historial.presente.objetos.length >= LIMITE_OBJETOS) {
        useUiStore.getState().mostrarToast({ tipo: 'error', mensaje: `Máximo ${LIMITE_OBJETOS} objetos por tablero.` });
        return;
      }
      mutar((doc) => {
        const objeto = doc.objetos.find((o) => o.id === id);
        if (!objeto) return;
        doc.objetos.push({ ...objeto, id: generarId(), x, y });
      }, 'Objeto duplicado');
    },

    eliminarObjeto: (id) =>
      mutar((doc) => {
        doc.objetos = doc.objetos.filter((o) => o.id !== id);
      }, 'Objeto eliminado'),

    limpiarObjetos: () =>
      mutar((doc) => {
        doc.objetos = [];
      }, 'Objetos eliminados'),

    // --- Anexo A — FA2 balón ---
    agregarBalon: () => {
      if (get().historial.presente.balones.length >= LIMITE_BALONES) {
        useUiStore.getState().mostrarToast({ tipo: 'error', mensaje: `Máximo ${LIMITE_BALONES} balones por tablero.` });
        return;
      }
      mutar((doc) => {
        doc.balones.push(balonInicial());
      }, 'Balón añadido');
    },

    moverBalon: (id, x, y) => {
      mutar((doc) => {
        const balon = doc.balones.find((b) => b.id === id);
        if (balon) {
          balon.x = x;
          balon.y = y;
          balon.jugadorPoseedorId = null;
        }
      }, 'Balón movido');
    },

    anclarBalon: (id, jugadorId) => {
      mutar((doc) => {
        const balon = doc.balones.find((b) => b.id === id);
        if (balon) balon.jugadorPoseedorId = jugadorId;
      }, `Balón en posesión de ${etiquetaJugador(jugadorId)}`);
    },

    liberarBalon: (id) =>
      mutar((doc) => {
        const balon = doc.balones.find((b) => b.id === id);
        if (!balon) return;
        // Se fija primero dónde estaba a la vista: mientras estuvo anclado su
        // `x`/`y` no se actualizaron, así que soltarlo sin esto lo devolvía de
        // golpe a la última posición suelta (normalmente el centro del campo).
        const punto = posicionEfectivaBalon(balon, doc.titulares);
        balon.x = punto.x;
        balon.y = punto.y;
        balon.jugadorPoseedorId = null;
      }, 'Balón liberado'),

    devolverBalonCentro: (id) =>
      mutar((doc) => {
        const balon = doc.balones.find((b) => b.id === id);
        if (balon) {
          balon.x = 50;
          balon.y = 50;
          balon.jugadorPoseedorId = null;
        }
      }, 'Balón devuelto al centro'),

    eliminarBalon: (id) =>
      mutar((doc) => {
        doc.balones = doc.balones.filter((b) => b.id !== id);
      }, 'Balón eliminado'),

    // --- Anexo A — FA3 cuadrícula ---
    actualizarCuadricula: (cambios) =>
      mutar((doc) => {
        Object.assign(doc.cuadricula, cambios);
      }, 'Cuadrícula actualizada'),

    pintarCelda: (columna, fila) => {
      const clave = claveCelda(columna, fila);
      mutar((doc) => {
        const siguiente = siguienteColorCelda(doc.cuadricula.celdasPintadas[clave]);
        if (siguiente) doc.cuadricula.celdasPintadas[clave] = siguiente;
        else delete doc.cuadricula.celdasPintadas[clave];
      }, 'Zona pintada');
    },

    // --- Anexo A — FA4 rival ---
    activarRival: (formacionId) => {
      const antes = get().historial.presente;
      mutar((doc) => {
        // F5.2: el rival sale entero, colocado y numerado; nuestro equipo nunca se coloca solo.
        const jugadores = rivalesNumerados(formacionId);
        doc.rival = { nombre: 'Rival', formacionId, paleta: 'blanco', jugadores, visible: true, modoVista: 'ambos' };
        recolocarPorModo(doc);
      }, 'Equipo rival activado');
      recolocarNuestroEquipo(antes);
    },

    desactivarRival: () => {
      const antes = get().historial.presente;
      mutar((doc) => {
        doc.rival = null;
        doc.marcajes = [];
      }, 'Equipo rival desactivado');
      recolocarNuestroEquipo(antes);
    },

    actualizarRival: (cambios) => {
      const antes = get().historial.presente;
      mutar((doc) => {
        if (!doc.rival) return;
        const cambiaReparto = cambios.modoVista !== undefined || cambios.visible !== undefined;
        Object.assign(doc.rival, cambios);
        // Solo se reacomoda si cambió qué equipos se ven: renombrar o cambiar la
        // paleta no debe mover a nadie del campo.
        if (cambiaReparto) recolocarPorModo(doc);
      }, 'Rival actualizado');
      recolocarNuestroEquipo(antes);
    },

    // Misma regla que las zonas fantasma en "Ambos" (y/2, ancho intacto): quien
    // está sobre su zona cae justo en su zona fantasma comprimida, y se conserva
    // la forma que el entrenador ajustó a mano. Extender (y×2) la deshace exacta.
    acomodarEnMiMitad: () => {
      if (!hayJugadoresEnCampoRival(get().historial.presente.titulares)) return;
      const hecho = mutar((doc) => {
        for (const titular of doc.titulares) titular.y = titular.y / 2;
        // Se recuerda (F5.3) para extenderlo solo al dejar de ver al rival. Con una
        // jugada abierta solo se mueve su fase activa, así que no cuenta.
        if (doc.rival && !doc.secuencia) doc.rival.nuestroEquipoAcomodado = true;
      }, 'Equipo acomodado en su mitad');
      if (hecho) avisarConDeshacer('Equipo acomodado en tu mitad.');
    },

    extenderPorTodoElCampo: () => {
      if (!equipoEnSuMitad(get().historial.presente.titulares)) return;
      const hecho = mutar((doc) => {
        for (const titular of doc.titulares) titular.y = titular.y * 2;
        if (doc.rival) delete doc.rival.nuestroEquipoAcomodado;
      }, 'Equipo extendido por todo el campo');
      if (hecho) avisarConDeshacer('Equipo extendido por todo el campo.');
    },

    seleccionarFormacionRival: (formacionId) => {
      const formacion = obtenerFormacion(formacionId);
      if (!formacion) return;
      mutar((doc) => {
        if (!doc.rival) return;
        doc.rival.formacionId = formacionId;
        // Se vuelven a colocar y numerar según la nueva formación (F5.2). Los
        // marcajes apuntaban a los rivales de antes, así que se quitan.
        doc.rival.jugadores = rivalesNumerados(formacionId);
        doc.marcajes = [];
        recolocarPorModo(doc);
      }, `Formación rival cambiada a ${formacion.nombre}`);
    },

    actualizarJugadorRival: (id, dorsal, apellido) =>
      mutar((doc) => {
        // El dorsal y el apellido son del jugador, no de una fase: se cambian en
        // la pizarra y en todas las fases de todas las jugadas, abiertas o cerradas.
        const listas = [
          doc.rival?.jugadores,
          ...(doc.secuencia?.frames ?? []).map((f) => f.jugadoresRival),
          doc.secuencia?.pizarra?.jugadoresRival,
          ...doc.jugadas.flatMap((j) => j.frames.map((f) => f.jugadoresRival)),
        ];
        for (const lista of listas) {
          const jugador = lista?.find((j) => j.id === id);
          if (!jugador) continue;
          jugador.dorsal = dorsal;
          if (apellido) jugador.apellido = apellido;
          else delete jugador.apellido;
        }
      }, `Rival #${dorsal} cambiado`),

    asignarJugadorRivalAZona: (zonaId, x, y, posicion, dorsal, apellido) =>
      mutar((doc) => {
        if (!doc.rival) return;
        const jugador: JugadorRival = { id: generarId(), dorsal, apellido, posicion, x, y, zonaOrigenId: zonaId };
        doc.rival.jugadores.push(jugador);
      }, `Rival #${dorsal} asignado`),

    moverJugadorRival: (id, x, y) =>
      mutar((doc) => {
        const jugador = doc.rival?.jugadores.find((j) => j.id === id);
        if (jugador) {
          jugador.x = x;
          jugador.y = y;
        }
      }, 'Jugador rival movido'),

    eliminarJugadorRival: (id) => {
      const etiqueta = `Rival ${etiquetaJugadorRival(get().historial.presente, id)} quitado`;
      mutar((doc) => {
        if (doc.rival) doc.rival.jugadores = doc.rival.jugadores.filter((j) => j.id !== id);
        doc.marcajes = doc.marcajes.filter((m) => m.jugadorRivalId !== id);
      }, etiqueta);
    },

    agregarMarcaje: (jugadorPropioId, jugadorRivalId) => {
      const etiqueta = `${etiquetaJugador(jugadorPropioId)} marca a ${etiquetaJugadorRival(get().historial.presente, jugadorRivalId)}`;
      mutar((doc) => {
        const yaExiste = doc.marcajes.some((m) => m.jugadorPropioId === jugadorPropioId && m.jugadorRivalId === jugadorRivalId);
        if (!yaExiste) doc.marcajes.push({ id: generarId(), jugadorPropioId, jugadorRivalId });
      }, etiqueta);
    },

    eliminarMarcaje: (id) =>
      mutar((doc) => {
        doc.marcajes = doc.marcajes.filter((m) => m.id !== id);
      }, 'Marcaje eliminado'),

    // --- Anexo A — FA5 identidad de cancha ---
    actualizarCancha: (cambios) =>
      mutar((doc) => {
        Object.assign(doc.cancha, cambios);
      }, cambios.rotado180 !== undefined ? 'Cancha rotada' : 'Identidad de cancha actualizada'),

    // --- Jugadas animadas ---
    iniciarSecuencia: () => {
      if (get().historial.presente.secuencia) return;
      crecer(() => mutar((doc) => crearJugadaEn(doc), 'Jugada iniciada'), 'jugadas');
    },

    // F5.4b: parte de la pizarra, no de la fase que se esté viendo; la que estaba abierta queda guardada en su sitio.
    nuevaJugada: () =>
      crecer(() => {
        const hecho = mutar((doc) => {
          cerrarAbiertaEn(doc);
          crearJugadaEn(doc);
        }, 'Jugada nueva');
        // Crear es editar: se guarda, y lo guardado ya tiene esta jugada abierta.
        if (hecho) aperturaSinGuardar = false;
      }, 'jugadas'),

    descartarSecuencia: () => {
      const { secuencia, jugadas } = get().historial.presente;
      if (!secuencia && jugadas.length === 0) return;
      const hecho = mutar((doc) => {
        // Se borra la abierta; si no hay, la primera cerrada.
        if (doc.secuencia) quitarAbiertaEn(doc);
        else doc.jugadas.splice(0, 1);
      }, 'Jugada borrada');
      if (hecho) avisarConDeshacer('Jugada borrada.');
    },

    // F5.4a: cerrar ya no borra. Las fases se guardan aparte y el campo vuelve a
    // la pizarra; así editar la pizarra no toca la jugada, y al reabrirla cada
    // cosa vuelve a su sitio.
    cerrarJugada: () => {
      if (!get().historial.presente.secuencia) return;
      let capturado = false;
      const hecho = mutar(
        (doc) => {
          capturado = cerrarAbiertaEn(doc);
        },
        'Jugada cerrada',
        { guardar: false },
      );
      // Cerrar lo que se abrió solo para mirar no guarda nada. Sí se guarda si
      // en la fase quedaba algo editado, o si lo guardado ya tenía la jugada abierta.
      if (hecho && (capturado || !aperturaSinGuardar)) marcarPendiente();
      aperturaSinGuardar = false;
      if (hecho) useUiStore.getState().mostrarToast({ tipo: 'info', mensaje: 'Jugada guardada. Está en 🎬 Jugadas, en la barra de abajo.' });
    },

    // Abrir una jugada es mirarla: no se guarda. Si luego se edita, se guarda con todo, jugada abierta incluida.
    abrirJugada: (id) => {
      const { secuencia, jugadas } = get().historial.presente;
      const destino = id === undefined ? jugadas[0] : jugadas.find((j) => j.id === id);
      if (!destino) return;
      const habiaAbierta = secuencia !== null;
      let capturado = false;
      const hecho = mutar(
        (doc) => {
          // La que estaba abierta vuelve a su sitio con lo editado; luego se abre la pedida.
          capturado = cerrarAbiertaEn(doc);
          const posicion = destino.id === undefined ? 0 : doc.jugadas.findIndex((j) => j.id === destino.id);
          abrirEnPosicionEn(doc, posicion);
        },
        `Jugada «${destino.nombre ?? 'sin nombre'}» abierta`,
        { guardar: false },
      );
      if (!hecho) return;
      // Abrir es mirar: no se guarda. Sí, si la que se cerró tenía algo editado o lo guardado la tenía abierta.
      if (habiaAbierta && (capturado || !aperturaSinGuardar)) {
        marcarPendiente();
        aperturaSinGuardar = false;
      } else {
        aperturaSinGuardar = true;
      }
    },

    renombrarJugada: (id, nombre) => {
      const limpio = nombre.trim();
      if (!limpio || !buscarJugada(get().historial.presente, id)) return;
      mutar((doc) => {
        const jugada = buscarJugada(doc, id);
        if (jugada) jugada.nombre = limpio;
      }, 'Jugada renombrada');
    },

    describirJugada: (id, descripcion) => {
      if (!buscarJugada(get().historial.presente, id)) return;
      const limpia = descripcion.trim();
      mutar((doc) => {
        const jugada = buscarJugada(doc, id);
        if (!jugada) return;
        if (limpia) jugada.descripcion = limpia;
        else delete jugada.descripcion;
      }, 'Descripción de la jugada cambiada');
    },

    // La copia va justo detrás de la original y no se abre. Con ids nuevos (la jugada y sus fases).
    duplicarJugada: (id) => {
      if (!buscarJugada(get().historial.presente, id)) return;
      crecer(() => mutar((doc) => {
        if (doc.secuencia?.id === id) {
          capturarFrameActivo(doc);
          // En la lista, en el sitio de la abierta: queda justo detrás de ella.
          const sitio = Math.min(Math.max(0, doc.secuencia.posicion ?? doc.jugadas.length), doc.jugadas.length);
          doc.jugadas.splice(sitio, 0, copiaDeJugada(doc.secuencia, vistaDeLaAbierta(doc)));
          return;
        }
        const indice = doc.jugadas.findIndex((j) => j.id === id);
        const original = doc.jugadas[indice];
        if (!original) return;
        doc.jugadas.splice(indice + 1, 0, copiaDeJugada(original, original.vista));
        // Si la abierta iba detrás de la original, ahora va detrás de la copia.
        if (doc.secuencia && (doc.secuencia.posicion ?? 0) > indice) doc.secuencia.posicion = (doc.secuencia.posicion ?? 0) + 1;
      }, 'Jugada duplicada'), 'jugadas');
    },

    usarJugadaDelRepertorio: (jugada, repertorio) => {
      if (get().alineacionSoloLectura) {
        avisarSoloLectura();
        return;
      }
      const presente = get().historial.presente;
      const buscar = usePlantillaStore.getState().obtenerPorId;
      // Los de la alineación son los de la pizarra (con una jugada abierta, el campo enseña su fase).
      const titulares = presente.secuencia?.pizarra?.titulares ?? presente.titulares;
      const { campo, banquillo } = candidatosDeLaAlineacion(titulares, presente.banquillo, obtenerFormacion(presente.formacionId), buscar);
      const puestos = puestosDeLaJugada(repertorio.fichas, obtenerFormacion(repertorio.formacionId));
      const { asignaciones, sinJugador } = emparejarPuestos(puestos, campo, banquillo, presente.formacionId === repertorio.formacionId);

      // Puestos sin nadie, ni en el banquillo: fichas genéricas con su número y su puesto, como en el repertorio.
      const genericas = sinJugador.flatMap((fichaId) => {
        const ficha = repertorio.fichas.find((f) => f.id === fichaId);
        return ficha ? [{ ficha, jugador: fichaGenerica(ficha, get().categoriaId) }] : [];
      });
      const jugadorDeFicha = new Map<string, { jugadorId: string; zonaOrigenId?: string; esCapitan?: boolean }>();
      for (const a of asignaciones) jugadorDeFicha.set(a.fichaId, { jugadorId: a.jugadorId, zonaOrigenId: a.zonaOrigenId, esCapitan: a.esCapitan });
      for (const g of genericas) jugadorDeFicha.set(g.ficha.id, { jugadorId: g.jugador.id });
      const dorsalDe = (id: string) => buscar(id)?.dorsal ?? genericas.find((g) => g.jugador.id === id)?.jugador.dorsal;
      const nueva = jugadaDesdeRepertorio(jugada, repertorio, jugadorDeFicha, dorsalDe);

      let hecho = false;
      crecer(() => {
        hecho = mutar((doc) => {
          // La que estaba abierta vuelve a su sitio; la nueva va al final de la lista y se abre.
          cerrarAbiertaEn(doc);
          doc.jugadoresPersonalizados.push(...genericas.map((g) => g.jugador));
          // La jugada trae al rival: si no está a la vista, se activa. No se mueve a nadie
          // de la pizarra (con una jugada abierta, F5.3 nunca recoloca solo).
          if (!doc.rival) {
            doc.rival = {
              nombre: 'Rival',
              formacionId: repertorio.rival.formacionId,
              paleta: repertorio.rival.paleta,
              jugadores: [],
              visible: true,
              modoVista: 'ambos',
            };
          } else {
            doc.rival.visible = true;
            if (doc.rival.modoVista === 'solo_nosotros') doc.rival.modoVista = 'ambos';
          }
          doc.jugadas.push(nueva);
          abrirEnPosicionEn(doc, doc.jugadas.length - 1);
        }, `Jugada «${jugada.nombre}» del repertorio`);
        // Usarla es editar: se guarda, y lo guardado ya tiene esta jugada abierta.
        if (hecho) aperturaSinGuardar = false;
      }, 'jugadas');
      if (!hecho) return;

      // El aviso dice qué puestos hace otro jugador y qué fichas quedaron genéricas.
      const quien = (id: string) => {
        const j = buscar(id);
        return j ? [j.dorsal, j.apellido || j.nombre].filter((parte) => parte !== null && parte !== '').join(' ') : 'otro jugador';
      };
      const puestoDe = (fichaId: string) => repertorio.fichas.find((f) => f.id === fichaId)?.posicion ?? '?';
      const otros = asignaciones
        .filter((a) => a.como === 'parecido' || a.como === 'cercano')
        .map((a) => `${puestoDe(a.fichaId)}: ${quien(a.jugadorId)} (${a.posicionJugador})`);
      const delBanquillo = asignaciones
        .filter((a) => a.como === 'banquillo')
        .map((a) => {
          const puesto = puestoDe(a.fichaId);
          return `${puesto}: ${quien(a.jugadorId)}${a.posicionJugador !== puesto ? ` (${a.posicionJugador})` : ''}`;
        });
      const partes = [`«${jugada.nombre}» añadida a tus jugadas.`];
      if (otros.length > 0) partes.push(`Hacen otro puesto: ${otros.join('; ')}.`);
      if (delBanquillo.length > 0) partes.push(`Entran del banquillo: ${delBanquillo.join('; ')}.`);
      if (asignaciones.length === 0) {
        partes.push('Esta alineación no tiene jugadores: la jugada queda con fichas genéricas (número y puesto). Cámbialas por los tuyos con «Cambiar por…».');
      } else if (genericas.length > 0) {
        const puestosSinJugador = genericas.map((g) => g.ficha.posicion).join(', ');
        partes.push(`Sin jugador para ${puestosSinJugador}: quedan como fichas genéricas. Cámbialas con «Cambiar por…».`);
      }
      useUiStore.getState().mostrarToast({
        tipo: 'info',
        mensaje: partes.join(' '),
        // Si hay algo que revisar, el aviso se queda hasta que se cierre.
        fijo: otros.length > 0 || delBanquillo.length > 0 || genericas.length > 0,
        accion: { etiqueta: 'Deshacer', ejecutar: () => get().deshacer() },
      });
    },

    pesoAlineacion: () => pesoActual(),

    borrarJugada: (id) => {
      const jugada = buscarJugada(get().historial.presente, id);
      if (!jugada) return;
      const nombre = jugada.nombre ?? 'sin nombre';
      let eraAbierta = false;
      const hecho = mutar((doc) => {
        if (doc.secuencia?.id === id) {
          eraAbierta = true;
          quitarAbiertaEn(doc);
          return;
        }
        const indice = doc.jugadas.findIndex((j) => j.id === id);
        if (indice < 0) return;
        doc.jugadas.splice(indice, 1);
        if (doc.secuencia && (doc.secuencia.posicion ?? 0) > indice) doc.secuencia.posicion = (doc.secuencia.posicion ?? 0) - 1;
      }, `Jugada «${nombre}» borrada`);
      if (!hecho) return;
      if (eraAbierta) aperturaSinGuardar = false;
      avisarConDeshacer(`Jugada «${nombre}» borrada.`);
    },

    agregarFrame: () =>
      crecer(() => mutar((doc) => {
        const secuencia = doc.secuencia;
        if (!secuencia) return;
        // El frame nuevo arranca como copia del estado actual: así el entrenador
        // mueve solo lo que cambia en ese paso, en vez de recolocarlo todo.
        capturarFrameActivo(doc);
        insertarFrameTrasActivo(doc);
      }, 'Frame añadido'), 'fases'),

    grabarFrame: () =>
      crecer(() => mutar((doc) => {
        const secuencia = doc.secuencia;
        const activo = secuencia?.frames[secuencia.indiceActivo];
        if (!secuencia || !activo) return;
        // Un arrastre que no llegó a mover nada (se soltó fuera del campo, o
        // sobre el mismo sitio) no debe abrir un frame: la jugada se llenaría
        // de pasos idénticos y la reproducción se quedaría congelada en ellos.
        if (mismoContenidoFrame(frameDesdeDocumento(doc, activo.id, activo), activo)) return;
        // A diferencia de `agregarFrame`, aquí NO se vuelca el frame activo: el
        // documento ya trae los movimientos recién hechos, y volcarlos machacaría
        // las posiciones de partida. El activo conserva el "antes" y el nuevo
        // guarda el "después", que es lo que hace que la jugada se anime.
        insertarFrameTrasActivo(doc);
      }, 'Movimiento grabado'), 'fases'),

    duplicarFrame: (indice) =>
      crecer(() => mutar((doc) => {
        const secuencia = doc.secuencia;
        if (!secuencia) return;
        capturarFrameActivo(doc);
        const original = secuencia.frames[indice];
        if (!original) return;
        secuencia.frames.splice(indice + 1, 0, { ...original, id: generarId(), nombre: undefined });
        secuencia.indiceActivo = indice + 1;
        aplicarFrameADocumento(doc, secuencia.frames[secuencia.indiceActivo]!);
      }, 'Frame duplicado'), 'fases'),

    eliminarFrame: (indice) =>
      mutar((doc) => {
        const secuencia = doc.secuencia;
        // Una jugada siempre conserva al menos un frame: para quedarse sin
        // ninguno está `descartarSecuencia`, que es una acción distinta y explícita.
        if (!secuencia || secuencia.frames.length <= 1 || !secuencia.frames[indice]) return;
        secuencia.frames.splice(indice, 1);
        secuencia.indiceActivo = Math.min(secuencia.indiceActivo, secuencia.frames.length - 1);
        aplicarFrameADocumento(doc, secuencia.frames[secuencia.indiceActivo]!);
      }, 'Frame eliminado'),

    irAFrame: (indice) => {
      let capturado = false;
      mutar(
        (doc) => {
          const secuencia = doc.secuencia;
          if (!secuencia) return;
          const destino = secuencia.frames[indice];
          if (!destino) return;
          // Se captura siempre, incluso al "ir" al frame en el que ya se está: es
          // lo que recoge lo editado antes de reproducir. Sin esto, quien mueve
          // un jugador y pulsa play directamente ve la jugada anterior.
          capturado = capturarFrameActivo(doc);
          if (indice === secuencia.indiceActivo) return;
          secuencia.indiceActivo = indice;
          aplicarFrameADocumento(doc, destino);
        },
        `Frame ${indice + 1}`,
        // Ir a otra fase es mirar, no editar: también vale en solo lectura, y no se guarda.
        { soloVer: true, guardar: false },
      );
      // Solo se guarda lo que se editó en la fase que se deja (al reproducir, pausar,
      // terminar o cambiar de fase). La fase que se mira se guarda con la próxima edición.
      if (capturado) marcarPendiente();
    },

    setDuracionFrame: (indice, duracionMs) =>
      mutar((doc) => {
        const frame = doc.secuencia?.frames[indice];
        if (!frame) return;
        frame.duracionMs = Math.min(DURACION_MAXIMA_MS, Math.max(DURACION_MINIMA_MS, Math.round(duracionMs)));
      }, 'Duración de la fase'),

    setEasingSecuencia: (easing) =>
      mutar((doc) => {
        if (doc.secuencia) doc.secuencia.easing = easing;
      }, 'Curva de movimiento'),

    moverFrame: (desde, hasta) =>
      mutar((doc) => {
        const secuencia = doc.secuencia;
        if (!secuencia) return;
        const ultimo = secuencia.frames.length - 1;
        if (desde < 0 || desde > ultimo || hasta < 0 || hasta > ultimo || desde === hasta) return;
        const [frame] = secuencia.frames.splice(desde, 1);
        if (!frame) return;
        secuencia.frames.splice(hasta, 0, frame);
        // La fase activa viaja con ella: mover algo y perderlo de vista desorienta.
        secuencia.indiceActivo = hasta;
      }, 'Fase movida'),

    renombrarSecuencia: (nombre) =>
      mutar((doc) => {
        if (doc.secuencia) doc.secuencia.nombre = nombre.trim() || undefined;
      }, 'Jugada renombrada'),

    agregarFrameAlFinal: () =>
      crecer(() => mutar((doc) => {
        const secuencia = doc.secuencia;
        if (!secuencia) return;
        capturarFrameActivo(doc);
        secuencia.frames.push(frameDesdeDocumento(doc, generarId()));
        secuencia.indiceActivo = secuencia.frames.length - 1;
      }, 'Fase añadida al final'), 'fases'),

    agregarNodoTrayectoria: (indiceFrame, tipo, id, punto, indiceInsercion) =>
      mutar((doc) => {
        const frame = doc.secuencia?.frames[indiceFrame];
        if (!frame) return;
        if (!frame.trayectorias) frame.trayectorias = [];
        let ruta = trayectoriaDe(frame.trayectorias, tipo, id);
        if (!ruta) {
          ruta = {
            id: generarId(),
            ...destinoDeTrayectoria(tipo, id),
            nodos: [],
            interpolacion: 'catmull-rom',
            mostrarRuta: true,
          };
          frame.trayectorias.push(ruta);
        }
        const nodo = { id: generarId(), x: punto.x, y: punto.y };
        const donde = indiceInsercion ?? ruta.nodos.length;
        ruta.nodos.splice(Math.max(0, Math.min(ruta.nodos.length, donde)), 0, nodo);
      }, 'Nodo añadido'),

    moverNodoTrayectoria: (indiceFrame, trayectoriaId, nodoId, x, y) =>
      mutar((doc) => {
        const ruta = doc.secuencia?.frames[indiceFrame]?.trayectorias?.find((t) => t.id === trayectoriaId);
        const nodo = ruta?.nodos.find((n) => n.id === nodoId);
        if (!nodo) return;
        nodo.x = Math.max(0, Math.min(100, x));
        nodo.y = Math.max(0, Math.min(100, y));
      }, 'Nodo movido'),

    eliminarNodoTrayectoria: (indiceFrame, trayectoriaId, nodoId) =>
      mutar((doc) => {
        const frame = doc.secuencia?.frames[indiceFrame];
        const ruta = frame?.trayectorias?.find((t) => t.id === trayectoriaId);
        if (!frame || !ruta) return;
        ruta.nodos = ruta.nodos.filter((n) => n.id !== nodoId);
        // Sin nodos intermedios la ruta ya no aporta nada: el movimiento vuelve
        // a ser la recta de siempre, así que se retira en vez de dejarla vacía.
        if (ruta.nodos.length === 0) frame.trayectorias = frame.trayectorias!.filter((t) => t.id !== ruta.id);
      }, 'Nodo eliminado'),

    eliminarTrayectoria: (indiceFrame, trayectoriaId) =>
      mutar((doc) => {
        const frame = doc.secuencia?.frames[indiceFrame];
        if (!frame?.trayectorias) return;
        frame.trayectorias = frame.trayectorias.filter((t) => t.id !== trayectoriaId);
      }, 'Trayectoria eliminada'),

    setInterpolacionTrayectoria: (indiceFrame, trayectoriaId, tipo) =>
      mutar((doc) => {
        const ruta = doc.secuencia?.frames[indiceFrame]?.trayectorias?.find((t) => t.id === trayectoriaId);
        if (ruta) ruta.interpolacion = tipo;
      }, 'Curva de la trayectoria'),

    setDuracionTrayectoria: (indiceFrame, trayectoriaId, duracionMs) =>
      mutar((doc) => {
        const ruta = doc.secuencia?.frames[indiceFrame]?.trayectorias?.find((t) => t.id === trayectoriaId);
        if (!ruta) return;
        if (duracionMs === undefined || !Number.isFinite(duracionMs)) {
          delete ruta.duracionMs;
          return;
        }
        ruta.duracionMs = Math.min(DURACION_MAXIMA_MS, Math.max(DURACION_MINIMA_MS, Math.round(duracionMs)));
      }, 'Duración del recorrido'),

    setOrientacionTrayectoria: (indiceFrame, trayectoriaId, modo) =>
      mutar((doc) => {
        const ruta = doc.secuencia?.frames[indiceFrame]?.trayectorias?.find((t) => t.id === trayectoriaId);
        if (ruta) ruta.orientacion = modo;
      }, 'Orientación del recorrido'),

    alternarVisibilidadTrayectoria: (indiceFrame, trayectoriaId, que) =>
      mutar((doc) => {
        const ruta = doc.secuencia?.frames[indiceFrame]?.trayectorias?.find((t) => t.id === trayectoriaId);
        if (!ruta) return;
        if (que === 'ruta') ruta.mostrarRuta = !ruta.mostrarRuta;
        // Nodos y estela son opcionales con distinto valor por defecto: los
        // nodos se ven salvo que se apaguen, la estela solo si se enciende.
        else if (que === 'nodos') ruta.mostrarNodos = ruta.mostrarNodos === false;
        else ruta.mostrarEstela = !ruta.mostrarEstela;
      }, 'Visibilidad del recorrido'),

    renombrarFrame: (indice, nombre) =>
      mutar((doc) => {
        const frame = doc.secuencia?.frames[indice];
        if (frame) frame.nombre = nombre.trim() || undefined;
      }, 'Frame renombrado'),

    deshacer: () => {
      set((estado) => ({ historial: deshacerHistorial(estado.historial) }));
      marcarPendiente();
    },
    rehacer: () => {
      set((estado) => ({ historial: rehacerHistorial(estado.historial) }));
      marcarPendiente();
    },
    puedeDeshacer: () => get().historial.pasado.length > 0,
    puedeRehacer: () => get().historial.futuro.length > 0,
    irAPasado: (indice) => {
      set((estado) => ({ historial: saltarAPasado(estado.historial, indice) }));
      marcarPendiente();
    },
    irAFuturo: (indice) => {
      set((estado) => ({ historial: saltarAFuturo(estado.historial, indice) }));
      marcarPendiente();
    },
  };
});
