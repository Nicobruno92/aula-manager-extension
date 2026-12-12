// The report of one «Completar esta página», as CSV: one line per row and field,
// with what the page showed, what Aula Manager sent and what happened, and Aula
// Manager's own value when it sent that field adjusted («ajustado_desde»).
//
// Only DNIs and values, never a name: the extension has none from Aula Manager, and
// it does not copy the act's «Apellido y Nombre». Aula Manager adds the names when it
// reads the report back.

import type { Adaptador } from "./adaptadores/adaptador";
import type { FilaDeInforme } from "./completar";
import type { Envio } from "./envio";

export const COLUMNAS_DEL_INFORME: (keyof FilaDeInforme)[] = ["documento", "instancia", "campo", "en_la_pagina", "en_aula_manager", "resultado", "ajustado_desde"];

export interface EncabezadoDelInforme {
  acta: string; // what the platform calls the act («Comisión 99901 · Segundo Cuatrimestre de 2026»)
  pagina: string; // which part of a paginated act («alumnos 1 a 10 de 37»), or ""
  fecha: string; // ISO time of the check
  comision: string; // the envío's commission, as Aula Manager named it
}

// A spreadsheet runs a cell that starts with one of these as a formula; the act's
// texts come from a web page, so such a cell is written as text.
const INICIO_DE_FORMULA = /^[=+\-@\t\r]/;

function celda(valor: string): string {
  const seguro = INICIO_DE_FORMULA.test(valor) ? `'${valor}` : valor;
  return /[",\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

function linea(valores: string[]): string {
  return valores.map(celda).join(",");
}

export function encabezadoDelInforme(adaptador: Adaptador, documento: Document, envio: Envio, ahora = new Date()): EncabezadoDelInforme {
  const { acta, pagina } = adaptador.descripcion?.(documento) ?? { acta: documento.title, pagina: "" };
  return { acta, pagina, fecha: ahora.toISOString(), comision: envio.comision };
}

// The header goes in lines starting with «#» (pandas: ``read_csv(..., comment="#")``),
// then the column names and one line per report entry.
export function informeCsv(informe: FilaDeInforme[], encabezado: EncabezadoDelInforme): string {
  const cabecera = [
    `# acta: ${encabezado.acta}`,
    `# pagina: ${encabezado.pagina || "toda la que se ve"}`,
    `# fecha: ${encabezado.fecha}`,
    `# aula_manager: ${encabezado.comision}`,
  ].map((texto) => texto.replace(/[\r\n]+/g, " "));
  const filas = informe.map((f) => linea(COLUMNAS_DEL_INFORME.map((c) => f[c] ?? "")));
  return [...cabecera, linea(COLUMNAS_DEL_INFORME), ...filas].join("\r\n") + "\r\n";
}

// «informe-comision-99901-2026-12-12.csv»: the act's first words and the date, no names.
export function nombreDelInforme(encabezado: EncabezadoDelInforme): string {
  const acta = encabezado.acta.split("·")[0].normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `informe-${acta || "acta"}-${encabezado.fecha.slice(0, 10)}.csv`;
}

// Downloads the CSV from the page itself (a Blob and an <a download>): nothing leaves the computer.
export function bajarInforme(documento: Document, csv: string, nombre: string): void {
  // The BOM makes Excel read the accents as UTF-8.
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const enlace = documento.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.hidden = true;
  documento.body.append(enlace);
  enlace.click();
  enlace.remove();
  // Revoked later: the download starts after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
