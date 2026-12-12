// The contract every platform implements: find the rows on the page and the field
// elements inside them. Filling, matching and marking are shared (completar.ts).

import type { Instancia } from "../envio";

export type Control = HTMLInputElement | HTMLSelectElement;

export interface FilaDePagina {
  // Identity as the page shows it: digits only, DNI or CUIT.
  documento: string;
  instancia: Instancia;
  // The row element, to mark it; for multi-row students, the row of this instance.
  elemento: HTMLElement;
  // The element that holds ``campo`` in this row, if the platform has it here.
  campo(nombre: string): Control | null;
  // What the row shows for a field the platform computes itself (``calculados``), or
  // null when this page has no such column.
  texto?(nombre: string): string | null;
}

export interface Adaptador {
  id: string;
  nombre: string;
  plataforma: string; // matches Envio.plataforma
  // True when the document is a grade-loading page this adapter understands.
  reconoce(documento: Document): boolean;
  filas(documento: Document): FilaDePagina[];
  // Where the panel goes: right before this element.
  lugarDelPanel(documento: Document): HTMLElement;
  // What a field shows before anyone loaded a grade («A» on a CBC act just opened):
  // such a field counts as empty, so it is filled without «Reemplazar».
  vacios?: string[];
  // Why a value cannot go into this platform's field (null when it can): checked
  // before anything in the row is written.
  formato?(nombre: string, valor: string): string | null;
  // Fields the platform derives from others (the CBC's Condición). Never written:
  // after the recalculation, what the row shows is compared with what was sent.
  calculados?: string[];
  // Fields the platform enables or locks according to the recalculation (the CBC's
  // Nota): written only after it, and only if the platform left them enabled.
  dependientes?: string[];
  // Resolves once the platform finished recalculating after the first fields were
  // written (Angular may do it on a later tick). Needed with ``calculados`` or ``dependientes``.
  esperarRecalculo?(documento: Document): Promise<void>;
  // How a value goes into a field, when setting it and sending «input» and «change»
  // is not enough (the CBC recalculates only when the box loses the focus).
  escribir?(elemento: Control, valor: string): void;
  // The platform's own words for its buttons, for the panel's closing notice (default «Guardar» and «Cerrar y firmar el acta»).
  botones?: { guardar: string; cerrar: string };
  // Notes about the page itself for the docente (more pages to fill, act not open yet).
  avisos?(documento: Document): string[];
  // Anything the platform needs once fields changed programmatically.
  despuesDeCompletar?(documento: Document): void;
}
