# CMS Studio · Sistema Distribuido de Gestión y Publicación de Blogs

Sistema CMS desacoplado compuesto por una **Vista de Administrador (CMS Studio)**, una **API del CMS con base de datos SQLite**, una **Vista del Visitante** para el blog estático generado, y la integración con dos servicios externos en FastAPI: **`static-sites-generator`** (compilación de páginas estáticas) y **`metrics-navigation`** (recolección por baliza y analíticas en GraphQL).

---

## 0. Clonar y ejecutar (inicio rápido)

### Requisitos
- [Git](https://git-scm.com/)
- [Node.js](https://nodejs.org/) **22 o superior** (la API usa `node:sqlite`, incluido en Node)
- [Python](https://www.python.org/downloads/) **3.11 o superior**

### 1) Clonar
```bash
git clone https://github.com/HolaSoyAmigable/guia.git
cd guia
```

### 2) Instalar las dependencias de Python
Se recomienda un entorno virtual en la raíz del proyecto (`npm start` lo detecta solo).

**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r external-apis/static-sites-generator/requirements.txt -r external-apis/metrics-navigation/requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r external-apis/static-sites-generator/requirements.txt -r external-apis/metrics-navigation/requirements.txt
```
La parte de Node no necesita `npm install`: no usa paquetes externos.

### 3) Ejecutar
La primera vez conviene definir el correo y la contraseña de la cuenta de administración (se crean al iniciar con una base de datos nueva):

**Windows (PowerShell):**
```powershell
$env:ADMIN_EMAIL = "tu@correo.com"
$env:ADMIN_PASSWORD = "una-contraseña-segura"
npm start
```

**macOS / Linux:**
```bash
ADMIN_EMAIL="tu@correo.com" ADMIN_PASSWORD="una-contraseña-segura" npm start
```
Si no defines `ADMIN_PASSWORD`, se genera una contraseña aleatoria y se imprime **una sola vez** en la consola (`Contraseña inicial: ...`). Las siguientes veces basta con `npm start`.

`npm start` levanta los 5 servicios y publica el sitio la primera vez (puede tardar unos segundos):

| Qué | Dirección |
| :--- | :--- |
| **Blog público** (lo que ve el visitante) | http://localhost:4004 |
| **Panel de administración** | http://localhost:4000 |
| API del CMS | http://localhost:4001/health |
| Generador de páginas (API) | http://localhost:8001/docs |
| Métricas (API) | http://localhost:8000/docs |

### 4) Primeros pasos
1. Entra a http://localhost:4000 con el correo y la contraseña del paso anterior.
2. En **Mi perfil** escribe tu nombre, descripción y tu usuario de GitHub.
3. Agrega **Proyectos** y **Estudios**, y escribe tu primera **Publicación**.
4. Abre http://localhost:4004 para ver el resultado. Los cambios se publican solos.

Para detener todo, pulsa `Ctrl+C` en la terminal. Para correr las pruebas: `npm test`.

> **Nota:** el estado (base de datos, imágenes subidas y el sitio generado) se guarda en carpetas locales que no se suben a git. Para empezar de cero, borra `services/cms-api/data/` y `generated-site/`.

---

## 1. Arquitectura general

```text
Administrador (http://localhost:4000)
   ├──► API CMS (http://localhost:4001) ──► SQLite (services/cms-api/data/cms.db)
   │         └──► static-sites-generator (http://localhost:8001/api/v1/pages)
   │                   └──► Compila HTML (motor Quarto) + verifica SHA-256
   │                         └──► Inyecta beacon.js y guarda en generated-site/
   └──► metrics-navigation GraphQL (http://localhost:8000/v1/query)

Visitante (http://localhost:4004)
   └──► Sirve únicamente el HTML estático de generated-site/
             └──► <script src="http://localhost:8000/v1/beacon.js">
                       └──► Envía eventos PAGEVIEW / ENGAGEMENT a /v1/collect
```

### Flujo de publicación y métricas
1. El **Administrador** redacta o edita un artículo en el editor visual de **CMS Studio** (`:4000`).
2. Al pulsar **Publicar** (o **+ Nueva construcción**), la vista envía el contenido a la **API CMS** (`:4001`).
3. La **API CMS** guarda la entrada en **SQLite (`cms.db`)** y transforma sus bloques y plantilla al formato `PageCreationPayload` para enviarlo a **`static-sites-generator`** (`:8001/api/v1/pages`).
4. `static-sites-generator` compila el HTML y devuelve `page_id`, `build_id` y `checksum_sha256`. La API CMS descarga el HTML compilado (`/content`), verifica integridad (`/verify?auto_repair=true`), inyecta la barra de navegación y la baliza `beacon.js` de **`metrics-navigation`** (`:8000`), y escribe los archivos finales en `generated-site/`.
5. El **Visitante** entra a `:4004` y solo ve el blog público estático. El script `beacon.js` reporta de forma anónima las visitas a `metrics-navigation`.
6. La sección **Estadísticas** del administrador consulta directamente por **GraphQL** (`POST http://localhost:8000/v1/query`) para mostrar las gráficas del sitio.

---

## 2. Servicios y puertos

| Servicio | Tecnología | Puerto | URL / Endpoint principal |
| :--- | :--- | :--- | :--- |
| **Vista Administrador (CMS Studio)** | HTML / CSS / JS SPA (Node HTTP) | `4000` | `http://localhost:4000` |
| **API CMS + Base de datos** | Node.js + `node:sqlite` | `4001` | `http://localhost:4001/health` |
| **Vista Visitante (Blog público)** | Servidor estático (Node HTTP) | `4004` | `http://localhost:4004` |
| **`metrics-navigation`** | Python FastAPI + Strawberry GraphQL | `8000` | `http://localhost:8000/v1/query` |
| **`static-sites-generator`** | Python FastAPI (motor Quarto) | `8001` | `http://localhost:8001/docs` |

---

## 3. Estructura de la carpeta

```text
cms-studio/
├── package.json                       # Scripts npm para levantar todos o cada servicio
├── start-all.js                       # Orquestador que inicia los 5 procesos y ejecuta la construcción inicial
├── README.md                          # Documentación del proyecto
├── shared/
│   └── http-utils.js                  # Utilidades HTTP compartidas (CORS, JSON, lectura de body, estáticos, slugify)
├── services/
│   ├── admin-ui/                      # Vista del Administrador (Puerto 4000)
│   │   ├── server.js                  # Servidor HTTP estático de la SPA
│   │   └── public/
│   │       ├── index.html             # Contenedor raíz de CMS Studio
│   │       ├── styles.css             # Estilos (panel CMS Studio, editor dividido, gráficas y modales)
│   │       └── app.js                 # Lógica de vistas, editor visual y consultas GraphQL
│   ├── cms-api/                       # API del CMS y persistencia (Puerto 4001)
│   │   ├── db.js                      # Esquema SQLite (cms.db) y datos semilla iniciales
│   │   ├── server.js                  # API REST del CMS, subida de imágenes e integración con el Generador
│   │   ├── data/cms.db                # Base de datos SQLite persistente
│   │   └── uploads/                   # Imágenes subidas desde el editor
│   ├── visitor-site/                  # Vista del Visitante (Puerto 4004)
│   │   └── server.js                  # Sirve exclusivamente los HTML estáticos de generated-site/
│   ├── generator/                     # (Respaldo standalone en Node.js si no se usa FastAPI :8001)
│   └── metrics-api/                   # (Respaldo standalone en Node.js si no se usa FastAPI :8000)
├── external-apis/
│   ├── static-sites-generator/        # API externa FastAPI del generador estático (:8001)
│   └── metrics-navigation/            # API externa FastAPI de analíticas y beacon.js (:8000)
├── generated-site/                    # Salida HTML compilada (index.html, posts/*.html, uploads/)
└── .venv/                             # Entorno virtual de Python para las APIs FastAPI
```

---

## 4. Funcionalidades implementadas en el CMS

### Vista del Administrador (`http://localhost:4000`)
Credenciales iniciales de acceso:
- **Correo:** `admin@cmsstudio.com`
- **Contraseña:** se muestra en la consola de `cms-api` la primera vez que se crea `cms.db` (o define `ADMIN_PASSWORD` antes de iniciar). Cámbiala en *Mi cuenta*.

Secciones del menú:
1. **Panel principal:** Resumen de publicaciones (totales, publicadas, borradores), plantilla activa, últimas construcciones, actividad reciente, estado en vivo de los servicios (`:4001`, `:8001`, `:8000`, `:4004`) y accesos rápidos.
2. **Mi blog:** Configuración de nombre, descripción, slug del blog, plantilla asignada y estado del sitio (`Publicado` o `Pausado` en mantenimiento). Al guardar, actualiza `cms.db` y reconstruye el sitio.
3. **Publicaciones + Editor visual dividido:**
   - Listado con filtros (`Todas`, `Publicadas`, `Borradores`), buscador y paginación.
   - **Editor dividido de plantilla:**
     - **Panel izquierdo (`VISTA DE DISEÑO / EDICIÓN`):** Portada (subida de archivo local o URL), título, subtítulo y bloques dinámicos (`Párrafo`, `H2`, `H3`, `Código`, `Nota`, `Lista`, `Cita`, `Imágenes`) con botones para reordenar, duplicar y eliminar.
     - **Panel central (`VISTA PREVIA`):** Renderizado en tiempo real con tabla de contenidos automática, contador de palabras/tiempo de lectura y modo `Dividida` o `Vista Previa`.
     - **Panel derecho (`Configuración del artículo`):** Pestañas `Publicación` (estado, slug URL, categoría, etiquetas, autor, fecha), `Tipografía`, `SEO` (meta título, meta descripción, vista previa de buscador) e `Índice`.
     - Acciones: `Exportar` (descarga HTML), `Guardar borrador` y `Publicar`.
4. **Plantillas:** 4 estilos disponibles (**Blog Clásico**, **Blog Minimalista**, **Blog Creativo**, **Blog Moderno**) mapeados a presets del motor Quarto en `static-sites-generator`.
5. **Construcciones:** Historial de compilaciones (`Construcción #N`) con estado (`Exitoso`, `Pendiente`, `Fallido`), modal **`Ver logs`** (muestra `page_id`, `build_id`, hash `SHA-256` e integridad) y botón **`+ Nueva construcción`** para recompilar manualmente todo el blog.
6. **Estadísticas:** Consulta directa vía GraphQL (`trafico`) a `metrics-navigation` con selector de periodo (`1 día` a `1 año`), KPIs (`Pageviews`, `Sesiones`, `Visitantes únicos estimados`, `Artículos publicados`), gráfica de serie temporal, barras por ruta, gráfica circular (`Rutas`, `Referrer`, `Host`), tabla de cobertura y exportación a CSV.
7. **Mi cuenta:** Edición de nombre, correo y cambio de contraseña del administrador.
8. **Cerrar sesión:** Modal de confirmación y retorno a la pantalla de login.

---

## 5. Base de datos (`cms.db`) y endpoints de la API CMS (`:4001`)

### Tablas en SQLite (`services/cms-api/db.js`)
- `blog_settings`: Configuración global del blog (`name`, `description`, `slug`, `template_id`, `site_status`, `updated_at`).
- `posts`: Artículos con `title`, `subtitle`, `slug`, `cover_image`, `category`, `tags_json`, `author`, `status` (`published`/`draft`), `published_at`, `blocks_json`, `settings_json`.
- `builds`: Historial de construcciones (`build_number`, `template_id`, `status`, `published_posts_count`, `triggered_by`, `output_url`, `logs`).
- `activity_log`: Bitácora de acciones realizadas en el CMS.
- `admin_account`: Perfil y hash SHA-256 de contraseña del administrador.

### Endpoints principales de `services/cms-api/server.js`
- `GET /health` — Estado del servicio CMS y URLs configuradas del generador y métricas.
- `POST /api/auth/login` — Inicio de sesión del administrador.
- `GET /api/account` · `PUT /api/account` — Consulta y actualización de la cuenta.
- `GET /api/dashboard` — Resumen de estadísticas, actividad reciente y últimas construcciones.
- `GET /api/blog` · `PUT /api/blog` — Leer/actualizar configuración del blog (reconstruye el sitio si `rebuild !== false`).
- `GET /api/templates` — Lista de plantillas disponibles y plantilla seleccionada.
- `GET /api/posts` · `GET /api/posts/:id` · `POST /api/posts` · `PUT /api/posts/:id` · `DELETE /api/posts/:id` — CRUD de publicaciones (dispara construcción automática al publicar o modificar artículos publicados).
- `POST /api/uploads` · `GET /uploads/:filename` — Almacenamiento de imágenes subidas desde el editor.
- `GET /api/builds` · `POST /api/builds` — Historial y disparo manual de construcciones hacia `static-sites-generator`.

---

## 6. Cómo ejecutar en local

### Requisitos
- **Node.js** `>= 22.0.0` (usa `node:sqlite` nativo).
- **Python** `3.11+` con las dependencias instaladas (ver el inicio rápido, sección 0).

### Iniciar todo el sistema junto
Desde la raíz del repositorio:

```powershell
npm start
```

Esto inicia automáticamente los 5 servicios y publica el sitio la primera vez (o si el sitio generado es de una versión anterior).

### Iniciar servicios por separado
```powershell
npm run cms-api       # API CMS en :4001
npm run visitor       # Vista Visitante en :4004
npm run admin         # Vista Administrador en :4000
```
Para las APIs de Python (desde sus respectivas carpetas dentro de `external-apis/`):
- `static-sites-generator`: `..\..\.venv\Scripts\python.exe -m uvicorn src.main:app --host 0.0.0.0 --port 8001`
- `metrics-navigation`: `..\..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000`

---

## 7. Consideraciones para despliegue en AWS / producción

Si deseas desplegar el sistema en un servidor público (por ejemplo AWS EC2):
1. Actualiza las constantes `CMS_API`, `GENERATOR_API`, `METRICS_API` y `VISITOR_URL` en `services/admin-ui/public/app.js` (o coloca un proxy inverso como Nginx delante de los servicios).
2. Define las variables de entorno `GENERATOR_URL`, `METRICS_URL` y `VISITOR_URL` al iniciar `services/cms-api/server.js` para que la baliza inyectada apunte al dominio o IP pública.
3. Agrega el dominio y origen público de la vista del visitante en `external-apis/metrics-navigation/config/bootstrap.yaml` (y cambia `STORAGE=mongo` en `.env` si necesitas persistencia de métricas tras reinicios).

---

## 8. Seguridad (variables de entorno)

| Variable | Servicio | Efecto |
| :--- | :--- | :--- |
| `ADMIN_PASSWORD` | cms-api | Contraseña inicial del admin (si no, se genera una aleatoria y se imprime una vez). |
| `CMS_AUTH_SECRET` | cms-api | Secreto para firmar tokens (si no, se genera en `services/cms-api/data/auth-secret`). |
| `CORS_ORIGINS` | cms-api, visitante, admin, generador | Orígenes permitidos separados por coma. |
| `CMS_API_URL`, `GENERATOR_URL`, `METRICS_URL`, `VISITOR_URL` | admin-ui | URLs que usa el navegador (se sirven en `/config.js`; por defecto `localhost`). |
| `GENERATOR_URL`, `METRICS_URL`, `VISITOR_URL` | cms-api | URLs de las APIs externas y del sitio público. |
| `METRICS_BEACON_KEY` | cms-api | Clave pública de la baliza para el sitio (por defecto la de desarrollo). |
| `PUBLIC_API_URL` | cms-api | URL pública de la API CMS para las imágenes subidas. |
| `BEACON_DEBUG` | cms-api | `true` activa `data-debug` en la baliza (por defecto apagado). |
| `GENERATOR_API_KEY` | cms-api y static-sites-generator | Si se define en ambos, el generador exige `X-API-Key`. |

Todos los endpoints `/api/*` de la API CMS (salvo el login) requieren `Authorization: Bearer <token>`.
Las bases de datos (`*.db`) ya no se versionan.

Notas:
- `metrics-navigation` se niega a iniciar con `APP_ENV` distinto de `local`/`test` si `ADMIN_API_KEY` o `IP_HASH_SALT` conservan los valores de desarrollo.
- La sección Estadísticas solo usa consultas GraphQL, que no requieren `X-Admin-Key`; no pongas esa clave en el navegador.
- `GET /api/v1/documents/{id}/metrics` devuelve datos **simulados** (cabecera `X-Data-Source: simulated`).
- `services/generator/` y `services/metrics-api/` son respaldos antiguos en Node; no se usan con `npm start`.

---

## 9. Portafolio: API de la dueña del blog (`:4001`)

Todo lo de `/api/*` (salvo el login) requiere `Authorization: Bearer <token>`. Lo de `/public/*` es de solo lectura y no requiere sesión. Los errores son `{ "error": "mensaje" }` con `400` (datos inválidos), `401`, `404`, `413` o `502` (falla un servicio externo).

### Configurar la cuenta y el perfil iniciales
La contraseña se lee del entorno para no dejarla en ningún archivo:

```powershell
$env:OWNER_EMAIL="correo@ejemplo.com"; $env:OWNER_PASSWORD="********"; $env:OWNER_NAME="Nombre Apellido"
$env:OWNER_GITHUB="usuario-o-url"; node services/cms-api/scripts/set-owner.js
```

### Perfil
| Ruta | Descripción |
| :--- | :--- |
| `GET /public/profile` · `GET /api/profile` | Lee el perfil |
| `PUT /api/profile` | Edita `name`, `headline`, `bio`, `location`, `publicEmail`, `avatarUrl`, `githubUrl` (URL o solo el usuario), `linkedinUrl`, `websiteUrl`, `skills[]` |

### Proyectos
Campos: `title`*, `slug`, `summary`, `description`, `coverImage`, `repoUrl`, `demoUrl`, `tech[]`, `status` (`in_progress` · `completed` · `planned`), `featured`, `visible`, `startedAt`, `finishedAt` (AAAA-MM-DD), `sortOrder`.

| Ruta | Descripción |
| :--- | :--- |
| `GET /public/projects` · `GET /public/projects/:slug` | Solo proyectos visibles (destacados primero) |
| `GET/POST /api/projects` · `GET/PUT/DELETE /api/projects/:id` | Administración |
| `POST /api/projects/reorder` | Body `{ "ids": [3, 1, 2] }` fija el orden |

### Estudios y cursos
Campos: `kind`* (`degree` · `course` · `certification` · `workshop`), `title`*, `institution`, `description`, `startDate`, `endDate`, `inProgress` (si es `true`, `endDate` se vacía), `credentialUrl`, `visible`, `sortOrder`.

| Ruta | Descripción |
| :--- | :--- |
| `GET /public/education` | Solo estudios visibles |
| `GET/POST /api/education` · `GET/PUT/DELETE /api/education/:id` | Administración |
| `POST /api/education/reorder` | Body `{ "ids": [...] }` |

### Publicaciones
- Públicas: `GET /public/posts` (resumen con `excerpt` y `readingMinutes`) y `GET /public/posts/:slug` (con `blocks`).
- Administración: `/api/posts` (ver sección 5).
- **Texto con formato:** los bloques `paragraph`, `quote` y `note` aceptan `html` con las etiquetas `strong b em i u s code a br sub sup mark`; `list` usa `items[]` con la misma lista blanca y `ordered`. Todo lo demás se elimina al guardar. Los bloques `code` guardan `content` y `language` como texto plano. Tipos válidos: `paragraph h2 h3 code quote image note callout list divider`.

### Métricas
| Ruta | Descripción |
| :--- | :--- |
| `GET /api/stats?period=7d` | Visitas, sesiones, visitantes, serie, rutas (con el título del artículo), hosts y referrers. Periodos: `1d 7d 14d 30d 90d 365d` (también `1w 2w 1m 3m 1y`) |
| `GET /api/metrics/status` | Si hay `METRICS_ADMIN_KEY` y si el sitio ya está registrado |
| `POST /api/metrics/register` | Crea el sitio, el dominio y el canal de baliza en `metrics-navigation` y guarda la clave pública (se usa en los builds siguientes). Es idempotente |

Variables nuevas: `METRICS_ADMIN_KEY` (cabecera `X-Admin-Key` de las mutaciones), `METRICS_TIMEOUT_MS` (60000), `GENERATOR_TIMEOUT_MS` (120000) y `GENERATOR_WAKE_TIMEOUT_MS` (90000). Los servicios gratuitos (Render) tardan hasta un minuto en despertar, por eso antes de compilar se llama a `/health` del generador.

---

## 10. Interfaz (Glassmorphism)

### Sitio público (`:4004`)
Páginas estáticas generadas por la API CMS en cada construcción: `index.html` (inicio con proyectos destacados, últimas publicaciones y trayectoria), `blog.html` (búsqueda y filtro por categoría), `proyectos.html`, `trayectoria.html` y `sobre-mi.html` (con enlace a GitHub). Los artículos compilados por el generador se envuelven con la misma navegación, tema y pie.

- Tema oscuro o claro (sigue al sistema; el visitante puede cambiarlo y se recuerda).
- Accesible: enlace "Saltar al contenido", foco visible, contraste alto, `prefers-reduced-motion` y `prefers-contrast`.
- Los cambios de perfil, proyectos o estudios actualizan las páginas al instante **sin recompilar** los artículos (usa el HTML ya compilado, guardado en `services/cms-api/data/compiled/`).
- Estilos y script en `services/cms-api/site/` (`site.css`, `site.js`); se copian a `/assets/` en cada construcción.

### Panel de administración (`:4000`)
Menú: Panel principal · Mi perfil · Publicaciones · Proyectos · Estudios · Estadísticas · Mi blog · Plantillas · Construcciones · Mi cuenta. Las estadísticas se consultan por `GET /api/stats` (la API CMS habla con métricas).

### Editor de publicaciones
Edición tipo procesador de texto sobre una "hoja" de bloques (`services/admin-ui/public/editor.js`):

| Acción | Cómo |
| :--- | :--- |
| Negrita · cursiva · subrayado · tachado | `Ctrl+B` · `Ctrl+I` · `Ctrl+U` · `Ctrl+Mayús+X` o la cinta de formato |
| Código en línea | `Ctrl+E` |
| Enlace | `Ctrl+K` (ventana flotante; solo `http(s)` y `mailto`) |
| Nuevo párrafo / dividir el párrafo | `Enter` · `Shift+Enter` = salto de línea |
| Atajos Markdown | `## ` título · `### ` subtítulo · `- ` lista · `1. ` lista numerada · `> ` cita · ` ``` ` bloque de código |
| Bloque de código | Selector de lenguaje, `Tab` indenta, tema oscuro |
| Otros bloques | Nota (info/consejo/advertencia), cita, imagen (subir o URL), separador, lista |
| Reordenar / duplicar / eliminar | Botones que aparecen sobre cada bloque |

El HTML pegado se limpia en el navegador y se vuelve a limpiar en el servidor.

### Variables de entorno de la interfaz
`CMS_API_URL`, `GENERATOR_URL`, `METRICS_URL` y `VISITOR_URL` (servidor del panel, se exponen en `/config.js`) y `CMS_OUTPUT_DIR` (carpeta del sitio generado; también la usa el servidor del visitante).

---

## 11. Notas de seguridad y métricas

- **Sesiones:** el token (12 h) deja de valer al cambiar la contraseña o el correo; `PUT /api/account` devuelve uno nuevo. El inicio de sesión limita los intentos por IP.
- **Publicaciones:** título obligatorio (máx. 200), resumen (500), categoría (60), hasta 15 etiquetas, fecha `AAAA-MM-DD`, portada solo `http(s)` o ruta propia, y no se puede publicar un artículo vacío. Los ajustes (tipografía, SEO, índice) se normalizan.
- **Cabeceras:** todas las respuestas llevan `X-Content-Type-Options`, `Referrer-Policy` y `X-Frame-Options`.
- **Imágenes:** el panel valida el tipo y reduce las fotos grandes (máx. 1920 px) antes de subirlas; el servidor valida el contenido real y limita a 5 MB. Se pueden pegar o arrastrar imágenes dentro del editor.
- **Editor:** autoguardado local de borradores (se ofrece recuperarlos), aviso al salir con cambios, `Ctrl+S` para guardar y aviso si se intenta pasar a borrador un artículo publicado.

### Métricas: dos requisitos del servicio de métricas
1. **CORS:** el servicio debe permitir el origen del sitio público (p. ej. `CORS_ORIGINS=http://localhost:4004` en local; `npm start` ya lo configura). Si el servicio es de otra persona, hay que pedirle que añada el dominio del blog.
2. **`sendBeacon`:** `beacon.js` envía las visitas con `navigator.sendBeacon`, que exige `Access-Control-Allow-Credentials` y el servicio no lo envía, así que el navegador descartaba las visitas sin avisar. Las páginas del sitio incluyen un pequeño ajuste que fuerza el plan B del propio `beacon.js` (`fetch` sin credenciales). Se verificó en un navegador real: visita → `/v1/collect` (202) → `GET /api/stats`.
