import { useMemo } from 'react';
import type { ColorCelda, CuadriculaCampo } from '../../types';
import { claveCelda } from '../../utils/anexoA';
import { ETIQUETAS_CARRILES_5 } from '../../utils/constantes';
import { datosAPantalla, type GeometriaCampo } from '../../utils/coordenadas';

interface CapaCuadriculaProps {
  cuadricula: CuadriculaCampo;
  /** La misma geometría que las fichas: la cuadrícula va pegada al campo, no a la pantalla. */
  geometria: GeometriaCampo;
  interactiva: boolean;
  onPintarCelda: (columna: number, fila: number) => void;
}

const COLOR_CELDA_HEX: Record<ColorCelda, string> = {
  rojo: '#D4111E',
  ambar: '#F59E0B',
  azul: '#3B82F6',
};

/** En porcentaje de la caja: así no hace falta medirla. */
const CAJA_EN_PORCENTAJE = { ancho: 100, alto: 100 };

/**
 * Punto de la rejilla en la caja del campo. Las columnas van a lo ancho del campo
 * (banda a banda: con 5 columnas, del carril del lateral izquierdo al del derecho) y
 * las filas a lo largo de lo que se ve, desde nuestro lado. Pasa por la misma
 * geometría que las fichas: con el campo girado o «Girar 180°», cada celda pintada y
 * cada carril siguen en su sitio del campo.
 */
function enCaja(fraccionCol: number, fraccionFila: number, geometria: GeometriaCampo): { x: number; y: number } {
  const { desde, hasta } = geometria.ventana;
  return datosAPantalla({ x: fraccionCol * 100, y: desde + fraccionFila * (hasta - desde) }, CAJA_EN_PORCENTAJE, geometria);
}

function estiloCelda(col: number, fila: number, columnas: number, filas: number, geometria: GeometriaCampo) {
  const a = enCaja(col / columnas, fila / filas, geometria);
  const b = enCaja((col + 1) / columnas, (fila + 1) / filas, geometria);
  return {
    left: `${Math.min(a.x, b.x)}%`,
    top: `${Math.min(a.y, b.y)}%`,
    width: `${Math.abs(b.x - a.x)}%`,
    height: `${Math.abs(b.y - a.y)}%`,
  };
}

/** Un punto de intersección de la rejilla. */
function estiloPunto(fraccionCol: number, fraccionFila: number, geometria: GeometriaCampo) {
  const p = enCaja(fraccionCol, fraccionFila, geometria);
  return { left: `${p.x}%`, top: `${p.y}%` };
}

export function CapaCuadricula({ cuadricula, geometria, interactiva, onPintarCelda }: CapaCuadriculaProps) {
  const { preset, columnas, filas, opacidad, estiloLinea, mostrarEtiquetas, celdasPintadas } = cuadricula;

  const celdas = useMemo(() => {
    if (preset === 'off' || columnas === 0 || filas === 0) return [];
    const lista: { col: number; fila: number }[] = [];
    for (let c = 0; c < columnas; c++) {
      for (let f = 0; f < filas; f++) lista.push({ col: c, fila: f });
    }
    return lista;
  }, [preset, columnas, filas]);

  // Estilo "puntos" (Fase B): marcas solo en las intersecciones internas de la
  // rejilla, no un borde punteado en cada celda — las celdas siguen existiendo
  // debajo (sin borde) para conservar el clic de pintado.
  const intersecciones = useMemo(() => {
    if (estiloLinea !== 'puntos' || columnas < 2 || filas < 2) return [];
    const lista: { col: number; fila: number }[] = [];
    for (let c = 1; c < columnas; c++) {
      for (let f = 1; f < filas; f++) lista.push({ col: c, fila: f });
    }
    return lista;
  }, [estiloLinea, columnas, filas]);

  if (celdas.length === 0) return null;

  const claseBorde = estiloLinea === 'discontinua' ? 'border-dashed' : estiloLinea === 'puntos' ? '' : 'border-solid';

  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden={!interactiva}>
      {celdas.map(({ col, fila }) => {
        const clave = claveCelda(col, fila);
        const colorPintado = celdasPintadas[clave];
        const etiqueta = mostrarEtiquetas
          ? columnas === 5 && filas === 1
            ? ETIQUETAS_CARRILES_5[col]
            : `Z${fila * columnas + col + 1}`
          : null;
        return (
          <div
            key={clave}
            className={`absolute ${claseBorde} border-white/40 ${interactiva ? 'pointer-events-auto cursor-pointer' : ''}`}
            style={{
              ...estiloCelda(col, fila, columnas, filas, geometria),
              borderWidth: estiloLinea === 'puntos' ? 0 : preset === 'mitades' ? 2 : 1,
              backgroundColor: colorPintado ? COLOR_CELDA_HEX[colorPintado] : 'transparent',
              opacity: colorPintado ? 0.22 : opacidad,
            }}
            onClick={interactiva ? () => onPintarCelda(col, fila) : undefined}
            role={interactiva ? 'button' : undefined}
            aria-label={interactiva ? `Pintar zona ${etiqueta ?? clave}` : undefined}
          >
            {etiqueta && (
              <span className="absolute left-1 top-1 font-display text-[10px] font-bold uppercase tracking-wide text-white/70">
                {etiqueta}
              </span>
            )}
          </div>
        );
      })}
      {intersecciones.map(({ col, fila }) => (
        <span
          key={`punto-${col}-${fila}`}
          className="absolute h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/40"
          style={estiloPunto(col / columnas, fila / filas, geometria)}
        />
      ))}
    </div>
  );
}
