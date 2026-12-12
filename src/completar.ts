// Fill a platform's grade form from an envío, through any adapter.
//
// Nothing is saved here: the docente reviews the marked rows and presses the
// platform's own save button.
//
// Two rounds. First every row gets the fields the platform takes as they come
// (Guaraní: all of them; CBC: the parciales). Then, only for platforms that derive
// fields from others (the CBC computes Cursada and Condición and enables Nota from
// the parciales), the extension waits for that recalculation, compares what the
// platform computed with what Aula Manager expected and only then writes the fields
// that depend on it. Platforms without derived fields finish in the first round.

import type { Adaptador, Control, FilaDePagina } from "./adaptadores/adaptador";
import type { AlumnoEnviado, Campos, Envio } from "./envio";

// Fields that make the platform recalculate others go first; «resultado» last, so
// the value sent wins over the one Guaraní derives from the grade or condition.
const ORDEN_DE_CAMPOS = ["fecha", "primer_parcial", "segundo_parcial", "nota", "condicion", "resultado", "observacion"];

// «para_revisar»: loaded, but something the docente asked for could not go in (the
// CBC locks Nota for this condition); shown in yellow like «ya_tenia».
export type Estado = "completado" | "para_revisar" | "ya_tenia" | "con_problemas" | "no_encontrado" | "sin_datos";

export interface ResultadoDeFila {
  fila: FilaDePagina;
  estado: Estado;
  problemas: string[]; // why the row was left untouched (or, after the check, why it is wrong)
  avisos: string[]; // fields skipped while the rest was written
}

export interface Resumen {
  filas: ResultadoDeFila[];
  cuantos: Record<Estado, number>;
}

// What happened to one row so far, across both rounds.
interface Progreso {
  fila: FilaDePagina;
  campos: Campos;
  problemas: string[];
  avisos: string[];
  escritos: number;
  yaTenian: number;
  revisar: boolean;
}

export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function sinCeros(digitos: string): string {
  return digitos.replace(/^0+/, "");
}

// Some students have their CUIT where the DNI goes: 27-41000002-3 holds DNI 41000002.
function mismaPersona(documento: string, dni: string): boolean {
  if (sinCeros(documento) === sinCeros(dni)) return true;
  return documento.length === 11 && sinCeros(documento.slice(2, 10)) === sinCeros(dni);
}

function buscarAlumno(envio: Envio, documento: string): AlumnoEnviado | undefined {
  return envio.alumnos.find((a) => mismaPersona(documento, a.dni));
}

// By tag name and not instanceof: the page and the extension may live in different realms.
function esSelect(elemento: Control): elemento is HTMLSelectElement {
  return elemento.tagName === "SELECT";
}

function valorActual(elemento: Control): string {
  if (esSelect(elemento)) {
    // Guaraní's empty option is "-" with an empty value.
    return elemento.value === "" ? "" : normalizar(elemento.selectedOptions[0]?.textContent ?? "");
  }
  return elemento.value.trim();
}

function opcionPara(select: HTMLSelectElement, valor: string): HTMLOptionElement | undefined {
  const buscado = normalizar(valor);
  return Array.from(select.options).find((o) => o.value !== "" && normalizar(o.textContent ?? "") === buscado);
}

// The default way a value goes in; an adapter may wrap it (the CBC also moves the focus).
export function escribir(elemento: Control, valor: string): void {
  elemento.value = valor;
  // Angular forms (CBC) read inputs on «input»; Guaraní's delegated jQuery handlers
  // and Angular's native selects listen to «change». Both have to bubble.
  elemento.dispatchEvent(new Event("input", { bubbles: true }));
  elemento.dispatchEvent(new Event("change", { bubbles: true }));
}

function indice(nombre: string): number {
  const i = ORDEN_DE_CAMPOS.indexOf(nombre);
  return i === -1 ? ORDEN_DE_CAMPOS.length : i;
}

function enOrden(campos: Campos): string[] {
  return Object.keys(campos).sort((a, b) => indice(a) - indice(b));
}

// One field to write, or why not: null when it was skipped (locked, or already had a value).
// ``vacios`` are the normalized texts that count as «nothing loaded yet» on this platform.
function preparar(
  progreso: Progreso, nombre: string, elemento: Control, sobrescribir: boolean, vacios: string[],
): [Control, string] | null {
  const valor = progreso.campos[nombre];
  if (!vacios.includes(normalizar(valorActual(elemento))) && !sobrescribir) {
    progreso.yaTenian += 1;
    return null;
  }
  if (!esSelect(elemento)) return [elemento, valor];
  const opcion = opcionPara(elemento, valor);
  if (!opcion) progreso.problemas.push(`«${valor}» no es una opción de ${nombre}`);
  return opcion ? [elemento, opcion.value] : null;
}

