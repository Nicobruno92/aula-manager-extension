// «Gestión de Actas CBC» (UBA, www3.cbc.uba.ar/actas/): the act of a commission, the
// act of a final exam (remanentes) and the act of the libres exam.
//
// The commission's act follows the real page as Nicolás walked it with his session on
// 2026-12-12: an Angular Material <table class="mat-mdc-table … tabla-notas"> whose
// cells carry cdk-column-<name> classes (apenom, dni, parcial1, parcial2, promedio =
// Cursada, condicion, nota). With the act open, Primer Parcial, Segundo Parcial and
// Nota are <input class="nota" maxlength="2">; Cursada and Condición are text the
// system computes from the parciales, and Nota is enabled only when Condición is EXA.
// So the extension writes the parciales, waits for Angular to recalculate, checks the
// Condición it computed against the one Aula Manager expects, and only then writes Nota.
//
// Real pages saved and anonymized that day (an open act, an act «Nunca Editada», the
// list of commissions) also show: the table sits inside an Angular <form>; buttons and
// the state chip (<span class="chip-estado chip-estado-abierta">) carry a Material
// icon whose name is part of their text («lock_openAbierta»); an act «Nunca Editada»
// has every box disabled with «A». (In the saved copy every Nota box looked disabled;
// on the live act EXA's Nota is enabled, as measured twice: the copy is not the truth there.)
//
// The final exam act (/actas/examen/<año>/<mes>/F/<sede>/<materia>/<cátedra>, «Examen
// FINAL» in the panel) is the same «tabla-notas» with only Apellido y Nombre, DNI and
// Nota, an enabled box with «A» or a grade; it erases an invalid grade when the box
// loses the focus. Its rows are the «examen» instance, like the libres act's.
//
// A CONFIRMAR con una pantalla real: the libres act (built from the tutorial video:
// «Examen LIBRE», Apellido y Nombre, DNI y Nota), remanentes, the chip of an act
// «Incorporada», and whether an act «Nunca Editada» shows «A» or an empty box once opened.

import type { Instancia } from "../envio";
import { escribir, normalizar } from "../completar";
import type { Adaptador, Control, FilaDePagina } from "./adaptador";

// A column of the act: the class Angular gives its cells and its header text, the fallback.
interface Columna {
  clase: string;
  encabezado: string; // compared without accents or case
}

// Envío field (and the DNI) → column of the act.
const COLUMNAS: Record<string, Columna> = {
  dni: { clase: "dni", encabezado: "dni" },
  primer_parcial: { clase: "parcial1", encabezado: "primer parcial" },
  segundo_parcial: { clase: "parcial2", encabezado: "segundo parcial" },
  cursada: { clase: "promedio", encabezado: "cursada" },
  condicion: { clase: "condicion", encabezado: "condicion" },
  nota: { clase: "nota", encabezado: "nota" },
};
// What the act accepts in a grade box (the Nota header's tooltip: «Notas válidas: 0 a 10 o A (ausente)»).
// The act itself does not check it: «11» or a letter would go in unmarked.
const NOTA_VALIDA = /^(10|[0-9]|A)$/;
const CAMPOS_CON_NOTA = ["primer_parcial", "segundo_parcial", "nota"];
// What the act computes in Condición: promocionó, examen (regular), insuficiente, ausente.
const CONDICIONES = ["PROM", "EXA", "INS", "AUS"];

