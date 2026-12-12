// Injected into the open tab when the docente presses «Completar esta página» in the
// popup (activeTab): finds the platform, shows the panel and fills the form on demand.
//
// The panel is built with DOM calls and textContent only: names and values come from
// web pages, and none of them may become markup.

import { adaptadorPara } from "./adaptadores";
import type { Adaptador } from "./adaptadores/adaptador";
import { completar, type Estado, type Resumen } from "./completar";
import type { Envio } from "./envio";
import { bajarInforme, encabezadoDelInforme, informeCsv, nombreDelInforme } from "./informe";
import { CLASES, LEYENDAS, marcar } from "./marcas";

const ID_DEL_PANEL = "aula-manager-panel";

function elemento<K extends keyof HTMLElementTagNameMap>(etiqueta: K, texto = "", clase = ""): HTMLElementTagNameMap[K] {
  const nuevo = document.createElement(etiqueta);
  if (texto) nuevo.textContent = texto;
  if (clase) nuevo.className = clase;
  return nuevo;
}

// A button of the panel: type «button», since inside Guaraní's form a plain button would submit it.
function botonDelPanel(texto: string, clase: string): HTMLButtonElement {
  const boton = elemento("button", texto, clase);
  boton.type = "button";
  return boton;
}

function mostrarResumen(lista: HTMLUListElement, resumen: Resumen): void {
  lista.replaceChildren();
  for (const estado of Object.keys(LEYENDAS) as Estado[]) {
    if (resumen.cuantos[estado]) lista.append(elemento("li", `${resumen.cuantos[estado]} ${LEYENDAS[estado]}`, CLASES[estado]));
  }
  for (const { fila, problemas, diferencias, avisos } of resumen.filas) {
    if (problemas.length) lista.append(elemento("li", `DNI ${fila.documento}: ${problemas.join("; ")}`, "am-detalle"));
    if (diferencias.length) lista.append(elemento("li", `DNI ${fila.documento}: ${diferencias.join("; ")}`, "am-diferencia"));
    if (avisos.length) lista.append(elemento("li", `DNI ${fila.documento}: ${avisos.join("; ")}`, "am-aviso"));
  }
}

// What the platform's page itself needs the docente to know (more pages, act not open).
// Read again on every click: the docente may have moved to another page of the act.
function mostrarAvisos(caja: HTMLElement, adaptador: Adaptador): void {
  caja.replaceChildren(...(adaptador.avisos?.(document) ?? []).map((texto) => elemento("p", texto, "am-alerta")));
}

function panel(adaptador: Adaptador, envio: Envio | null): HTMLElement {
  const raiz = elemento("div", "", "am-panel");
  raiz.id = ID_DEL_PANEL;
  raiz.append(elemento("strong", `Aula Manager · ${adaptador.nombre}`));
  if (!envio || envio.plataforma !== adaptador.plataforma) {
    raiz.append(elemento("p", `No hay notas para ${adaptador.nombre}. En Aula Manager abrí el libro de notas, «Pasar a: ${adaptador.nombre}», y tocá «Mandar a la extensión».`));
    return raiz;
  }
  const generado = new Date(envio.generado).toLocaleString("es-AR");
  raiz.append(elemento("p", `Notas de ${envio.comision}: ${envio.alumnos.length} alumnos, generadas el ${generado}.`));
  const sobrescribir = elemento("input");
  sobrescribir.type = "checkbox";
  // Unchecked, what the page already has is compared and never overwritten.
  const etiqueta = elemento("label", " Reemplazar lo que ya está cargado (si no, se compara y no se pisa)");
  etiqueta.prepend(sobrescribir);
  const boton = botonDelPanel("Completar esta página", "am-boton");
  // The report of the last «Completar»: DNIs and values only, downloaded as CSV.
  const bajar = botonDelPanel("Bajar el informe", "am-boton-secundario");
  bajar.hidden = true;
  let ultimo: Resumen | null = null;
  bajar.addEventListener("click", () => {
    if (!ultimo) return;
    const encabezado = encabezadoDelInforme(adaptador, document, envio);
    bajarInforme(document, informeCsv(ultimo.informe, encabezado), nombreDelInforme(encabezado));
  });
  const lista = elemento("ul");
  const avisosDeLaPagina = elemento("div");
  mostrarAvisos(avisosDeLaPagina, adaptador);
  const botones = adaptador.botones ?? { guardar: "Guardar", cerrar: "Cerrar y firmar el acta" };
  const aviso = elemento("p", `Revisá las filas marcadas y apretá «${botones.guardar}» en la plataforma. «${botones.cerrar}» lo hacés vos.`, "am-aviso");
  boton.addEventListener("click", async () => {
    // The CBC recalculates after the parciales go in: the button waits, so it is not pressed twice meanwhile.
    boton.disabled = true;
    const resumen = await completar(adaptador, document, envio, sobrescribir.checked);
    boton.disabled = false;
    ultimo = resumen;
    bajar.hidden = false;
    marcar(resumen);
    mostrarResumen(lista, resumen);
    mostrarAvisos(avisosDeLaPagina, adaptador);
  });
  raiz.append(avisosDeLaPagina, etiqueta, boton, bajar, lista, aviso);
  return raiz;
}

async function iniciar(): Promise<void> {
  document.getElementById(ID_DEL_PANEL)?.remove();
  const adaptador = adaptadorPara(document);
  if (!adaptador) {
    window.alert("Aula Manager: esta página no es una carga de notas que la extensión conozca.");
    return;
  }
  const respuesta = (await chrome.runtime.sendMessage({ tipo: "leer" })) as { envio: Envio | null };
  const lugar = adaptador.lugarDelPanel(document);
  lugar.parentElement!.insertBefore(panel(adaptador, respuesta.envio), lugar);
}

iniciar();
