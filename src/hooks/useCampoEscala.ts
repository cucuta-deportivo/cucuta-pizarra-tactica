import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Orientacion } from '../types';
import { datosAPantalla, pantallaADatos, type GeometriaCampo, type PuntoPct, type PuntoPx } from '../utils/coordenadas';

export interface EscalaCampo {
  /** Mutable a propósito: Campo asigna aquí el nodo del contenedor del campo que renderiza. */
  contenedorRef: MutableRefObject<HTMLDivElement | null>;
  ancho: number;
  alto: number;
  /** Orientación del dibujo (con medio campo o tercio en horizontal, ya girado: vertical). */
  orientacion: Orientacion;
  /** Cómo se dibuja el campo: recorte, giro e inversiones (ver `geometriaCampo`). */
  geometria: GeometriaCampo;
  /** Único punto de conversión porcentaje -> píxeles del contenedor del campo. */
  aPixeles: (punto: PuntoPct) => PuntoPx;
  /** Único punto de conversión de coordenadas de pantalla (clientX/Y) -> porcentaje. */
  aPorcentaje: (clienteX: number, clienteY: number) => PuntoPct;
  /** Lo mismo desde píxeles ya relativos a la caja del campo (el final de un arrastre). */
  cajaAPorcentaje: (punto: PuntoPx) => PuntoPct;
}

const EscalaCampoContext = createContext<EscalaCampo | null>(null);
export const EscalaCampoProvider = EscalaCampoContext.Provider;

export function useProveerEscalaCampo(geometria: GeometriaCampo): EscalaCampo {
  const contenedorRef = useRef<HTMLDivElement | null>(null);
  const [dimensiones, setDimensiones] = useState({ ancho: 0, alto: 0 });

  useEffect(() => {
    const el = contenedorRef.current;
    if (!el) return;
    const observador = new ResizeObserver((entradas) => {
      const entrada = entradas[0];
      if (!entrada) return;
      setDimensiones({ ancho: entrada.contentRect.width, alto: entrada.contentRect.height });
    });
    observador.observe(el);
    setDimensiones({ ancho: el.clientWidth, alto: el.clientHeight });
    return () => observador.disconnect();
  }, []);

  // FA4 "girar la pizarra 180°" y F5.6 (medio campo y tercio girados en horizontal)
  // se aplican sobre las coordenadas en este único punto, no como transform CSS: así
  // el resto del árbol (incluidas las etiquetas de texto) nunca se dibuja al revés,
  // tal como exige el pliego.
  const aPixeles = useCallback((punto: PuntoPct) => datosAPantalla(punto, dimensiones, geometria), [dimensiones, geometria]);

  const cajaAPorcentaje = useCallback((punto: PuntoPx) => pantallaADatos(punto, dimensiones, geometria), [dimensiones, geometria]);

  const aPorcentaje = useCallback(
    (clienteX: number, clienteY: number) => {
      const el = contenedorRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      return cajaAPorcentaje({ x: clienteX - rect.left, y: clienteY - rect.top });
    },
    [cajaAPorcentaje],
  );

  return useMemo(
    () => ({
      contenedorRef,
      ancho: dimensiones.ancho,
      alto: dimensiones.alto,
      orientacion: geometria.orientacion,
      geometria,
      aPixeles,
      aPorcentaje,
      cajaAPorcentaje,
    }),
    [dimensiones, geometria, aPixeles, aPorcentaje, cajaAPorcentaje],
  );
}

export function useEscalaCampo(): EscalaCampo {
  const contexto = useContext(EscalaCampoContext);
  if (!contexto) throw new Error('useEscalaCampo debe usarse dentro de <Campo>.');
  return contexto;
}

/**
 * Igual que `useEscalaCampo`, pero devuelve `null` en lugar de reventar cuando
 * no hay un `<Campo>` alrededor. Es para los dibujos estáticos del campo (la
 * comparación de alineaciones, por ejemplo), que pintan la cancha sin que haya
 * nada arrastrable y por tanto sin contenedor que medir. Lo que necesita la
 * escala de verdad debe seguir usando `useEscalaCampo`, para que avise si
 * alguien lo coloca donde no toca.
 */
export function useEscalaCampoOpcional(): EscalaCampo | null {
  return useContext(EscalaCampoContext);
}
