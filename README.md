# Aula Manager: pasar notas

Extensión de Chrome que completa la carga de notas de **SIU-Guaraní** y de las **actas del CBC** (UBA) con las notas de [Aula Manager](https://aula-manager.com). Funciona en el Guaraní de cualquier universidad, y está armada para sumar otras plataformas de carga. La plataforma se reconoce sola: no hay que elegirla.

Aula Manager nunca entra a Guaraní ni ve tu contraseña. La extensión llena el formulario en tu navegador, dentro de tu sesión; vos revisás y apretás «Guardar». Cerrar y firmar el acta lo seguís haciendo vos.

## Cómo se usa

Al instalarla se abre una página que explica qué hace con los datos; hasta que la aceptás, no recibe notas.

1. En Aula Manager, en el libro de notas, entrá a **Pasar a:** la plataforma de tu acta (por ejemplo **SIU-Guaraní**). Elegí acta de cursada o mesa de examen, generá las notas y tocá **Mandar a la extensión**.
2. Abrí la pantalla de carga de notas (en Guaraní, o el acta del CBC ya abierta con «Abrir Acta»).
3. Tocá el ícono de Aula Manager en la barra de Chrome y después **Usar en esta página**.
4. En el recuadro de Aula Manager, tocá **Completar esta página**. Las filas quedan en verde (se cargó), amarillo (ya tenía nota y no se tocó, o algo no se pudo cargar y hay que revisarlo) o rojo (hay un problema, o el DNI no está en lo que mandaste).
5. Revisá y guardá. Repetí en cada página del acta.

## Qué datos maneja

- Desde Aula Manager llegan solo el DNI de cada alumno y los campos del acta (fecha, parciales, nota, resultado, condición). Ningún nombre. En el CBC la condición no se escribe: se compara con la que calcula el acta.
- Las notas quedan en la memoria del navegador (`chrome.storage.session`): se borran a las dos horas, al cerrar Chrome o con «Borrar las notas guardadas». Nunca se escriben en el disco.
- La extensión no tiene acceso permanente a ningún sitio. Entra a la pestaña de la plataforma (Guaraní, el CBC) solo cuando tocás «Usar en esta página» (permiso `activeTab`), y solo acepta notas que vengan de aula-manager.com.
- No manda nada a ningún servidor.

## Plataformas

| Plataforma | Estado |
| --- | --- |
| SIU-Guaraní 3, acta de cursada (regularidad y promoción) | Lista |
| SIU-Guaraní 3, mesa de examen | Lista |
| Actas del CBC («Gestión de Actas CBC»), acta de comisión | Armada sobre la página real (2026-12-12); falta una carga completa de punta a punta con un docente |
| Actas del CBC, acta de examen final (remanentes) | Armada sobre la página real (2026-12-12); falta una carga de punta a punta |
| Actas del CBC, acta de libres | En prueba: armada con el video, falta ver la pantalla real |
| Otras (Boletín Digital de PBA, AprendeBA, sistemas propios de facultades) | Por sumar: hace falta ver cómo es su pantalla de carga |

El adaptador del CBC (`src/adaptadores/cbc.ts`) sigue la pantalla real del acta de una comisión (`www3.cbc.uba.ar/actas/comision/<año>/<n>/<comisión>/false`), recorrida el 2026-12-12 y guardada con los datos de los alumnos reemplazados por inventados (las páginas de `pruebas/paginas/` copian su estructura, no sus datos):

- La tabla es la de Angular Material `tabla-notas`; las columnas se ubican por sus clases `cdk-column-*` (`dni`, `parcial1`, `parcial2`, `promedio` = Cursada, `condicion`, `nota`) y, si faltan, por el texto del encabezado.
- Primer Parcial, Segundo Parcial y Nota son cajas de texto de 2 caracteres. Cursada y Condición (PROM, EXA, INS, AUS) las calcula el acta, y Nota se habilita solo para EXA.
- El acta recalcula recién cuando una caja pierde el foco, unos 300 ms después, y no valida lo que se escribe. Por eso la extensión revisa antes cada valor (entero de 0 a 10 o «A»; si no, fila en rojo), llena los parciales como una persona (entra a la caja, escribe, sale), espera el recálculo y recién ahí lee la Condición.
- **La condición nunca se escribe: se verifica.** Si el acta calculó otra que la que esperaba Aula Manager, la fila queda en rojo («el acta calculó X, Aula Manager esperaba Y») y la nota no se toca. Los parciales quedan cargados, para que se vea qué calculó.
- La nota del final se carga solo si el acta dejó la caja habilitada. Si llega una nota y la caja está bloqueada, la fila queda en amarillo con el aviso y no se fuerza nada.
- El acta de examen final (`/actas/examen/<año>/<mes>/F/<sede>/<materia>/<cátedra>`, «Examen FINAL» en el panel) tiene solo Apellido y Nombre, DNI y Nota, una caja habilitada con «A» o la nota. La extensión la reconoce porque no tiene parciales y carga la nota del final (lo que manda Aula Manager como `examen`). Esa acta borra una nota inválida al salir de la caja; la extensión nunca la escribe.
- Un acta «Nunca Editada» (con «Abrir Acta») o «Incorporada» (cerrada) no se completa, y el recuadro dice por qué.
- El acta muestra 10 alumnos por página (se puede elegir 25 o 50 en «Items per page»): la extensión completa los que se ven y avisa si hay más.

Falta ver en una pantalla real:

- el acta de libres (hoy sale del video: «Examen LIBRE», DNI y Nota; se trata como la de final);
- si un acta «Nunca Editada», una vez abierta, trae «A» o cajas vacías (las dos cuentan como vacías);
- el chip de un acta «Incorporada» (si no se encuentra, una tabla sin ninguna caja habilitada también cuenta como cerrada).

En el CBC la extensión tampoco toca «Grabar Notas», «Cerrar Acta» ni «Abrir Acta». Si el acta todavía no se abrió, lo avisa.

Las opciones de cada desplegable se eligen por el texto que se ve («Regular», «Aprobado», «7» en Guaraní) y no por los códigos internos de cada universidad, que cambian de una a otra. Un alumno que en Guaraní tiene el CUIT en lugar del DNI también se reconoce.

### Sumar una plataforma

Cada plataforma es un archivo en `src/adaptadores/` que implementa `Adaptador` (`src/adaptadores/adaptador.ts`): reconocer la página, encontrar las filas y los campos de cada fila. Completar, marcar y avisar es común a todas (`src/completar.ts`). Se registra en `src/adaptadores/index.ts` y se prueba con una página de ejemplo, con alumnos inventados, en `pruebas/paginas/`.

## Desarrollo

```bash
npm install
npm test          # pruebas con páginas de ejemplo
npm run revisar   # tipos
npm run armar     # arma la extensión en dist/
npm run empaquetar  # arma la versión publicable y la comprime en paquetes/aula-manager-extension-<versión>.zip
npm run iconos    # regenera estatico/iconos/ desde diseno/ (hace falta rsvg-convert)
```

La versión va en `package.json` y en `estatico/manifest.json`, y tienen que coincidir (el armado lo controla). Lo que se carga en la Chrome Web Store está en `tienda/`: la ficha (`ficha.txt`) y las capturas, que se regeneran con `conda run -n base python tienda/capturas.py` después de `npm run armar`.

Para probarla: en `chrome://extensions`, activá el modo de desarrollador, «Cargar descomprimida» y elegí la carpeta `dist/`.

`DESARROLLO=1 npm run armar` arma una versión que también acepta notas del Aula Manager local (`http://localhost:8000`). No la publiques: la versión publicada solo acepta aula-manager.com.

## Origen y licencia

Esta extensión nace de [guarani-chrome](https://github.com/facundoq/guarani-chrome), de Facundo Manuel Quiroga, que fue la primera en completar la carga de Guaraní desde un CSV. De ahí viene la estructura de las páginas de Guaraní que se usa en `src/adaptadores/guarani.ts`. Se reescribió para que funcione en cualquier universidad, reciba las notas desde Aula Manager y admita otras plataformas.

Como guarani-chrome, se distribuye bajo la licencia **GNU Affero General Public License v3.0** (ver `LICENSE`).
