// @vitest-environment jsdom
// The CBC act («Gestión de Actas CBC») with fake pages that copy the DOM of real pages
// saved on 2026-12-12 (invented students and grades) and a small script that
// recalculates like the real act: on leaving a box, about 300 ms later.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { JSDOM } from "jsdom";

import { adaptadorPara } from "../src/adaptadores";
import { cbc } from "../src/adaptadores/cbc";
import { guarani } from "../src/adaptadores/guarani";
import { completar } from "../src/completar";
import type { Envio } from "../src/envio";

const PAGINAS_CBC = ["cbc_regulares.html", "cbc_incorporada.html", "cbc_final.html", "cbc_libres.html", "cbc_sin_abrir.html"];
// Every completar() on the CBC waits for the act to recalculate (600 ms or more).
vi.setConfig({ testTimeout: 15000 });
const PAGINAS_GUARANI = ["guarani_cursada.html", "guarani_cursada_otra_universidad.html", "guarani_mesa.html", "guarani_promocion.html"];
// Fake DNIs for the paginated act, generated so no literal document number is added here.
const PRIMER_DNI_PAGINADO = 42000000;

function leer(nombre: string): string {
  return readFileSync(join(__dirname, "paginas", nombre), "utf-8");
}

// DOMParser never runs a page's scripts: the one that imitates Angular is run here, on that document.
function abrir(nombre: string, html = leer(nombre)): Document {
  const documento = new DOMParser().parseFromString(html, "text/html");
  for (const script of documento.querySelectorAll("script")) new Function("document", script.textContent!)(documento);
  return documento;
}

function filaDe(documento: Document, dni: string): HTMLElement {
  return Array.from(documento.querySelectorAll<HTMLElement>("tbody tr")).find((f) => f.querySelector(".cdk-column-dni")!.textContent === dni)!;
}

// Envío field → the act's column class, where they differ.
const CLASES: Record<string, string> = { primer_parcial: "parcial1", segundo_parcial: "parcial2" };

// What a column shows in a student's row: the box's value, or the text the act computed.
function celda(documento: Document, dni: string, columna: string): string {
  const td = filaDe(documento, dni).querySelector(`.cdk-column-${CLASES[columna] ?? columna}`)!;
  return td.querySelector("input")?.value ?? td.textContent!.trim();
}

function notaHabilitada(documento: Document, dni: string): boolean {
  return !filaDe(documento, dni).querySelector<HTMLInputElement>(".cdk-column-nota input")!.disabled;
}

const BASE: Envio = { version: 1, plataforma: "cbc", comision: "99901 · Biología", generado: "2026-12-12T10:00:00-03:00", alumnos: [] };

function envio(alumnos: [string, Record<string, string>][]): Envio {
  return { ...BASE, alumnos: alumnos.map(([dni, regularidad]) => ({ dni, instancias: { regularidad } })) };
}

// A promotion, an EXA with the final taken and an insufficient cursada.
const REGULARES = envio([
  ["41000000", { primer_parcial: "8", segundo_parcial: "7", condicion: "PROM" }],
  ["41000001", { primer_parcial: "6", segundo_parcial: "4", condicion: "EXA", nota: "5" }],
  ["41000003", { primer_parcial: "2", segundo_parcial: "3", condicion: "INS" }],
]);

// The commission's act with ``visibles`` fresh rows on screen and the paginator saying
// «desde – hasta of total», as Angular Material shows 10 rows per page by default.
function actaPaginada(visibles: number, rango: string): Document {
  const documento = abrir("cbc_regulares.html");
  const cuerpo = documento.querySelector("tbody")!;
  const modelo = filaDe(documento, "41000001"); // a row nobody loaded yet
  cuerpo.replaceChildren();
  for (let i = 0; i < visibles; i++) {
    const fila = modelo.cloneNode(true) as HTMLElement;
    fila.querySelector(".cdk-column-dni")!.textContent = String(PRIMER_DNI_PAGINADO + i);
    cuerpo.append(fila);
  }
  documento.querySelector(".mat-mdc-paginator-range-label")!.textContent = rango;
  return documento;
}

