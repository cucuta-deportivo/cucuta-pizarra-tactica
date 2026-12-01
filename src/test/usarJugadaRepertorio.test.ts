import { beforeEach, describe, expect, it } from 'vitest';
import { sembrarPlantilla } from './fixturePlantilla';
import { useAlineacionStore } from '../store/alineacionStore';
import { useUiStore } from '../store/uiStore';
import { obtenerFormacion } from '../data/formaciones';
import { cargarRepertorio, type Repertorio } from '../data/repertorio';
import type { Alineacion } from '../types';

/**
 * F5.4c: «Usar jugada» copia una jugada del repertorio como una jugada más de la
 * alineación abierta, con sus jugadores (cada ficha, a quien hace su puesto), la
 * abre, activa el rival si no está a la vista y se deshace de una vez.
 */
const estado = () => useAlineacionStore.getState();
const doc = () => estado().historial.presente;
const ultimoAviso = () => useUiStore.getState().toasts.at(-1);

// Plantilla de prueba: test-01 POR, 02 LD, 03 LI, 04 y 05 DFC, 06 MCD, 07 y 08 MC, 09 DC, 10 MCO, 11 EI, 12 ED, 13 SD, 14 DFC.
const EN_ZONA: Record<string, string> = {
  'POR-0': 'test-01', 'LI-1': 'test-03', 'DFC-2': 'test-04', 'DFC-3': 'test-05', 'LD-4': 'test-02', 'MCD-5': 'test-06',
  'MC-6': 'test-07', 'MC-7': 'test-08', 'EI-8': 'test-11', 'DC-9': 'test-09', 'ED-10': 'test-12',
};

/** Un 4-3-3 con cada uno en la zona de su puesto, menos las zonas de `sinZona`. */
function alineacion433(sinZona: string[] = []): void {
  estado().nuevaAlineacion('Prueba repertorio');
  for (const zona of obtenerFormacion('4-3-3')!.zonas) {
    if (!sinZona.includes(zona.id)) estado().asignarJugador(zona.id, zona.x, zona.y, EN_ZONA[zona.id]!);
  }
}

let repertorio: Repertorio;
const jugada = (nombre: string) => repertorio.jugadas.find((j) => j.nombre === nombre)!;

beforeEach(async () => {
  repertorio = await cargarRepertorio();
  sembrarPlantilla();
  useUiStore.setState({ toasts: [] });
  useAlineacionStore.setState({ alineacionSoloLectura: null });
});

