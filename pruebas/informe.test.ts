// @vitest-environment jsdom
// Checking what the act already has («verificar sin reemplazar») and the per-row
// report, on the fake CBC act (invented students and grades) and on Guaraní.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cbc } from "../src/adaptadores/cbc";
import { guarani } from "../src/adaptadores/guarani";
import { completar, type FilaDeInforme } from "../src/completar";
import type { Envio } from "../src/envio";
import { encabezadoDelInforme, informeCsv, nombreDelInforme } from "../src/informe";

// Every completar() on the CBC waits for the act to recalculate (600 ms or more).
vi.setConfig({ testTimeout: 15000 });

function leer(nombre: string): string {
  return readFileSync(join(__dirname, "paginas", nombre), "utf-8");
}

// DOMParser never runs a page's scripts: the one that imitates Angular is run here, on that document.
function abrir(nombre: string): Document {
  const documento = new DOMParser().parseFromString(leer(nombre), "text/html");
  for (const script of documento.querySelectorAll("script")) new Function("document", script.textContent!)(documento);
  return documento;
}

function caja(documento: Document, id: string): HTMLInputElement {
  return documento.getElementById(id) as HTMLInputElement;
}

function envio(alumnos: [string, Record<string, string>][]): Envio {
  return {
    version: 1, plataforma: "cbc", comision: "99901 · Biología", generado: "2026-12-12T10:00:00-03:00",
    alumnos: alumnos.map(([dni, regularidad]) => ({ dni, instancias: { regularidad } })),
  };
}

// The report without the instance (always «regularidad» here), easier to read.
function lineas(informe: FilaDeInforme[]): string[][] {
  return informe.map((f) => [f.documento, f.campo, f.en_la_pagina, f.en_aula_manager, f.resultado]);
}

// The fake act holds: 41000000 and 41000001 with nothing loaded («A»), 41000002 with
// 7 and 5 (EXA, final not loaded), 41000003 with nothing, 41000004 with 8 and 9
// (PROM) and 41000005 with 3 and 2 (INS).
const REVISION = envio([
  ["41000000", { primer_parcial: "A", segundo_parcial: "A", condicion: "AUS" }], // «A» where the act has «A»
  ["41000001", { primer_parcial: "6", segundo_parcial: "4", condicion: "EXA", nota: "5" }], // loads into empty boxes
  ["41000002", { primer_parcial: "7", segundo_parcial: "5", condicion: "EXA", nota: "6" }], // coincides; the final goes into «A»
  ["41000004", { primer_parcial: "8", segundo_parcial: "9", condicion: "PROM" }], // all coincides
  ["41000005", { primer_parcial: "3", segundo_parcial: "4", condicion: "INS" }], // segundo parcial differs (2 for a 3 would coincide)
  ["41000099", { primer_parcial: "9", segundo_parcial: "9", condicion: "PROM" }], // on another page of the act
]);

// 41000001's boxes empty, as an act just opened might show them (not seen yet: «A» or
// empty), and 41000002's 7 typed «07» (the box takes two characters).
function actaParaRevisar(): Document {
  const documento = abrir("cbc_regulares.html");
  caja(documento, "n1_1").value = "";
  caja(documento, "n2_1").value = "";
  caja(documento, "n1_2").value = "07";
  return documento;
}