function envioPaginado(cuantos: number): Envio {
  return envio(Array.from({ length: cuantos }, (_, i): [string, Record<string, string>] => [
    String(PRIMER_DNI_PAGINADO + i), { primer_parcial: "6", segundo_parcial: "4", condicion: "EXA", nota: "5" },
  ]));
}

describe("reconocer la página", () => {
  test("por la dirección real del CBC, aunque la página no diga el nombre ni tenga la tabla «tabla-notas»", () => {
    const html = leer("cbc_regulares.html").replace(/gesti.{1,2}n de actas cbc|sistema de actas/giu, "").replace(" tabla-notas", "");
    expect(cbc.reconoce(new JSDOM(html, { url: "https://example.org/actas/" }).window.document)).toBe(false);
    const enElCbc = new JSDOM(html, { url: "https://www3.cbc.uba.ar/actas/comision/2026/2/99901/false" }).window.document;
    expect(cbc.reconoce(enElCbc)).toBe(true);
    expect(adaptadorPara(enElCbc)).toBe(cbc);
  });

  test("por la estructura: la tabla «tabla-notas» con su columna de DNI, aun fuera de la dirección real", () => {
    const html = leer("cbc_regulares.html").replace(/gesti.{1,2}n de actas cbc|sistema de actas/giu, "");
    expect(cbc.reconoce(new JSDOM(html, { url: "https://example.org/guardada.html" }).window.document)).toBe(true);
  });

  test("detecta solo el CBC en sus actas, y no lo confunde con Guaraní", () => {
    for (const pagina of PAGINAS_CBC) {
      expect(adaptadorPara(abrir(pagina))?.id, pagina).toBe("cbc");
      expect(guarani.reconoce(abrir(pagina)), pagina).toBe(false);
    }
  });

  test("en Guaraní elige Guaraní y el CBC no la reconoce", () => {
    for (const pagina of PAGINAS_GUARANI) {
      expect(adaptadorPara(abrir(pagina))?.id, pagina).toBe("guarani");
      expect(cbc.reconoce(abrir(pagina)), pagina).toBe(false);
    }
  });

  test("no reconoce la lista de comisiones, ni en su dirección real", () => {
    const html = leer("cbc_lista_de_comisiones.html");
    expect(cbc.reconoce(abrir("cbc_lista_de_comisiones.html"))).toBe(false);
    expect(adaptadorPara(abrir("cbc_lista_de_comisiones.html"))).toBeUndefined();
    expect(cbc.reconoce(new JSDOM(html, { url: "https://www3.cbc.uba.ar/actas/comisiones/2026/2" }).window.document)).toBe(false);
  });

  test("no reconoce la lista de finales, ni en su dirección real", () => {
    const html = leer("cbc_lista_de_finales.html");
    expect(adaptadorPara(abrir("cbc_lista_de_finales.html"))).toBeUndefined();
    expect(cbc.reconoce(new JSDOM(html, { url: "https://www3.cbc.uba.ar/actas/examenes/F/2026/12" }).window.document)).toBe(false);
  });

  test("el acta de final se reconoce por su dirección y es de examen, no de cursada", () => {
    const html = leer("cbc_final.html").replace(/gesti.{1,2}n de actas cbc/giu, "").replace(" tabla-notas", "");
    const enElCbc = new JSDOM(html, { url: "https://www3.cbc.uba.ar/actas/examen/2026/12/F/9/8/99" }).window.document;
    expect(adaptadorPara(enElCbc)).toBe(cbc);
    expect(cbc.filas(enElCbc).map((f) => f.instancia)).toEqual(["examen", "examen", "examen", "examen", "examen"]);
  });

  test("una tabla con DNI y Nota fuera del sistema de actas no es el CBC", () => {
    const otra = new DOMParser().parseFromString("<table><tr><th>DNI</th><th>Nota</th></tr><tr><td>1</td><td><input></td></tr></table>", "text/html");
    expect(cbc.reconoce(otra)).toBe(false);
  });

  test("cada fila sabe de qué alumno es, por la columna del DNI", () => {
    expect(cbc.filas(abrir("cbc_regulares.html")).map((f) => [f.documento, f.instancia])).toEqual([
      ["41000000", "regularidad"], ["41000001", "regularidad"], ["41000002", "regularidad"],
      ["41000003", "regularidad"], ["41000004", "regularidad"], ["41000005", "regularidad"],
    ]);
    // The final exam act: only Apellido y Nombre, DNI and Nota.
    expect(cbc.filas(abrir("cbc_final.html")).map((f) => [f.documento, f.instancia])).toEqual([
      ["41000000", "examen"], ["41000001", "examen"], ["41000002", "examen"], ["41000003", "examen"], ["41000004", "examen"],
    ]);
    expect(cbc.filas(abrir("cbc_libres.html")).map((f) => [f.documento, f.instancia])).toEqual([
      ["41000000", "examen"], ["41000001", "examen"],
    ]);
  });

  test("sin las clases cdk-column-* encuentra las columnas por el texto del encabezado", async () => {
    const html = leer("cbc_regulares.html").replace(/ cdk-column-\w+/g, "");
    const documento = abrir("cbc_regulares.html", html);
    const fila = cbc.filas(documento)[1];
    expect(fila.documento).toBe("41000001");
    expect(fila.texto!("condicion")).toBe("AUS");
    expect(fila.campo("primer_parcial")).toBe(documento.querySelectorAll("tbody tr")[1].querySelectorAll("input")[0]);
  });
});

