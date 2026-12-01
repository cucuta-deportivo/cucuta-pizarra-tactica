import { describe, expect, it } from 'vitest';
import { cargarRepertorio } from '../data/repertorio';
import { obtenerFormacion } from '../data/formaciones';

/** F5.4c: los datos del repertorio del club, tal como van dentro de la app. */
describe('repertorio del club: los datos', () => {
  it('14 jugadas de solo lectura, con nombre, descripción, categoría y vista', async () => {
    const repertorio = await cargarRepertorio();
    expect(repertorio.version).toBe(1);
    expect(repertorio.jugadas).toHaveLength(14);
    expect(new Set(repertorio.jugadas.map((j) => j.id)).size).toBe(14);
    for (const jugada of repertorio.jugadas) {
      expect(jugada.nombre.length).toBeGreaterThan(0);
      expect(jugada.nombre.length).toBeLessThanOrEqual(60); // lo que deja escribir el nombre de una jugada
      expect(jugada.descripcion.length).toBeGreaterThan(50);
      expect(jugada.descripcion.length).toBeLessThanOrEqual(500); // lo que deja escribir la descripción
      expect(['Contraataques', 'Saque inicial', 'Tiros libres', 'Córners', 'Saques de banda', 'Robo y presión']).toContain(jugada.categoria);
      expect(['completo', 'medio', 'tercio']).toContain(jugada.vista);
      expect(jugada.frames.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('las 11 fichas son un 4-3-3: cada una en una zona de esa formación, con su mismo puesto', async () => {
    const repertorio = await cargarRepertorio();
    const formacion = obtenerFormacion(repertorio.formacionId)!;
    expect(repertorio.fichas).toHaveLength(11);
    for (const ficha of repertorio.fichas) {
      const zona = formacion.zonas.find((z) => z.id === ficha.zona);
      expect(zona?.posicion, ficha.id).toBe(ficha.posicion);
    }
    expect(new Set(repertorio.fichas.map((f) => f.zona)).size).toBe(11);
  });

  it('cada fase usa solo esas fichas (también el balón y los recorridos) y el rival lleva dorsal y puesto', async () => {
    const repertorio = await cargarRepertorio();
    const ids = new Set(repertorio.fichas.map((f) => f.id));
    for (const jugada of repertorio.jugadas)
      for (const fase of jugada.frames) {
        expect(fase.titulares).toHaveLength(11);
        for (const t of fase.titulares) expect(ids.has(t.jugadorId), `${jugada.nombre}: ${t.jugadorId}`).toBe(true);
        for (const b of fase.balones) if (b.jugadorPoseedorId) expect(ids.has(b.jugadorPoseedorId)).toBe(true);
        for (const r of fase.trayectorias ?? []) if (r.jugadorId) expect(ids.has(r.jugadorId)).toBe(true);
        expect(fase.jugadoresRival).toHaveLength(11);
        for (const r of fase.jugadoresRival) {
          expect(r.dorsal).toBeGreaterThan(0);
          expect(r.posicion.length).toBeGreaterThan(0);
        }
      }
  });

  it('los nombres de las fases no citan dorsales sueltos: llevan un hueco por cada ficha nombrada', async () => {
    const repertorio = await cargarRepertorio();
    const dorsales = new Set(repertorio.fichas.map((f) => f.dorsal));
    for (const jugada of repertorio.jugadas)
      for (const fase of jugada.frames) {
        const nombre = fase.nombre ?? '';
        expect(nombre, `${jugada.nombre}: «${nombre}»`).not.toMatch(/\b(el|al|del)\s\d/i);
        for (const [, n] of nombre.matchAll(/\{(\d+)\}/g)) expect(dorsales.has(Number(n)), `${jugada.nombre}: «${nombre}»`).toBe(true);
      }
  });
});
