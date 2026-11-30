/* Vistas del panel para el portafolio: perfil, proyectos y estudios.
 * Usa las utilidades globales de app.js (state, esc, apiJson, toast, CMS_API, render). */
(function () {
  'use strict';

  const pv = { profile: null, projects: [], education: [], form: null };

  const STATUS_LABEL = { in_progress: 'En desarrollo', completed: 'Terminado', planned: 'Planeado' };
  const KIND_LABEL = { degree: 'Carrera', course: 'Curso', certification: 'Certificación', workshop: 'Taller' };

  async function load(view) {
    if (view === 'profile') pv.profile = await apiJson(`${CMS_API}/api/profile`);
    if (view === 'projects') pv.projects = (await apiJson(`${CMS_API}/api/projects`)).projects;
    if (view === 'education') pv.education = (await apiJson(`${CMS_API}/api/education`)).education;
    pv.form = null;
  }

  async function uploadFile(file) {
    const dataUrl = await window.ImageUtils.fileToDataUrl(file);
    return (await apiJson(`${CMS_API}/api/uploads`, { method: 'POST', body: JSON.stringify({ dataUrl }) })).url;
  }

  const listToText = (list) => (Array.isArray(list) ? list.join(', ') : '');
  const textToList = (text) => String(text || '').split(',').map((t) => t.trim()).filter(Boolean);
  const field = (label, html, cls = '') => `<div class="form-group ${cls}"><label>${label}</label>${html}</div>`;

  // ---------- Perfil ----------
  function renderProfile() {
    const p = pv.profile || {};
    return `
    <div class="page-header">
      <div>
        <h1>Mi perfil</h1>
        <p class="page-subtitle">Lo que verán los visitantes en “Sobre mí”.</p>
      </div>
    </div>
    <form id="profile-form" class="card" style="max-width:860px;">
      <div class="form-grid">
        ${field('Nombre completo', `<input class="input" name="name" value="${esc(p.name)}" required maxlength="120" />`)}
        ${field('Titular', `<input class="input" name="headline" value="${esc(p.headline)}" maxlength="200" placeholder="Estudiante de Ingeniería en Software" />`)}
        ${field('Ubicación', `<input class="input" name="location" value="${esc(p.location)}" maxlength="120" placeholder="Tuxtla Gutiérrez, Chiapas" />`)}
        ${field('Correo público (opcional)', `<input class="input" type="email" name="publicEmail" value="${esc(p.publicEmail)}" placeholder="contacto@ejemplo.com" />`)}
        ${field('GitHub (usuario o URL)', `<input class="input" name="githubUrl" value="${esc(p.githubUrl)}" placeholder="https://github.com/usuario" />`)}
        ${field('LinkedIn (opcional)', `<input class="input" type="url" name="linkedinUrl" value="${esc(p.linkedinUrl)}" placeholder="https://www.linkedin.com/in/..." />`)}
        ${field('Sitio web (opcional)', `<input class="input" type="url" name="websiteUrl" value="${esc(p.websiteUrl)}" placeholder="https://..." />`)}
        ${field('Foto de perfil', `
          <div style="display:flex;gap:8px;align-items:center;">
            <input class="input" name="avatarUrl" id="pf-avatar" value="${esc(p.avatarUrl)}" placeholder="URL o sube una imagen" />
            <label class="btn btn-outline btn-sm" style="white-space:nowrap;cursor:pointer;">Subir<input type="file" id="pf-avatar-file" accept="image/*" hidden /></label>
          </div>`)}
        ${field('Descripción', `<textarea class="textarea" name="bio" rows="6" maxlength="5000" placeholder="Cuéntales quién eres, qué estudias y qué te gusta construir.">${esc(p.bio)}</textarea>`, 'full')}
        ${field('Habilidades (separadas por comas)', `<input class="input" name="skills" value="${esc(listToText(p.skills))}" placeholder="JavaScript, Python, SQL, Git" />`, 'full')}
      </div>
      <div style="display:flex;gap:10px;align-items:center;margin-top:8px;">
        <button class="btn btn-primary" type="submit">💾 Guardar perfil</button>
        <a class="btn btn-outline" href="${VISITOR_URL}/sobre-mi.html" target="_blank" rel="noopener">Ver en el sitio ↗</a>
      </div>
    </form>`;
  }

  // ---------- Proyectos ----------
  function renderProjectForm() {
    const d = pv.form.data;
    return `
    <div class="page-header">
      <div>
        <h1>${d.id ? 'Editar proyecto' : 'Nuevo proyecto'}</h1>
        <p class="page-subtitle">Cuenta qué construiste, con qué tecnologías y dónde verlo.</p>
      </div>
      <button class="btn btn-outline" type="button" id="pv-cancel">← Volver</button>
    </div>
    <form id="project-form" class="card" style="max-width:900px;">
      <div class="form-grid">
        ${field('Título', `<input class="input" name="title" value="${esc(d.title)}" required maxlength="140" />`, 'full')}
        ${field('Resumen corto', `<input class="input" name="summary" value="${esc(d.summary)}" maxlength="300" placeholder="Una frase que describa el proyecto" />`, 'full')}
        ${field('Descripción', `<textarea class="textarea" name="description" rows="6" placeholder="Objetivo, retos, qué aprendiste…">${esc(d.description)}</textarea>`, 'full')}
        ${field('Repositorio (GitHub)', `<input class="input" type="url" name="repoUrl" value="${esc(d.repoUrl)}" placeholder="https://github.com/usuario/proyecto" />`)}
        ${field('Demo en línea (opcional)', `<input class="input" type="url" name="demoUrl" value="${esc(d.demoUrl)}" placeholder="https://..." />`)}
        ${field('Tecnologías (separadas por comas)', `<input class="input" name="tech" value="${esc(listToText(d.tech))}" placeholder="HTML, CSS, JavaScript" />`)}
        ${field('Estado', `<select class="select" name="status">${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${d.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('Fecha de inicio', `<input class="input" type="date" name="startedAt" value="${esc(d.startedAt)}" />`)}
        ${field('Fecha de término', `<input class="input" type="date" name="finishedAt" value="${esc(d.finishedAt)}" />`)}
        ${field('Imagen de portada', `
          <div style="display:flex;gap:8px;align-items:center;">
            <input class="input" name="coverImage" id="pj-cover" value="${esc(d.coverImage)}" placeholder="URL o sube una imagen" />
            <label class="btn btn-outline btn-sm" style="white-space:nowrap;cursor:pointer;">Subir<input type="file" id="pj-cover-file" accept="image/*" hidden /></label>
          </div>`, 'full')}
        <label class="toggle-row"><input type="checkbox" name="featured" ${d.featured ? 'checked' : ''} /> Destacado (aparece primero en el inicio)</label>
        <label class="toggle-row"><input type="checkbox" name="visible" ${d.visible !== false ? 'checked' : ''} /> Visible en el sitio</label>
      </div>
      <button class="btn btn-primary" type="submit" style="margin-top:10px;">💾 ${d.id ? 'Guardar cambios' : 'Crear proyecto'}</button>
    </form>`;
  }

  function renderProjects() {
    if (pv.form && pv.form.kind === 'project') return renderProjectForm();
    const items = pv.projects;
    return `
    <div class="page-header">
      <div>
        <h1>Proyectos</h1>
        <p class="page-subtitle">Lo que estás construyendo. Aparece en la sección “Proyectos” del sitio.</p>
      </div>
      <button class="btn btn-primary" type="button" id="pv-new">+ Nuevo proyecto</button>
    </div>
    ${
      items.length
        ? `<div class="item-list">${items
            .map(
              (p, i) => `
        <article class="card item-card">
          ${p.coverImage ? `<img class="item-thumb" src="${esc(p.coverImage)}" alt="" />` : '<div class="item-thumb"></div>'}
          <div class="item-main">
            <h3>${esc(p.title)} ${p.featured ? '<span class="badge badge-pending">★ Destacado</span>' : ''} ${p.visible ? '' : '<span class="badge badge-neutral">Oculto</span>'}</h3>
            <p>${esc(p.summary || 'Sin resumen')}</p>
            <div class="chip-row">
              <span class="chip">${STATUS_LABEL[p.status] || p.status}</span>
              ${p.tech.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}
            </div>
          </div>
          <div class="item-actions">
            <button class="btn btn-outline btn-sm" data-pv-move="${p.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
            <button class="btn btn-outline btn-sm" data-pv-move="${p.id}" data-dir="1" ${i === items.length - 1 ? 'disabled' : ''} aria-label="Bajar">↓</button>
            <button class="btn btn-outline btn-sm" data-pv-edit="${p.id}">Editar</button>
            <button class="btn btn-danger btn-sm" data-pv-del="${p.id}">Eliminar</button>
          </div>
        </article>`
            )
            .join('')}</div>`
        : '<div class="card empty-state"><h3>Aún no hay proyectos</h3><p>Agrega el primero para que aparezca en tu portafolio.</p></div>'
    }`;
  }

  // ---------- Estudios ----------
  function renderEducationForm() {
    const d = pv.form.data;
    return `
    <div class="page-header">
      <div>
        <h1>${d.id ? 'Editar estudio' : 'Nuevo estudio'}</h1>
        <p class="page-subtitle">Carrera, cursos, certificaciones o talleres.</p>
      </div>
      <button class="btn btn-outline" type="button" id="pv-cancel">← Volver</button>
    </div>
    <form id="education-form" class="card" style="max-width:860px;">
      <div class="form-grid">
        ${field('Tipo', `<select class="select" name="kind">${Object.entries(KIND_LABEL).map(([v, l]) => `<option value="${v}" ${d.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('Título', `<input class="input" name="title" value="${esc(d.title)}" required maxlength="160" placeholder="Ingeniería en Desarrollo de Software" />`)}
        ${field('Institución', `<input class="input" name="institution" value="${esc(d.institution)}" maxlength="160" placeholder="Universidad Politécnica de Chiapas" />`, 'full')}
        ${field('Descripción (opcional)', `<textarea class="textarea" name="description" rows="4" maxlength="3000">${esc(d.description)}</textarea>`, 'full')}
        ${field('Inicio', `<input class="input" type="date" name="startDate" value="${esc(d.startDate)}" />`)}
        ${field('Fin', `<input class="input" type="date" name="endDate" value="${esc(d.endDate)}" ${d.inProgress ? 'disabled' : ''} />`)}
        ${field('Enlace a la constancia (opcional)', `<input class="input" type="url" name="credentialUrl" value="${esc(d.credentialUrl)}" placeholder="https://..." />`, 'full')}
        <label class="toggle-row"><input type="checkbox" name="inProgress" id="ed-in-progress" ${d.inProgress ? 'checked' : ''} /> Lo estoy cursando actualmente</label>
        <label class="toggle-row"><input type="checkbox" name="visible" ${d.visible !== false ? 'checked' : ''} /> Visible en el sitio</label>
      </div>
      <button class="btn btn-primary" type="submit" style="margin-top:10px;">💾 ${d.id ? 'Guardar cambios' : 'Agregar estudio'}</button>
    </form>`;
  }

  function renderEducation() {
    if (pv.form && pv.form.kind === 'education') return renderEducationForm();
    const items = pv.education;
    const range = (e) => `${e.startDate || '—'} → ${e.inProgress ? 'Actualidad' : e.endDate || '—'}`;
    return `
    <div class="page-header">
      <div>
        <h1>Estudios</h1>
        <p class="page-subtitle">Tu trayectoria académica. Aparece en la sección “Trayectoria” del sitio.</p>
      </div>
      <button class="btn btn-primary" type="button" id="pv-new">+ Nuevo estudio</button>
    </div>
    ${
      items.length
        ? `<div class="item-list">${items
            .map(
              (e, i) => `
        <article class="card item-card">
          <div class="item-main">
            <h3>${esc(e.title)} ${e.visible ? '' : '<span class="badge badge-neutral">Oculto</span>'}</h3>
            <p>${esc(e.institution || 'Sin institución')} · ${range(e)}</p>
            <div class="chip-row"><span class="chip">${KIND_LABEL[e.kind] || e.kind}</span>${e.inProgress ? '<span class="chip">En curso</span>' : ''}</div>
          </div>
          <div class="item-actions">
            <button class="btn btn-outline btn-sm" data-pv-move="${e.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
            <button class="btn btn-outline btn-sm" data-pv-move="${e.id}" data-dir="1" ${i === items.length - 1 ? 'disabled' : ''} aria-label="Bajar">↓</button>
            <button class="btn btn-outline btn-sm" data-pv-edit="${e.id}">Editar</button>
            <button class="btn btn-danger btn-sm" data-pv-del="${e.id}">Eliminar</button>
          </div>
        </article>`
            )
            .join('')}</div>`
        : '<div class="card empty-state"><h3>Aún no hay estudios</h3><p>Agrega tu carrera y los cursos que has tomado.</p></div>'
    }`;
  }

  function renderView(view) {
    if (view === 'profile') return renderProfile();
    if (view === 'projects') return renderProjects();
    return renderEducation();
  }

  // ---------- Eventos ----------
  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  async function reload(view, message) {
    await load(view);
    if (message) toast(message, 'success');
    render();
  }

  function bind() {
    const view = state.view;
    const profileForm = document.getElementById('profile-form');
    if (profileForm) {
      profileForm.onsubmit = async (e) => {
        e.preventDefault();
        const f = formData(profileForm);
        try {
          pv.profile = await apiJson(`${CMS_API}/api/profile`, { method: 'PUT', body: JSON.stringify({ ...f, skills: textToList(f.skills) }) });
          toast('Perfil guardado y sitio actualizado.', 'success');
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      const file = document.getElementById('pf-avatar-file');
      if (file) {
        file.onchange = async () => {
          if (!file.files[0]) return;
          try {
            document.getElementById('pf-avatar').value = await uploadFile(file.files[0]);
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      }
    }

    const newBtn = document.getElementById('pv-new');
    if (newBtn) {
      newBtn.onclick = () => {
        pv.form =
          view === 'projects'
            ? { kind: 'project', data: { status: 'in_progress', tech: [], visible: true, featured: false } }
            : { kind: 'education', data: { kind: 'course', visible: true, inProgress: false } };
        render();
      };
    }
    const cancel = document.getElementById('pv-cancel');
    if (cancel) cancel.onclick = () => { pv.form = null; render(); };

    document.querySelectorAll('[data-pv-edit]').forEach((btn) => {
      btn.onclick = () => {
        const id = Number(btn.dataset.pvEdit);
        const source = view === 'projects' ? pv.projects : pv.education;
        pv.form = { kind: view === 'projects' ? 'project' : 'education', data: { ...source.find((x) => x.id === id) } };
        render();
      };
    });

    document.querySelectorAll('[data-pv-del]').forEach((btn) => {
      btn.onclick = async () => {
        const id = Number(btn.dataset.pvDel);
        if (!window.confirm('¿Eliminar este elemento? Esta acción no se puede deshacer.')) return;
        try {
          await apiJson(`${CMS_API}/api/${view === 'projects' ? 'projects' : 'education'}/${id}`, { method: 'DELETE' });
          await reload(view, 'Eliminado y sitio actualizado.');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    document.querySelectorAll('[data-pv-move]').forEach((btn) => {
      btn.onclick = async () => {
        const source = view === 'projects' ? pv.projects : pv.education;
        const ids = source.map((x) => x.id);
        const from = ids.indexOf(Number(btn.dataset.pvMove));
        const to = from + Number(btn.dataset.dir);
        if (from < 0 || to < 0 || to >= ids.length) return;
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        try {
          await apiJson(`${CMS_API}/api/${view === 'projects' ? 'projects' : 'education'}/reorder`, { method: 'POST', body: JSON.stringify({ ids }) });
          await reload(view);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    const projectForm = document.getElementById('project-form');
    if (projectForm) {
      projectForm.onsubmit = async (e) => {
        e.preventDefault();
        const raw = formData(projectForm);
        const body = { ...raw, tech: textToList(raw.tech), featured: !!raw.featured, visible: !!raw.visible };
        const id = pv.form.data.id;
        try {
          await apiJson(`${CMS_API}/api/projects${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
          await reload('projects', id ? 'Proyecto actualizado.' : 'Proyecto creado.');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      const file = document.getElementById('pj-cover-file');
      if (file) {
        file.onchange = async () => {
          if (!file.files[0]) return;
          try {
            document.getElementById('pj-cover').value = await uploadFile(file.files[0]);
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      }
    }

    const educationForm = document.getElementById('education-form');
    if (educationForm) {
      const progress = document.getElementById('ed-in-progress');
      progress.onchange = () => { educationForm.elements.endDate.disabled = progress.checked; };
      educationForm.onsubmit = async (e) => {
        e.preventDefault();
        const raw = formData(educationForm);
        const body = { ...raw, inProgress: !!raw.inProgress, visible: !!raw.visible };
        if (body.inProgress) body.endDate = '';
        const id = pv.form.data.id;
        try {
          await apiJson(`${CMS_API}/api/education${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
          await reload('education', id ? 'Estudio actualizado.' : 'Estudio agregado.');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  }

  window.PortfolioViews = { load, render: renderView, bind, VIEWS: ['profile', 'projects', 'education'] };
})();
