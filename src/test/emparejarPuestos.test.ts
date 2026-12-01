import { describe, expect, it } from 'vitest';
import { cargarRepertorio } from '../data/repertorio';
import { obtenerFormacion } from '../data/formaciones';
import { candidatosDeLaAlineacion, emparejarPuestos, jugadaDesdeRepertorio, puestosDeLaJugada } from '../utils/repertorio';
import type { Jugador, JugadorEnCampo, Posicion } from '../types';

/**
 * F5.4c: usar una jugada del repertorio (un 4-3-3) con los jugadores de una
 * alineación. Cada ficha pasa a quien hace su puesto; con otra formación o con
 * jugadores de menos, por pasadas: misma zona, mismo puesto, puesto parecido,
 * cercanía, banquillo y, si no hay nadie, ficha genérica.
 */
function alineacionEn(formacionId: string, quitar: string[] = []): JugadorEnCampo[] {
  return obtenerFormacion(formacionId)!
    .zonas.filter((z) => !quitar.includes(z.id))
    .map((z) => ({ jugadorId: `j-${z.id}`, x: z.x, y: z.y, zonaOrigenId: z.id, esCapitan: false }));
}

const plantilla = new Map<string, Posicion>();
const buscar = (id: string) => {
  const posicion = plantilla.get(id);
  return posicion ? ({ id, posicionNatural: posicion, dorsal: Number(id.replace(/\D/g, '')) || null } as unknown as Jugador) : undefined;
};

async function emparejar(formacionId: string, titulares: JugadorEnCampo[], banquillo: string[] = []) {
  const repertorio = await cargarRepertorio();
  const puestos = puestosDeLaJugada(repertorio.fichas, obtenerFormacion(repertorio.formacionId));
  const { campo, banquillo: banco } = candidatosDeLaAlineacion(titulares, banquillo, obtenerFormacion(formacionId), buscar);
  const resultado = emparejarPuestos(puestos, campo, banco, formacionId === repertorio.formacionId);
  const de = (fichaId: string) => resultado.asignaciones.find((a) => a.fichaId === fichaId);
  return { resultado, de };
}

describe('emparejar los puestos de una jugada del repertorio', () => {
  it('misma formación (4-3-3): cada ficha va al jugador de su misma zona', async () => {
    const { resultado, de } = await emparejar('4-3-3', alineacionEn('4-3-3'));
    expect(resultado.sinJugador).toEqual([]);
    expect(resultado.asignaciones).toHaveLength(11);
    expect(resultado.asignaciones.every((a) => a.como === 'misma-zona' && a.jugadorId === `j-${a.zonaOrigenId}`)).toBe(true);
    expect(de('rep-n9')?.jugadorId).toBe('j-DC-9');
  });

  it('en 4-4-2: coinciden los mismos puestos, las bandas pasan a los MI/MD y el MCD lo hace el segundo DC', async () => {
    const { resultado, de } = await emparejar('4-4-2', alineacionEn('4-4-2'));
    expect(resultado.sinJugador).toEqual([]);
    expect(de('rep-n1')).toMatchObject({ jugadorId: 'j-POR-0', como: 'mismo-puesto' });
    expect(de('rep-n3')).toMatchObject({ jugadorId: 'j-LI-1', como: 'mismo-puesto' });
    expect(de('rep-n2')).toMatchObject({ jugadorId: 'j-LD-4', como: 'mismo-puesto' });
    // Dos DFC y dos MC: izquierdo con izquierdo.
    expect(de('rep-n5')?.jugadorId).toBe('j-DFC-2');
    expect(de('rep-n4')?.jugadorId).toBe('j-DFC-3');
    expect(de('rep-n10')?.jugadorId).toBe('j-MC-6');
    expect(de('rep-n8')?.jugadorId).toBe('j-MC-7');
    expect(de('rep-n9')).toMatchObject({ jugadorId: 'j-DC-9', como: 'mismo-puesto' });
    expect(de('rep-n11')).toMatchObject({ jugadorId: 'j-MI-5', como: 'parecido' });
    expect(de('rep-n7')).toMatchObject({ jugadorId: 'j-MD-8', como: 'parecido' });
    expect(de('rep-n6')).toMatchObject({ jugadorId: 'j-DC-10', como: 'cercano', posicionJugador: 'DC' });
  });

  it('si faltan jugadores en el campo, primero el banquillo (mismo puesto o parecido)', async () => {
    plantilla.set('b-LD', 'LD').set('b-MI', 'MI').set('b-POR', 'POR');
    const { resultado, de } = await emparejar('4-3-3', alineacionEn('4-3-3', ['LD-4', 'EI-8']), ['b-POR', 'b-MI', 'b-LD']);
    expect(resultado.sinJugador).toEqual([]);
    expect(de('rep-n2')).toMatchObject({ jugadorId: 'b-LD', como: 'banquillo' });
    expect(de('rep-n11')).toMatchObject({ jugadorId: 'b-MI', como: 'banquillo' });
    expect(resultado.asignaciones.some((a) => a.jugadorId === 'b-POR')).toBe(false);
  });

  it('sin nadie para el puesto, ni en el banquillo: queda para una ficha genérica', async () => {
    const { resultado } = await emparejar('4-3-3', alineacionEn('4-3-3', ['LD-4', 'EI-8']));
    expect(resultado.sinJugador.sort()).toEqual(['rep-n11', 'rep-n2']);
    expect(resultado.asignaciones).toHaveLength(9);
  });

  it('una alineación vacía: las 11 quedan genéricas', async () => {
    const { resultado } = await emparejar('4-3-3', []);
    expect(resultado.sinJugador).toHaveLength(11);
  });

  it('un titular sin zona cuenta por su puesto natural y donde está', async () => {
    plantilla.set('libre-9', 'DC');
    const titulares = [...alineacionEn('4-3-3', ['DC-9']), { jugadorId: 'libre-9', x: 55, y: 70, esCapitan: false }];
    const { de } = await emparejar('4-3-3', titulares);
    expect(de('rep-n9')).toMatchObject({ jugadorId: 'libre-9', como: 'mismo-puesto' });
  });
});