// The toolbar says «Gestión de Actas CBC» and the login «Sistema de Actas»; either one names the system.
const NOMBRES_DEL_SISTEMA = ["gestion de actas cbc", "sistema de actas"];
// Lists: /actas/comisiones/<year>/<term>; a commission's act: /actas/comision/<year>/<term>/<code>/false.
const DIRECCION_DEL_SISTEMA = /^https?:\/\/www3\.cbc\.uba\.ar\/actas\//;
// An exam act (final or libres) has no parciales; its address or its title also say it.
const DIRECCION_DE_EXAMEN = /\/actas\/examen\//;
const TITULOS_DE_EXAMEN = ["examen libre", "examen final"];
const BOTON_ABRIR_ACTA = "abrir acta";
// The side panel's state chip: «Abierta», «Nunca Editada» or «Incorporada» (closed for good).
const SELECTOR_CHIP = ".titulo_acta .chip-estado, .chip-estado, mat-chip, .mat-mdc-chip";
const ESTADO_SIN_ABRIR = "nunca editada";
const ESTADO_CERRADA = "incorporada";
// The side panel's title («Comisión 99901», «Examen FINAL») and period («Segundo Cuatrimestre de 2026»).
const SELECTOR_TITULO = ".titulo_acta h4";
const SELECTOR_PERIODO = ".titulo_acta .periodo-acta";

const SELECTOR_TABLA_DE_NOTAS = "table.tabla-notas";
// The libres act and older Angular Material may render <mat-table> with ARIA roles instead.
const SELECTOR_TABLA = "table, [role='table'], [role='grid'], mat-table";
const SELECTOR_FILAS = "tr, [role='row']";
const SELECTOR_CELDAS = "th, td, [role='columnheader'], [role='cell'], [role='gridcell']";
const SELECTOR_CONTROL = "input:not([type='hidden']), select";
const SELECTOR_CONTROL_HABILITADO = "input:not([type='hidden']):not([disabled]), select:not([disabled])";
// Material icons are ligatures: their name is text inside buttons and chips.
const SELECTOR_ICONO = "mat-icon, .material-icons";
// Angular Material 15+ and older versions name the paginator's «1 – 10 of 91» label differently.
const SELECTOR_RANGO = ".mat-mdc-paginator-range-label, .mat-paginator-range-label";
const RANGO = /(\d+)\s*[–-]\s*(\d+)\s*(?:of|de)\s*(\d+)/i;

// The act recalculates Cursada, Condición and the Nota lock about 300 ms after a box
// loses the focus (measured 2026-12-12). The extension waits at least ESPERA_MINIMA_MS,
// twice that, and then until the table stops changing for QUIETUD_MS; never more than
// ESPERA_MAXIMA_MS. One wait for the whole page, not one per row.
const ESPERA_MINIMA_MS = 600;
const QUIETUD_MS = 150;
const ESPERA_MAXIMA_MS = 3000;

interface TablaDelActa {
  tabla: Element;
  encabezado: Element[]; // header cells, in order
  filas: HTMLElement[]; // every other row (data rows, and filter or paginator rows if any)
}

function textoDe(elemento: Element | null | undefined): string {
  return normalizar(elemento?.textContent ?? "");
}

// «lock_open Abrir Acta» → «Abrir Acta»: the text a person reads, without the icon's name.
function textoVisibleSinIconos(elemento: Element): string {
  const copia = elemento.cloneNode(true) as Element;
  copia.querySelectorAll(SELECTOR_ICONO).forEach((icono) => icono.remove());
  return (copia.textContent ?? "").replace(/\s+/g, " ").trim();
}

// The same, normalized for comparing («abrir acta»).
function textoSinIconos(elemento: Element): string {
  return normalizar(textoVisibleSinIconos(elemento));
}

function celdas(fila: Element): Element[] {
  return Array.from(fila.querySelectorAll(SELECTOR_CELDAS)).filter((c) => c.closest(SELECTOR_FILAS) === fila);
}

function esDeLaColumna(celda: Element, columna: Columna): boolean {
  return celda.classList.contains(`cdk-column-${columna.clase}`);
}

// Where a column is in the header: by its cdk-column class, else by its text; -1 if absent.
function indiceDe(encabezado: Element[], columna: Columna): number {
  const porClase = encabezado.findIndex((c) => esDeLaColumna(c, columna));
  return porClase !== -1 ? porClase : encabezado.map(textoDe).indexOf(columna.encabezado);
}

