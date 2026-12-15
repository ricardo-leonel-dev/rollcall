# Sistema de diseño — Rediseño 2026-12

Referencia para implementar y revisar el rediseño. Reemplaza el estilo "Cuaderno".
Fuente de verdad visual: canvas de mockups (https://claude.ai/artifact/8ECqjNtxJVsgNawaJiQUrH).
Si una pantalla del canvas contradice este documento, gana este documento y se avisa.

## 1. Tipografía

- **Familia única:** IBM Plex Sans (400, 500, 600, 700), con `sans-serif` de respaldo.
- **Íconos:** Material Symbols Rounded, peso 400. Sin relleno por defecto; con relleno (`FILL 1`) solo en el
  ítem activo del menú y en íconos de estado (por ejemplo, "Justificada").
- Texto siempre en tipo oración ("Registrar falta", no "REGISTRAR FALTA"). Sin mayúsculas sostenidas en etiquetas.

| Rol                                  | Tamaño  | Peso    | Notas                                |
| ------------------------------------ | ------- | ------- | ------------------------------------ |
| Título de pantalla (h1)              | 30px    | 600     | `letter-spacing: -0.02em`            |
| Título de pantalla en móvil / saludo | 26px    | 600     |                                      |
| Título de sección (h2)               | 18–19px | 600     |                                      |
| Texto base                           | 15px    | 400     | `line-height: 1.5`                   |
| Texto de botón y menú                | 15px    | 500–600 |                                      |
| Etiqueta de campo                    | 14px    | 600     | color `muted`                        |
| Texto secundario / metadatos         | 13–14px | 400     | color `muted`                        |
| Campo de formulario                  | 16px    | 400     | 16px evita el zoom automático en iOS |

## 2. Colores

Dos temas, claro y oscuro, con los mismos nombres de token. El oscuro no es una inversión automática:
cada valor está elegido a mano.

### Base

| Token      | Claro                          | Oscuro    | Uso                                                      |
| ---------- | ------------------------------ | --------- | -------------------------------------------------------- |
| `bg`       | `#F3F5F8`                      | `#151C26` | Fondo de la página                                       |
| `card`     | `#FFFFFF`                      | `#1E2733` | Tarjetas, barra superior, menú lateral                   |
| `ink`      | `#1A2433`                      | `#E8EDF3` | Texto principal                                          |
| `muted`    | `#5B6676`                      | `#9AA6B5` | Texto secundario, etiquetas, íconos inactivos            |
| `fill`     | `#EBEFF4`                      | `#283342` | Fondo de campos, chips, botones suaves                   |
| `line`     | `#E3E8EE`                      | `#2C3746` | Bordes y divisores                                       |
| `acc`      | `#2E5BD8`                      | `#7096F7` | Acento: botón primario, foco, enlaces, gráfico principal |
| `acc_soft` | `#E4EBFC`                      | `#243457` | Fondo de ítem activo, avatar, ícono de módulo            |
| `acc_ink`  | `#1F45B5`                      | `#B9CCFB` | Texto sobre `acc_soft`, enlaces                          |
| `on_acc`   | `#FFFFFF`                      | `#0F1A2E` | Texto sobre `acc`                                        |
| `scrim`    | `rgba(21,28,38,.45)`           | same      | Velo del menú móvil y de diálogos                        |
| `shadow`   | `0 1px 2px rgba(26,36,51,.05)` | `none`    | Sombra de tarjeta                                        |

### Semánticos

| Token              | Claro                 | Oscuro                | Uso                                         |
| ------------------ | --------------------- | --------------------- | ------------------------------------------- |
| `F`                | `#D1453B`             | `#D4463F`             | Marca de Falta (punto, barra de gráfico)    |
| `F_soft`           | `#FBE7E5`             | `#3A2426`             | Fondo de chip de Falta                      |
| `F_ink`            | `#A3261C`             | `#F4B4AC`             | Texto de Falta                              |
| `AT`               | `#BF8000`             | `#C6922A`             | Marca de Atraso                             |
| `AT_soft`          | `#FCF1DA`             | `#3A3020`             | Fondo de chip de Atraso                     |
| `AT_ink`           | `#7A4E00`             | `#E8C27A`             | Texto de Atraso                             |
| `good`             | `#1F7A55`             | `#5CC08E`             | Justificada, éxito                          |
| `good_soft`        | `#E3F2EA`             | `#1F3A2E`             | Fondo de "Justificada"                      |
| `warn`             | `#8A5A00`             | `#E8C27A`             | Atención (por ejemplo, "desde hace 6 días") |
| `bad` / `err_line` | `#B4321F` / `#C4321F` | `#F08A7C` / `#E8705C` | Error, borde de campo inválido              |
| `err_bg`           | `#FCE9E7`             | `#3A1F1E`             | Fondo de alerta de error                    |
| `err_ink`          | `#9B2216`             | `#F6B8AE`             | Texto de alerta de error                    |

### Panel de marca (login)

El panel de marca del login no es el acento: en oscuro es un azul profundo, no un tinte de `acc`. Estos
cuatro tokens solo se usan sobre ese panel.

| Token              | Claro                   | Oscuro                  | Uso                                                       |
| ------------------ | ----------------------- | ----------------------- | --------------------------------------------------------- |
| `brand_panel`      | `#2E5BD8`               | `#1F3678`               | Fondo del panel de marca                                  |
| `on_brand_panel`   | `#FFFFFF`               | `#F1F4FA`               | Texto e íconos sobre el panel                             |
| `on_brand_panel_2` | `#DAE3FB`               | `#B4C3EC`               | Texto secundario (descripciones) sobre el panel           |
| `brand_panel_line` | `rgba(255,255,255,.28)` | `rgba(255,255,255,.18)` | Divisores y fondo translúcido de controles sobre el panel |

Contraste medido (WCAG 2.1, 2026-12-15): `on_brand_panel` sobre `brand_panel` 5.83:1 en claro y 10.26:1 en
oscuro; `on_brand_panel_2` sobre `brand_panel` 4.54:1 en claro y 6.44:1 en oscuro. El valor claro de
`on_brand_panel_2` se ajustó desde el del canvas aprobado (`#D6E0FA`, 4.41:1) a `#DAE3FB` para cumplir
AA 4.5:1 en el texto de 14px (sección 6).

Reglas:

- Falta y Atraso siempre llevan color **y** texto (o ícono); nunca solo color.
- Rojo y ámbar quedan reservados para Falta, Atraso y errores; no se usan como decoración.
- Los textos usan `ink`, `muted` o los `*_ink`, nunca el color de la marca del gráfico.
- Contraste verificado (WCAG 2.1) el 2026-12-10 para todos los pares de esta tabla, en ambos temas. `AT` claro se oscureció de `#E3A21A` (2.2:1, no alcanzaba 3:1 sobre blanco) a `#BF8000` (3.3:1). Al agregar un token, verificar su contraste antes de usarlo.

## 3. Forma y espaciado

- **Radios:**
  - tarjetas: 22px;
  - formularios grandes y login: 24px;
  - campos: 14px;
  - ítems de menú y filas seleccionables: 12–14px;
  - cuadros de ícono: 14px;
  - botones, chips, pastillas y buscadores: 999px (pastilla).
- **Escala de espaciado:** 4, 8, 12, 16, 20, 24, 28, 32px. Relleno de tarjeta: 24–28px. Margen lateral de página: 32px en escritorio y 16px en móvil.
- **Separación de tarjetas:** con sombra suave en claro y sin sombra en oscuro, donde se separan por el contraste entre `card` y `bg`.
- **Áreas táctiles:** mínimo 44×44px en todo control (botones de ícono: 40px solo en escritorio dentro de tablas).

## 4. Distribución

### Escritorio (≥ 1024px)

```
┌──────────────┬──────────────────────────────────────────────────────┐
│ Menú lateral │ Barra superior 72px: [≡]        [tema][inst.][año][usuario] │
│ 280px, card  ├──────────────────────────────────────────────────────┤
│ marca        │ Contenido sobre bg, padding 32px                     │
│ ← Inicio     │  h1 30px  ...........................  [acción]      │
│ Sección      │  tarjetas card r22                                    │
│  ítems       │                                                      │
└──────────────┴──────────────────────────────────────────────────────┘
```

- **Menú lateral:**
  - Muestra la marca arriba, el enlace "← Inicio" y el nombre de la sección.
  - Debajo, los ítems de la sección. El ítem activo lleva `acc_soft`, `acc_ink`, peso 600 y el ícono con relleno.
  - El menú se puede contraer.
- **Barra superior:** cambio de tema, el selector de institución (solo superadmin), el selector de año lectivo y el menú de usuario (avatar + nombre + rol).
- **Inicio:** no lleva menú lateral. Muestra la barra superior y los módulos como tarjetas.

### Tablet (768–1023px)

Menú lateral contraído (solo íconos) por defecto.

### Móvil (< 768px)

- **Barra superior compacta:** botón de menú, título de la pantalla y avatar.
- El menú se abre como un panel lateral sobre el contenido.
- Las tablas se vuelven listas de tarjetas o filas apiladas.
- Las acciones principales ocupan todo el ancho.

## 5. Componentes

- **Botón primario:**
  - pastilla, 44px de alto (54px en login), padding horizontal de 20px;
  - fondo `acc`, texto `on_acc` en peso 600, 15px.
- **Botón suave:** fondo `fill`, texto `ink`, peso 500.
- **Botón fantasma:** transparente, texto `muted`.
- **Botón de ícono:** círculo transparente de 40–44px, ícono `muted`.
- **Campo:**
  - 52px de alto, sin borde, fondo `fill`, radio 14px, padding 16px;
  - etiqueta arriba (14px, 600, `muted`, separada 6–8px);
  - un campo inválido lleva `box-shadow: inset 0 0 0 2px err_line`, y el mensaje se muestra debajo o en una alerta.
- **Buscador:** pastilla `fill`, 40px de alto, ícono de lupa a la izquierda.
- **Selector segmentado:**
  - contenedor `fill` en pastilla, con padding de 4px;
  - la opción activa lleva fondo `card`, peso 600 y una sombra mínima;
  - usa `role="radiogroup"`.
- **Pastilla de contexto:** año lectivo e institución. Fondo `fill`, ícono + texto + flecha.
- **Chip de estado:**
  - pastilla de 3×10px de padding, 13–14px, peso 500–600;
  - "Justificada" lleva `good_soft`/`good` y el ícono `check_circle` con relleno;
  - "Pendiente" lleva `fill`/`muted` y el ícono `schedule`.
- **Marca de tipo:** cuadrado de 10px con radio 3, en `F` o `AT`, seguido del texto "Falta" o "Atraso".
- **Tarjeta:** fondo `card`, radio 22px, sombra `shadow`.
- **Avatar:** círculo `acc_soft` con iniciales en `acc_ink`, o el preset elegido en Perfil.
- **Pestañas:** el mismo estilo que el selector segmentado, alineadas a la izquierda (`align-self: flex-start`), sin estirarse.
- **Diálogo:** tarjeta de radio 24px sobre un velo. Título de 19px/600. Acciones a la derecha: fantasma y luego primaria (o destructiva en `bad`).

## 6. Estados y accesibilidad

- **Foco visible:** `outline: 3px solid acc; outline-offset: 2px` en todo control.
- **Contraste:** WCAG AA (4.5:1 para texto y 3:1 para elementos gráficos) en ambos temas.
- **Lectores de pantalla:** los íconos decorativos llevan `aria-hidden="true"`, y los botones de solo ícono, `aria-label`.
- **Movimiento:** respetar `prefers-reduced-motion`. Solo se anima lo que responde a una acción (abrir, expandir, confirmar).
- **Estado vacío:** dice qué hacer, no solo "Sin datos".
- **Funciones en desarrollo:** Foto y Voz solo se muestran a superadmin, con el chip "En desarrollo".

## 7. Gráficos (Dashboard)

- Serie única en `acc`. Falta y Atraso en `F` y `AT`, siempre con leyenda o etiqueta directa.
- Ejes y grilla recesivos (`line`, `muted`). Tooltip en `ink`/`bg` invertido.
- Un solo eje Y por gráfico.

## 8. Implementación

- Los tokens van como variables CSS (`--color-bg`, `--color-ink`, …) en un solo archivo, con
  `[data-theme="dark"]` para el oscuro, expuestas también en la configuración de Tailwind.
- Nada de colores sueltos en los componentes: todo sale de un token. Si falta uno, se agrega acá primero.
- Las features de pantalla (F2–F23) solo consumen tokens y componentes de F0/F1; no definen estilos base propios.

## 9. Uso

Las clases de esta sección son opcionales: se agregan al markup de una pantalla que ya migró y no
cambian nada de las pantallas que no las usan. No mezcles una clase de esta sección con una clase
heredada del mismo elemento (`.card`, `.icon-btn`, `.badge-info`): la mezcla no está soportada.

### Botones

`ds-btn` convierte un `<button>` o un `<a>` en una pastilla de 44px de alto. Siempre lleva una
variante.

```html
<button class="ds-btn ds-btn--primary">Guardar</button>
<a class="ds-btn ds-btn--soft" href="/reportes">Reportes</a>
<button class="ds-btn ds-btn--ghost">Cancelar</button>
<button class="ds-btn ds-btn--danger">Eliminar</button>
<button class="ds-btn ds-btn--primary ds-btn--lg">Ingresar</button>
```

- Modificadores: `ds-btn--primary`, `ds-btn--soft`, `ds-btn--ghost`, `ds-btn--danger` y
  `ds-btn--lg` (54px de alto, para el login).
- Deshabilitado: el atributo `disabled` o `aria-disabled="true"` dejan el control al 50% y sin hover.
- Íconos: un `<span class="material-symbols-rounded" aria-hidden="true">` dentro del botón se
  ajusta a 20px.

`ds-icon-btn` es el botón de solo ícono, circular y transparente; `ds-icon-btn--sm` lo achica a
40px. Siempre lleva `aria-label`.

```html
<button class="ds-icon-btn" aria-label="Cerrar">
  <span class="material-symbols-rounded" aria-hidden="true">close</span>
</button>
```

### Campos

`ds-label` es la etiqueta que va arriba del campo. `ds-input` viste un `input`, un `select` o un
`textarea` nativo: 52px de alto, fondo `fill` y radio 14px. El mensaje de error va en
`ds-field-error`.

```html
<label class="ds-label" for="motivo">Motivo</label>
<input class="ds-input" id="motivo" />
<textarea class="ds-input"></textarea>
<select class="ds-input">
  <option>Falta</option>
</select>
<p class="ds-field-error">Ingresa un motivo.</p>
```

- Inválido: `aria-invalid="true"` sobre el campo dibuja el borde interior de 2px.
- El `textarea` crece con su contenido, con un mínimo de 104px.

`ds-search` es el buscador: una pastilla de 40px con el ícono de lupa a la izquierda. El anillo de
foco lo dibuja el contenedor.

```html
<label class="ds-search">
  <span class="material-symbols-rounded" aria-hidden="true">search</span>
  <input type="search" placeholder="Buscar" />
</label>
```

`ds-field` se aplica a un `mat-form-field` de Material (apariencia `fill`, sin `mat-label`): el
campo toma 52px, fondo `fill` y radio 14px, y la etiqueta sigue siendo `ds-label` por fuera.

```html
<label class="ds-label" for="nombre">Nombre</label>
<mat-form-field class="ds-field" appearance="fill">
  <input matInput id="nombre" [formControl]="nombre" />
  <mat-error>El nombre es obligatorio.</mat-error>
</mat-form-field>
```

### Selector segmentado y pestañas

`app-segmented` es el único componente con comportamiento: un grupo de opciones que se selecciona
con clic o con teclado (flechas, Inicio y Fin). Usa `role="radiogroup"` en la variante `segmented`
y `role="tablist"` en la variante `tabs`; sus clases internas no se usan desde una pantalla.

```html
<app-segmented
  [options]="opciones"
  [value]="periodo()"
  (valueChange)="periodo.set($event)"
  ariaLabel="Período"
  variant="segmented"
/>
```

| Input       | Tipo                            | Uso                                                                    |
| ----------- | ------------------------------- | ---------------------------------------------------------------------- |
| `options`   | `readonly SegmentedOption<T>[]` | obligatorio; cada opción se dibuja como un botón                       |
| `value`     | `T \| null` (model)             | opcional (por defecto `null`); valor seleccionado; emite `valueChange` |
| `ariaLabel` | `string`                        | obligatorio; nombre accesible del grupo                                |
| `variant`   | `segmented \| tabs`             | opcional; por defecto `segmented`                                      |

Cada `SegmentedOption` tiene `value`, `label`, `icon` (nombre de un `material-symbols-rounded`),
`disabled` y `controls` (id del panel que muestra la pestaña, solo en `tabs`).

### Chips y marcas

`ds-chip` es la pastilla de estado; `ds-chip--justified`, `ds-chip--pending` y `ds-chip--dev` son
sus variantes.

```html
<span class="ds-chip ds-chip--justified">
  <span class="material-symbols-rounded" aria-hidden="true">check_circle</span>
  Justificada
</span>
<span class="ds-chip ds-chip--pending">Pendiente</span>
<span class="ds-chip ds-chip--dev">En desarrollo</span>
```

`ds-type-mark` antepone un cuadrado de color al texto: `ds-type-mark--f` para Falta y
`ds-type-mark--at` para Atraso.

```html
<span class="ds-type-mark ds-type-mark--f">Falta</span>
<span class="ds-type-mark ds-type-mark--at">Atraso</span>
```

`ds-context-pill` es la pastilla de contexto (año lectivo e institución): ícono, texto y flecha.

```html
<button class="ds-context-pill">
  <span class="material-symbols-rounded" aria-hidden="true">school</span>
  2026 · Colegio Norte
  <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
</button>
```

### Superficies

`ds-card` es la tarjeta: fondo `card`, radio 22px y sombra `shadow-card`.

```html
<section class="ds-card">Contenido</section>
```

`ds-dialog` se pasa como `panelClass` de un `MatDialog` — por ejemplo
`dialog.open(DetalleComponent, { panelClass: "ds-dialog" })` —: la superficie toma radio 24px, el
título 19px/600 y las acciones quedan a la derecha.

`ds-avatar` es el círculo de iniciales, de 40px por defecto; el tamaño se cambia con la variable
`--ds-avatar-size`, y con una `<img>` adentro muestra la foto elegida.

```html
<span class="ds-avatar">AB</span>
<span class="ds-avatar" style="--ds-avatar-size: 64px"><img src="foto.png" alt="" /></span>
```

### Foco y movimiento

- Todo control con `:focus-visible` lleva un anillo de 3px en `acc` con 2px de offset; en
  `ds-search` y en `ds-field` el anillo lo dibuja el contenedor.
- Las transiciones de botones, botones de ícono, `ds-context-pill` y opciones segmentadas duran
  120ms; con `prefers-reduced-motion` toda animación y transición baja a 0.01ms.