describe("verificar sin reemplazar", () => {
  test("lo vacío o «A» se carga, lo igual coincide y lo distinto se anota sin pisarlo", async () => {
    const documento = actaParaRevisar();
    const resumen = await completar(cbc, documento, REVISION, false);
    expect(resumen.filas.map((r) => [r.fila.documento, r.estado])).toEqual([
      ["41000000", "ya_tenia"], ["41000001", "completado"], ["41000002", "completado"],
      ["41000003", "no_encontrado"], ["41000004", "ya_tenia"], ["41000005", "difiere"],
    ]);
    expect([caja(documento, "n1_1").value, caja(documento, "n2_1").value, caja(documento, "n3_1").value]).toEqual(["6", "4", "5"]);
    expect(caja(documento, "n3_2").value).toBe("6");
    // Not overwritten: the act keeps its 2, and Aula Manager's 4 is in the detail.
    expect(caja(documento, "n2_5").value).toBe("2");
    expect(resumen.filas[5].diferencias).toEqual(["segundo_parcial: acta 2 · Aula Manager 4"]);
    expect(resumen.filas[5].problemas).toEqual([]);
    expect(resumen.cuantos).toEqual({ completado: 2, para_revisar: 0, ya_tenia: 2, difiere: 1, con_problemas: 0, no_encontrado: 1, sin_datos: 0 });
  });

  test("el informe tiene cada campo de cada fila de la página, y nada de los alumnos de otra página", async () => {
    const resumen = await completar(cbc, actaParaRevisar(), REVISION, false);
    expect(lineas(resumen.informe)).toEqual([
      ["41000000", "primer_parcial", "A", "A", "coincide"],
      ["41000000", "segundo_parcial", "A", "A", "coincide"],
      ["41000000", "condicion", "AUS", "AUS", "coincide"],
      ["41000001", "primer_parcial", "", "6", "cargado"],
      ["41000001", "segundo_parcial", "", "4", "cargado"],
      ["41000001", "nota", "A", "5", "cargado"],
      ["41000001", "condicion", "EXA", "EXA", "coincide"],
      ["41000002", "primer_parcial", "07", "7", "coincide"],
      ["41000002", "segundo_parcial", "5", "5", "coincide"],
      ["41000002", "nota", "A", "6", "cargado"],
      ["41000002", "condicion", "EXA", "EXA", "coincide"],
      // Not sent by Aula Manager: what the act holds for that DNI.
      ["41000003", "primer_parcial", "A", "", "no_esta_en_aula_manager"],
      ["41000003", "segundo_parcial", "A", "", "no_esta_en_aula_manager"],
      ["41000003", "nota", "A", "", "no_esta_en_aula_manager"],
      ["41000003", "condicion", "AUS", "", "no_esta_en_aula_manager"],
      ["41000004", "primer_parcial", "8", "8", "coincide"],
      ["41000004", "segundo_parcial", "9", "9", "coincide"],
      ["41000004", "condicion", "PROM", "PROM", "coincide"],
      ["41000005", "primer_parcial", "3", "3", "coincide"],
      ["41000005", "segundo_parcial", "2", "4", "difiere"],
      ["41000005", "condicion", "INS", "INS", "coincide"],
    ]);
    expect(resumen.informe.every((f) => f.instancia === "regularidad")).toBe(true);
    expect(resumen.informe.some((f) => f.documento === "41000099")).toBe(false);
  });

  test("con «Reemplazar» lo distinto se pisa y queda como cargado", async () => {
    const documento = actaParaRevisar();
    const resumen = await completar(cbc, documento, REVISION, true);
    expect(caja(documento, "n2_5").value).toBe("4");
    expect(resumen.filas[5].estado).toBe("completado");
    expect(lineas(resumen.filas[5].informe)[1]).toEqual(["41000005", "segundo_parcial", "2", "4", "cargado"]);
  });

  test("un parcial que Aula Manager mandó ajustado se carga, la fila queda para revisar y el informe dice el valor propio", async () => {
    const documento = abrir("cbc_regulares.html");
    // 41000000 has «A» and «A». The cátedra says EXA for 8 (recuperatorio) and 8: Aula Manager sends the 8 as 4.
    const ajustado: Envio = {
      ...envio([["41000000", { primer_parcial: "4", segundo_parcial: "8", condicion: "EXA" }]]),
    };
    ajustado.alumnos[0].ajustados = { regularidad: { primer_parcial: "8" } };
    const resumen = await completar(cbc, documento, ajustado, false);
    expect(caja(documento, "n1_0").value).toBe("4");
    expect(resumen.filas[0].estado).toBe("para_revisar");
    expect(resumen.filas[0].avisos).toEqual(["primer_parcial: va 4, en Aula Manager es 8 (ajustado para que el acta calcule la condición de la cátedra)"]);
    expect(resumen.filas[0].informe.find((f) => f.campo === "primer_parcial")).toMatchObject({ en_aula_manager: "4", ajustado_desde: "8", resultado: "cargado" });
    expect(resumen.filas[0].informe.find((f) => f.campo === "segundo_parcial")?.ajustado_desde).toBeUndefined();
    const csv = informeCsv(resumen.informe, { acta: "Comisión 99901", pagina: "", fecha: "2026-12-12T00:00:00.000Z", comision: "x" });
    expect(csv).toContain("41000000,regularidad,primer_parcial,A,4,cargado,8");
  });

  test("una condición distinta que viene de una nota distinta es una diferencia, no un problema, y la nota no se carga", async () => {
    const documento = abrir("cbc_regulares.html");
    // The act has 7 and 5 (EXA); Aula Manager, 7 and 8 (PROM).
    const resumen = await completar(cbc, documento, envio([["41000002", { primer_parcial: "7", segundo_parcial: "8", condicion: "PROM", nota: "9" }]]), false);
    expect(resumen.filas[2].estado).toBe("difiere");
    expect(resumen.filas[2].diferencias).toEqual([
      "segundo_parcial: acta 5 · Aula Manager 8", "condicion: acta EXA · Aula Manager PROM", "nota: acta A · Aula Manager 9",
    ]);
    expect(caja(documento, "n3_2").value).toBe("A");
  });

  test("un alumno sin datos para esta acta, o un final cargado que Aula Manager no tiene, también se informan", async () => {
    const documento = abrir("cbc_regulares.html");
    caja(documento, "n3_2").value = "8"; // a final someone loaded by hand
    const datos: Envio = {
      ...envio([["41000002", { primer_parcial: "7", segundo_parcial: "5", condicion: "EXA" }]]),
    };
    datos.alumnos.push({ dni: "41000004", instancias: { examen: { nota: "7" } } });
    const resumen = await completar(cbc, documento, datos, false);
    expect(resumen.filas[2].estado).toBe("ya_tenia");
    expect(lineas(resumen.filas[2].informe)).toContainEqual(["41000002", "nota", "8", "", "sin_dato_en_aula_manager"]);
    expect(resumen.filas[4].estado).toBe("sin_datos");
    expect(lineas(resumen.filas[4].informe)).toEqual([
      ["41000004", "primer_parcial", "8", "", "sin_dato_en_aula_manager"],
      ["41000004", "segundo_parcial", "9", "", "sin_dato_en_aula_manager"],
      ["41000004", "nota", "9", "", "sin_dato_en_aula_manager"],
      ["41000004", "condicion", "PROM", "", "sin_dato_en_aula_manager"],
    ]);
  });

  test("una fila que no se pudo completar informa cada campo como problema", async () => {
    const resumen = await completar(cbc, abrir("cbc_regulares.html"), envio([["41000003", { primer_parcial: "11", segundo_parcial: "4", condicion: "EXA" }]]), false);
    expect(lineas(resumen.filas[3].informe)).toEqual([
      ["41000003", "primer_parcial", "A", "11", "problema"],
      ["41000003", "segundo_parcial", "A", "4", "problema"],
      ["41000003", "condicion", "AUS", "EXA", "problema"],
    ]);
  });

  test("en el acta de final, la nota en «A» se carga y la que ya está se compara", async () => {
    const final: Envio = { ...REVISION, alumnos: [
      { dni: "41000000", instancias: { examen: { nota: "7" } } },
      { dni: "41000002", instancias: { examen: { nota: "6" } } },
      { dni: "41000004", instancias: { examen: { nota: "3" } } },
    ] };
    const resumen = await completar(cbc, abrir("cbc_final.html"), final, false);
    expect(lineas(resumen.informe)).toEqual([
      ["41000000", "nota", "A", "7", "cargado"],
      ["41000001", "nota", "A", "", "no_esta_en_aula_manager"],
      ["41000002", "nota", "6", "6", "coincide"],
      ["41000003", "nota", "A", "", "no_esta_en_aula_manager"],
      ["41000004", "nota", "2", "3", "difiere"],
    ]);
  });

  test("en Guaraní lo distinto tampoco se pisa, y el informe usa el texto de cada opción", async () => {
    const documento = new DOMParser().parseFromString(leer("guarani_cursada.html"), "text/html");
    const datos: Envio = { version: 1, plataforma: "guarani", comision: "70802 · Biología", generado: "2026-11-05T10:00:00-03:00", alumnos: [
      { dni: "41000001", instancias: { regularidad: { fecha: "01/07/2026", resultado: "Aprobado", condicion: "Libre" } } },
    ] };
    const resumen = await completar(guarani, documento, datos, false);
    const condicion = documento.querySelector<HTMLSelectElement>('[name="renglones[1002][cond_regularidad]"]')!;
    expect(condicion.selectedOptions[0].textContent!.trim()).toBe("Regular");
    expect(lineas(resumen.filas[1].informe)).toEqual([
      ["41000001", "fecha", "01/07/2026", "01/07/2026", "coincide"],
      ["41000001", "condicion", "Regular", "Libre", "difiere"],
      ["41000001", "resultado", "Aprobado", "Aprobado", "coincide"],
    ]);
    // A row Aula Manager did not send lists Guaraní's fields as they are (empty here).
    expect(resumen.filas[0].informe.map((f) => f.campo)).toEqual(["fecha", "nota", "condicion", "resultado", "observacion"]);
  });
});

