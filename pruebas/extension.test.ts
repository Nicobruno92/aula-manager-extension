// @vitest-environment jsdom
// The Chrome pieces with a fake «chrome» object: the bridge on Aula Manager, the
// service worker and the panel injected into Guaraní and the CBC.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Envio } from "../src/envio";

const ENVIO: Envio = {
  version: 1, plataforma: "guarani", comision: "70802 · Biología", generado: "2026-11-05T10:00:00-03:00",
  alumnos: [{ dni: "41000000", instancias: { regularidad: { fecha: "12/12/2026", resultado: "Aprobado", condicion: "Regular" } } }],
};

type Oyente = (pedido: any, remitente: any, responder: (r: unknown) => void) => boolean;

function area(datos: Record<string, unknown>) {
  return {
    get: async (clave: string) => (clave in datos ? { [clave]: datos[clave] } : {}),
    set: async (valores: Record<string, unknown>) => Object.assign(datos, valores),
    remove: async (clave: string) => { delete datos[clave]; },
  };
}

function chromeFalso({ aceptado = true } = {}) {
  const memoria: Record<string, unknown> = {};
  const local: Record<string, unknown> = aceptado ? { aviso: 1 } : {};
  const oyentes: Oyente[] = [];
  const alarmas: ((alarma: { name: string }) => void)[] = [];
  const falso = {
    runtime: {
      getManifest: () => ({ version: "0.1.0" }),
      getURL: (ruta: string) => `chrome-extension://id/${ruta}`,
      sendMessage: vi.fn(),
      onMessage: { addListener: (f: Oyente) => oyentes.push(f) },
      onInstalled: { addListener: vi.fn() },
    },
    alarms: { create: vi.fn(), clear: vi.fn(), onAlarm: { addListener: (f: (a: { name: string }) => void) => alarmas.push(f) } },
    tabs: { create: vi.fn() },
    storage: { session: area(memoria), local: area(local) },
  };
  // Fire an alarm as Chrome would.
  const sonar = (nombre: string) => alarmas.forEach((f) => f({ name: nombre }));
  // What the service worker answers, as Chrome would route it.
  const pedir = (pedido: unknown, origen: string) =>
    new Promise((resolver) => oyentes[0](pedido, { origin: origen }, resolver));
  return { falso, memoria, pedir, sonar };
}

