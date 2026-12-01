import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { LineasCampo } from '../components/campo/LineasCampo';
import { geometriaCampo } from '../utils/coordenadas';
import type { Orientacion, VistaCampo } from '../types';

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
