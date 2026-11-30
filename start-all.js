const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Usa el entorno virtual de la raíz (.venv) si existe; si no, el Python del sistema.
const venvPython = [
  path.join(__dirname, '.venv', 'Scripts', 'python.exe'),
  path.join(__dirname, '.venv', 'bin', 'python'),
].find((p) => fs.existsSync(p));
const pyExec = venvPython || (process.platform === 'win32' ? 'python' : 'python3');

const services = [
  {
    name: 'static-sites-generator',
    cmd: pyExec,
    args: ['-m', 'uvicorn', 'src.main:app', '--host', '0.0.0.0', '--port', '8001'],
    cwd: path.join(__dirname, 'external-apis', 'static-sites-generator'),
    port: 8001,
  },
  {
    name: 'metrics-navigation',
    cmd: pyExec,
    args: ['-m', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '8000'],
    cwd: path.join(__dirname, 'external-apis', 'metrics-navigation'),
    port: 8000,
    // El navegador del visitante (:4004) envía las visitas con CORS: hay que permitir ese origen.
    env: {
      CORS_ORIGINS:
        process.env.CORS_ORIGINS ||
        'http://localhost:4004,http://127.0.0.1:4004,http://localhost:4000,http://localhost:8000,http://127.0.0.1:8000',
    },
  },
  {
    name: 'API CMS',
    cmd: process.execPath,
    args: [path.join(__dirname, 'services/cms-api/server.js')],
    cwd: __dirname,
    port: 4001,
  },
  {
    name: 'Vista Visitante',
    cmd: process.execPath,
    args: [path.join(__dirname, 'services/visitor-site/server.js')],
    cwd: __dirname,
    port: 4004,
  },
  {
    name: 'Vista Administrador',
    cmd: process.execPath,
    args: [path.join(__dirname, 'services/admin-ui/server.js')],
    cwd: __dirname,
    port: 4000,
  },
];

const children = [];

for (const svc of services) {
  const child = spawn(svc.cmd, svc.args, {
    cwd: svc.cwd,
    stdio: 'inherit',
    env: { ...process.env, CMS_INITIAL_BUILD: '1', ...(svc.env || {}) },
  });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[${svc.name}] terminó con código ${code}`);
    }
  });
  children.push(child);
}

setTimeout(() => {
  Promise.resolve().then(() => {
    console.log('\n=======================================================================');
    console.log('  CMS Studio Distribuido (con tus 2 APIs reales) listo:');
    console.log('  - Vista Administrador (CMS Studio):     http://localhost:4000');
    console.log('  - Vista Visitante (Blog estático):      http://localhost:4004');
    console.log('  - API CMS + SQLite (cms.db):            http://localhost:4001');
    console.log('  - static-sites-generator (FastAPI):     http://localhost:8001/docs');
    console.log('  - metrics-navigation (GraphQL/Beacon):  http://localhost:8000/v1/query');
    console.log('=======================================================================\n');
  });
}, 1200);

function shutdown() {
  for (const ch of children) {
    ch.kill();
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