describe("completar el acta de una comisión", () => {
  test("llena los parciales, y la nota solo en EXA, después de que el acta recalcula", async () => {
    const documento = abrir("cbc_regulares.html");
    const resumen = await completar(cbc, documento, REGULARES, false);
    expect(["primer_parcial", "segundo_parcial"].map((c) => cbc.filas(documento)[0].campo(c)!.value)).toEqual(["8", "7"]);
    // PROM: the act computed Cursada 8 and put it in the locked Nota box.
    expect([celda(documento, "41000000", "promedio"), celda(documento, "41000000", "condicion"), celda(documento, "41000000", "nota")])
      .toEqual(["8", "PROM", "8"]);
    expect(notaHabilitada(documento, "41000000")).toBe(false);
    // EXA: the Nota box was enabled by the act, and the final's grade went in.
    expect([celda(documento, "41000001", "condicion"), celda(documento, "41000001", "nota")]).toEqual(["EXA", "5"]);
    // INS: Cursada 2.5 never rounds up to a pass.
    expect([celda(documento, "41000003", "promedio"), celda(documento, "41000003", "condicion"), celda(documento, "41000003", "nota")])
      .toEqual(["3", "INS", "3"]);
    expect(resumen.filas.map((r) => [r.fila.documento, r.estado])).toEqual([
      ["41000000", "completado"], ["41000001", "completado"], ["41000002", "no_encontrado"],
      ["41000003", "completado"], ["41000004", "no_encontrado"], ["41000005", "no_encontrado"],
    ]);
  });

  test("espera el recálculo de Angular antes de leer la condición", async () => {
    const documento = abrir("cbc_regulares.html");
    const enCurso = completar(cbc, documento, REGULARES, false);
    // The parciales are in, but the act has not recalculated yet (it does on a later tick).
    expect(celda(documento, "41000001", "primer_parcial")).toBe("6");
    expect(celda(documento, "41000001", "condicion")).toBe("AUS");
    expect(celda(documento, "41000001", "nota")).toBe("A");
    expect((await enCurso).cuantos.completado).toBe(3);
    expect(celda(documento, "41000001", "nota")).toBe("5");
  });

  test("empareja por DNI, no por el orden de las filas", async () => {
    const documento = abrir("cbc_regulares.html");
    await completar(cbc, documento, { ...REGULARES, alumnos: [...REGULARES.alumnos].reverse() }, false);
    expect(celda(documento, "41000000", "condicion")).toBe("PROM");
    expect(celda(documento, "41000001", "nota")).toBe("5");
    expect(celda(documento, "41000002", "primer_parcial")).toBe("7");
  });

  test("la condición nunca se escribe: si el acta calculó otra, la fila queda en rojo y la nota sin tocar", async () => {
    const documento = abrir("cbc_regulares.html");
    const distinta = envio([["41000001", { primer_parcial: "6", segundo_parcial: "4", condicion: "PROM", nota: "5" }]]);
    const resumen = await completar(cbc, documento, distinta, false);
    const fila = resumen.filas.find((r) => r.fila.documento === "41000001")!;
    expect(fila.estado).toBe("con_problemas");
    expect(fila.problemas).toEqual(["el acta calculó «EXA», Aula Manager esperaba «PROM»"]);
    expect(fila.avisos[0]).toContain("quedó cargado");
    expect(celda(documento, "41000001", "nota")).toBe("A");
    // The parciales stay, so the docente sees what made the act compute EXA.
    expect(celda(documento, "41000001", "primer_parcial")).toBe("6");
  });

  test("una nota para un PROM se compara con la caja bloqueada, que muestra la cursada, y no se fuerza", async () => {
    const documento = abrir("cbc_regulares.html");
    const conNota = envio([["41000000", { primer_parcial: "8", segundo_parcial: "7", condicion: "PROM", nota: "9" }]]);
    const resumen = await completar(cbc, documento, conNota, false);
    expect(resumen.filas[0].estado).toBe("difiere");
    expect(resumen.filas[0].diferencias).toEqual(["nota: acta 8 · Aula Manager 9"]);
    expect(celda(documento, "41000000", "nota")).toBe("8");
    // The same cursada as Aula Manager's coincides.
    const igual = await completar(cbc, abrir("cbc_regulares.html"), envio([["41000000", { primer_parcial: "8", segundo_parcial: "7", condicion: "PROM", nota: "8" }]]), false);
    expect(igual.filas[0].estado).toBe("completado");
    expect(igual.filas[0].informe.find((f) => f.campo === "nota")!.resultado).toBe("coincide");
  });

  test("una nota que no entra porque la caja quedó bloqueada en «A» queda en amarillo", async () => {
    const documento = abrir("cbc_regulares.html");
    // A/A: the act computes AUS and keeps Nota locked with «A».
    const ausente = envio([["41000000", { primer_parcial: "A", segundo_parcial: "A", condicion: "AUS", nota: "5" }]]);
    const resumen = await completar(cbc, documento, ausente, false);
    expect(resumen.filas[0].estado).toBe("para_revisar");
    expect(resumen.filas[0].avisos).toEqual(["la plataforma no deja cargar nota con la condición de esta fila: «5» no se cargó"]);
    expect(resumen.filas[0].informe.find((f) => f.campo === "nota")!.resultado).toBe("problema");
  });

  test("cada caja se llena como lo haría una persona: input, change y salir de la caja; la nota, después del recálculo", async () => {
    const documento = abrir("cbc_regulares.html");
    const eventos: string[] = [];
    for (const tipo of ["input", "change", "blur", "focusout"]) {
      documento.addEventListener(tipo, (e) => eventos.push(`${tipo}:${(e.target as HTMLElement).id}`), true);
    }
    await completar(cbc, documento, envio([["41000001", { primer_parcial: "6", segundo_parcial: "4", condicion: "EXA", nota: "5" }]]), false);
    expect(eventos).toEqual(["n1_1", "n2_1", "n3_1"].flatMap((id) => [`input:${id}`, `change:${id}`, `blur:${id}`, `focusout:${id}`]));
    // Angular's own marks, as after a person typed.
    expect(documento.getElementById("n1_1")!.className).toBe("nota ng-touched ng-dirty ng-valid");
  });


  test("no pisa parciales ya cargados, salvo que se pida, pero igual verifica la condición", async () => {
    const documento = abrir("cbc_regulares.html");
    // The act already holds 7 and 5 (EXA) for this student; Aula Manager says 9 and 9 (PROM).
    const otra = envio([["41000002", { primer_parcial: "9", segundo_parcial: "9", condicion: "PROM" }]]);
    const sinReemplazar = await completar(cbc, documento, otra, false);
    expect(celda(documento, "41000002", "primer_parcial")).toBe("7");
    expect(sinReemplazar.filas[2].estado).toBe("difiere");
    expect(sinReemplazar.filas[2].diferencias).toEqual([
      "primer_parcial: acta 7 · Aula Manager 9", "segundo_parcial: acta 5 · Aula Manager 9", "condicion: acta EXA · Aula Manager PROM",
    ]);
    const reemplazando = await completar(cbc, documento, otra, true);
    expect(celda(documento, "41000002", "condicion")).toBe("PROM");
    expect(reemplazando.filas[2].estado).toBe("completado");
  });

  test("con los parciales ya cargados y la condición correcta, carga la nota del final", async () => {
    const documento = abrir("cbc_regulares.html");
    const resumen = await completar(cbc, documento, envio([["41000002", { primer_parcial: "7", segundo_parcial: "5", condicion: "EXA", nota: "6" }]]), false);
    expect(celda(documento, "41000002", "nota")).toBe("6");
    expect(resumen.filas[2].estado).toBe("completado");
    // Once the final is in, it is not overwritten without «Reemplazar».
    const otraVez = await completar(cbc, documento, envio([["41000002", { primer_parcial: "7", segundo_parcial: "5", condicion: "EXA", nota: "8" }]]), false);
    expect(celda(documento, "41000002", "nota")).toBe("6");
    expect(otraVez.filas[2].estado).toBe("difiere");
    expect(otraVez.filas[2].diferencias).toEqual(["nota: acta 6 · Aula Manager 8"]);
  });

  test("una nota o una condición que el acta no acepta deja la fila entera sin tocar", async () => {
    const documento = abrir("cbc_regulares.html");
    const malas = envio([
      ["41000000", { primer_parcial: "7.5", segundo_parcial: "7", condicion: "PROM" }],
      ["41000001", { primer_parcial: "6", segundo_parcial: "4", condicion: "Promoción" }],
      // The commission act takes «11» or a lowercase «a» unmarked and does not recalculate: never sent to it.
      ["41000003", { primer_parcial: "11", segundo_parcial: "a", condicion: "AUS" }],
    ]);
    const resumen = await completar(cbc, documento, malas, false);
    expect(resumen.filas[0].problemas).toEqual(["«7.5» no es una nota que acepte el acta en primer_parcial (0 a 10 o A)"]);
    expect(resumen.filas[1].problemas).toEqual(["«Promoción» no es una condición del acta (PROM, EXA, INS, AUS)"]);
    expect(resumen.filas[3].problemas).toEqual([
      "«11» no es una nota que acepte el acta en primer_parcial (0 a 10 o A)",
      "«a» no es una nota que acepte el acta en segundo_parcial (0 a 10 o A)",
    ]);
    expect([celda(documento, "41000000", "segundo_parcial"), celda(documento, "41000001", "primer_parcial")]).toEqual(["A", "A"]);
  });
});

