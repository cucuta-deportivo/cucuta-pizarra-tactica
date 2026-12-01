import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { sembrarPlantilla } from './fixturePlantilla';
import { VentanaJugadas } from '../components/pizarra/VentanaJugadas';
import { useAlineacionStore } from '../store/alineacionStore';
import { useReproduccionStore } from '../store/reproduccionStore';
import { useUiStore } from '../store/uiStore';
import { obtenerFormacion } from '../data/formaciones';
import { usePlantillaStore } from '../store/plantillaStore';
import type { Alineacion } from '../types';

/** F5.4c: el repertorio del club, dentro de la ventana Jugadas. */
const estado = () => useAlineacionStore.getState();
const doc = () => estado().historial.presente;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  sembrarPlantilla();
  useUiStore.setState({ toasts: [], ventanaJugadasAbierta: false });
  useReproduccionStore.setState({ reproduciendo: false, previsualizando: false, grabando: false, indiceFrame: 0, tiempoMs: 0 });
  useAlineacionStore.setState({ alineacionSoloLectura: null });
  estado().nuevaAlineacion('Repertorio');
  const zona = obtenerFormacion(doc().formacionId)!.zonas[0]!;
  estado().asignarJugador(zona.id, zona.x, zona.y, usePlantillaStore.getState().jugadores[0]!.id);
});

async function abrirRepertorio(onCerrar = vi.fn()) {
  render(<VentanaJugadas abierto onCerrar={onCerrar} />);
  fireEvent.click(screen.getByRole('button', { name: '📚 Repertorio del club' }));
  await screen.findByRole('region', { name: 'Repertorio del club' });
  return onCerrar;
}

describe('repertorio del club en la ventana Jugadas', () => {
  it('enseña las 14, agrupadas, con su número de fases, su vista y su descripción', async () => {
    await abrirRepertorio();
    expect(screen.getByRole('dialog', { name: '📚 Repertorio del club' })).toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'Repertorio del club' });
    expect(within(region).getAllByRole('listitem')).toHaveLength(14);
    const grupos = within(region).getAllByRole('heading').map((h) => h.textContent);
    expect(grupos).toEqual(['Contraataques', 'Saque inicial', 'Tiros libres', 'Córners', 'Saques de banda', 'Robo y presión']);
    const corner = within(region).getByRole('listitem', { name: 'Córner a favor · primer palo' });
    expect(within(corner).getByText('4 fases')).toBeInTheDocument();
    expect(within(corner).getByText('Medio campo')).toBeInTheDocument();
    expect(within(corner).getByText(/^Córner desde la derecha al primer palo/)).toBeInTheDocument();
  });

  it('«Usar jugada» la añade a la alineación, la abre y cierra la ventana', async () => {
    const onCerrar = await abrirRepertorio();
    fireEvent.click(screen.getByRole('button', { name: 'Usar «Córner a favor · primer palo»' }));
    expect(doc().secuencia?.nombre).toBe('Córner a favor · primer palo');
    expect(doc().secuencia?.descripcion).toMatch(/^Córner desde la derecha/);
    expect(onCerrar).toHaveBeenCalled();
  });

  it('«← Jugadas» vuelve a las jugadas de la alineación', async () => {
    await abrirRepertorio();
    fireEvent.click(screen.getByRole('button', { name: '← Jugadas' }));
    expect(screen.getByRole('dialog', { name: '🎬 Jugadas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '＋ Nueva jugada' })).toBeInTheDocument();
  });

  it('de solo lectura, se ven pero no se pueden usar', async () => {
    useAlineacionStore.setState({ alineacionSoloLectura: { formato: 99 } as unknown as Alineacion });
    await abrirRepertorio();
    expect(screen.getByRole('button', { name: 'Usar «Contraataque normal»' })).toBeDisabled();
  });
});
