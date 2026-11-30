const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.CMS_DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@cmsstudio.com').trim().toLowerCase();
const DB_PATH = path.join(DATA_DIR, 'cms.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS blog_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    slug TEXT NOT NULL,
    template_id TEXT NOT NULL,
    site_status TEXT NOT NULL DEFAULT 'published',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    slug TEXT NOT NULL UNIQUE,
    cover_image TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    tags_json TEXT NOT NULL DEFAULT '[]',
    author TEXT NOT NULL DEFAULT 'Administrador',
    status TEXT NOT NULL DEFAULT 'draft',
    published_at TEXT NOT NULL,
    blocks_json TEXT NOT NULL DEFAULT '[]',
    settings_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS builds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    build_number INTEGER NOT NULL,
    template_id TEXT NOT NULL,
    status TEXT NOT NULL,
    published_posts_count INTEGER NOT NULL DEFAULT 0,
    triggered_by TEXT NOT NULL DEFAULT 'Administrador',
    output_url TEXT NOT NULL DEFAULT '',
    logs TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT 'Administrador',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Cuenta privada',
    updated_at TEXT NOT NULL
  );
`);

// Formato: scrypt$<salt hex>$<hash hex>. Los hashes SHA-256 antiguos (64 hex) se siguen
// aceptando al iniciar sesion y se migran automaticamente a scrypt.
// Portafolio: perfil (una sola fila), proyectos y estudios.
db.exec(`
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    headline TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    public_email TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    github_url TEXT NOT NULL DEFAULT '',
    linkedin_url TEXT NOT NULL DEFAULT '',
    website_url TEXT NOT NULL DEFAULT '',
    skills_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    summary TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    cover_image TEXT NOT NULL DEFAULT '',
    repo_url TEXT NOT NULL DEFAULT '',
    demo_url TEXT NOT NULL DEFAULT '',
    tech_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed','planned')),
    featured INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1,
    started_at TEXT NOT NULL DEFAULT '',
    finished_at TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS education (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL DEFAULT 'course' CHECK (kind IN ('degree','course','certification','workshop')),
    title TEXT NOT NULL,
    institution TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    start_date TEXT NOT NULL DEFAULT '',
    end_date TEXT NOT NULL DEFAULT '',
    in_progress INTEGER NOT NULL DEFAULT 0,
    credential_url TEXT NOT NULL DEFAULT '',
    visible INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  INSERT OR IGNORE INTO profile (id, name, headline, bio, updated_at)
  VALUES (1, 'Tu nombre', 'Estudiante de desarrollo de software',
          'Cuéntale al mundo quién eres, qué estás aprendiendo y qué te apasiona.', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`);

try {
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_slug_unique ON posts(slug)');
} catch (err) {
  console.warn('[API CMS] No se pudo crear el índice único de slug (hay slugs duplicados):', err.message);
}

function hashPassword(pwd) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pwd), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function isLegacyHash(stored) {
  return /^[0-9a-f]{64}$/i.test(String(stored || ''));
}

function verifyPassword(pwd, stored) {
  const value = String(stored || '');
  if (isLegacyHash(value)) {
    const legacy = crypto.createHash('sha256').update(String(pwd)).digest();
    return crypto.timingSafeEqual(legacy, Buffer.from(value, 'hex'));
  }
  const [scheme, saltHex, hashHex] = value.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(pwd), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function seedIfEmpty() {
  const blogRow = db.prepare('SELECT id FROM blog_settings WHERE id = 1').get();
  const now = new Date().toISOString();

  if (!blogRow) {
    db.prepare(`
      INSERT INTO blog_settings (id, name, description, slug, template_id, site_status, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?)
    `).run(
      'Mi Blog · Tecnología y Desarrollo',
      'Comparte tus ideas, artículos de arquitectura distribuida, APIs y desarrollo moderno.',
      'mi-blog',
      'moderno',
      'published',
      now
    );
  }

  const adminRow = db.prepare('SELECT id FROM admin_account WHERE id = 1').get();
  if (!adminRow) {
    let initialPassword = process.env.ADMIN_PASSWORD;
    if (!initialPassword) {
      initialPassword = crypto.randomBytes(9).toString('base64url');
      console.log(`[API CMS] Cuenta admin creada: ${ADMIN_EMAIL}`);
      console.log(`[API CMS] Contrasena inicial (cambiala en Mi cuenta): ${initialPassword}`);
    }
    db.prepare(`
      INSERT INTO admin_account (id, name, email, password_hash, role, updated_at)
      VALUES (1, ?, ?, ?, ?, ?)
    `).run(
      'Administrador',
      ADMIN_EMAIL,
      hashPassword(initialPassword),
      'Cuenta privada',
      now
    );
  }

  const postCount = db.prepare('SELECT COUNT(*) AS count FROM posts').get().count;
  if (postCount === 0) {
    const defaultSettings = (metaTitle, metaDesc) => JSON.stringify({
      typography: { fontFamily: 'sans', fontSize: 'standard', contentWidth: 'normal' },
      seo: { metaTitle, metaDescription: metaDesc, keyword: 'desarrollo' },
      index: { showToc: true, includeH3: true, showReadTime: true },
    });

    const seedPosts = [
      {
        title: 'Caching HTTP en APIs modernas: ETag, Cache-Control y validación condicional',
        subtitle: 'Aprende a reducir la latencia y ahorrar ancho de banda combinando cabeceras de caché estándar con validación condicional en Node.js y TypeScript.',
        slug: 'caching-http-en-apis-modernas',
        cover_image: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=1200&q=80',
        category: 'Backend & APIs',
        tags: ['http', 'typescript', 'performance', 'nodejs'],
        author: 'Rodrigo Mijangos',
        status: 'published',
        published_at: '2026-11-23',
        blocks: [
          {
            id: 'b1',
            type: 'paragraph',
            content: 'Uno de los errores más comunes al diseñar APIs informativas o de catálogo es devolver siempre la carga completa con estado 200 OK, incluso cuando el recurso no ha cambiado. Con ETag y Cache-Control, el navegador o CDN puede reutilizar respuestas o validarlas con un costo mínimo.',
          },
          {
            id: 'b2',
            type: 'h2',
            content: '1. Middleware de validación condicional en Express',
          },
          {
            id: 'b3',
            type: 'paragraph',
            content: 'Calculamos un hash determinista del cuerpo JSON y lo comparamos contra la cabecera If-None-Match enviada por el cliente.',
          },
          {
            id: 'b4',
            type: 'code',
            language: 'javascript',
            content: "import crypto from 'node:crypto';\n\nexport function withEtag(res, payload) {\n  const body = JSON.stringify(payload);\n  const etag = '\"' + crypto.createHash('sha1').update(body).digest('hex') + '\"';\n  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');\n  res.setHeader('ETag', etag);\n  return etag;\n}",
          },
          {
            id: 'b5',
            type: 'note',
            variant: 'tip',
            content: 'Combina max-age corto con stale-while-revalidate para servir instantáneamente desde caché mientras el servidor refresca en segundo plano.',
          },
          {
            id: 'b6',
            type: 'h2',
            content: '2. Verificar el comportamiento desde terminal',
          },
          {
            id: 'b7',
            type: 'list',
            items: [
              'Primera petición: devuelve 200 OK junto con la cabecera ETag.',
              'Segunda petición con If-None-Match: responde 304 Not Modified sin cuerpo.',
              'Reducción de hasta un 85% en transferencia de red en endpoints de lectura.',
            ],
          },
          {
            id: 'b8',
            type: 'quote',
            content: 'La petición más rápida es aquella que ni siquiera necesita volver a transferirse por la red.',
            author: 'Principios de Arquitectura Web',
          },
        ],
        settings: defaultSettings(
          'Caching HTTP en APIs modernas | ETag y Cache-Control',
          'Guía práctica para implementar caché condicional HTTP con ETag y Cache-Control en APIs.'
        ),
      },
      {
        title: 'Guía de Jetpack Compose: interfaces declarativas',
        subtitle: 'Patrones modernos para construir pantallas reactivas, limpias y mantenibles en Android con estado unidireccional.',
        slug: 'guia-de-jetpack-compose',
        cover_image: 'https://images.unsplash.com/photo-1517694712202-14dd9538aa97?auto=format&fit=crop&w=1200&q=80',
        category: 'Desarrollo Móvil',
        tags: ['android', 'compose', 'kotlin', 'ui'],
        author: 'Administrador',
        status: 'published',
        published_at: '2026-11-16',
        blocks: [
          {
            id: 'jc1',
            type: 'paragraph',
            content: 'Jetpack Compose transforma la manera en que diseñamos interfaces en Android dejando atrás los archivos XML imperativos para dar paso a funciones componibles declarativas.',
          },
          {
            id: 'jc2',
            type: 'h2',
            content: 'Flujo de datos unidireccional (UDF)',
          },
          {
            id: 'jc3',
            type: 'paragraph',
            content: 'El estado fluye hacia abajo y los eventos suben. Esto garantiza que cada pantalla sea predecible y fácil de probar.',
          },
          {
            id: 'jc4',
            type: 'note',
            variant: 'info',
            content: 'Utiliza rememberSaveable cuando necesites conservar el estado ante cambios de configuración como rotación de pantalla.',
          },
        ],
        settings: defaultSettings(
          'Guía de Jetpack Compose',
          'Aprende los fundamentos de las interfaces declarativas con Jetpack Compose.'
        ),
      },
      {
        title: 'Tips de Android Studio para multiplicar tu productividad',
        subtitle: 'Atajos, live templates, inspector de layouts y herramientas de profiling que todo desarrollador debería dominar.',
        slug: 'tips-de-android-studio',
        cover_image: 'https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=1200&q=80',
        category: 'Herramientas',
        tags: ['ide', 'productividad', 'android-studio'],
        author: 'Administrador',
        status: 'published',
        published_at: '2026-11-14',
        blocks: [
          {
            id: 'as1',
            type: 'paragraph',
            content: 'Dominar tu entorno de desarrollo reduce drásticamente el tiempo entre pensar una solución y validarla en un dispositivo real.',
          },
          {
            id: 'as2',
            type: 'h2',
            content: 'Atajos imprescindibles',
          },
          {
            id: 'as3',
            type: 'list',
            items: [
              'Double Shift: Buscar cualquier archivo, clase o acción en segundos.',
              'Alt + Enter: Correcciones rápidas e importaciones automáticas.',
              'Ctrl + Shift + A: Paleta de comandos del IDE.',
            ],
          },
        ],
        settings: defaultSettings(
          'Tips de Android Studio',
          'Atajos y herramientas clave para desarrollar más rápido en Android Studio.'
        ),
      },
      {
        title: 'Diseño de apps modernas y sistemas distribuidos',
        subtitle: 'Cómo desacoplar la vista del cliente, la API de contenido, el generador estático y el servicio de métricas.',
        slug: 'diseno-de-apps-modernas',
        cover_image: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1200&q=80',
        category: 'Arquitectura',
        tags: ['microservicios', 'sistemas-distribuidos', 'cms'],
        author: 'Administrador',
        status: 'published',
        published_at: '2026-11-10',
        blocks: [
          {
            id: 'da1',
            type: 'paragraph',
            content: 'Separar responsabilidades entre servicios permite escalar cada componente de forma independiente: el CMS gestiona contenido, el generador construye HTML estático y el servicio de métricas recopila eventos de lectura.',
          },
          {
            id: 'da2',
            type: 'h2',
            content: 'Ventajas de responsabilidades acotadas',
          },
          {
            id: 'da3',
            type: 'list',
            items: [
              'El visitante recibe HTML rápido y ligero sin tocar la base de datos del CMS.',
              'Las métricas se procesan en un servidor dedicado consultable mediante GraphQL.',
              'Cada servicio puede evolucionar o reemplazarse sin romper al resto.',
            ],
          },
        ],
        settings: defaultSettings(
          'Diseño de apps modernas y sistemas distribuidos',
          'Arquitectura desacoplada entre CMS, Generador estático y API de Métricas.'
        ),
      },
      {
        title: 'Kotlin desde cero: corrutinas y flujos asíncronos',
        subtitle: 'Borrador en progreso sobre programación concurrente estructurada con Kotlin.',
        slug: 'kotlin-desde-cero',
        cover_image: '',
        category: 'Lenguajes',
        tags: ['kotlin', 'corrutinas', 'async'],
        author: 'Administrador',
        status: 'draft',
        published_at: '2026-11-12',
        blocks: [
          {
            id: 'kt1',
            type: 'paragraph',
            content: 'Las corrutinas permiten escribir código asíncrono de forma secuencial y legible sin callbacks anidados.',
          },
        ],
        settings: defaultSettings(
          'Kotlin desde cero',
          'Introducción práctica a las corrutinas en Kotlin.'
        ),
      },
    ];

    const insertPost = db.prepare(`
      INSERT INTO posts (title, subtitle, slug, cover_image, category, tags_json, author, status, published_at, blocks_json, settings_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of seedPosts) {
      insertPost.run(
        p.title,
        p.subtitle,
        p.slug,
        p.cover_image,
        p.category,
        JSON.stringify(p.tags),
        p.author,
        p.status,
        p.published_at,
        JSON.stringify(p.blocks),
        p.settings,
        now,
        now
      );
    }

    db.prepare(`
      INSERT INTO activity_log (action, detail, actor, created_at)
      VALUES (?, ?, ?, ?)
    `).run('Publicación inicial', 'Se inicializaron 4 artículos publicados y 1 borrador en la base de datos.', 'Sistema', now);
  }
}

seedIfEmpty();

function rowToPost(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    slug: row.slug,
    coverImage: row.cover_image,
    category: row.category,
    tags: JSON.parse(row.tags_json || '[]'),
    author: row.author,
    status: row.status,
    publishedAt: row.published_at,
    blocks: JSON.parse(row.blocks_json || '[]'),
    settings: JSON.parse(row.settings_json || '{}'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

module.exports = {
  db,
  DATA_DIR,
  hashPassword,
  verifyPassword,
  isLegacyHash,
  rowToPost,
};
