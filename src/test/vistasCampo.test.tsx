import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { LineasCampo } from '../components/campo/LineasCampo';
import { CapaCuadricula } from '../components/campo/CapaCuadricula';
import { geometriaCampo } from '../utils/coordenadas';
import { cuadriculaVacia } from '../utils/anexoA';
import type { CuadriculaCampo, Orientacion, VistaCampo } from '../types';

/**
 * F5.6: las líneas del campo siguen la misma geometría que las fichas. El recorte
 * enseña siempre el extremo de ataque, también con el largo invertido («Girar 180°»
 * o medio campo y tercio girados en horizontal).
 */
function viewBox(orientacion: Orientacion, vista: VistaCampo, rotado180: boolean): string | null {
  const g = geometriaCampo(orientacion, vista, rotado180);
  const { container } = render(<LineasCampo orientacion={g.orientacion} ventana={g.ventana} invertirLargo={g.invertirLargo} />);
  return container.querySelector('svg')!.getAttribute('viewBox');
}

describe('líneas del campo con medio campo', () => {
  it('en horizontal, giradas: 68 m de ancho por 52,5 de alto, con la portería rival arriba', () => {
    // Largo invertido: la portería rival (v = 105) pasa a v = 0, arriba del todo.
    expect(viewBox('horizontal', 'medio', false)).toBe('0 0 68 52.5');
  });

  it('en vertical, sin girar, como siempre', () => {
    expect(viewBox('vertical', 'medio', false)).toBe('0 52.5 68 52.5');
  });

  it('con «Girar 180°» se ve el extremo de ataque, no nuestra mitad', () => {
    // En vertical girado, la portería rival queda arriba (v invertida de 0 a 52,5).
    expect(viewBox('vertical', 'medio', true)).toBe('0 0 68 52.5');
    // Girada y con «Girar 180°», la portería rival vuelve abajo.
    expect(viewBox('horizontal', 'medio', true)).toBe('0 52.5 68 52.5');
  });
});

/** Estilo (left, top, width, height en %) de la celda de esa columna y fila. */
function celda(cuadricula: CuadriculaCampo, orientacion: Orientacion, vista: VistaCampo, rotado180: boolean, col: number, fila: number) {
  const { container } = render(
    <CapaCuadricula cuadricula={cuadricula} geometria={geometriaCampo(orientacion, vista, rotado180)} interactiva onPintarCelda={() => {}} />,
  );
  const indice = col * cuadricula.filas + fila; // se pintan por columnas
  const el = container.querySelectorAll<HTMLElement>('div.absolute.inset-0 > div')[indice]!;
  const n = (v: string) => Math.round(parseFloat(v) * 100) / 100;
  return { left: n(el.style.left), top: n(el.style.top), width: n(el.style.width), height: n(el.style.height), texto: el.textContent };
}

describe('cuadrícula pegada al campo', () => {
  const carriles: CuadriculaCampo = { ...cuadriculaVacia(), preset: 'carriles-5', columnas: 5, filas: 1, mostrarEtiquetas: true };
  const tercios: CuadriculaCampo = { ...cuadriculaVacia(), preset: 'tercios', columnas: 1, filas: 3 };

  it('en horizontal, sin girar, como siempre: el carril LI arriba y el primer tercio a la izquierda', () => {
    expect(celda(carriles, 'horizontal', 'completo', false, 0, 0)).toMatchObject({ left: 0, top: 0, width: 100, height: 20, texto: 'LI' });
    expect(celda(tercios, 'horizontal', 'completo', false, 0, 0)).toMatchObject({ left: 0, top: 0, width: 33.33, height: 100 });
  });

  it('con medio campo girado: el carril LI a la izquierda y el primer tercio (nuestro lado) abajo', () => {
    expect(celda(carriles, 'horizontal', 'medio', false, 0, 0)).toMatchObject({ left: 0, top: 0, width: 20, height: 100, texto: 'LI' });
    expect(celda(tercios, 'horizontal', 'medio', false, 0, 0)).toMatchObject({ left: 0, top: 66.67, width: 100, height: 33.33 });
  });

  it('con «Girar 180°», el carril LI pasa al otro lado, como los jugadores', () => {
    expect(celda(carriles, 'horizontal', 'completo', true, 0, 0)).toMatchObject({ top: 80, height: 20, texto: 'LI' });
  });
});