// The fake act holds 41000002 with 7 and 5 (EXA), 41000004 with 8 and 9 (PROM) and
// 41000005 with 3 and 2 (INS).
function conAjuste(dni: string, regularidad: Record<string, string>, propios: Record<string, string>): Envio {
  return { ...BASE, alumnos: [{ dni, instancias: { regularidad }, ajustados: { regularidad: propios } }] };
}

function filaDelResumen(resumen: Awaited<ReturnType<typeof completar>>, dni: string) {
  return resumen.filas.find((r) => r.fila.documento === dni)!;
}

describe("lo que el acta tiene distinto pero da la misma condición", () => {
  test("un 2 donde Aula Manager tiene 3 coincide: muchos docentes evitan el 3", async () => {
    const documento = abrir("cbc_regulares.html");
    const resumen = await completar(cbc, documento, envio([["41000005", { primer_parcial: "3", segundo_parcial: "3", condicion: "INS" }]]), false);
    const fila = filaDelResumen(resumen, "41000005");
    expect(fila.estado).toBe("ya_tenia");
    expect(fila.diferencias).toEqual([]);
    expect(fila.informe).toContainEqual({ documento: "41000005", instancia: "regularidad", campo: "segundo_parcial", en_la_pagina: "2", en_aula_manager: "3", resultado: "coincide" });
    expect(celda(documento, "41000005", "segundo_parcial")).toBe("2");
  });

  test("el 2 por 3 no se acepta si el acta calcula otra condición", async () => {
    const documento = abrir("cbc_regulares.html");
    const resumen = await completar(cbc, documento, envio([["41000005", { primer_parcial: "3", segundo_parcial: "3", condicion: "EXA" }]]), false);
    const fila = filaDelResumen(resumen, "41000005");
    expect(fila.estado).toBe("difiere");
    expect(fila.diferencias).toEqual(["segundo_parcial: acta 2 · Aula Manager 3", "condicion: acta INS · Aula Manager EXA"]);
  });

  test("solo el 2 por 3: un 1 por 3, o un 2 por 3 en la nota del final, siguen siendo diferencias", () => {
    expect(cbc.equivalente!("segundo_parcial", "1", "3")).toBe(false);
    expect(cbc.equivalente!("primer_parcial", "3", "2")).toBe(false);
    expect(cbc.equivalente!("nota", "2", "3")).toBe(false);
  });

  test("la nota real de un parcial que Aula Manager mandó bajado coincide si el acta da la condición, sin aviso de ajuste", async () => {
    const documento = abrir("cbc_regulares.html");
    // Aula Manager sends 4 (its own grade is 7) so the act computes EXA; the act holds the 7 and already gives EXA.
    const resumen = await completar(cbc, documento, conAjuste("41000002", { primer_parcial: "4", segundo_parcial: "5", condicion: "EXA" }, { primer_parcial: "7" }), false);
    const fila = filaDelResumen(resumen, "41000002");
    expect(fila.estado).toBe("ya_tenia");
    expect(fila.avisos).toEqual([]);
    expect(fila.informe).toContainEqual({ documento: "41000002", instancia: "regularidad", campo: "primer_parcial", en_la_pagina: "7", en_aula_manager: "4", resultado: "coincide", ajustado_desde: "7" });
    expect(celda(documento, "41000002", "primer_parcial")).toBe("7");
  });

  test("con la nota real el acta calcula otra condición: diferencia, con el aviso del ajuste", async () => {
    const documento = abrir("cbc_regulares.html");
    // A recuperatorio blocks the promotion: Aula Manager lowers the 8 to 6 so the act gives EXA, but the act holds 8 and 9 (PROM).
    const resumen = await completar(cbc, documento, conAjuste("41000004", { primer_parcial: "6", segundo_parcial: "9", condicion: "EXA" }, { primer_parcial: "8" }), false);
    const fila = filaDelResumen(resumen, "41000004");
    expect(fila.estado).toBe("difiere");
    expect(fila.diferencias).toEqual(["primer_parcial: acta 8 · Aula Manager 6", "condicion: acta PROM · Aula Manager EXA"]);
    expect(fila.avisos).toContain("primer_parcial: va 6, en Aula Manager es 8 (ajustado para que el acta calcule la condición de la cátedra)");
  });
});

