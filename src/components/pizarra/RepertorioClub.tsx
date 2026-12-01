import { useEffect, useState } from 'react';
import { cargarRepertorio, type JugadaRepertorio, type Repertorio } from '../../data/repertorio';
import { Boton } from '../ui/Boton';
import { MiniaturaFase } from './MiniaturaFase';
import type { PaletaRival, VistaCampo } from '../../types';

interface Props {
  /** Sin poder usar ninguna (alineación de solo lectura o llena): se ven, pero el botón no hace nada. */
  deshabilitado: boolean;
  paletaRival: PaletaRival | null;
  onVolver: () => void;
  onUsar: (jugada: JugadaRepertorio, repertorio: Repertorio) => void;
}

const NOMBRE_VISTA: Record<VistaCampo, string> = { completo: 'Campo completo', medio: 'Medio campo', tercio: 'Tercio ofensivo' };

type Carga = { estado: 'cargando' } | { estado: 'error' } | { estado: 'listo'; repertorio: Repertorio };

/**
 * F5.4c: el repertorio del club dentro de la ventana Jugadas. Las 14 jugadas son
 * de solo lectura; «Usar jugada» copia una en la alineación abierta con sus
 * jugadores, y esa copia ya es del entrenador. Los datos se cargan al abrir el
 * repertorio (van en un trozo aparte que la app guarda para usarse sin internet).
 */
export function RepertorioClub({ deshabilitado, paletaRival, onVolver, onUsar }: Props) {
  const [carga, setCarga] = useState<Carga>({ estado: 'cargando' });
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    let vigente = true;
    setCarga({ estado: 'cargando' });
    cargarRepertorio()
      .then((repertorio) => vigente && setCarga({ estado: 'listo', repertorio }))
      .catch(() => vigente && setCarga({ estado: 'error' }));
    return () => {
      vigente = false;
    };
  }, [intento]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Boton tamano="md" variante="secundario" onClick={onVolver} className="shrink-0">
          ← Jugadas
        </Boton>
        <p className="text-xs text-club-plata">
          Jugadas del club, de solo lectura. «Usar jugada» la copia en esta alineación con tus jugadores; la copia es tuya y la puedes cambiar.
        </p>
      </div>

      {carga.estado === 'cargando' && <p className="text-sm text-club-plata">Cargando el repertorio…</p>}

      {carga.estado === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-red-300">
            No se pudo cargar el repertorio. Si es la primera vez, abre la app con internet una vez para que quede guardado.
          </p>
          <Boton tamano="md" variante="secundario" onClick={() => setIntento((n) => n + 1)}>
            Reintentar
          </Boton>
        </div>
      )}

      {carga.estado === 'listo' && <ListaRepertorio repertorio={carga.repertorio} deshabilitado={deshabilitado} paletaRival={paletaRival} onUsar={onUsar} />}
    </div>
  );
}

function ListaRepertorio({ repertorio, deshabilitado, paletaRival, onUsar }: { repertorio: Repertorio } & Pick<Props, 'deshabilitado' | 'paletaRival' | 'onUsar'>) {
  // Agrupadas por tipo, en el orden del repertorio.
  const grupos: { categoria: string; jugadas: JugadaRepertorio[] }[] = [];
  for (const jugada of repertorio.jugadas) {
    const grupo = grupos.find((g) => g.categoria === jugada.categoria);
    if (grupo) grupo.jugadas.push(jugada);
    else grupos.push({ categoria: jugada.categoria, jugadas: [jugada] });
  }

  return (
    <div className="flex flex-col gap-4" aria-label="Repertorio del club" role="region">
      {grupos.map(({ categoria, jugadas }) => (
        <section key={categoria} aria-label={categoria} className="flex flex-col gap-2">
          <h3 className="font-display text-sm font-semibold uppercase tracking-wide text-club-plata">{categoria}</h3>
          <ul className="flex flex-col gap-2">
            {jugadas.map((jugada) => {
              const primera = jugada.frames[0];
              const fases = jugada.frames.length;
              return (
                <li key={jugada.id} aria-label={jugada.nombre} className="flex gap-3 rounded-lg border border-white/10 bg-white/5 p-1.5">
                  <div className="flex w-20 shrink-0 flex-col gap-1">
                    <div className="h-[52px] overflow-hidden rounded border border-white/10">
                      {primera && <MiniaturaFase fase={primera} paletaRival={paletaRival ?? repertorio.rival.paleta} />}
                    </div>
                    <p className="text-center text-[11px] leading-tight text-club-plata/70">{fases === 1 ? '1 fase' : `${fases} fases`}</p>
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-display font-semibold text-white">{jugada.nombre}</p>
                        <p className="text-[11px] text-club-plata/70">{NOMBRE_VISTA[jugada.vista]}</p>
                      </div>
                      <Boton
                        tamano="md"
                        variante="secundario"
                        className="shrink-0"
                        disabled={deshabilitado}
                        onClick={() => onUsar(jugada, repertorio)}
                        aria-label={`Usar «${jugada.nombre}»`}
                      >
                        Usar jugada
                      </Boton>
                    </div>
                    <p className="text-sm text-white/80">{jugada.descripcion}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
