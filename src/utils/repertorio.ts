import type { Formacion, Jugador, JugadorEnCampo, Posicion, SecuenciaTactica } from '../types';
import type { FichaRepertorio, JugadaRepertorio, Repertorio } from '../data/repertorio';
import { generarId } from './id';

/**
 * F5.4c: usar una jugada del repertorio con los jugadores de una alineación.
 * Cada ficha del repertorio (un puesto del 4-3-3) pasa al jugador de la
 * alineación que hace ese puesto. Si la alineación usa otra formación o le
 * faltan jugadores, se empareja en pasadas, de lo más exacto a lo menos:
 *
 * 1. Misma formación: la misma zona.
 * 2. El mismo puesto (POR, LD, DFC…); si hay dos, el más cercano (izquierdo con izquierdo).
 * 3. Un puesto parecido: banda con banda, medio con medio, punta con punta.
 * 4. Lo que quede del campo, por cercanía.
 * 5. Puestos sin nadie: alguien del banquillo con ese puesto o uno parecido.
 * 6. Si tampoco hay, una ficha genérica con su número y su puesto, como en el repertorio.
 *
 * Los jugadores van a las posiciones de la jugada: la formación de la alineación no cambia.
 */

/** Un puesto de la jugada: el de una ficha del repertorio, con el sitio de su zona en la formación del repertorio. */
export interface PuestoJugada {
  fichaId: string;
  posicion: Posicion;
  zona: string;
  x: number;
  y: number;
}

/** Alguien de la alineación que puede hacer un puesto. Los del banquillo no tienen sitio en el campo. */
export interface Candidato {
  jugadorId: string;
  posicion: Posicion;
  x: number;
  y: number;
  zonaOrigenId?: string;
  esCapitan?: boolean;
  enBanquillo: boolean;
}

export type ComoSeEmparejo = 'misma-zona' | 'mismo-puesto' | 'parecido' | 'cercano' | 'banquillo';

export interface Asignacion {
  fichaId: string;
  jugadorId: string;
  /** El puesto que tiene en la alineación (puede ser otro que el de la ficha). */
  posicionJugador: Posicion;
  zonaOrigenId?: string;
  esCapitan?: boolean;
  como: ComoSeEmparejo;
}

export interface Emparejamiento {
  asignaciones: Asignacion[];
  /** Fichas sin nadie para su puesto: quedarán como fichas genéricas. */
  sinJugador: string[];
}

/** Puestos parecidos: el mismo carril o la misma línea. */
const FAMILIA: Record<Posicion, string> = {
  POR: 'porteria',
  DFC: 'central',
  LI: 'lateral-izquierdo',
  LD: 'lateral-derecho',
  MCD: 'medio',
  MC: 'medio',
  MCO: 'medio',
  MI: 'banda-izquierda',
  EI: 'banda-izquierda',
  MD: 'banda-derecha',
  ED: 'banda-derecha',
  DC: 'punta',
  SD: 'punta',
};

/** Los puestos de la jugada: las fichas del repertorio en las zonas de su formación. */
export function puestosDeLaJugada(fichas: FichaRepertorio[], formacion: Formacion | undefined): PuestoJugada[] {
  return fichas.map((ficha) => {
    const zona = formacion?.zonas.find((z) => z.id === ficha.zona);
    return { fichaId: ficha.id, posicion: ficha.posicion, zona: ficha.zona, x: zona?.x ?? 50, y: zona?.y ?? 50 };
  });
}

/**
 * Quién puede hacer cada puesto. Los del campo, con el puesto y el sitio de su zona
 * en la formación de la alineación (el sitio de la formación, no donde esté ahora:
 * así se compara un esquema con otro). Sin zona, su puesto natural y donde está.
 */
export function candidatosDeLaAlineacion(
  titulares: JugadorEnCampo[],
  banquillo: string[],
  formacion: Formacion | undefined,
  buscarJugador: (id: string) => Jugador | undefined,
): { campo: Candidato[]; banquillo: Candidato[] } {
  const campo: Candidato[] = [];
  for (const titular of titulares) {
    const zona = formacion?.zonas.find((z) => z.id === titular.zonaOrigenId);
    const posicion = zona?.posicion ?? titular.zonaPerdida?.posicion ?? buscarJugador(titular.jugadorId)?.posicionNatural;
    if (!posicion) continue;
    campo.push({
      jugadorId: titular.jugadorId,
      posicion,
      x: zona?.x ?? titular.x,
      y: zona?.y ?? titular.y,
      zonaOrigenId: titular.zonaOrigenId,
      esCapitan: titular.esCapitan,
      enBanquillo: false,
    });
  }
  const enBanco: Candidato[] = [];
  for (const id of banquillo) {
    const jugador = buscarJugador(id);
    if (jugador && !titulares.some((t) => t.jugadorId === id)) enBanco.push({ jugadorId: id, posicion: jugador.posicionNatural, x: NaN, y: NaN, enBanquillo: true });
  }
  return { campo, banquillo: enBanco };
}

function distancia(p: PuestoJugada, c: Candidato): number {
  return Number.isNaN(c.x) ? 0 : Math.hypot(p.x - c.x, p.y - c.y);
}

