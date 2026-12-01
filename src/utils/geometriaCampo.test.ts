import { describe, expect, it } from 'vitest';
import { datosAPantalla, geometriaCampo, medidasCampo, pantallaADatos } from './coordenadas';
import type { Orientacion, VistaCampo } from '../types';

/**
 * F5.6: un solo cálculo de cómo se dibuja el campo. En horizontal, medio campo y
 * tercio van girados 90° (portería rival arriba, lateral izquierdo a la izquierda);
 * el recorte se aplica sobre los datos, así que con «Girar 180°» se sigue viendo el
 * extremo de ataque.
 */
const caja = { ancho: 680, alto: 525 };

describe('geometría del campo', () => {
  it('el campo completo, en horizontal y en vertical, se dibuja como siempre', () => {
    const h = geometriaCampo('horizontal', 'completo', false);
    expect(h).toMatchObject({ orientacion: 'horizontal', girada: false, giroGrados: 0 });
    expect(datosAPantalla({ x: 30, y: 90 }, { ancho: 800, alto: 500 }, h)).toEqual({ x: 720, y: 150 });
    const v = geometriaCampo('vertical', 'completo', false);
    expect(datosAPantalla({ x: 25, y: 75 }, { ancho: 320, alto: 560 }, v)).toEqual({ x: 80, y: 420 });
    expect(medidasCampo(h)).toEqual({ ancho: 105, alto: 68 });
  });

  it('en horizontal, medio campo va girado: portería rival arriba, lateral izquierdo a la izquierda', () => {
    const g = geometriaCampo('horizontal', 'medio', false);
    expect(g).toMatchObject({ orientacion: 'vertical', girada: true, giroGrados: -90 });
    expect(medidasCampo(g)).toEqual({ ancho: 68, alto: 52.5 });
    expect(datosAPantalla({ x: 50, y: 100 }, caja, g)).toEqual({ x: 340, y: 0 }); // portería rival, arriba
    expect(datosAPantalla({ x: 50, y: 50 }, caja, g)).toEqual({ x: 340, y: 525 }); // línea de medio campo, abajo
    expect(datosAPantalla({ x: 0, y: 75 }, caja, g).x).toBe(0); // banda izquierda, a la izquierda
    expect(datosAPantalla({ x: 100, y: 75 }, caja, g).x).toBe(680);
  });

  it('el tercio también va girado; en vertical, el recorte no gira', () => {
    const tercio = medidasCampo(geometriaCampo('horizontal', 'tercio', false));
    expect(tercio.ancho).toBe(68);
    expect(tercio.alto).toBeCloseTo(35, 9);
    expect(geometriaCampo('vertical', 'medio', false)).toMatchObject({ orientacion: 'vertical', girada: false, invertirLargo: false });
  });

  it('con «Girar 180°», medio campo sigue enseñando el ataque, no nuestra mitad', () => {
    for (const orientacion of ['horizontal', 'vertical'] as Orientacion[]) {
      const g = geometriaCampo(orientacion, 'medio', true);
      const dentro = (p: { x: number; y: number }) => p.x >= 0 && p.x <= caja.ancho && p.y >= 0 && p.y <= caja.alto;
      expect(dentro(datosAPantalla({ x: 50, y: 90 }, caja, g))).toBe(true); // cerca de la portería rival
      expect(dentro(datosAPantalla({ x: 50, y: 20 }, caja, g))).toBe(false); // nuestra área
    }
  });

  it('girado y con «Girar 180°»: la portería rival abajo y el lateral izquierdo a la derecha', () => {
    const g = geometriaCampo('horizontal', 'medio', true);
    expect(datosAPantalla({ x: 50, y: 100 }, caja, g).y).toBe(525);
    expect(datosAPantalla({ x: 0, y: 75 }, caja, g).x).toBe(680);
  });

  it('ida y vuelta sin pérdida en todas las combinaciones', () => {
    const orientaciones: Orientacion[] = ['horizontal', 'vertical'];
    const vistas: VistaCampo[] = ['completo', 'medio', 'tercio'];
    for (const orientacion of orientaciones)
      for (const vista of vistas)
        for (const rotado of [false, true]) {
          const g = geometriaCampo(orientacion, vista, rotado);
          for (const punto of [{ x: 12.5, y: 88 }, { x: 70, y: 95.5 }, { x: 50, y: 100 }]) {
            const vuelta = pantallaADatos(datosAPantalla(punto, caja, g), caja, g);
            expect(vuelta.x).toBeCloseTo(punto.x, 9);
            expect(vuelta.y).toBeCloseTo(punto.y, 9);
          }
        }
  });

  it('soltar fuera de la caja deja el punto en el borde de lo que se ve', () => {
    const g = geometriaCampo('horizontal', 'medio', false);
    expect(pantallaADatos({ x: -40, y: 9999 }, caja, g)).toEqual({ x: 0, y: 50 });
  });
});