describe("actas que no se completan", () => {
  test("un acta «Incorporada» no se toca y el recuadro lo avisa", async () => {
    const documento = abrir("cbc_incorporada.html");
    const antes = documento.body.innerHTML;
    const resumen = await completar(cbc, documento, REGULARES, true);
    expect(resumen.filas).toEqual([]);
    expect(documento.body.innerHTML).toBe(antes);
    expect(cbc.avisos!(documento).join(" ")).toMatch(/«Incorporada» \(cerrada\)|no te deja cargar notas/);
  });

  test("un acta abierta que este usuario no puede editar no se toca y lo dice (no dice «Incorporada»)", async () => {
    // Seen live: an open commission act shows every box disabled to the finals user.
    const documento = abrir("cbc_regulares.html");
    documento.querySelectorAll("table.tabla-notas input").forEach((i) => i.setAttribute("disabled", ""));
    const resumen = await completar(cbc, documento, REGULARES, true);
    expect(resumen.filas).toEqual([]);
    const avisos = cbc.avisos!(documento).join(" ");
    expect(avisos).toContain("no te deja cargar notas");
    expect(avisos).not.toContain("Incorporada");
  });

  test("con más de 50 alumnos explica que se completa de a 50 por página", () => {
    const documento = abrir("cbc_regulares.html");
    const rango = documento.querySelector(".mat-mdc-paginator-range-label, mat-paginator")!;
    rango.textContent = "1 – 10 of 117";
    const avisos = cbc.avisos!(documento).join(" ");
    expect(avisos).toContain("hasta 50 por página");
    expect(avisos).not.toContain("todos juntos");
  });

  test("un acta sin abrir no se completa y avisa que hay que tocar «Abrir Acta»", async () => {
    const documento = abrir("cbc_sin_abrir.html");
    const antes = documento.body.innerHTML;
    const resumen = await completar(cbc, documento, REGULARES, true);
    expect(resumen.filas).toEqual([]);
    expect(documento.body.innerHTML).toBe(antes);
    // The button's text carries its icon's name («lock_open Abrir Acta»): it is still found.
    const avisos = cbc.avisos!(documento);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain("Tocá «Abrir Acta»");
  });

  test("un acta abierta no tiene avisos de estado", () => {
    expect(cbc.avisos!(abrir("cbc_regulares.html"))).toEqual([]);
  });
});

