// What Aula Manager hands to the extension: one commission's grades for one platform.
//
// The page builds it on the server and passes it through the bridge content script
// (puente.ts); nothing here talks to Aula Manager over the network.

export const VERSION_DEL_ENVIO = 1;

// An act row in the platform: Guaraní has a regularity row and a promotion row per
// student on the cursada page, and one row on an exam board.
export type Instancia = "regularidad" | "promocion" | "examen";

// Field name → value as the platform shows it ("Regular", "Aprobado", "7", "12/12/2026").
// On the CBC (instancia «regularidad»): primer_parcial and segundo_parcial («0»…«10» or
// «A»), nota only for EXA with the final taken, and condicion (PROM, EXA, INS, AUS),
// which is never written: it is what the act must compute, and it is checked.
export type Campos = Record<string, string>;

export interface AlumnoEnviado {
  dni: string;
  instancias: Partial<Record<Instancia, Campos>>;
  // Aula Manager's own value of a field the envío sends adjusted, by act row. On the CBC,
  // a parcial lowered so the act computes the cátedra's condition (the act only averages
  // the two parciales: it knows nothing of make-ups). Shown to the docente and in the report.
  ajustados?: Partial<Record<Instancia, Campos>>;
}

export interface Envio {
  version: number;
  plataforma: string; // "guarani" or "cbc": which adapters may use it
  comision: string; // shown to the docente, so they know whose grades are loaded
  generado: string; // ISO time, from Aula Manager
  alumnos: AlumnoEnviado[];
}

const SOLO_DIGITOS = /^\d{7,11}$/;
const INSTANCIAS: Instancia[] = ["regularidad", "promocion", "examen"];
// Act fields any adapter may fill; anything else in a page's envío is dropped, never stored.
export const CAMPOS_CONOCIDOS = ["fecha", "primer_parcial", "segundo_parcial", "nota", "resultado", "condicion", "observacion"];

function leerCampos(datos: unknown): Campos {
  const campos: Campos = {};
  for (const nombre of CAMPOS_CONOCIDOS) {
    const valor = (datos as Record<string, unknown>)?.[nombre];
    if (valor === undefined) continue;
    if (typeof valor !== "string") throw new Error("Un valor del envío no es texto");
    campos[nombre] = valor;
  }
  return campos;
}

function leerAlumno(datos: unknown): AlumnoEnviado {
  const alumno = datos as AlumnoEnviado;
  if (typeof alumno?.dni !== "string" || !SOLO_DIGITOS.test(alumno.dni)) throw new Error("Un alumno no tiene un DNI válido");
  const instancias: AlumnoEnviado["instancias"] = {};
  for (const instancia of INSTANCIAS) {
    if (alumno.instancias?.[instancia] !== undefined) instancias[instancia] = leerCampos(alumno.instancias[instancia]);
  }
  const ajustados = leerAjustados(alumno.ajustados, instancias);
  return Object.keys(ajustados).length ? { dni: alumno.dni, instancias, ajustados } : { dni: alumno.dni, instancias };
}

// Only for fields the same act row sends: an adjustment of something not sent means nothing.
function leerAjustados(datos: unknown, instancias: AlumnoEnviado["instancias"]): NonNullable<AlumnoEnviado["ajustados"]> {
  const ajustados: NonNullable<AlumnoEnviado["ajustados"]> = {};
  for (const instancia of INSTANCIAS) {
    const enviados = instancias[instancia];
    const crudos = (datos as Record<string, unknown> | undefined)?.[instancia];
    if (!enviados || crudos === undefined) continue;
    const campos = Object.fromEntries(Object.entries(leerCampos(crudos)).filter(([nombre]) => nombre in enviados));
    if (Object.keys(campos).length) ajustados[instancia] = campos;
  }
  return ajustados;
}

// Data arrives from a web page: its shape is checked, and a new object with only the
// known fields is built, so a name or anything else sent by mistake is never kept.
export function leerEnvio(datos: unknown): Envio {
  const e = datos as Envio;
  if (typeof e !== "object" || e === null) throw new Error("El envío no es un objeto");
  if (e.version !== VERSION_DEL_ENVIO) throw new Error(`Versión de envío desconocida: ${e.version}`);
  if (typeof e.plataforma !== "string" || typeof e.comision !== "string" || typeof e.generado !== "string") {
    throw new Error("Faltan datos del envío");
  }
  if (!Array.isArray(e.alumnos)) throw new Error("El envío no trae alumnos");
  return { version: e.version, plataforma: e.plataforma, comision: e.comision, generado: e.generado, alumnos: e.alumnos.map(leerAlumno) };
}