// The cell of a column in a row: its own cdk-column class first, its position as fallback.
function celdaDe(acta: TablaDelActa, fila: Element, columna: Columna): Element | undefined {
  const propias = celdas(fila);
  const porClase = propias.find((c) => esDeLaColumna(c, columna));
  if (porClase) return porClase;
  const indice = indiceDe(acta.encabezado, columna);
  return indice === -1 ? undefined : propias[indice];
}

// The act's table: the one whose header names a DNI and a Nota column (the list of
// acts has neither). The real act's class «tabla-notas» is tried first.
function tablaDelActa(documento: Document): TablaDelActa | null {
  const candidatas = [...documento.querySelectorAll(SELECTOR_TABLA_DE_NOTAS), ...documento.querySelectorAll(SELECTOR_TABLA)];
  for (const tabla of candidatas) {
    const filas = Array.from(tabla.querySelectorAll<HTMLElement>(SELECTOR_FILAS)).filter((f) => f.closest(SELECTOR_TABLA) === tabla);
    const filaDeEncabezado = filas.find((f) => f.querySelector("th, [role='columnheader']"));
    if (!filaDeEncabezado) continue;
    const encabezado = celdas(filaDeEncabezado);
    if (indiceDe(encabezado, COLUMNAS.dni) === -1 || indiceDe(encabezado, COLUMNAS.nota) === -1) continue;
    return { tabla, encabezado, filas: filas.filter((f) => f !== filaDeEncabezado) };
  }
  return null;
}

// By address on the real system; by name or by the act's own table on a saved page.
function esSistemaDeActasCbc(documento: Document): boolean {
  if (DIRECCION_DEL_SISTEMA.test(documento.location?.href ?? "")) return true;
  if (documento.querySelector(`${SELECTOR_TABLA_DE_NOTAS} .cdk-column-dni`)) return true;
  const texto = `${normalizar(documento.title)} ${textoDe(documento.body)}`;
  return NOMBRES_DEL_SISTEMA.some((nombre) => texto.includes(nombre));
}

// The final and libres acts carry the exam's grade; a commission's act, the cursada.
// Without a Primer Parcial column, the rows cannot be a cursada whatever the page says.
function esActaDeExamen(documento: Document, acta: TablaDelActa): boolean {
  if (indiceDe(acta.encabezado, COLUMNAS.primer_parcial) === -1) return true;
  if (DIRECCION_DE_EXAMEN.test(documento.location?.href ?? "")) return true;
  // Only the act's own title: the body also holds the extension's panel, with Aula Manager's words.
  const titulo = documento.querySelector(SELECTOR_TITULO);
  return titulo !== null && TITULOS_DE_EXAMEN.some((t) => textoSinIconos(titulo).includes(t));
}

function estadoDelActa(documento: Document): string | null {
  const chip = documento.querySelector(SELECTOR_CHIP);
  return chip ? textoSinIconos(chip) : null;
}

// An act that was never edited shows «Abrir Acta», and its boxes are all disabled.
function sinAbrir(documento: Document): boolean {
  const boton = Array.from(documento.querySelectorAll("button")).some((b) => textoSinIconos(b) === BOTON_ABRIR_ACTA);
  return boton || estadoDelActa(documento) === ESTADO_SIN_ABRIR;
}

// An «Incorporada» act shows every grade as text. Its chip is not confirmed yet, so a
// table without a single enabled box counts as closed too.
function cerrada(documento: Document, acta: TablaDelActa): boolean {
  return estadoDelActa(documento) === ESTADO_CERRADA || !acta.filas.some((f) => f.querySelector(SELECTOR_CONTROL_HABILITADO));
}

// «1 – 10 of 91» → the rows shown and the total, when the paginator hides some.
function rangoDelPaginador(documento: Document): { desde: number; hasta: number; total: number } | null {
  const etiqueta = documento.querySelector(SELECTOR_RANGO) ?? documento.querySelector("mat-paginator");
  const encontrado = RANGO.exec(etiqueta?.textContent ?? "");
  if (!encontrado) return null;
  const [desde, hasta, total] = encontrado.slice(1).map(Number);
  return { desde, hasta, total };
}

