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
