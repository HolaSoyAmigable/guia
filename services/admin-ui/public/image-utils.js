/* Preparación de imágenes antes de subirlas: valida tipo y peso, y reduce las fotos grandes
 * (p. ej. las del celular) para que suban rápido y no superen el límite del servidor (5 MB). */
(function () {
  'use strict';

  const MAX_BYTES = 5 * 1024 * 1024; // límite del servidor
  const COMPRESS_OVER = 1.2 * 1024 * 1024; // se reduce todo lo que pase de este peso
  const MAX_SIDE = 1920;
  const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

  const readAsDataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsDataURL(blob);
    });

  const loadImage = (file) =>
    new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('El archivo no es una imagen válida.'));
      };
      img.src = url;
    });

  const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

  async function shrink(file) {
    const img = await loadImage(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    // PNG (puede tener transparencia) -> WebP; el resto -> JPEG.
    const wanted = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
    const blob = await toBlob(canvas, wanted, 0.86);
    return blob && blob.type === wanted && blob.size < file.size ? blob : file;
  }

  // Devuelve una data URL lista para enviar a POST /api/uploads.
  async function fileToDataUrl(file) {
    if (!file) throw new Error('No se eligió ningún archivo.');
    if (!ALLOWED.includes(file.type)) throw new Error('Formato no admitido. Usa PNG, JPG, WEBP o GIF.');
    let blob = file;
    if (file.type !== 'image/gif' && file.size > COMPRESS_OVER) blob = await shrink(file);
    if (blob.size > MAX_BYTES) throw new Error('La imagen pesa más de 5 MB incluso reducida. Prueba con una más pequeña.');
    return readAsDataUrl(blob);
  }

  window.ImageUtils = { fileToDataUrl, MAX_BYTES };
})();
