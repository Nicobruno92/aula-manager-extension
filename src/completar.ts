// Fill a platform's grade form from an envío, through any adapter, and check what
// was already there.
//
// Nothing is saved here: the docente reviews the marked rows and presses the
// platform's own save button.
//
// Without «Reemplazar» every field that already holds a value is compared with Aula
// Manager's, never overwritten: equal values «coinciden», different ones are written
// down as a difference («acta: X · Aula Manager: Y») and leave the row orange
// («difiere»). Only empty fields (or what the platform shows before anyone loaded a
// grade, the adapter's ``vacios``) are filled. With «Reemplazar», different values
// are overwritten.
//
// Two rounds. First every row gets the fields the platform takes as they come
// (Guaraní: all of them; CBC: the parciales). Then, only for platforms that derive
// fields from others (the CBC computes Cursada and Condición and enables Nota from
// the parciales), the extension waits for that recalculation, compares what the
// platform computed with what Aula Manager expected and only then writes the fields
// that depend on it. Platforms without derived fields finish in the first round.
//
// Every row and every field it compared or touched goes into an «informe» (DNI and
// values only, never a name), which the panel can download as CSV (informe.ts).
//
// A field Aula Manager sent adjusted (``ajustados`` in the envío: on the CBC, a parcial
// lowered so the act computes the cátedra's condition) leaves the row «para_revisar»,
// with Aula Manager's own value in the row's notices and in the report.
//
// Two kinds of loaded value that differ from what Aula Manager sent are not differences
// when the platform still computes Aula Manager's condition: the real grade of a parcial
// sent adjusted (the adjustment was only needed to get that condition), and what the
// adapter calls ``equivalente`` (the CBC's 2 for a failed 3). They wait for the second
// round; if the computed value differs, they are differences like any other.

import type { Adaptador, Control, FilaDePagina } from "./adaptadores/adaptador";
import type { AlumnoEnviado, Campos, Envio, Instancia } from "./envio";

// Fields that make the platform recalculate others go first; «resultado» last, so
// the value sent wins over the one Guaraní derives from the grade or condition.
const ORDEN_DE_CAMPOS = ["fecha", "primer_parcial", "segundo_parcial", "nota", "condicion", "resultado", "observacion"];

// «para_revisar»: loaded, but something the docente asked for could not go in (the
// CBC locks Nota for this condition); shown in yellow like «ya_tenia».
// «ya_tenia»: nothing written, and what was there is what Aula Manager has.
// «difiere»: the page already had a value Aula Manager disagrees with; it was not touched.
export type Estado = "completado" | "para_revisar" | "ya_tenia" | "difiere" | "con_problemas" | "no_encontrado" | "sin_datos";

// What happened to one field: written, equal, different (left as it was), could
// not be loaded, a row Aula Manager did not send, or a value Aula Manager has no data for.
export type ResultadoDeCampo = "cargado" | "coincide" | "difiere" | "problema" | "no_esta_en_aula_manager" | "sin_dato_en_aula_manager";

// One line of the report. ``en_la_pagina`` is what the field showed before the
// extension touched it (for a computed field, what the platform computed).
export interface FilaDeInforme {
  documento: string;
  instancia: Instancia;
  campo: string; // "" for a row of a platform that does not list its fields
  en_la_pagina: string;
  en_aula_manager: string;
  resultado: ResultadoDeCampo;
  ajustado_desde?: string; // Aula Manager's own value, when ``en_aula_manager`` was sent adjusted
}

export interface ResultadoDeFila {
  fila: FilaDePagina;
  estado: Estado;
  problemas: string[]; // why the row was left untouched (or, after the check, why it is wrong)
  diferencias: string[]; // «campo: acta X · Aula Manager Y», for each value left as it was
  avisos: string[]; // fields skipped while the rest was written
  informe: FilaDeInforme[];
}

export interface Resumen {
  filas: ResultadoDeFila[];
  cuantos: Record<Estado, number>;
  informe: FilaDeInforme[]; // every row's, in page order
}

// What happened to one row so far, across both rounds.
interface Progreso {
  fila: FilaDePagina;
  campos: Campos;
  ajustados: Campos; // field → Aula Manager's own value, for the fields sent adjusted
  problemas: string[];
  diferencias: string[];
  avisos: string[];
  informe: FilaDeInforme[];
  escritos: number;
  revisar: boolean;
  aConfirmar: { nombre: string; enLaPagina: string }[]; // accepted only if the platform computes what Aula Manager expects
  conValorPropio: string[]; // adjusted fields whose page already holds Aula Manager's own value, accepted
}

