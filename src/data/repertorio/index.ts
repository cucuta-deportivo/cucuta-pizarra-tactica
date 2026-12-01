import type { FrameTactico, PaletaRival, Posicion, TipoEasing, VistaCampo } from '../../types';

/**
 * F5.4c: el repertorio del club, 14 jugadas de solo lectura que van dentro de la
 * app. Nuestro equipo es un 4-3-3 de fichas genéricas (número y puesto); al usar
 * una jugada, cada ficha pasa al jugador de la alineación que hace ese puesto
 * (ver `utils/repertorio`). El rival lleva su numeración clásica.
 *
 * Los datos (`repertorio.json`) salen del generador local del repertorio. Los
 * nombres de las fases llevan huecos con el número de la ficha («Despeja el {4}»):
 * al usar la jugada se rellenan con el dorsal de quien hace ese puesto.
 */

/** Una ficha nuestra del repertorio: su puesto y su zona en el 4-3-3, y su número clásico. */
export interface FichaRepertorio {
  id: string;
  dorsal: number;
  posicion: Posicion;
  zona: string;
}

export interface JugadaRepertorio {
  id: string;
  nombre: string;
  /** Para agruparlas en la lista: Contraataques, Tiros libres, Córners… */
  categoria: string;
  descripcion: string;
  vista: VistaCampo;
  easing?: TipoEasing;
  frames: FrameTactico[];
}

export interface Repertorio {
  version: 1;
  /** La formación de nuestras fichas en todas las jugadas. */
  formacionId: string;
  fichas: FichaRepertorio[];
  rival: { formacionId: string; paleta: PaletaRival };
  jugadas: JugadaRepertorio[];
}

let enCurso: Promise<Repertorio> | null = null;

/**
 * Se carga solo al abrir el repertorio: va en un trozo aparte, así que el arranque
 * de la app no crece. El service worker guarda todos los archivos de la app al
 * instalarla, este también: funciona sin internet. Si falla (sin conexión antes
 * de haberse guardado), se puede volver a intentar.
 */
export function cargarRepertorio(): Promise<Repertorio> {
  enCurso ??= import('./repertorio.json')
    .then((modulo) => modulo.default as unknown as Repertorio)
    .catch((error: unknown) => {
      enCurso = null;
      throw error;
    });
  return enCurso;
}
