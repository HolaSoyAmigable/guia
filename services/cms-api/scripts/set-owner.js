// Configura la cuenta de la dueña del blog y su perfil en la base de datos local.
//
// Uso (PowerShell):
//   $env:OWNER_EMAIL="correo@ejemplo.com"; $env:OWNER_PASSWORD="..."; $env:OWNER_NAME="Nombre Apellido"
//   $env:OWNER_GITHUB="usuario-o-url"; node services/cms-api/scripts/set-owner.js
//
// La contraseña se lee del entorno para no dejarla escrita en ningún archivo del repositorio.

const { db, hashPassword } = require('../db');
const v = require('../validators');

function main() {
  const email = v.email(process.env.OWNER_EMAIL, { field: 'OWNER_EMAIL' }).toLowerCase();
  const password = process.env.OWNER_PASSWORD || '';
  const name = v.str(process.env.OWNER_NAME, { field: 'OWNER_NAME', required: true, max: 120 });
  const github = v.githubUrl(process.env.OWNER_GITHUB || '');

  if (!email) throw new Error('Falta OWNER_EMAIL.');
  if (password.length < 8) throw new Error('OWNER_PASSWORD debe tener al menos 8 caracteres.');

  const now = new Date().toISOString();
  db.prepare('UPDATE admin_account SET name = ?, email = ?, password_hash = ?, updated_at = ? WHERE id = 1').run(
    name,
    email,
    hashPassword(password),
    now
  );
  db.prepare('UPDATE profile SET name = ?, github_url = ?, updated_at = ? WHERE id = 1').run(name, github, now);
  db.prepare('UPDATE posts SET author = ? WHERE author = ?').run(name, 'Administrador');
  console.log(`Cuenta y perfil actualizados para ${name} <${email}>${github ? ` · ${github}` : ''}`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
}
