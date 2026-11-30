/* Comportamiento mínimo del sitio público: tema, menú móvil, filtros del blog y animaciones. */
(function () {
  'use strict';
  var root = document.documentElement;

  // Tema: respeta la preferencia guardada o la del sistema.
  var saved = null;
  try { saved = localStorage.getItem('theme'); } catch (e) {}
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);

  document.addEventListener('DOMContentLoaded', function () {
    root.classList.remove('no-js');

    var themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        var current = root.getAttribute('data-theme') ||
          (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
        var next = current === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        try { localStorage.setItem('theme', next); } catch (e) {}
      });
    }

    var menuBtn = document.getElementById('menu-toggle');
    var links = document.getElementById('nav-links');
    if (menuBtn && links) {
      menuBtn.addEventListener('click', function () {
        var open = links.classList.toggle('open');
        menuBtn.setAttribute('aria-expanded', String(open));
      });
    }

    // Filtros del blog: búsqueda + categoría
    var search = document.getElementById('post-search');
    var cards = Array.prototype.slice.call(document.querySelectorAll('[data-post]'));
    if (cards.length) {
      var category = '';
      var empty = document.getElementById('posts-empty');
      var apply = function () {
        var q = search ? search.value.trim().toLowerCase() : '';
        var shown = 0;
        cards.forEach(function (card) {
          var match = (!category || card.getAttribute('data-category') === category) &&
            (!q || card.getAttribute('data-text').indexOf(q) !== -1);
          card.hidden = !match;
          if (match) shown++;
        });
        if (empty) empty.hidden = shown !== 0;
      };
      if (search) search.addEventListener('input', apply);
      document.querySelectorAll('[data-filter]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          category = btn.getAttribute('data-filter');
          document.querySelectorAll('[data-filter]').forEach(function (b) {
            b.setAttribute('aria-pressed', String(b === btn));
          });
          apply();
        });
      });
    }

    // Aparición suave al hacer scroll
    var items = document.querySelectorAll('.reveal');
    if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
        });
      }, { threshold: 0.08 });
      items.forEach(function (el) { io.observe(el); });
    } else {
      items.forEach(function (el) { el.classList.add('in'); });
    }
  });
})();