describe('la copia de la jugada para la alineación', () => {
  it('cambia cada ficha por su jugador en todas las fases, con su balón y sus recorridos, y pone sus dorsales en las fases', async () => {
    const repertorio = await cargarRepertorio();
    const original = repertorio.jugadas.find((j) => j.nombre === 'Contraataque tras balón parado del rival')!;
    const jugadorDeFicha = new Map(repertorio.fichas.map((f) => [f.id, { jugadorId: `j${f.dorsal + 20}`, esCapitan: f.dorsal === 6 }]));
    // El que hace de DFC derecho (ficha 4) no tiene dorsal: en el nombre de la fase sale su puesto.
    const dorsalDe = (id: string) => (id === 'j24' ? null : Number(id.slice(1)));
    const copia = jugadaDesdeRepertorio(original, repertorio, jugadorDeFicha, dorsalDe);

    expect(copia.id).not.toBe(original.id);
    expect(copia.nombre).toBe(original.nombre);
    expect(copia.descripcion).toBe(original.descripcion);
    expect(copia.vista).toBe(original.vista);
    expect(copia.frames).toHaveLength(original.frames.length);
    copia.frames.forEach((fase, i) => {
      expect(fase.id).not.toBe(original.frames[i]!.id);
      expect(fase.titulares.every((t) => /^j\d+$/.test(t.jugadorId))).toBe(true);
      for (const b of fase.balones) if (b.jugadorPoseedorId) expect(b.jugadorPoseedorId).toMatch(/^j\d+$/);
      for (const r of fase.trayectorias ?? []) if (r.jugadorId) expect(r.jugadorId).toMatch(/^j\d+$/);
    });
    expect(copia.frames.map((f) => f.nombre)).toEqual([
      'Falta lateral del rival',
      'Despeja el DFC',
      'El 30 lanza al 31',
      'El 31 conduce',
      'Centro del 31',
      'Remate del 27',
      'Gol',
    ]);
    // El capitán de la alineación sigue con su brazalete en la jugada.
    expect(copia.frames[0]!.titulares.find((t) => t.jugadorId === 'j26')?.esCapitan).toBe(true);
    // El repertorio no se toca.
    expect(original.frames[1]!.nombre).toBe('Despeja el {4}');
    expect(original.frames[0]!.titulares[0]!.jugadorId).toMatch(/^rep-n/);
  });

  it('en las 14, ninguna referencia a las fichas del repertorio sobrevive (titulares, balón, recorridos de jugadores)', async () => {
    const repertorio = await cargarRepertorio();
    const jugadorDeFicha = new Map(repertorio.fichas.map((f) => [f.id, { jugadorId: `j${f.dorsal}` }]));
    let recorridosDeJugadores = 0;
    for (const jugada of repertorio.jugadas) {
      recorridosDeJugadores += jugada.frames.flatMap((f) => f.trayectorias ?? []).filter((r) => r.jugadorId).length;
      const copia = jugadaDesdeRepertorio(jugada, repertorio, jugadorDeFicha, () => 7);
      expect(JSON.stringify(copia.frames), jugada.nombre).not.toMatch(/rep-n\d/);
      expect(copia.frames.map((f) => f.nombre ?? '').join(' '), jugada.nombre).not.toMatch(/\{\d+\}/);
    }
    expect(recorridosDeJugadores).toBeGreaterThan(0);
  });
});