describe("nunca graba, cierra ni abre el acta", () => {
  // Every way a script could press a platform button, send the form or type ctrl+G.
  function vigilar(documento: Document) {
    const clics: string[] = [];
    const teclas: string[] = [];
    const envios: string[] = [];
    documento.addEventListener("click", (e) => clics.push((e.target as HTMLElement).textContent!.trim()), true);
    documento.addEventListener("keydown", (e) => teclas.push((e as KeyboardEvent).key), true);
    documento.addEventListener("submit", () => envios.push("submit"), true);
    const espias = [
      vi.spyOn(HTMLElement.prototype, "click"),
      vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {}),
      vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(() => {}),
    ];
    return { clics, teclas, envios, espias };
  }

  afterEach(() => vi.restoreAllMocks());

  test.each([
    ["cbc_regulares.html", REGULARES],
    ["cbc_incorporada.html", REGULARES],
    ["cbc_final.html", { ...BASE, alumnos: [{ dni: "41000000", instancias: { examen: { nota: "7" } } }] }],
    ["cbc_libres.html", { ...BASE, alumnos: [{ dni: "41000001", instancias: { examen: { nota: "7" } } }] }],
    ["cbc_sin_abrir.html", REGULARES],
  ] as [string, Envio][])("%s: ni clic, ni ctrl+G, ni submit", async (pagina, datos) => {
    const documento = abrir(pagina);
    const { clics, teclas, envios, espias } = vigilar(documento);
    await completar(cbc, documento, datos, false);
    await completar(cbc, documento, datos, true);
    expect(clics).toEqual([]);
    expect(teclas).toEqual([]);
    expect(envios).toEqual([]);
    for (const espia of espias) expect(espia).not.toHaveBeenCalled();
    // The fake act records any save its buttons or ctrl+G would make.
    expect(documento.body.dataset.grabado).toBeUndefined();
  });
});

