// How each row is marked on the platform's page after «Completar esta página»: a
// class of ours (colored by pagina.css) and a tooltip with what happened.

import type { Estado, Resumen } from "./completar";

export const CLASES: Record<Estado, string> = {
  completado: "am-completado",
  para_revisar: "am-para-revisar",
  ya_tenia: "am-ya-tenia",
  difiere: "am-difiere",
  con_problemas: "am-con-problemas",
  no_encontrado: "am-no-encontrado",
  sin_datos: "am-sin-datos",
};

export const LEYENDAS: Record<Estado, string> = {
  completado: "completados",
  para_revisar: "completados con algo para revisar",
  ya_tenia: "ya tenían lo mismo que Aula Manager (no se tocaron)",
  difiere: "tienen algo distinto de Aula Manager (no se pisó; revisá el detalle)",
  con_problemas: "con problemas (revisá el detalle)",
  no_encontrado: "no están en lo que mandó Aula Manager",
  sin_datos: "sin datos para esta acta",
};

export function marcar(resumen: Resumen): void {
  for (const { fila, estado, problemas, diferencias, avisos } of resumen.filas) {
    // Only our own classes change: Guaraní's classes drive its scripts.
    fila.elemento.classList.remove(...Object.values(CLASES));
    fila.elemento.classList.add(CLASES[estado]);
    fila.elemento.title = `Aula Manager: ${[LEYENDAS[estado], ...problemas, ...diferencias, ...avisos].join("; ")}`;
  }
}
