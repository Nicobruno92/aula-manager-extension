// The same check as «Completar esta página», for a script injected into the act's
// page without the toolbar icon (to review real acts against Aula Manager). Built
// apart from the extension (dist-script/aula-manager-actas.js) and never packaged.
//
// It loads what is missing and compares what is there, exactly as the panel does:
// it never presses a platform button («Grabar Notas», «Cerrar Acta», «Guardar»).
//
//   const r = await aulaManagerActas.revisar(envio, { bajar: true });
//   r.cuantos  // rows per state; r.csv  // the report; r.informe  // its lines

import { adaptadorPara } from "./adaptadores";
import { completar, type Estado, type FilaDeInforme } from "./completar";
import { leerEnvio } from "./envio";
import { bajarInforme, encabezadoDelInforme, informeCsv, nombreDelInforme, type EncabezadoDelInforme } from "./informe";
import { marcar } from "./marcas";

export interface OpcionesDeRevision {
  reemplazar?: boolean; // overwrite values that differ, as the panel's «Reemplazar» (default false)
  bajar?: boolean; // also download the CSV (default false)
}

export interface Revision {
  cuantos: Record<Estado, number>;
  informe: FilaDeInforme[];
  csv: string;
  encabezado: EncabezadoDelInforme;
  avisos: string[]; // the page's own notices (more pages, act not open)
}

export async function revisar(envio: unknown, opciones: OpcionesDeRevision = {}): Promise<Revision> {
  // Checked as the service worker does: only DNIs and known fields are kept.
  const datos = leerEnvio(envio);
  const adaptador = adaptadorPara(document);
  if (!adaptador) throw new Error("Esta página no es una carga de notas que la extensión conozca");
  if (datos.plataforma !== adaptador.plataforma) throw new Error(`El envío es de ${datos.plataforma} y la página de ${adaptador.plataforma}`);
  const resumen = await completar(adaptador, document, datos, opciones.reemplazar ?? false);
  marcar(resumen);
  const encabezado = encabezadoDelInforme(adaptador, document, datos);
  const csv = informeCsv(resumen.informe, encabezado);
  if (opciones.bajar) bajarInforme(document, csv, nombreDelInforme(encabezado));
  return { cuantos: resumen.cuantos, informe: resumen.informe, csv, encabezado, avisos: adaptador.avisos?.(document) ?? [] };
}

(globalThis as unknown as { aulaManagerActas: unknown }).aulaManagerActas = { revisar, informeCsv };