describe("acta con varias páginas", () => {
  test("con 10 filas por página completa las visibles y avisa que hay más, y lo de «Items per page»", async () => {
    const documento = actaPaginada(10, "1 – 10 of 37");
    const resumen = await completar(cbc, documento, envioPaginado(37), false);
    expect(resumen.filas).toHaveLength(10);
    expect(resumen.cuantos.completado).toBe(10);
    expect(celda(documento, String(PRIMER_DNI_PAGINADO + 9), "nota")).toBe("5");
    const avisos = cbc.avisos!(documento);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain("1 a 10 de 37");
    expect(avisos[0]).toContain("«Items per page»");
  });

  test("en la última página también avisa, y sin paginar no", () => {
    expect(cbc.avisos!(actaPaginada(7, "31 – 37 of 37"))[0]).toContain("31 a 37 de 37");
    expect(cbc.avisos!(actaPaginada(4, "1 – 4 of 4"))).toEqual([]);
  });
});

describe("completar el acta de final", () => {
  function final(alumnos: [string, string][]): Envio {
    return { ...BASE, comision: "Final diciembre · Biología", alumnos: alumnos.map(([dni, nota]) => ({ dni, instancias: { examen: { nota } } })) };
  }

  test("carga la nota del final donde había «A», como una persona, y no pisa una nota ya cargada", async () => {
    const documento = abrir("cbc_final.html");
    const eventos: string[] = [];
    for (const tipo of ["input", "change", "blur", "focusout"]) {
      documento.addEventListener(tipo, (e) => eventos.push(`${tipo}:${(e.target as HTMLElement).id}`), true);
    }
    const resumen = await completar(cbc, documento, final([["41000000", "7"], ["41000001", "A"], ["41000002", "9"], ["41000003", "10"]]), false);
    const notas = Array.from(documento.querySelectorAll<HTMLInputElement>("input.nota")).map((c) => c.value);
    expect(notas).toEqual(["7", "A", "6", "10", "2"]);
    // «A» sent for a box with «A» coincides; 9 for a box with 6 is a difference, left as it was.
    expect(resumen.filas.map((r) => r.estado)).toEqual(["completado", "ya_tenia", "difiere", "completado", "no_encontrado"]);
    expect(eventos.slice(0, 4)).toEqual(["input:n1_0", "change:n1_0", "blur:n1_0", "focusout:n1_0"]);
  });

  test("una nota que el acta borraría al salir de la caja («15») no se escribe: la fila queda en rojo", async () => {
    const documento = abrir("cbc_final.html");
    const resumen = await completar(cbc, documento, final([["41000000", "15"], ["41000001", "a"]]), false);
    expect(resumen.filas[0].problemas).toEqual(["«15» no es una nota que acepte el acta en nota (0 a 10 o A)"]);
    expect(resumen.cuantos.con_problemas).toBe(2);
    expect(documento.getElementById("n1_0")).toHaveProperty("value", "A");
  });

  test("las notas de cursada no van al acta de final", async () => {
    const resumen = await completar(cbc, abrir("cbc_final.html"), REGULARES, false);
    expect(resumen.cuantos.completado).toBe(0);
    expect(resumen.filas[0].estado).toBe("sin_datos");
  });
});

describe("completar el acta de libres", () => {
  test("carga solo la nota", async () => {
    const documento = abrir("cbc_libres.html");
    const datos: Envio = { ...BASE, alumnos: [{ dni: "41000001", instancias: { examen: { nota: "7" } } }] };
    const resumen = await completar(cbc, documento, datos, false);
    const cajas = documento.querySelectorAll<HTMLInputElement>("input[name^='nota_']");
    expect([cajas[0].value, cajas[1].value]).toEqual(["A", "7"]);
    expect(resumen.cuantos).toEqual({ completado: 1, para_revisar: 0, ya_tenia: 0, difiere: 0, con_problemas: 0, no_encontrado: 1, sin_datos: 0 });
  });

  test("una condición mandada al acta de libres es un problema, no se ignora", async () => {
    const documento = abrir("cbc_libres.html");
    const datos: Envio = { ...BASE, alumnos: [{ dni: "41000001", instancias: { examen: { condicion: "EXA", nota: "7" } } }] };
    const resumen = await completar(cbc, documento, datos, false);
    expect(resumen.filas[1].problemas).toEqual(["esta página no tiene condicion"]);
    expect(documento.querySelector<HTMLInputElement>("input[name='nota_1']")!.value).toBe("A");
  });
});
