/* Editor de bloques con texto enriquecido (estilo procesador de texto).
 *
 * Se monta sobre un contenedor y edita directamente el arreglo `post.blocks`.
 * No conoce la API: app.js le pasa callbacks (onChange, onFocus, uploadImage).
 *
 * Modelo de bloques (compatible con la API del CMS):
 *   paragraph { html }          h2 / h3 { content }       code { content, language }
 *   quote { html, author }      note { html, variant }    list { items[] (html), ordered }
 *   image { url, caption }      divider {}
 * Los campos `content` de párrafo, cita y nota guardan el texto plano equivalente
 * (para el contador de palabras y la exportación).
 */
(function () {
  'use strict';

  const INLINE_OK = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'CODE', 'A', 'BR', 'SUB', 'SUP', 'MARK']);
  const BLOCKY = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR']);
  const LANGS = ['javascript', 'typescript', 'python', 'java', 'kotlin', 'c', 'cpp', 'csharp', 'go', 'rust', 'php', 'html', 'css', 'sql', 'bash', 'json', 'yaml', 'text'];
  const TYPE_LABEL = {
    paragraph: 'Párrafo', h2: 'Título', h3: 'Subtítulo', code: 'Código', note: 'Nota', list: 'Lista',
    quote: 'Cita', image: 'Imagen', divider: 'Separador',
  };

  const uid = () => 'blk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const escapeHtml = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------- Saneado en el navegador (misma lista blanca que el servidor) ----------
  function safeHref(raw) {
    const v = String(raw || '').trim();
    return /^(https?:|mailto:)/i.test(v) || /^\/(?!\/)/.test(v) || v.startsWith('#') ? v : '';
  }

  function sanitizeHtml(html) {
    const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
    const walk = (node) => {
      let out = '';
      node.childNodes.forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          out += escapeHtml(child.nodeValue).replace(/ /g, '&nbsp;');
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const tag = child.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE') return;
          if (!INLINE_OK.has(tag)) {
            const inner = walk(child);
            out += BLOCKY.has(tag) && inner && !/<br>$/.test(out) && out ? '<br>' + inner : inner;
            return;
          }
          if (tag === 'BR') out += '<br>';
          else if (tag === 'A') {
            const href = safeHref(child.getAttribute('href'));
            const inner = walk(child);
            out += href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : inner;
          } else {
            const t = tag === 'B' ? 'strong' : tag === 'I' ? 'em' : tag === 'STRIKE' ? 's' : tag.toLowerCase();
            out += `<${t}>${walk(child)}</${t}>`;
          }
        }
      });
      return out;
    };
    let out = walk(doc.body);
    let prev;
    do {
      prev = out;
      out = out.replace(/<(strong|em|u|s|code|sub|sup|mark)><\/>/g, '');
    } while (out !== prev);
    return out.replace(/(<br>)+$/, '');
  }

  const plainText = (html) => {
    const d = document.createElement('div');
    d.innerHTML = html || '';
    return d.textContent || '';
  };

  // ---------- Utilidades de selección ----------
  function placeCaret(el, atEnd = true) {
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(!atEnd);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function caretAtStart(el) {
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return false;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    return r.toString() === '' && r.cloneContents().querySelector('img') === null;
  }

  function splitAtCaret(el) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return { before: el.innerHTML, after: '' };
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const tail = document.createRange();
    tail.selectNodeContents(el);
    tail.setStart(range.endContainer, range.endOffset);
    const frag = tail.extractContents();
    const holder = document.createElement('div');
    holder.appendChild(frag);
    return { before: el.innerHTML, after: holder.innerHTML };
  }

  // ---------- Montaje ----------
  function mount(container, post, opts = {}) {
    const onChange = opts.onChange || (() => {});
    const onFocus = opts.onFocus || (() => {});
    let focusedId = opts.focusedId || null;
    let savedRange = null;

    const blocks = () => post.blocks;
    const findIndex = (id) => blocks().findIndex((b) => b.id === id);

    // Migra bloques antiguos (texto plano en `content` / `items`) al formato con HTML.
    (post.blocks || []).forEach((b) => {
      if (['paragraph', 'quote', 'note'].includes(b.type) && typeof b.html !== 'string') {
        b.html = escapeHtml(b.content || '');
      }
      if (b.type === 'list' && b.rich !== true) {
        const raw = Array.isArray(b.items) ? b.items : String(b.content || '').split('\n').filter(Boolean);
        b.items = raw.map((it) => escapeHtml(it));
        b.rich = true;
      }
      if (!b.id) b.id = uid();
    });

    function newBlock(type) {
      const id = uid();
      if (type === 'list') return { id, type, ordered: false, items: [''], rich: true };
      if (type === 'ordered') return { id, type: 'list', ordered: true, items: [''], rich: true };
      if (type === 'code') return { id, type, language: 'javascript', content: '' };
      if (type === 'note') return { id, type, variant: 'info', html: '', content: '' };
      if (type === 'quote') return { id, type, html: '', content: '', author: '' };
      if (type === 'image') return { id, type, url: '', caption: '' };
      if (type === 'divider') return { id, type };
      if (type === 'h2' || type === 'h3') return { id, type, content: '' };
      return { id, type: 'paragraph', html: '', content: '' };
    }

    function insertAfter(id, block, focus = true) {
      const idx = id ? findIndex(id) : blocks().length - 1;
      blocks().splice(idx + 1, 0, block);
      render(focus ? block.id : null);
      onChange();
    }

    function removeBlock(id) {
      const idx = findIndex(id);
      if (idx < 0) return;
      blocks().splice(idx, 1);
      const prev = blocks()[Math.max(0, idx - 1)];
      render(prev ? prev.id : null, true);
      onChange();
    }

    // ----- construcción del DOM de cada bloque -----
    function editable(block, field, { tag = 'div', placeholder = '', plain = false, cls = '' } = {}) {
      const el = document.createElement(tag);
      el.className = `rt-edit ${cls}`.trim();
      el.contentEditable = 'true';
      el.spellcheck = true;
      el.setAttribute('role', 'textbox');
      el.setAttribute('aria-multiline', 'true');
      el.dataset.placeholder = placeholder;
      el.dataset.field = field;
      const initial = plain ? escapeHtml(block[field] || '') : block[field] || '';
      el.innerHTML = initial;
      el.dataset.empty = String(!plainText(initial).trim());
      return el;
    }

    function syncField(block, el, field, plain) {
      if (plain) {
        block[field] = el.textContent.replace(/\n/g, ' ');
        el.dataset.empty = String(!block[field].trim());
      } else {
        const html = sanitizeHtml(el.innerHTML);
        block[field === 'html' ? 'html' : field] = html;
        if (field === 'html') block.content = plainText(html);
        el.dataset.empty = String(!plainText(html).trim());
      }
    }

    // Subir imágenes pegadas o arrastradas y colocarlas como bloque de imagen.
    async function insertImagesFrom(files, afterId) {
      const images = Array.from(files || []).filter((f) => /^image\//.test(f.type));
      if (!images.length || !opts.uploadImage) return false;
      let anchor = afterId;
      for (const file of images) {
        try {
          const block = newBlock('image');
          block.url = await opts.uploadImage(file);
          insertAfter(anchor, block, false);
          anchor = block.id;
        } catch (err) {
          if (opts.onError) opts.onError(err);
        }
      }
      return true;
    }

    container.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
    });
    container.addEventListener('drop', (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length && Array.from(files).some((f) => /^image\//.test(f.type))) {
        e.preventDefault();
        insertImagesFrom(files, focusedId && findIndex(focusedId) >= 0 ? focusedId : null);
      }
    });

    function wireEditable(el, block, field, plain) {
      el.addEventListener('focus', () => setFocused(block.id));
      el.addEventListener('input', (ev) => {
        syncField(block, el, field, plain);
        if (!plain && block.type === 'paragraph') maybeMarkdownShortcut(block, el, ev.inputType);
        onChange();
      });
      el.addEventListener('paste', (e) => {
        e.preventDefault();
        const cd = e.clipboardData;
        if (cd.files && cd.files.length && Array.from(cd.files).some((f) => /^image\//.test(f.type))) {
          insertImagesFrom(cd.files, block.id);
          return;
        }
        const html = !plain && cd.getData('text/html');
        const text = cd.getData('text/plain');
        if (html) document.execCommand('insertHTML', false, sanitizeHtml(html));
        else document.execCommand('insertText', false, plain ? text.replace(/\s*\n\s*/g, ' ') : text);
      });
      el.addEventListener('keydown', (e) => onKeyDown(e, block, el, field, plain));
    }

    // Atajos tipo Markdown al inicio de un párrafo: "## ", "### ", "- ", "1. ", "> " y "```".
    function maybeMarkdownShortcut(block, el, inputType) {
      if (!inputType || !inputType.startsWith('insert')) return;
      const text = el.textContent.replace(/ /g, ' ');
      let type = null;
      let rest = '';
      if (text === '```') {
        type = 'code';
      } else {
        const m = /^(#{2,3}|[-*]|1\.|>)\s([\s\S]*)$/.exec(text);
        if (!m) return;
        rest = m[2];
        type = { '##': 'h2', '###': 'h3', '-': 'list', '*': 'list', '1.': 'ordered', '>': 'quote' }[m[1]];
      }
      const nb = newBlock(type);
      nb.id = block.id;
      if (rest) {
        if (nb.type === 'h2' || nb.type === 'h3') nb.content = rest;
        else if (nb.type === 'list') nb.items = [escapeHtml(rest)];
        else if (nb.type === 'quote') { nb.html = escapeHtml(rest); nb.content = rest; }
      }
      nb.rich = nb.type === 'list' ? true : nb.rich;
      blocks()[findIndex(block.id)] = nb;
      render(block.id);
      onChange();
    }

    function onKeyDown(e, block, el, field, plain) {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k' && !plain) {
        e.preventDefault();
        openLinkPopover();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'x' && !plain) {
        e.preventDefault();
        document.execCommand('strikeThrough');
        return;
      }
      if (mod && e.key === 'e' && !plain) {
        e.preventDefault();
        toggleInlineCode();
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !mod && block.type !== 'list' && block.type !== 'quote' && block.type !== 'note') {
        e.preventDefault();
        if (plain) {
          insertAfter(block.id, newBlock('paragraph'));
          return;
        }
        const { before, after } = splitAtCaret(el);
        el.innerHTML = before;
        syncField(block, el, field, plain);
        const nb = newBlock('paragraph');
        nb.html = sanitizeHtml(after);
        nb.content = plainText(nb.html);
        insertAfter(block.id, nb);
        return;
      }
      if (e.key === 'Enter' && mod) {
        e.preventDefault();
        insertAfter(block.id, newBlock('paragraph'));
        return;
      }
      if (e.key === 'Backspace' && caretAtStart(el) && !plain) {
        if (block.type !== 'list' && !el.textContent.trim() && blocks().length > 1) {
          e.preventDefault();
          removeBlock(block.id);
        } else if (block.type === 'paragraph' && el.textContent.length) {
          const idx = findIndex(block.id);
          const prev = blocks()[idx - 1];
          if (prev && prev.type === 'paragraph') {
            e.preventDefault();
            prev.html = (prev.html || '') + (block.html || '');
            prev.content = plainText(prev.html);
            blocks().splice(idx, 1);
            render(prev.id, true);
            onChange();
          }
        }
      }
      if (e.key === 'Backspace' && plain && !el.textContent && blocks().length > 1) {
        e.preventDefault();
        removeBlock(block.id);
      }
      if (e.key === 'ArrowUp' && caretAtStart(el)) {
        const prev = blocks()[findIndex(block.id) - 1];
        if (prev) focusBlock(prev.id, true);
      }
    }

    function buildBlock(block, index) {
      const wrap = document.createElement('div');
      wrap.className = `rt-block rt-${block.type}${focusedId === block.id ? ' is-focused' : ''}`;
      wrap.id = `block-card-${block.id}`;
      wrap.dataset.id = block.id;
      wrap.dataset.type = block.type;

      const actions = document.createElement('div');
      actions.className = 'rt-actions';
      actions.innerHTML = `
        <span class="rt-tag">${TYPE_LABEL[block.type] || block.type}</span>
        <button type="button" class="rt-act" data-act="up" title="Subir" aria-label="Subir bloque" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="rt-act" data-act="down" title="Bajar" aria-label="Bajar bloque" ${index === blocks().length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="rt-act" data-act="dup" title="Duplicar" aria-label="Duplicar bloque">⧉</button>
        <button type="button" class="rt-act rt-act-del" data-act="del" title="Eliminar" aria-label="Eliminar bloque">✕</button>`;
      wrap.appendChild(actions);

      const body = document.createElement('div');
      body.className = 'rt-body';
      wrap.appendChild(body);

      if (block.type === 'paragraph') {
        const el = editable(block, 'html', { placeholder: 'Escribe aquí… (usa “## ” para un título, “- ” para una lista)' });
        wireEditable(el, block, 'html', false);
        body.appendChild(el);
      } else if (block.type === 'h2' || block.type === 'h3') {
        const el = editable(block, 'content', { tag: 'h' + block.type[1], placeholder: block.type === 'h2' ? 'Título de sección' : 'Subtítulo', plain: true });
        wireEditable(el, block, 'content', true);
        body.appendChild(el);
      } else if (block.type === 'quote') {
        const el = editable(block, 'html', { tag: 'blockquote', placeholder: 'Escribe una cita…', cls: 'rt-quote-text' });
        wireEditable(el, block, 'html', false);
        const cite = document.createElement('input');
        cite.className = 'rt-input rt-cite';
        cite.placeholder = 'Autor o fuente (opcional)';
        cite.value = block.author || '';
        cite.addEventListener('focus', () => setFocused(block.id));
        cite.addEventListener('input', () => { block.author = cite.value; onChange(); });
        body.append(el, cite);
      } else if (block.type === 'note') {
        const bar = document.createElement('div');
        bar.className = 'rt-note-bar';
        const sel = document.createElement('select');
        sel.className = 'rt-select';
        sel.setAttribute('aria-label', 'Tipo de nota');
        [['info', 'Nota'], ['tip', 'Consejo'], ['warning', 'Advertencia']].forEach(([v, l]) => {
          const o = document.createElement('option');
          o.value = v; o.textContent = l; o.selected = (block.variant || 'info') === v;
          sel.appendChild(o);
        });
        sel.addEventListener('change', () => { block.variant = sel.value; wrap.dataset.variant = sel.value; onChange(); });
        wrap.dataset.variant = block.variant || 'info';
        bar.appendChild(sel);
        const el = editable(block, 'html', { placeholder: 'Texto destacado para el lector…' });
        wireEditable(el, block, 'html', false);
        body.append(bar, el);
      } else if (block.type === 'list') {
        const ul = document.createElement(block.ordered ? 'ol' : 'ul');
        ul.className = 'rt-edit rt-list';
        ul.contentEditable = 'true';
        ul.setAttribute('role', 'textbox');
        ul.setAttribute('aria-multiline', 'true');
        const items = Array.isArray(block.items) && block.items.length ? block.items : [''];
        ul.innerHTML = items.map((it) => `<li>${it}</li>`).join('');
        const readItems = () => {
          block.items = Array.from(ul.querySelectorAll('li')).map((li) => sanitizeHtml(li.innerHTML));
          block.content = block.items.map(plainText).join('\n');
        };
        ul.addEventListener('focus', () => setFocused(block.id));
        ul.addEventListener('input', () => { readItems(); onChange(); });
        ul.addEventListener('paste', (e) => {
          e.preventDefault();
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\n+/g, ' '));
        });
        ul.addEventListener('keydown', (e) => {
          const mod = e.ctrlKey || e.metaKey;
          if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openLinkPopover(); }
          if (e.key === 'Enter' && !e.shiftKey) {
            const li = window.getSelection().anchorNode && (window.getSelection().anchorNode.closest ? window.getSelection().anchorNode.closest('li') : window.getSelection().anchorNode.parentElement.closest('li'));
            if (li && !li.textContent.trim() && ul.querySelectorAll('li').length > 1) {
              e.preventDefault();
              li.remove();
              readItems();
              insertAfter(block.id, newBlock('paragraph'));
            }
          }
          if (e.key === 'Backspace' && !ul.textContent.trim() && blocks().length > 1) {
            e.preventDefault();
            removeBlock(block.id);
          }
        });
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'rt-chip';
        toggle.textContent = block.ordered ? 'Numerada' : 'Viñetas';
        toggle.title = 'Cambiar tipo de lista';
        toggle.addEventListener('click', () => { block.ordered = !block.ordered; render(block.id); onChange(); });
        body.append(toggle, ul);
      } else if (block.type === 'code') {
        const head = document.createElement('div');
        head.className = 'rt-code-head';
        const sel = document.createElement('select');
        sel.className = 'rt-select';
        sel.setAttribute('aria-label', 'Lenguaje');
        LANGS.forEach((l) => {
          const o = document.createElement('option');
          o.value = l; o.textContent = l; o.selected = (block.language || 'javascript') === l;
          sel.appendChild(o);
        });
        sel.addEventListener('change', () => { block.language = sel.value; onChange(); });
        const dots = document.createElement('span');
        dots.className = 'rt-dots';
        dots.innerHTML = '<i></i><i></i><i></i>';
        head.append(dots, sel);
        const ta = document.createElement('textarea');
        ta.className = 'rt-code';
        ta.spellcheck = false;
        ta.placeholder = '// Pega o escribe tu código aquí';
        ta.value = block.content || '';
        ta.rows = Math.max(4, (ta.value.match(/\n/g) || []).length + 2);
        ta.setAttribute('aria-label', 'Código');
        ta.addEventListener('focus', () => setFocused(block.id));
        ta.addEventListener('input', () => {
          block.content = ta.value;
          ta.rows = Math.max(4, (ta.value.match(/\n/g) || []).length + 2);
          onChange();
        });
        ta.addEventListener('keydown', (e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            const s = ta.selectionStart;
            ta.setRangeText('  ', s, ta.selectionEnd, 'end');
            ta.dispatchEvent(new Event('input'));
          }
          if (e.key === 'Backspace' && !ta.value && blocks().length > 1) {
            e.preventDefault();
            removeBlock(block.id);
          }
        });
        body.append(head, ta);
      } else if (block.type === 'image') {
        const preview = document.createElement('div');
        preview.className = 'rt-image-preview';
        const paint = () => {
          preview.innerHTML = block.url ? `<img src="${escapeHtml(block.url)}" alt="${escapeHtml(block.caption || '')}" />` : '<span>Sin imagen todavía</span>';
        };
        paint();
        const row = document.createElement('div');
        row.className = 'rt-image-row';
        const up = document.createElement('label');
        up.className = 'rt-chip';
        up.innerHTML = 'Subir imagen<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden />';
        up.querySelector('input').addEventListener('change', async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file || !opts.uploadImage) return;
          try {
            block.url = await opts.uploadImage(file);
            url.value = block.url;
            paint();
            onChange();
          } catch (err) {
            if (opts.onError) opts.onError(err);
          }
        });
        const url = document.createElement('input');
        url.className = 'rt-input';
        url.placeholder = 'o pega la URL de la imagen';
        url.value = block.url || '';
        url.addEventListener('focus', () => setFocused(block.id));
        url.addEventListener('input', () => { block.url = url.value.trim(); paint(); onChange(); });
        row.append(up, url);
        const cap = document.createElement('input');
        cap.className = 'rt-input rt-cite';
        cap.placeholder = 'Pie de foto (opcional)';
        cap.value = block.caption || '';
        cap.addEventListener('focus', () => setFocused(block.id));
        cap.addEventListener('input', () => { block.caption = cap.value; onChange(); });
        body.append(preview, row, cap);
      } else if (block.type === 'divider') {
        body.innerHTML = '<hr class="rt-hr" />';
        wrap.tabIndex = 0;
        wrap.addEventListener('focus', () => setFocused(block.id));
      }

      actions.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn || btn.disabled) return;
        const idx = findIndex(block.id);
        if (btn.dataset.act === 'del') {
          if (blocks().length === 1) { blocks()[0] = newBlock('paragraph'); render(blocks()[0].id); } else removeBlock(block.id);
          onChange();
          return;
        }
        if (btn.dataset.act === 'dup') {
          const copy = JSON.parse(JSON.stringify(block));
          copy.id = uid();
          blocks().splice(idx + 1, 0, copy);
          render(copy.id);
        } else {
          const to = idx + (btn.dataset.act === 'up' ? -1 : 1);
          if (to < 0 || to >= blocks().length) return;
          const [item] = blocks().splice(idx, 1);
          blocks().splice(to, 0, item);
          render(block.id);
        }
        onChange();
      });
      wrap.addEventListener('mousedown', () => setFocused(block.id));
      return wrap;
    }

    function setFocused(id) {
      if (focusedId === id) return;
      focusedId = id;
      container.querySelectorAll('.rt-block.is-focused').forEach((n) => n.classList.remove('is-focused'));
      const el = container.querySelector(`.rt-block[data-id="${CSS.escape(id)}"]`);
      if (el) el.classList.add('is-focused');
      onFocus(id);
    }

    function focusBlock(id, atEnd = true) {
      const el = container.querySelector(`.rt-block[data-id="${CSS.escape(id)}"]`);
      if (!el) return;
      const target = el.querySelector('.rt-edit, .rt-code, .rt-input') || el;
      if (target.classList && target.classList.contains('rt-code')) target.focus();
      else if (target.isContentEditable) {
        placeCaret(target, atEnd);
        // Un bloque nuevo y vacío no hereda negrita/cursiva del anterior.
        if (!target.textContent) {
          ['bold', 'italic', 'underline', 'strikeThrough'].forEach((cmd) => {
            if (document.queryCommandState(cmd)) document.execCommand(cmd);
          });
        }
      } else target.focus();
      setFocused(id);
    }

    function render(focusId = null, atEnd = true) {
      if (!blocks().length) blocks().push(newBlock('paragraph'));
      if (focusId) focusedId = focusId;
      container.innerHTML = '';
      blocks().forEach((b, i) => container.appendChild(buildBlock(b, i)));
      if (focusId) {
        focusBlock(focusId, atEnd);
        const el = container.querySelector(`.rt-block[data-id="${CSS.escape(focusId)}"]`);
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }

    // ----- cinta de formato -----
    const root = opts.ribbon || document;
    const activeEditable = () => {
      const a = document.activeElement;
      return a && a.isContentEditable && container.contains(a) ? a : null;
    };

    function exec(cmd) {
      if (!activeEditable()) {
        const f = focusedId && container.querySelector(`.rt-block[data-id="${CSS.escape(focusedId)}"] .rt-edit`);
        if (f && f.tagName !== 'H2' && f.tagName !== 'H3') placeCaret(f, true);
        else return;
      }
      document.execCommand(cmd);
      refreshRibbon();
    }

    function toggleInlineCode() {
      const sel = window.getSelection();
      if (!sel.rangeCount || !activeEditable()) return;
      const anchor = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
      const existing = anchor && anchor.closest('code');
      if (existing) {
        const text = document.createTextNode(existing.textContent);
        existing.replaceWith(text);
      } else if (!sel.isCollapsed) {
        const text = sel.toString();
        document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>`);
      }
      activeEditable().dispatchEvent(new Event('input', { bubbles: true }));
    }

    function openLinkPopover() {
      const pop = document.getElementById('rt-link-pop');
      const ed = activeEditable();
      if (!pop || !ed) return;
      const sel = window.getSelection();
      if (!sel.rangeCount) return;
      savedRange = sel.getRangeAt(0).cloneRange();
      const anchor = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      const current = anchor && anchor.closest('a');
      const rect = savedRange.getBoundingClientRect();
      pop.hidden = false;
      pop.style.top = `${Math.max(8, rect.bottom + 8)}px`;
      pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 340))}px`;
      const input = pop.querySelector('input');
      input.value = current ? current.getAttribute('href') : 'https://';
      input.focus();
      input.select();
    }

    function closeLinkPopover(apply) {
      const pop = document.getElementById('rt-link-pop');
      if (!pop) return;
      const value = pop.querySelector('input').value.trim();
      pop.hidden = true;
      const ed = container.querySelector('.rt-edit:focus') || null;
      if (!savedRange) return;
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedRange);
      if (apply) {
        if (!value || value === 'https://') document.execCommand('unlink');
        else if (safeHref(value)) {
          // Sin texto seleccionado se inserta el enlace con su propia dirección como texto.
          if (savedRange && savedRange.collapsed) document.execCommand('insertHTML', false, `<a href="${escapeHtml(value)}">${escapeHtml(value)}</a>`);
          else document.execCommand('createLink', false, value);
        }
      }
      savedRange = null;
      const target = ed || (sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('.rt-edit'));
      if (target) target.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function refreshRibbon() {
      const ed = activeEditable();
      ['bold', 'italic', 'underline', 'strikeThrough'].forEach((cmd) => {
        const btn = root.querySelector(`[data-rt-cmd="${cmd}"]`);
        if (btn) btn.classList.toggle('active', !!ed && document.queryCommandState(cmd));
      });
      const code = root.querySelector('[data-rt-cmd="code"]');
      if (code) {
        const sel = window.getSelection();
        const n = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
        code.classList.toggle('active', !!ed && !!n && !!n.closest('code'));
      }
    }

    const onSelectionChange = () => refreshRibbon();
    document.addEventListener('selectionchange', onSelectionChange);

    root.querySelectorAll('[data-rt-cmd]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.rtCmd;
        if (cmd === 'code') toggleInlineCode();
        else if (cmd === 'link') openLinkPopover();
        else if (cmd === 'clear') { exec('removeFormat'); exec('unlink'); activeEditable() && activeEditable().dispatchEvent(new Event('input', { bubbles: true })); }
        else { exec(cmd); activeEditable() && activeEditable().dispatchEvent(new Event('input', { bubbles: true })); }
      });
    });
    root.querySelectorAll('[data-add-block]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => insertAfter(focusedId && findIndex(focusedId) >= 0 ? focusedId : null, newBlock(btn.dataset.addBlock)));
    });

    const pop = document.getElementById('rt-link-pop');
    if (pop) {
      pop.querySelector('[data-pop="apply"]').onclick = () => closeLinkPopover(true);
      pop.querySelector('[data-pop="cancel"]').onclick = () => closeLinkPopover(false);
      pop.querySelector('input').onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); closeLinkPopover(true); }
        if (e.key === 'Escape') { e.preventDefault(); closeLinkPopover(false); }
      };
    }

    render();

    return {
      destroy() {
        document.removeEventListener('selectionchange', onSelectionChange);
      },
      focus: focusBlock,
    };
  }

  window.RichEditor = { mount, sanitizeHtml, plainText };
})();
