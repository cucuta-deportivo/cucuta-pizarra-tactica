import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import { ObjetoCampoDraggable } from '../components/campo/ObjetoCampoDraggable';
import { EscalaCampoProvider, type EscalaCampo } from '../hooks/useCampoEscala';
import { datosAPantalla, geometriaCampo, pantallaADatos } from '../utils/coordenadas';
import type { ObjetoCampo, VistaCampo } from '../types';

/**
 * F5.6: el ángulo de un objeto se guarda respecto al campo. Con medio campo o
 * tercio girados en horizontal, el objeto se dibuja girado con el campo y el
 * tirador guarda el ángulo sin ese giro.
 */
function escala(vista: VistaCampo): EscalaCampo {
  const geometria = geometriaCampo('horizontal', vista, false);
  const caja = { ancho: 680, alto: 525 };
  return {
    contenedorRef: { current: null },
    ...caja,
    orientacion: geometria.orientacion,
    geometria,
    aPixeles: (p) => datosAPantalla(p, caja, geometria),
    aPorcentaje: (x, y) => pantallaADatos({ x, y }, caja, geometria),
    cajaAPorcentaje: (p) => pantallaADatos(p, caja, geometria),
  };
}

const porteria: ObjetoCampo = { id: 'p1', tipo: 'mini_porteria', x: 50, y: 80, color: 'blanco', rotacion: 0 };

function montar(vista: VistaCampo, onRotar = vi.fn()) {
  render(
    <DndContext>
      <EscalaCampoProvider value={escala(vista)}>
        <ObjetoCampoDraggable objeto={porteria} seleccionado onSeleccionar={() => {}} onRotar={onRotar} onDuplicar={() => {}} />
      </EscalaCampoProvider>
    </DndContext>,
  );
  return onRotar;
}

/** El `rotate(…)` con que se dibuja el icono. */
function giroDibujado(): string {
  const conGiro = [...document.querySelectorAll<HTMLElement>('[style]')].find((e) => e.style.transform.includes('rotate('));
  return conGiro?.style.transform ?? 'sin giro';
}

describe('objetos con el campo girado', () => {
  it('con el campo completo, una miniportería a 0° se dibuja sin girar', () => {
    montar('completo');
    expect(giroDibujado()).toBe('sin giro');
  });

  it('con medio campo girado, la misma miniportería se dibuja a −90°: sigue mirando hacia el mismo lado del campo', () => {
    montar('medio');
    expect(giroDibujado()).toBe('rotate(-90deg)');
  });

  it('el tirador guarda el ángulo respecto al campo, no a la pantalla', () => {
    const onRotar = montar('medio');
    const tirador = screen.getByRole('slider', { name: /Rotar/ });
    fireEvent.pointerDown(tirador, { clientX: 0, clientY: 0 });
    // En jsdom la caja mide 0: el centro es (0, 0). Hacia la derecha de la pantalla son 90°;
    // con el campo girado −90°, respecto al campo son 180°.
    // jsdom no tiene PointerEvent: un MouseEvent con ese tipo sí lleva las coordenadas.
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 0 }));
    window.dispatchEvent(new MouseEvent('pointerup'));
    expect(onRotar).toHaveBeenLastCalledWith(180);
  });
});