beforeEach(() => {
  vi.resetModules();
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("fondo", () => {
  test("guarda lo que manda Aula Manager y lo devuelve", async () => {
    const { falso, pedir } = chromeFalso();
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    expect(await pedir({ tipo: "guardar", envio: ENVIO }, "https://aula-manager.com")).toEqual({ ok: true, alumnos: 1 });
    expect(await pedir({ tipo: "leer" }, "https://autogestion.guarani.uba.ar")).toEqual({ ok: true, envio: ENVIO });
  });

  test("no acepta notas de otro sitio", async () => {
    const { falso, memoria, pedir } = chromeFalso();
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    expect(await pedir({ tipo: "guardar", envio: ENVIO }, "https://otro-sitio.com")).toEqual({ ok: false, error: "origen no permitido" });
    expect(memoria).toEqual({});
  });

  test("lo vencido ya no se devuelve", async () => {
    const { falso, memoria, pedir } = chromeFalso();
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    memoria.guardado = { envio: ENVIO, vence: Date.now() - 1 };
    expect(await pedir({ tipo: "leer" }, "https://aula-manager.com")).toEqual({ ok: true, envio: null });
    expect(memoria).toEqual({});
  });

  test("sin el aviso aceptado no guarda nada", async () => {
    const { falso, memoria, pedir } = chromeFalso({ aceptado: false });
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    const respuesta = (await pedir({ tipo: "guardar", envio: ENVIO }, "https://aula-manager.com")) as { ok: boolean; error: string };
    expect(respuesta.ok).toBe(false);
    expect(respuesta.error).toContain("aviso");
    expect(memoria).toEqual({});
  });

  test("guarda solo los campos conocidos", async () => {
    const { falso, pedir } = chromeFalso();
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    const conDeMas = { ...ENVIO, extra: "x", alumnos: [{ dni: "41000000", nombre: "Ana Pérez", instancias: { regularidad: { condicion: "Regular", mail: "ana@x" }, otra: { a: "b" } } }] };
    await pedir({ tipo: "guardar", envio: conDeMas }, "https://aula-manager.com");
    const { envio } = (await pedir({ tipo: "leer" }, "https://aula-manager.com")) as { envio: Envio };
    expect(envio).toEqual({ ...ENVIO, alumnos: [{ dni: "41000000", instancias: { regularidad: { condicion: "Regular" } } }] });
  });

  test("a las dos horas la alarma lo borra", async () => {
    const { falso, memoria, pedir, sonar } = chromeFalso();
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    await pedir({ tipo: "guardar", envio: ENVIO }, "https://aula-manager.com");
    const [, { when }] = falso.alarms.create.mock.calls[0];
    expect(when - Date.now()).toBeGreaterThan(1.9 * 3600 * 1000);
    sonar("vencer-envio");
    await vi.waitFor(() => expect(memoria).toEqual({}));
  });

  test("un envío mal formado se rechaza", async () => {
    const { falso, pedir } = chromeFalso();
    vi.stubGlobal("chrome", falso);
    await import("../src/fondo");
    const respuesta = (await pedir({ tipo: "guardar", envio: { ...ENVIO, version: 9 } }, "https://aula-manager.com")) as { ok: boolean };
    expect(respuesta.ok).toBe(false);
  });
});

describe("puente", () => {
  test("marca la página y pasa el envío del evento a la extensión", async () => {
    const { falso } = chromeFalso();
    falso.runtime.sendMessage.mockImplementation((_pedido: unknown, responder: (r: unknown) => void) => responder({ ok: true, alumnos: 1 }));
    vi.stubGlobal("chrome", falso);
    await import("../src/puente");
    expect(document.documentElement.dataset.extensionAulaManager).toBe("0.1.0");
    const respuestas: string[] = [];
    document.addEventListener("aula-manager:notas-recibidas", (e) => respuestas.push((e as CustomEvent<string>).detail));
    document.dispatchEvent(new CustomEvent("aula-manager:mandar-notas", { detail: JSON.stringify(ENVIO) }));
    expect(falso.runtime.sendMessage).toHaveBeenCalledWith({ tipo: "guardar", envio: ENVIO }, expect.any(Function));
    expect(respuestas).toEqual(['{"ok":true,"alumnos":1}']);
  });
});

describe("panel en Guaraní", () => {
  async function abrirPanel(envio: Envio | null) {
    const html = readFileSync(join(__dirname, "paginas", "guarani_cursada.html"), "utf-8");
    document.documentElement.innerHTML = new DOMParser().parseFromString(html, "text/html").documentElement.innerHTML;
    const { falso } = chromeFalso();
    falso.runtime.sendMessage.mockResolvedValue({ ok: true, envio });
    vi.stubGlobal("chrome", falso);
    await import("../src/pagina");
    await vi.waitFor(() => expect(document.getElementById("aula-manager-panel")).not.toBeNull());
    return document.getElementById("aula-manager-panel")!;
  }

  test("completa, marca las filas y habilita Guardar", async () => {
    const panel = await abrirPanel(ENVIO);
    expect(panel.textContent).toContain("Notas de 70802 · Biología: 1 alumnos");
    panel.querySelector<HTMLButtonElement>(".am-boton")!.click();
    await vi.waitFor(() => expect(document.getElementById("renglon_1001")!.classList.contains("am-completado")).toBe(true));
    const condicion = document.querySelector<HTMLSelectElement>('[name="renglones[1001][cond_regularidad]"]')!;
    expect(condicion.selectedOptions[0].textContent!.trim()).toBe("Regular");
    expect(document.getElementById("renglon_1001")!.classList.contains("am-completado")).toBe(true);
    // Guaraní's own classes stay: its scripts rely on them.
    expect(document.getElementById("renglon_1001")!.classList.contains("js-renglon-regular")).toBe(true);
    expect(document.getElementById("renglon_1004")!.classList.contains("am-no-encontrado")).toBe(true);
    expect(document.querySelector<HTMLInputElement>("#js-btn-guardar")!.disabled).toBe(false);
    expect(panel.textContent).toContain("1 completados");
    expect(panel.textContent).toContain("apretá «Guardar» en la plataforma. «Cerrar y firmar el acta» lo hacés vos.");
  });

  test("sin notas cargadas explica cómo mandarlas", async () => {
    const panel = await abrirPanel(null);
    expect(panel.textContent).toContain("Mandar a la extensión");
    expect(panel.querySelector(".am-boton")).toBeNull();
  });

  test("un nombre de comisión con HTML se muestra como texto", async () => {
    const panel = await abrirPanel({ ...ENVIO, comision: '<img src=x onerror="alert(1)">' });
    expect(panel.querySelector("img")).toBeNull();
    expect(panel.textContent).toContain("<img");
  });
});

// The downloads the page starts (an <a download> clicked by the extension) and the Blobs behind them.
function vigilarDescargas() {
  const descargas: string[] = [];
  const blobs: Blob[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { descargas.push(this.download); });
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return "blob:informe"; });
  URL.revokeObjectURL = vi.fn();
  return { descargas, blobs };
}