// A field ready to be written, with what it showed before.
interface Escritura {
  nombre: string;
  elemento: Control;
  valor: string; // for a select, the option's value
  antes: string;
}

type Veredicto = "cargar" | "coincide" | "difiere";

export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function sinCeros(digitos: string): string {
  return digitos.replace(/^0+/, "");
}

// How two values are compared: no accents or case, «07» is «7», «ausente» is «A».
function comparable(texto: string): string {
  const normalizado = normalizar(texto);
  if (/^\d+$/.test(normalizado)) return normalizado.replace(/^0+(?=\d)/, "");
  return normalizado === "ausente" ? "a" : normalizado;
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

// What a person reads in the field: a select's chosen option («-» with an empty value counts as nothing).
function textoVisible(elemento: Control): string {
  if (!esSelect(elemento)) return elemento.value.trim();
  return elemento.value === "" ? "" : (elemento.selectedOptions[0]?.textContent ?? "").replace(/\s+/g, " ").trim();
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

function enOrden(nombres: string[]): string[] {
  return [...nombres].sort((a, b) => indice(a) - indice(b));
}

// What the row shows for a field, or null when this page has no such field.
function valorEnLaPagina(adaptador: Adaptador, fila: FilaDePagina, nombre: string): string | null {
  if (adaptador.calculados?.includes(nombre)) return fila.texto?.(nombre) ?? null;
  const elemento = fila.campo(nombre);
  return elemento ? textoVisible(elemento) : null;
}

// ``vacios`` are the comparable texts that count as «nothing loaded yet» on this platform.
function comparar(enLaPagina: string, enAulaManager: string, vacios: string[], sobrescribir: boolean): Veredicto {
  const pagina = comparable(enLaPagina);
  const aulaManager = comparable(enAulaManager);
  if (vacios.includes(pagina)) return vacios.includes(aulaManager) ? "coincide" : "cargar";
  if (pagina === aulaManager) return "coincide";
  return sobrescribir ? "cargar" : "difiere";
}

function anotar(progreso: Progreso, nombre: string, enLaPagina: string, resultado: ResultadoDeCampo): void {
  const { fila, campos, ajustados } = progreso;
  const enAulaManager = campos[nombre] ?? "";
  const linea: FilaDeInforme = { documento: fila.documento, instancia: fila.instancia, campo: nombre, en_la_pagina: enLaPagina, en_aula_manager: enAulaManager, resultado };
  if (nombre in ajustados) linea.ajustado_desde = ajustados[nombre];
  progreso.informe.push(linea);
  if (resultado === "difiere") progreso.diferencias.push(`${nombre}: acta ${enLaPagina || "(vacía)"} · Aula Manager ${enAulaManager || "(nada)"}`);
}

// A loaded value that differs from Aula Manager's but may be accepted once the platform
// recalculated: the adjusted field's real grade, or the adapter's equivalent value.
function aceptableSiCalcula(adaptador: Adaptador, progreso: Progreso, nombre: string, enLaPagina: string): boolean {
  if (!adaptador.calculados?.length) return false;
  const propio = progreso.ajustados[nombre];
  if (propio !== undefined && comparable(enLaPagina) === comparable(propio)) return true;
  return adaptador.equivalente?.(nombre, enLaPagina, progreso.campos[nombre]) ?? false;
}

// Settles the values waiting for the recalculation: they coincide when the platform
// computed what Aula Manager expected, and differ otherwise.
function resolverAConfirmar(progreso: Progreso, calculoDistinto: boolean): void {
  for (const { nombre, enLaPagina } of progreso.aConfirmar) {
    anotar(progreso, nombre, enLaPagina, calculoDistinto ? "difiere" : "coincide");
    const propio = progreso.ajustados[nombre];
    if (!calculoDistinto && propio !== undefined && comparable(enLaPagina) === comparable(propio)) progreso.conValorPropio.push(nombre);
  }
  progreso.aConfirmar = [];
}

// One field to write, or why not: null when it coincides, differs or cannot take the value.
function preparar(adaptador: Adaptador, progreso: Progreso, nombre: string, elemento: Control, sobrescribir: boolean, vacios: string[]): Escritura | null {
  const valor = progreso.campos[nombre];
  const antes = textoVisible(elemento);
  const veredicto = comparar(antes, valor, vacios, sobrescribir);
  if (veredicto === "difiere" && aceptableSiCalcula(adaptador, progreso, nombre, antes)) {
    progreso.aConfirmar.push({ nombre, enLaPagina: antes });
    return null;
  }
  if (veredicto !== "cargar") {
    anotar(progreso, nombre, antes, veredicto);
    return null;
  }
  if (!esSelect(elemento)) return { nombre, elemento, valor, antes };
  const opcion = opcionPara(elemento, valor);
  if (!opcion) progreso.problemas.push(`«${valor}» no es una opción de ${nombre}`);
  return opcion ? { nombre, elemento, valor: opcion.value, antes } : null;
}

// A field the platform locked for this row (the CBC's Nota of a PROM, which shows the
// cursada) is compared with what it shows. False when it is empty and Aula Manager
// has a value: that value cannot go in, and the caller says so.
function verificarBloqueado(progreso: Progreso, nombre: string, elemento: Control, vacios: string[]): boolean {
  const enLaPagina = textoVisible(elemento);
  const veredicto = comparar(enLaPagina, progreso.campos[nombre], vacios, false);
  if (veredicto === "cargar") return false;
  anotar(progreso, nombre, enLaPagina, veredicto);
  return true;
}

// First round. All or nothing: the row is written only when every field it gets
// exists on the page and can take its value, so an official act never ends up half loaded.
// A value that differs from Aula Manager's is left as it is, and the empty fields
// of that row are still filled.
function primeraVuelta(adaptador: Adaptador, progreso: Progreso, sobrescribir: boolean, vacios: string[]): void {
  const { fila, campos } = progreso;
  const escrituras: Escritura[] = [];
  for (const nombre of enOrden(Object.keys(campos))) {
    const formato = adaptador.formato?.(nombre, campos[nombre]);
    const elemento = fila.campo(nombre);
    if (formato) {
      progreso.problemas.push(formato);
    } else if (adaptador.calculados?.includes(nombre)) {
      // Read in the second round; here it only has to exist.
      if (fila.texto?.(nombre) == null) progreso.problemas.push(`esta página no tiene ${nombre}`);
    } else if (!elemento) {
      progreso.problemas.push(`esta página no tiene ${nombre}`);
    } else if (adaptador.dependientes?.includes(nombre)) {
      // Whether it is enabled is only known after the platform recalculates.
    } else if (elemento.disabled) {
      // The platform locks a field that does not apply to this row (the cursada grade of a promotion act).
      if (!verificarBloqueado(progreso, nombre, elemento, vacios)) {
        progreso.avisos.push(`${nombre} está bloqueado en la plataforma`);
        anotar(progreso, nombre, textoVisible(elemento), "problema");
      }
    } else {
      const escritura = preparar(adaptador, progreso, nombre, elemento, sobrescribir, vacios);
      if (escritura) escrituras.push(escritura);
    }
  }
  if (progreso.problemas.length) return;
  for (const { nombre, elemento, valor, antes } of escrituras) {
    (adaptador.escribir ?? escribir)(elemento, valor);
    anotar(progreso, nombre, antes, "cargado");
  }
  progreso.escritos += escrituras.length;
}

// A computed value (the CBC's Condición) that is not Aula Manager's. When the row
// already held a different value, or the extension wrote nothing, the act and Aula
// Manager simply disagree («difiere»); when the act computed it from what the
// extension just loaded, something is wrong («problema»).
function verificarCalculado(progreso: Progreso, nombre: string, calculado: string): void {
  const esperado = progreso.campos[nombre];
  if (progreso.diferencias.length || progreso.escritos === 0) {
    anotar(progreso, nombre, calculado, "difiere");
  } else {
    progreso.problemas.push(`el acta calculó «${calculado || "nada"}», Aula Manager esperaba «${esperado}»`);
    anotar(progreso, nombre, calculado, "problema");
  }
  if (progreso.escritos > 0) {
    // Here the first round already wrote: the docente has to know.
    progreso.avisos.push("lo que se cargó en esta fila quedó cargado, para que veas qué calculó el acta; revisalo antes de grabar");
  }
}

// Second round, once the platform recalculated: check what it computed, then write
// what depends on it. A computed value that differs from Aula Manager's leaves the
// row's dependent fields untouched (only compared).
function segundaVuelta(adaptador: Adaptador, progreso: Progreso, sobrescribir: boolean, vacios: string[]): void {
  const { fila, campos } = progreso;
  const nombres = enOrden(Object.keys(campos));
  const calculados = nombres.filter((n) => adaptador.calculados?.includes(n)).map((nombre) => ({ nombre, calculado: fila.texto?.(nombre) ?? "" }));
  const calculoDistinto = calculados.some(({ nombre, calculado }) => comparable(calculado) !== comparable(campos[nombre]));
  // Before checking the computed values, so a rejected one already counts as a difference.
  resolverAConfirmar(progreso, calculoDistinto);
  for (const { nombre, calculado } of calculados) {
    if (comparable(calculado) === comparable(campos[nombre])) anotar(progreso, nombre, calculado, "coincide");
    else verificarCalculado(progreso, nombre, calculado);
  }
  for (const nombre of nombres.filter((n) => adaptador.dependientes?.includes(n))) {
    // Looked up again: the platform may have redrawn the cell while recalculating.
    const elemento = fila.campo(nombre);
    if (!elemento) {
      progreso.problemas.push(`esta página no tiene ${nombre}`);
    } else if (calculoDistinto) {
      const enLaPagina = textoVisible(elemento);
      const veredicto = comparar(enLaPagina, campos[nombre], vacios, false);
      anotar(progreso, nombre, enLaPagina, veredicto === "coincide" ? "coincide" : progreso.problemas.length ? "problema" : "difiere");
    } else if (elemento.disabled) {
      if (!verificarBloqueado(progreso, nombre, elemento, vacios)) {
        progreso.revisar = true;
        progreso.avisos.push(`la plataforma no deja cargar ${nombre} con la condición de esta fila: «${campos[nombre]}» no se cargó`);
        anotar(progreso, nombre, textoVisible(elemento), "problema");
      }
    } else {
      const escritura = preparar(adaptador, progreso, nombre, elemento, sobrescribir, vacios);
      if (escritura) {
        (adaptador.escribir ?? escribir)(escritura.elemento, escritura.valor);
        anotar(progreso, nombre, escritura.antes, "cargado");
        progreso.escritos += 1;
      }
    }
  }
}

// Fields sent that the rounds never reached (the row stopped at a problem) go in the
// report as problems; fields the page holds and Aula Manager did not send, when they
// carry a value someone loaded, as «sin_dato_en_aula_manager». Then in field order.
function cerrarInforme(adaptador: Adaptador, progreso: Progreso, vacios: string[]): Progreso {
  const { fila, campos } = progreso;
  // Never checked against a recalculation (the row stopped earlier): not accepted.
  resolverAConfirmar(progreso, true);
  const anotados = new Set(progreso.informe.map((f) => f.campo));
  for (const nombre of Object.keys(campos).filter((n) => !anotados.has(n))) {
    anotar(progreso, nombre, valorEnLaPagina(adaptador, fila, nombre) ?? "", "problema");
  }
  for (const nombre of (adaptador.camposDelActa ?? []).filter((n) => !(n in campos))) {
    const elemento = adaptador.calculados?.includes(nombre) ? null : fila.campo(nombre);
    if (elemento && !elemento.disabled && !vacios.includes(comparable(textoVisible(elemento)))) {
      anotar(progreso, nombre, textoVisible(elemento), "sin_dato_en_aula_manager");
    }
  }
  progreso.informe.sort((a, b) => indice(a.campo) - indice(b.campo));
  return progreso;
}

// A row with nothing from Aula Manager: every field the page shows, so the report
// tells what the act holds for that DNI.
function informeSinEnvio(adaptador: Adaptador, fila: FilaDePagina, resultado: ResultadoDeCampo): FilaDeInforme[] {
  const base = { documento: fila.documento, instancia: fila.instancia, en_aula_manager: "", resultado };
  const informe = enOrden(adaptador.camposDelActa ?? [])
    .map((campo) => ({ ...base, campo, en_la_pagina: valorEnLaPagina(adaptador, fila, campo) }))
    .filter((f): f is FilaDeInforme => f.en_la_pagina !== null);
  return informe.length ? informe : [{ ...base, campo: "", en_la_pagina: "" }];
}

// The docente has to see every adjusted value before saving: the row goes yellow, with the
// reason. Not when the act already holds Aula Manager's own value and computes its condition.
function conAjustes(progreso: Progreso): Progreso {
  for (const [nombre, propio] of Object.entries(progreso.ajustados)) {
    if (progreso.conValorPropio.includes(nombre)) continue;
    progreso.avisos.push(`${nombre}: va ${progreso.campos[nombre]}, en Aula Manager es ${propio} (ajustado para que el acta calcule la condición de la cátedra)`);
    progreso.revisar = true;
  }
  return progreso;
}

function estadoDe(progreso: Progreso): Estado {
  if (progreso.problemas.length) return "con_problemas";
  if (progreso.diferencias.length) return "difiere";
  if (progreso.revisar) return "para_revisar";
  const coincidio = progreso.informe.some((f) => f.resultado === "coincide");
  return progreso.escritos === 0 && coincidio ? "ya_tenia" : "completado";
}

function necesitaSegundaVuelta(adaptador: Adaptador, progreso: Progreso): boolean {
  const enLaSegunda = [...(adaptador.calculados ?? []), ...(adaptador.dependientes ?? [])];
  return progreso.problemas.length === 0 && Object.keys(progreso.campos).some((n) => enLaSegunda.includes(n));
}

function resultado(progreso: Progreso): ResultadoDeFila {
  const { fila, problemas, diferencias, avisos, informe } = progreso;
  return { fila, estado: estadoDe(progreso), problemas, diferencias, avisos, informe };
}

function sinTocar(adaptador: Adaptador, fila: FilaDePagina, estado: "no_encontrado" | "sin_datos"): ResultadoDeFila {
  const motivo = estado === "no_encontrado" ? "no_esta_en_aula_manager" : "sin_dato_en_aula_manager";
  return { fila, estado, problemas: [], diferencias: [], avisos: [], informe: informeSinEnvio(adaptador, fila, motivo) };
}

export async function completar(adaptador: Adaptador, documento: Document, envio: Envio, sobrescribir: boolean): Promise<Resumen> {
  const vacios = ["", ...(adaptador.vacios ?? []).map(comparable)];
  // In page order: rows already settled (not sent, no data) and rows being filled.
  const enOrdenDePagina = adaptador.filas(documento).map((fila): ResultadoDeFila | Progreso => {
    const alumno = buscarAlumno(envio, fila.documento);
    if (!alumno) return sinTocar(adaptador, fila, "no_encontrado");
    const campos = alumno.instancias[fila.instancia];
    if (!campos || Object.keys(campos).length === 0) return sinTocar(adaptador, fila, "sin_datos");
    return { fila, campos, ajustados: alumno.ajustados?.[fila.instancia] ?? {}, problemas: [], diferencias: [], avisos: [], informe: [], escritos: 0, revisar: false, aConfirmar: [], conValorPropio: [] };
  });
  const enCurso = enOrdenDePagina.filter((r): r is Progreso => "campos" in r);
  for (const progreso of enCurso) primeraVuelta(adaptador, progreso, sobrescribir, vacios);
  const pendientes = enCurso.filter((p) => necesitaSegundaVuelta(adaptador, p));
  if (pendientes.length) {
    // Nothing written means nothing to recalculate: what the act shows is already final.
    if (enCurso.some((p) => p.escritos > 0)) await adaptador.esperarRecalculo?.(documento);
    for (const progreso of pendientes) segundaVuelta(adaptador, progreso, sobrescribir, vacios);
  }
  for (const progreso of enCurso) conAjustes(cerrarInforme(adaptador, progreso, vacios));
  const filas = enOrdenDePagina.map((r) => ("campos" in r ? resultado(r) : r));
  const cuantos = { completado: 0, para_revisar: 0, ya_tenia: 0, difiere: 0, con_problemas: 0, no_encontrado: 0, sin_datos: 0 };
  for (const r of filas) cuantos[r.estado] += 1;
  if (enCurso.some((p) => p.escritos > 0)) adaptador.despuesDeCompletar?.(documento);
  return { filas, cuantos, informe: filas.flatMap((r) => r.informe) };
}
