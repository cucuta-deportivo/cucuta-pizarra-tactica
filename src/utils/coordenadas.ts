import type { Orientacion, VistaCampo } from '../types';
import { ANCHO_CAMPO_M, LARGO_CAMPO_M } from './constantes';

export interface DimensionesPx {
  ancho: number;
  alto: number;
}

export interface PuntoPx {
  x: number;
  y: number;
}

export interface PuntoPct {
  x: number;
  y: number;
}

/** Ventana visible del eje de longitud del campo (dato "y", 0=portería propia, 100=portería rival), para FA5 "Vista". */
export interface VentanaRecorte {
  desde: number;
  hasta: number;
}

export const VENTANA_CAMPO_COMPLETO: VentanaRecorte = { desde: 0, hasta: 100 };

function limitar(valor: number, minimo: number, maximo: number): number {
  return Math.min(maximo, Math.max(minimo, valor));
}

/** Lo que se ve del largo en cada vista: siempre el extremo de ataque. */
export function ventanaDeVista(vista: VistaCampo): VentanaRecorte {
  if (vista === 'medio') return { desde: 50, hasta: 100 };
  if (vista === 'tercio') return { desde: 200 / 3, hasta: 100 };
  return VENTANA_CAMPO_COMPLETO;
}

/**
 * Cómo se dibuja el campo en pantalla. Es el único cálculo: lo usan las líneas,
 * las fichas, los dibujos, el arrastre y la exportación, para que nada se descuadre.
 *
 * - En horizontal el largo (dato "y") va de izquierda a derecha y el ancho (dato "x")
 *   de arriba abajo; en vertical, el ancho de izquierda a derecha y el largo de arriba abajo.
 * - El recorte (medio campo, tercio) se aplica sobre los datos, antes de girar: con
 *   «Girar 180°» se sigue viendo el extremo de ataque, no nuestra mitad.
 * - F5.6: en horizontal, medio campo y tercio se dibujan girados 90° (en vertical, con el
 *   largo al revés): la portería rival arriba y el lateral izquierdo a la izquierda. Así el
 *   recorte, que es más ancho que largo, aprovecha la pantalla apaisada.
 */
export interface GeometriaCampo {
  /** Orientación del dibujo (ya girado), no la elegida. */
  orientacion: Orientacion;
  /** Lo que se ve del largo, en datos. */
  ventana: VentanaRecorte;
  /** El largo va al revés en pantalla. */
  invertirLargo: boolean;
  /** El ancho va al revés en pantalla. */
  invertirAncho: boolean;
  /** Medio campo o tercio girados 90° en horizontal (F5.6). */
  girada: boolean;
  /** Grados que se suman a un ángulo guardado (el de un objeto) para dibujarlo: con el campo girado, gira con él. */
  giroGrados: number;
}

export function geometriaCampo(orientacion: Orientacion, vista: VistaCampo, rotado180: boolean): GeometriaCampo {
  const girada = orientacion === 'horizontal' && vista !== 'completo';
  return {
    orientacion: girada ? 'vertical' : orientacion,
    ventana: ventanaDeVista(vista),
    invertirLargo: rotado180 !== girada,
    invertirAncho: rotado180,
    girada,
    giroGrados: girada ? -90 : 0,
  };
}

/** Sin girar ni invertir: lo que hacían `porcentajeAPixeles` y `pixelesAPorcentaje` (vistas estáticas, pruebas). */
function geometriaSimple(orientacion: Orientacion, ventana: VentanaRecorte): GeometriaCampo {
  return { orientacion, ventana, invertirLargo: false, invertirAncho: false, girada: false, giroGrados: 0 };
}

/** Metros que mide la caja del campo en pantalla (lo que se ve, ya girado): su proporción. */
export function medidasCampo(geometria: GeometriaCampo): { ancho: number; alto: number } {
  const largo = (LARGO_CAMPO_M * (geometria.ventana.hasta - geometria.ventana.desde || 100)) / 100;
  return geometria.orientacion === 'vertical' ? { ancho: ANCHO_CAMPO_M, alto: largo } : { ancho: largo, alto: ANCHO_CAMPO_M };
}

/**
 * De un punto de datos (0-100) a píxeles de la caja del campo. Los puntos fuera
 * del recorte caen fuera de la caja (píxeles negativos o mayores que el tamaño): es
 * intencional, la caja los recorta con `overflow: hidden`.
 */
export function datosAPantalla(punto: PuntoPct, dimensiones: DimensionesPx, geometria: GeometriaCampo): PuntoPx {
  const { ancho, alto } = dimensiones;
  const { ventana } = geometria;
  const rango = ventana.hasta - ventana.desde || 100;
  const enAncho = punto.x / 100;
  const enLargo = (punto.y - ventana.desde) / rango;
  const fAncho = geometria.invertirAncho ? 1 - enAncho : enAncho;
  const fLargo = geometria.invertirLargo ? 1 - enLargo : enLargo;
  return geometria.orientacion === 'vertical' ? { x: fAncho * ancho, y: fLargo * alto } : { x: fLargo * ancho, y: fAncho * alto };
}

/** De píxeles de la caja del campo a datos (0-100), limitado al campo. La inversa de `datosAPantalla`. */
export function pantallaADatos(punto: PuntoPx, dimensiones: DimensionesPx, geometria: GeometriaCampo): PuntoPct {
  const { ancho, alto } = dimensiones;
  if (ancho === 0 || alto === 0) return { x: 0, y: 0 };
  const { ventana } = geometria;
  const rango = ventana.hasta - ventana.desde || 100;
  const vertical = geometria.orientacion === 'vertical';
  const fAncho = limitar(vertical ? punto.x / ancho : punto.y / alto, 0, 1);
  const fLargo = limitar(vertical ? punto.y / alto : punto.x / ancho, 0, 1);
  const enAncho = geometria.invertirAncho ? 1 - fAncho : fAncho;
  const enLargo = geometria.invertirLargo ? 1 - fLargo : fLargo;
  return { x: limitar(enAncho * 100, 0, 100), y: limitar(ventana.desde + enLargo * rango, 0, 100) };
}

/** `datosAPantalla` sin girar ni invertir. */
export function porcentajeAPixeles(
  punto: PuntoPct,
  dimensiones: DimensionesPx,
  orientacion: Orientacion,
  ventana: VentanaRecorte = VENTANA_CAMPO_COMPLETO,
): PuntoPx {
  return datosAPantalla(punto, dimensiones, geometriaSimple(orientacion, ventana));
}

/** `pantallaADatos` sin girar ni invertir. */
export function pixelesAPorcentaje(
  punto: PuntoPx,
  dimensiones: DimensionesPx,
  orientacion: Orientacion,
  ventana: VentanaRecorte = VENTANA_CAMPO_COMPLETO,
): PuntoPct {
  return pantallaADatos(punto, dimensiones, geometriaSimple(orientacion, ventana));
}

export function distancia(a: PuntoPx, b: PuntoPx): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
