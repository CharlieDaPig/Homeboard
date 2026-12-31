'use strict';
// Draws a background picture with its crop inside a box. Shared by the screen and the dashboard, so both always match.
// The box must be positioned and hide its overflow. A crop is one of:
//   null                       fills the box, centred
//   { x, y, zoom }             fills the box; x, y as in CSS background-position (0 to 100), zoom 1 or more
//   { x, y, zoom, blur: true } free: zoom 1 = the whole picture just fits; x, y = how far its middle is from the middle
//                              of the box, in % of the box. Empty space shows a blurred copy of the picture.
window.drawCrop = (() => {
  // A small blurred copy, made once and then simply stretched. Much lighter for a Pi than a live full-screen blur.
  function paintBlur(canvas, img) {
    const w = img.naturalWidth || 9;
    const h = img.naturalHeight || 16;
    const size = (longest) => [w, h].map((v) => Math.max(1, Math.round((v / Math.max(w, h)) * longest)));
    const tiny = document.createElement('canvas');
    [tiny.width, tiny.height] = size(24);
    const t = tiny.getContext('2d');
    t.imageSmoothingQuality = 'high';
    t.drawImage(img, 0, 0, tiny.width, tiny.height);
    [canvas.width, canvas.height] = size(240);
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.filter = 'blur(6px)'; // browsers without this still get the soft look of the stretched tiny copy
    c.drawImage(tiny, -20, -20, canvas.width + 40, canvas.height + 40); // past the edges, so they do not fade out
  }

  // loaded: the picture as an <img> that has finished loading, if there is one, so the blur is ready at once.
  return function drawCrop(box, url, crop, loaded) {
    const free = Boolean(crop && crop.blur);
    let pic = box.querySelector('.crop-pic');
    if (!pic) {
      pic = document.createElement('div');
      pic.className = 'crop-pic';
      box.append(pic);
    }
    const at = crop && !free ? `${crop.x}% ${crop.y}%` : 'center';
    Object.assign(pic.style, {
      position: 'absolute',
      inset: '0',
      backgroundImage: `url("${url}")`,
      backgroundRepeat: 'no-repeat',
      backgroundSize: free ? 'contain' : 'cover',
      backgroundPosition: at,
      // Zooming about the same point that background-position uses keeps the picture covering the whole box.
      transformOrigin: at,
      transform: free ? `translate(${crop.x}%, ${crop.y}%) scale(${crop.zoom})` : crop && crop.zoom > 1 ? `scale(${crop.zoom})` : '',
    });

    let fill = box.querySelector('.crop-fill');
    if (fill && (!free || fill.dataset.url !== url)) {
      fill.remove();
      fill = null;
    }
    if (free && !fill) {
      fill = document.createElement('canvas');
      fill.className = 'crop-fill';
      fill.dataset.url = url;
      Object.assign(fill.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover' });
      box.prepend(fill);
      if (loaded) paintBlur(fill, loaded);
      else {
        const canvas = fill;
        const img = new Image();
        img.onload = () => paintBlur(canvas, img);
        img.src = url;
      }
    }
  };
})();