describe("el informe en CSV", () => {
  test("lleva el acta, la fecha y la página, las columnas y solo DNI: ningún nombre", async () => {
    const documento = actaParaRevisar();
    const resumen = await completar(cbc, documento, REVISION, false);
    const encabezado = encabezadoDelInforme(cbc, documento, REVISION, new Date("2026-12-12T15:30:00Z"));
    expect(encabezado).toEqual({
      acta: "Comisión 99901 · Segundo Cuatrimestre de 2026", pagina: "alumnos 1 a 6 de 6",
      fecha: "2026-12-12T15:30:00.000Z", comision: "99901 · Biología",
    });
    const csv = informeCsv(resumen.informe, encabezado);
    const renglones = csv.trimEnd().split("\r\n");
    expect(renglones.slice(0, 5)).toEqual([
      "# acta: Comisión 99901 · Segundo Cuatrimestre de 2026",
      "# pagina: alumnos 1 a 6 de 6",
      "# fecha: 2026-12-12T15:30:00.000Z",
      "# aula_manager: 99901 · Biología",
      "documento,instancia,campo,en_la_pagina,en_aula_manager,resultado,ajustado_desde",
    ]);
    expect(renglones).toContain("41000005,regularidad,segundo_parcial,2,4,difiere,");
    expect(renglones).toHaveLength(5 + resumen.informe.length);
    // Every «Apellido y Nombre» of the act stays out.
    const nombres = Array.from(documento.querySelectorAll(".cdk-column-apenom")).map((c) => c.textContent!.trim()).filter((n) => n && n !== "Apellido y Nombre");
    expect(nombres).toHaveLength(6);
    for (const nombre of nombres) expect(csv).not.toContain(nombre);
    expect(csv).not.toMatch(/ALUMNO|PRUEBA/);
    expect(nombreDelInforme(encabezado)).toBe("informe-comision-99901-2026-12-12.csv");
  });

  test("un texto de la página con comas, comillas o una fórmula queda como texto", () => {
    const linea: FilaDeInforme = { documento: "41000000", instancia: "examen", campo: "nota", en_la_pagina: '=HYPERLINK("x")', en_aula_manager: "7, 8", resultado: "difiere" };
    const csv = informeCsv([linea], { acta: "Acta\nde prueba", pagina: "", fecha: "2026-12-12T00:00:00.000Z", comision: "x" });
    expect(csv).toContain(`41000000,examen,nota,"'=HYPERLINK(""x"")","7, 8",difiere`);
    expect(csv).toContain("# acta: Acta de prueba");
  });
});