describe('usar una jugada del repertorio', () => {
  it('en un 4-3-3 completo: se añade y se abre, con sus jugadores, sus dorsales, su descripción y su vista', () => {
    alineacion433();
    const original = jugada('Contraataque tras balón parado del rival');
    estado().usarJugadaDelRepertorio(original, repertorio);

    const abierta = doc().secuencia!;
    expect(abierta.nombre).toBe(original.nombre);
    expect(abierta.descripcion).toBe(original.descripcion);
    expect(abierta.frames).toHaveLength(original.frames.length);
    const nuestros = new Set(Object.values(EN_ZONA));
    for (const fase of abierta.frames) expect(fase.titulares.every((t) => nuestros.has(t.jugadorId))).toBe(true);
    // El DFC derecho (ficha 4) es el 5; el interior izquierdo (ficha 10), el 7; el EI, el 11.
    expect(abierta.frames.map((f) => f.nombre)).toEqual(['Falta lateral del rival', 'Despeja el 5', 'El 7 lanza al 11', 'El 11 conduce', 'Centro del 11', 'Remate del 12', 'Gol']);
    // Cada uno con su zona de la alineación: ninguna sale como vacía mientras se ve.
    expect(abierta.frames[0]!.titulares.every((t) => EN_ZONA[t.zonaOrigenId ?? ''] === t.jugadorId)).toBe(true);
    expect(doc().jugadoresPersonalizados).toHaveLength(0);
    expect(ultimoAviso()?.mensaje).toBe('«Contraataque tras balón parado del rival» añadida a tus jugadas.');
  });

  it('los balones parados se abren en medio campo', () => {
    alineacion433();
    estado().usarJugadaDelRepertorio(jugada('Córner a favor · primer palo'), repertorio);
    expect(doc().cancha.vista).toBe('medio');
  });

  it('sin rival, lo activa (azul, «Ambos») sin mover a nadie de la pizarra', () => {
    alineacion433();
    const pizarra = JSON.parse(JSON.stringify(doc().titulares)) as Alineacion['titulares'];
    expect(doc().rival).toBeNull();
    estado().usarJugadaDelRepertorio(jugada('Contraataque normal'), repertorio);
    expect(doc().rival).toMatchObject({ visible: true, modoVista: 'ambos', paleta: 'azul', formacionId: '4-4-2' });
    expect(doc().rival!.jugadores).toHaveLength(11); // los de la fase que se ve
    estado().cerrarJugada();
    expect(doc().titulares).toEqual(pizarra);
  });

  it('con el rival oculto, lo pone a la vista', () => {
    alineacion433();
    estado().activarRival('4-4-2');
    estado().actualizarRival({ visible: false });
    estado().usarJugadaDelRepertorio(jugada('Contraataque normal'), repertorio);
    expect(doc().rival!.visible).toBe(true);
  });

  it('un Deshacer lo quita todo: la jugada, el rival y las fichas genéricas', () => {
    alineacion433(['LD-4']);
    const antes = doc();
    estado().usarJugadaDelRepertorio(jugada('Contraataque normal'), repertorio);
    expect(doc().secuencia).not.toBeNull();
    estado().deshacer();
    expect(doc()).toEqual(antes);
  });

  it('si falta un jugador y no hay nadie en el banquillo, queda una ficha genérica con su número y puesto, y el aviso lo dice', () => {
    alineacion433(['LD-4', 'EI-8']);
    estado().usarJugadaDelRepertorio(jugada('Saque de banda · ataque'), repertorio);
    const genericas = doc().jugadoresPersonalizados;
    expect(genericas.map((j) => [j.dorsal, j.posicionNatural])).toEqual([
      [2, 'LD'],
      [11, 'EI'],
    ]);
    const ids = new Set(genericas.map((j) => j.id));
    expect(doc().secuencia!.frames[0]!.titulares.filter((t) => ids.has(t.jugadorId))).toHaveLength(2);
    expect(ultimoAviso()).toMatchObject({ fijo: true });
    expect(ultimoAviso()!.mensaje).toContain('Sin jugador para LD, EI: quedan como fichas genéricas.');
  });

  it('en una alineación sin jugadores, la jugada queda entera con fichas genéricas y el aviso lo resume', () => {
    estado().nuevaAlineacion('Vacía');
    estado().usarJugadaDelRepertorio(jugada('Tiro libre a favor · frontal'), repertorio);
    expect(doc().jugadoresPersonalizados).toHaveLength(11);
    expect(doc().secuencia!.frames[0]!.titulares).toHaveLength(11);
    expect(ultimoAviso()!.mensaje).toBe(
      '«Tiro libre a favor · frontal» añadida a tus jugadas. Esta alineación no tiene jugadores: la jugada queda con fichas genéricas (número y puesto). Cámbialas por los tuyos con «Cambiar por…».',
    );
  });

  it('primero el banquillo: el SD hace de DC y el aviso lo dice', () => {
    alineacion433(['DC-9']);
    estado().enviarABanquillo('test-13');
    estado().usarJugadaDelRepertorio(jugada('Contraataque normal'), repertorio);
    expect(doc().jugadoresPersonalizados).toHaveLength(0);
    expect(doc().secuencia!.frames.at(-2)!.titulares.some((t) => t.jugadorId === 'test-13')).toBe(true);
    expect(ultimoAviso()!.mensaje).toContain('Entran del banquillo: DC: 13 Apellido13 (SD).');
    expect(ultimoAviso()!.mensaje).not.toContain('Hacen otro puesto');
  });

  it('de solo lectura, no hace nada', () => {
    alineacion433();
    const antes = doc();
    useAlineacionStore.setState({ alineacionSoloLectura: { formato: 99 } as unknown as Alineacion });
    estado().usarJugadaDelRepertorio(jugada('Contraataque normal'), repertorio);
    expect(doc()).toBe(antes);
  });
});