function filaDePagina(acta: TablaDelActa, fila: HTMLElement, documento: string, instancia: Instancia): FilaDePagina {
  return {
    documento,
    instancia,
    elemento: fila,
    // Looked up on every call: Angular may redraw a cell while it recalculates.
    campo: (nombre) => {
      const columna = COLUMNAS[nombre];
      return columna ? celdaDe(acta, fila, columna)?.querySelector<Control>(SELECTOR_CONTROL) ?? null : null;
    },
    texto: (nombre) => {
      const columna = COLUMNAS[nombre];
      const celda = columna ? celdaDe(acta, fila, columna) : undefined;
      return celda ? (celda.textContent ?? "").trim() : null;
    },
  };
}

// Resolves once ESPERA_MINIMA_MS went by and nothing in ``raiz`` changed for the last
// QUIETUD_MS, or after ESPERA_MAXIMA_MS whatever happens.
function hastaQueSeQuede(raiz: Node): Promise<void> {
  return new Promise((resolver) => {
    const inicio = Date.now();
    let ultimoCambio = inicio;
    // Angular rewrites the computed texts and sets «disabled» on the Nota box.
    const observador = new MutationObserver(() => { ultimoCambio = Date.now(); });
    observador.observe(raiz, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["disabled"] });
    const mirar = () => {
      const ahora = Date.now();
      const quieto = ahora - inicio >= ESPERA_MINIMA_MS && ahora - ultimoCambio >= QUIETUD_MS;
      if (!quieto && ahora - inicio < ESPERA_MAXIMA_MS) return void setTimeout(mirar, QUIETUD_MS / 3);
      observador.disconnect();
      resolver();
    };
    setTimeout(mirar, ESPERA_MINIMA_MS);
  });
}

// Leaving the box is what makes the act recalculate. When the browser does not move
// the focus (a window in the background fires no focus events), the events are sent
// by hand: «blur» for a listener on the box, «focusout» for one on the table.
function salirDe(elemento: Control): void {
  let salio = false;
  const anotar = () => { salio = true; };
  elemento.addEventListener("blur", anotar, { once: true });
  elemento.blur();
  elemento.removeEventListener("blur", anotar);
  if (salio) return;
  elemento.dispatchEvent(new FocusEvent("blur"));
  elemento.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}

const CAMPOS_PARCIALES = ["primer_parcial", "segundo_parcial"];