function leerBlob(blob: Blob): Promise<string> {
  return new Promise((resolver) => {
    const lector = new FileReader();
    lector.onload = () => resolver(lector.result as string);
    lector.readAsText(blob);
  });
}

afterEach(() => vi.restoreAllMocks());

describe("panel en el CBC", () => {
  const CBC: Envio = {
    version: 1, plataforma: "cbc", comision: "99901 · Biología", generado: "2026-11-16T10:00:00-03:00",
    alumnos: [{ dni: "41000001", instancias: { regularidad: { primer_parcial: "6", segundo_parcial: "4", condicion: "EXA", nota: "5" } } }],
  };

  async function abrirPanel(pagina: string, envio: Envio | null) {
    const html = readFileSync(join(__dirname, "paginas", pagina), "utf-8");
    document.documentElement.innerHTML = new DOMParser().parseFromString(html, "text/html").documentElement.innerHTML;
    // innerHTML never runs scripts: the one that imitates the act's Angular is run here.
    for (const script of document.querySelectorAll("script")) new Function("document", script.textContent!)(document);
    const { falso } = chromeFalso();
    falso.runtime.sendMessage.mockResolvedValue({ ok: true, envio });
    vi.stubGlobal("chrome", falso);
    await import("../src/pagina");
    await vi.waitFor(() => expect(document.getElementById("aula-manager-panel")).not.toBeNull());
    return document.getElementById("aula-manager-panel")!;
  }

  test("se elige solo, completa y marca sin tocar los botones del acta", async () => {
    const panel = await abrirPanel("cbc_regulares.html", CBC);
    expect(panel.textContent).toContain("Actas del CBC");
    // Outside the act's form: the panel is no part of what the act sends.
    expect(panel.nextElementSibling!.tagName).toBe("FORM");
    expect(panel.closest("form")).toBeNull();
    const clics: string[] = [];
    document.querySelectorAll("#grabar, #cerrar, #listar").forEach((b) => b.addEventListener("click", () => clics.push(b.id)));
    const boton = panel.querySelector<HTMLButtonElement>(".am-boton")!;
    boton.click();
    // While the act recalculates, the button waits.
    expect(boton.disabled).toBe(true);
    const filas = document.querySelectorAll("tbody tr");
    await vi.waitFor(() => expect(filas[1].classList.contains("am-completado")).toBe(true), { timeout: 3000 });
    expect(boton.disabled).toBe(false);
    expect(filas[0].classList.contains("am-no-encontrado")).toBe(true);
    expect(document.querySelector<HTMLInputElement>("#n3_1")!.value).toBe("5");
    expect(document.body.dataset.grabado).toBeUndefined();
    expect(clics).toEqual([]);
    // The closing notice names the CBC's own buttons, not Guaraní's.
    expect(panel.textContent).toContain("apretá «Grabar Notas» en la plataforma. «Cerrar Acta» lo hacés vos.");
  });

  test("después de completar, «Bajar el informe» descarga el CSV sin nombres y sin tocar el acta", async () => {
    const panel = await abrirPanel("cbc_regulares.html", CBC);
    const bajar = Array.from(panel.querySelectorAll("button")).find((b) => b.textContent === "Bajar el informe")!;
    // Nothing to download before the first «Completar».
    expect(bajar.hidden).toBe(true);
    panel.querySelector<HTMLButtonElement>(".am-boton")!.click();
    await vi.waitFor(() => expect(bajar.hidden).toBe(false), { timeout: 3000 });
    const { descargas, blobs } = vigilarDescargas();
    bajar.click();
    expect(descargas).toEqual([expect.stringMatching(/^informe-comision-99901-\d{4}-\d{2}-\d{2}\.csv$/)]);
    const csv = await leerBlob(blobs[0]);
    expect(csv).toContain("# acta: Comisión 99901 · Segundo Cuatrimestre de 2026");
    expect(csv).toContain("documento,instancia,campo,en_la_pagina,en_aula_manager,resultado,ajustado_desde");
    expect(csv).toContain("41000001,regularidad,nota,A,5,cargado");
    expect(csv).toContain("41000000,regularidad,primer_parcial,A,,no_esta_en_aula_manager");
    expect(csv).not.toMatch(/ALUMNO|PRUEBA/);
    expect(document.body.dataset.grabado).toBeUndefined();
  });

  test("en un acta sin abrir avisa antes de completar", async () => {
    const panel = await abrirPanel("cbc_sin_abrir.html", CBC);
    expect(panel.querySelector(".am-alerta")!.textContent).toContain("Abrir Acta");
  });

  test("con notas de Guaraní no completa el acta del CBC", async () => {
    const panel = await abrirPanel("cbc_regulares.html", ENVIO);
    expect(panel.querySelector(".am-boton")).toBeNull();
    expect(panel.textContent).toContain("No hay notas para Actas del CBC");
  });
});