// First round. All or nothing: the row is written only when every field it gets
// exists on the page and can take its value, so an official act never ends up half loaded.
function primeraVuelta(adaptador: Adaptador, progreso: Progreso, sobrescribir: boolean, vacios: string[]): void {
  const { fila, campos } = progreso;
  const escrituras: [Control, string][] = [];
  for (const nombre of enOrden(campos)) {
    const formato = adaptador.formato?.(nombre, campos[nombre]);
    if (formato) {
      progreso.problemas.push(formato);
    } else if (adaptador.calculados?.includes(nombre)) {
      // Read in the second round; here it only has to exist.
      if (fila.texto?.(nombre) == null) progreso.problemas.push(`esta página no tiene ${nombre}`);
    } else if (!fila.campo(nombre)) {
      progreso.problemas.push(`esta página no tiene ${nombre}`);
    } else if (adaptador.dependientes?.includes(nombre)) {
      // Whether it is enabled is only known after the platform recalculates.
    } else if (fila.campo(nombre)!.disabled) {
      // The platform locks a field that does not apply to this row (the cursada grade of a promotion act).
      progreso.avisos.push(`${nombre} está bloqueado en la plataforma`);
    } else {
      const escritura = preparar(progreso, nombre, fila.campo(nombre)!, sobrescribir, vacios);
      if (escritura) escrituras.push(escritura);
    }
  }
  if (progreso.problemas.length) return;
  for (const [elemento, valor] of escrituras) (adaptador.escribir ?? escribir)(elemento, valor);
  progreso.escritos += escrituras.length;
}

// Second round, once the platform recalculated: check what it computed, then write
// what depends on it. A computed value that differs from Aula Manager's leaves the
// row red and its dependent fields untouched.
function segundaVuelta(adaptador: Adaptador, progreso: Progreso, sobrescribir: boolean, vacios: string[]): void {
  const { fila, campos } = progreso;
  for (const nombre of enOrden(campos).filter((n) => adaptador.calculados?.includes(n))) {
    const calculado = fila.texto?.(nombre) ?? "";
    if (normalizar(calculado) !== normalizar(campos[nombre])) {
      progreso.problemas.push(`el acta calculó «${calculado || "nada"}», Aula Manager esperaba «${campos[nombre]}»`);
    }
  }
  if (progreso.problemas.length && progreso.escritos > 0) {
    // Unlike the other problems, here the first round already wrote: the docente has to know.
    progreso.avisos.push("lo que se cargó en esta fila quedó cargado, para que veas qué calculó el acta; revisalo antes de grabar");
  }
  if (progreso.problemas.length) return;
  for (const nombre of enOrden(campos).filter((n) => adaptador.dependientes?.includes(n))) {
    // Looked up again: the platform may have redrawn the cell while recalculating.
    const elemento = fila.campo(nombre);
    if (!elemento) {
      progreso.problemas.push(`esta página no tiene ${nombre}`);
    } else if (elemento.disabled) {
      progreso.revisar = true;
      progreso.avisos.push(`la plataforma no deja cargar ${nombre} con la condición de esta fila: «${campos[nombre]}» no se cargó`);
    } else {
      const escritura = preparar(progreso, nombre, elemento, sobrescribir, vacios);
      if (escritura) {
        (adaptador.escribir ?? escribir)(...escritura);
        progreso.escritos += 1;
      }
    }
  }
}

function estadoDe(progreso: Progreso): Estado {
  if (progreso.problemas.length) return "con_problemas";
  if (progreso.revisar) return "para_revisar";
  return progreso.escritos === 0 && progreso.yaTenian > 0 ? "ya_tenia" : "completado";
}

function necesitaSegundaVuelta(adaptador: Adaptador, progreso: Progreso): boolean {
  const enLaSegunda = [...(adaptador.calculados ?? []), ...(adaptador.dependientes ?? [])];
  return progreso.problemas.length === 0 && Object.keys(progreso.campos).some((n) => enLaSegunda.includes(n));
}

function resultado(progreso: Progreso): ResultadoDeFila {
  return { fila: progreso.fila, estado: estadoDe(progreso), problemas: progreso.problemas, avisos: progreso.avisos };
}

export async function completar(adaptador: Adaptador, documento: Document, envio: Envio, sobrescribir: boolean): Promise<Resumen> {
  const vacios = ["", ...(adaptador.vacios ?? []).map(normalizar)];
  // In page order: rows already settled (not sent, no data) and rows being filled.
  const enOrdenDePagina = adaptador.filas(documento).map((fila): ResultadoDeFila | Progreso => {
    const alumno = buscarAlumno(envio, fila.documento);
    if (!alumno) return { fila, estado: "no_encontrado", problemas: [], avisos: [] };
    const campos = alumno.instancias[fila.instancia];
    if (!campos || Object.keys(campos).length === 0) return { fila, estado: "sin_datos", problemas: [], avisos: [] };
    return { fila, campos, problemas: [], avisos: [], escritos: 0, yaTenian: 0, revisar: false };
  });
  const enCurso = enOrdenDePagina.filter((r): r is Progreso => "campos" in r);
  for (const progreso of enCurso) primeraVuelta(adaptador, progreso, sobrescribir, vacios);
  const pendientes = enCurso.filter((p) => necesitaSegundaVuelta(adaptador, p));
  if (pendientes.length) {
    // Nothing written means nothing to recalculate: what the act shows is already final.
    if (enCurso.some((p) => p.escritos > 0)) await adaptador.esperarRecalculo?.(documento);
    for (const progreso of pendientes) segundaVuelta(adaptador, progreso, sobrescribir, vacios);
  }
  const filas = enOrdenDePagina.map((r) => ("campos" in r ? resultado(r) : r));
  const cuantos = { completado: 0, para_revisar: 0, ya_tenia: 0, con_problemas: 0, no_encontrado: 0, sin_datos: 0 };
  for (const r of filas) cuantos[r.estado] += 1;
  if (cuantos.completado + cuantos.para_revisar + cuantos.con_problemas > 0) adaptador.despuesDeCompletar?.(documento);
  return { filas, cuantos };
}