export const cbc: Adaptador = {
  id: "cbc",
  nombre: "Actas del CBC",
  plataforma: "cbc",
  botones: { guardar: "Grabar Notas", cerrar: "Cerrar Acta" },
  // A grade box nobody loaded yet shows «A» (ausente); it is filled without «Reemplazar».
  vacios: ["a"],
  // Cursada («promedio») is left out: Aula Manager does not send it, and Condición and Nota already follow from it.
  camposDelActa: ["primer_parcial", "segundo_parcial", "condicion", "nota"],
  calculados: ["condicion"],
  // Many docentes avoid the 3 in a failed parcial and write 2: same condition, not a difference.
  equivalente(nombre, enLaPagina, enAulaManager) {
    return CAMPOS_PARCIALES.includes(nombre) && enLaPagina.trim() === "2" && enAulaManager.trim() === "3";
  },
  dependientes: ["nota"],

  // As a person types: into the box, the value, out of the box (which recalculates).
  escribir(elemento, valor) {
    elemento.focus();
    escribir(elemento, valor);
    salirDe(elemento);
  },

  formato(nombre, valor) {
    if (CAMPOS_CON_NOTA.includes(nombre) && !NOTA_VALIDA.test(valor)) {
      return `«${valor}» no es una nota que acepte el acta en ${nombre} (0 a 10 o A)`;
    }
    if (nombre === "condicion" && !CONDICIONES.includes(valor)) {
      return `«${valor}» no es una condición del acta (${CONDICIONES.join(", ")})`;
    }
    return null;
  },

  reconoce(documento) {
    return esSistemaDeActasCbc(documento) && tablaDelActa(documento) !== null;
  },

  filas(documento) {
    const acta = tablaDelActa(documento);
    // Nothing to fill in an act not opened yet or already closed: the panel says why.
    if (!acta || sinAbrir(documento) || cerrada(documento, acta)) return [];
    // One row per student in every act: the commission's act carries the cursada, the final and libres acts the exam.
    const instancia: Instancia = esActaDeExamen(documento, acta) ? "examen" : "regularidad";
    const filas: FilaDePagina[] = [];
    for (const fila of acta.filas) {
      const documentoDeLaFila = (celdaDe(acta, fila, COLUMNAS.dni)?.textContent ?? "").replace(/\D/g, "");
      // The filter and paginator rows, if inside the table, have no DNI.
      if (documentoDeLaFila) filas.push(filaDePagina(acta, fila, documentoDeLaFila, instancia));
    }
    return filas;
  },

  esperarRecalculo(documento) {
    return hastaQueSeQuede(tablaDelActa(documento)?.tabla ?? documento.body);
  },

  // Before the act's <form>, not inside it: the panel is no part of what the act sends.
  lugarDelPanel(documento) {
    const tabla = tablaDelActa(documento)!.tabla;
    return (tabla.closest("form") ?? tabla) as HTMLElement;
  },

  // Only the act's panel, never a row: the report carries no names.
  descripcion(documento) {
    const partes = [SELECTOR_TITULO, SELECTOR_PERIODO]
      .map((selector) => documento.querySelector(selector))
      .map((elemento) => (elemento ? textoVisibleSinIconos(elemento) : ""))
      .filter(Boolean);
    const rango = rangoDelPaginador(documento);
    return {
      acta: partes.join(" · ") || documento.title,
      pagina: rango ? `alumnos ${rango.desde} a ${rango.hasta} de ${rango.total}` : "",
    };
  },

  avisos(documento) {
    const avisos: string[] = [];
    const acta = tablaDelActa(documento);
    if (acta && sinAbrir(documento)) {
      avisos.push("Esta acta todavía no está abierta. Tocá «Abrir Acta» en la plataforma y después volvé a «Completar esta página». La extensión no la abre.");
    } else if (acta && cerrada(documento, acta)) {
      // Seen live (2026-12-12): an open commission act shows every box disabled to the finals user.
      // The chip tells the two cases apart: a closed act, or an open one this user cannot edit.
      avisos.push(estadoDelActa(documento) === ESTADO_CERRADA
        ? "Esta acta está «Incorporada» (cerrada): la extensión no completa nada. Para corregirla, el jefe de cátedra le pide al departamento docente que la reabra."
        : "Esta acta no te deja cargar notas con el usuario con el que entraste (cada usuario carga sus actas: regulares, finales o libres). La extensión no completa nada: entrá con el usuario de esta acta.");
    }
    const rango = rangoDelPaginador(documento);
    if (rango && (rango.desde > 1 || rango.hasta < rango.total)) {
      avisos.push(
        `Esta página muestra los alumnos ${rango.desde} a ${rango.hasta} de ${rango.total}: solo se completan esos. ` +
        // The act shows at most 50 rows («Items per page»: 10, 25 or 50); it has no «all» option.
        (rango.total > 50
          ? "El acta muestra hasta 50 por página: elegí 50 en «Items per page» (al pie de la tabla), completá, grabá con «Grabar Notas», pasá a la página siguiente y volvé a tocar «Completar esta página»."
          : "Elegí 50 en «Items per page» (al pie de la tabla) para verlos a todos en una página y volvé a tocar «Completar esta página»."),
      );
    }
    return avisos;
  },
};