describe("el script para inyectar a mano (sin el ícono)", () => {
  const ENVIO_CBC: Envio = {
    version: 1, plataforma: "cbc", comision: "99901 · Biología", generado: "2026-12-12T10:00:00-03:00",
    alumnos: [
      { dni: "41000001", instancias: { regularidad: { primer_parcial: "6", segundo_parcial: "4", condicion: "EXA", nota: "5" } } },
      { dni: "41000005", instancias: { regularidad: { primer_parcial: "3", segundo_parcial: "4", condicion: "INS" } } },
    ],
  };

  async function cargar(pagina: string) {
    const html = readFileSync(join(__dirname, "paginas", pagina), "utf-8");
    document.documentElement.innerHTML = new DOMParser().parseFromString(html, "text/html").documentElement.innerHTML;
    for (const script of document.querySelectorAll("script")) new Function("document", script.textContent!)(document);
    await import("../src/revisar");
    return (globalThis as any).aulaManagerActas;
  }

  test("completa, verifica, marca y devuelve el informe y el CSV; con «bajar» lo descarga", async () => {
    const actas = await cargar("cbc_regulares.html");
    const { descargas } = vigilarDescargas();
    const revision = await actas.revisar(JSON.parse(JSON.stringify(ENVIO_CBC)), { bajar: true });
    expect(revision.cuantos).toMatchObject({ completado: 1, difiere: 1, no_encontrado: 4 });
    expect(revision.informe).toContainEqual({ documento: "41000005", instancia: "regularidad", campo: "segundo_parcial", en_la_pagina: "2", en_aula_manager: "4", resultado: "difiere" });
    expect(revision.csv).toContain("41000005,regularidad,segundo_parcial,2,4,difiere");
    expect(revision.encabezado.acta).toBe("Comisión 99901 · Segundo Cuatrimestre de 2026");
    expect(descargas).toHaveLength(1);
    expect(document.querySelectorAll("tbody tr")[5].classList.contains("am-difiere")).toBe(true);
    expect(document.querySelector<HTMLInputElement>("#n2_5")!.value).toBe("2");
    expect(document.body.dataset.grabado).toBeUndefined();
  });

  test("rechaza un envío de otra plataforma o mal formado, sin tocar nada", async () => {
    const actas = await cargar("cbc_regulares.html");
    const antes = document.body.innerHTML;
    await expect(actas.revisar({ ...ENVIO_CBC, plataforma: "guarani" })).rejects.toThrow("guarani");
    await expect(actas.revisar({ ...ENVIO_CBC, alumnos: [{ dni: "Ana", instancias: {} }] })).rejects.toThrow("DNI");
    expect(document.body.innerHTML).toBe(antes);
  });
});