export function emparejarPuestos(puestos: PuestoJugada[], campo: Candidato[], banquillo: Candidato[], mismaFormacion: boolean): Emparejamiento {
  const asignaciones: Asignacion[] = [];
  const libres = new Set(puestos.map((p) => p.fichaId));
  const usados = new Set<string>();
  const asignar = (p: PuestoJugada, c: Candidato, como: ComoSeEmparejo) => {
    libres.delete(p.fichaId);
    usados.add(c.jugadorId);
    asignaciones.push({ fichaId: p.fichaId, jugadorId: c.jugadorId, posicionJugador: c.posicion, zonaOrigenId: c.zonaOrigenId, esCapitan: c.esCapitan, como });
  };

  // Dentro de cada grupo (misma clave), las parejas más cercanas primero: con dos DFC, izquierdo con izquierdo.
  const emparejarPor = (candidatos: Candidato[], clave: (posicion: Posicion) => string, como: ComoSeEmparejo) => {
    const parejas: { p: PuestoJugada; c: Candidato; d: number }[] = [];
    for (const p of puestos)
      for (const c of candidatos)
        if (libres.has(p.fichaId) && !usados.has(c.jugadorId) && clave(p.posicion) === clave(c.posicion)) parejas.push({ p, c, d: distancia(p, c) });
    parejas.sort((a, b) => a.d - b.d);
    for (const { p, c } of parejas) if (libres.has(p.fichaId) && !usados.has(c.jugadorId)) asignar(p, c, como);
  };

  if (mismaFormacion) {
    for (const p of puestos) {
      const c = campo.find((cand) => cand.zonaOrigenId === p.zona && !usados.has(cand.jugadorId));
      if (c && libres.has(p.fichaId)) asignar(p, c, 'misma-zona');
    }
  }
  emparejarPor(campo, (posicion) => posicion, 'mismo-puesto');
  emparejarPor(campo, (posicion) => FAMILIA[posicion], 'parecido');
  emparejarPor(campo, () => 'campo', 'cercano');
  emparejarPor(banquillo, (posicion) => posicion, 'banquillo');
  emparejarPor(banquillo, (posicion) => FAMILIA[posicion], 'banquillo');

  return { asignaciones, sinJugador: puestos.filter((p) => libres.has(p.fichaId)).map((p) => p.fichaId) };
}

/** La ficha genérica de un puesto sin jugador: su número y su puesto, sin nombre, como en el repertorio. */
export function fichaGenerica(ficha: FichaRepertorio, categoriaId: string | null): Jugador {
  return {
    id: generarId(),
    categoriaId: categoriaId ?? '',
    nombre: '',
    apellido: '',
    dorsal: ficha.dorsal,
    posicionNatural: ficha.posicion,
    posicionesSecundarias: [],
    fotoUrl: null,
    fotoPath: null,
    piePreferido: 'derecho',
    activo: true,
  };
}

/**
 * La copia de la jugada para la alineación: ids nuevos (la jugada y sus fases),
 * cada ficha cambiada por su jugador en todas las fases (con su balón y sus
 * recorridos), y los huecos de los nombres de las fases («Despeja el {4}») con el
 * dorsal de quien hace ese puesto; sin dorsal, el puesto. La descripción va con
 * ella, para que cada entrenador la ajuste en su copia.
 */
export function jugadaDesdeRepertorio(
  jugada: JugadaRepertorio,
  repertorio: Pick<Repertorio, 'fichas'>,
  jugadorDeFicha: Map<string, { jugadorId: string; zonaOrigenId?: string; esCapitan?: boolean }>,
  dorsalDe: (jugadorId: string) => number | null | undefined,
): SecuenciaTactica {
  const copia = JSON.parse(JSON.stringify(jugada)) as JugadaRepertorio;
  const fichaPorDorsal = new Map(repertorio.fichas.map((f) => [f.dorsal, f]));
  const nombreConDorsales = (nombre: string) =>
    nombre.replace(/\{(\d+)\}/g, (hueco: string, numero: string) => {
      const ficha = fichaPorDorsal.get(Number(numero));
      const destino = ficha ? jugadorDeFicha.get(ficha.id) : undefined;
      if (!ficha || !destino) return hueco;
      const dorsal = dorsalDe(destino.jugadorId);
      return dorsal != null ? String(dorsal) : ficha.posicion;
    });
  const nuevoId = (id: string) => jugadorDeFicha.get(id)?.jugadorId ?? id;

  const frames = copia.frames.map((frame) => ({
    ...frame,
    id: generarId(),
    nombre: frame.nombre ? nombreConDorsales(frame.nombre) : frame.nombre,
    titulares: frame.titulares.map((titular) => {
      const destino = jugadorDeFicha.get(titular.jugadorId);
      if (!destino) return titular;
      const cambiado: JugadorEnCampo = { ...titular, jugadorId: destino.jugadorId, esCapitan: Boolean(destino.esCapitan) };
      // Su zona en la alineación: así esa zona no sale como vacía mientras se ve la jugada.
      if (destino.zonaOrigenId) cambiado.zonaOrigenId = destino.zonaOrigenId;
      else delete cambiado.zonaOrigenId;
      return cambiado;
    }),
    balones: frame.balones.map((balon) => ({ ...balon, jugadorPoseedorId: balon.jugadorPoseedorId ? nuevoId(balon.jugadorPoseedorId) : null })),
    ...(frame.trayectorias
      ? { trayectorias: frame.trayectorias.map((ruta) => (ruta.jugadorId ? { ...ruta, jugadorId: nuevoId(ruta.jugadorId) } : ruta)) }
      : {}),
  }));

  return {
    id: generarId(),
    nombre: copia.nombre,
    descripcion: copia.descripcion,
    vista: copia.vista,
    ...(copia.easing ? { easing: copia.easing } : {}),
    frames,
    indiceActivo: 0,
  };
}
