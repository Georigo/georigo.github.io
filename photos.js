// Moduł: dodawanie lokalizacji zdjęć JPG metodą drag & drop (odczyt EXIF GPS przez exif-js).
// Udostępnia App.Photos z metodą init(map).
window.App = window.App || {};

window.App.Photos = (function () {
  let mapRef = null;

  function showToast(message, isError) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast' + (isError ? ' toast-error' : '');
    toast.textContent = message;
    container.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add('show'); });
    setTimeout(function () {
      toast.classList.remove('show');
      setTimeout(function () { toast.remove(); }, 250);
    }, 3500);
  }

  // Zamienia [stopnie, minuty, sekundy] (format EXIF GPS) na stopnie dziesiętne.
  function dmsToDecimal(dms, ref) {
    if (!dms || dms.length < 3) return null;
    const degrees = Number(dms[0]);
    const minutes = Number(dms[1]);
    const seconds = Number(dms[2]);
    let decimal = degrees + minutes / 60 + seconds / 3600;
    if (ref === 'S' || ref === 'W') decimal = -decimal;
    return decimal;
  }

  function readExifCoords(file) {
    return new Promise(function (resolve) {
      if (typeof EXIF === 'undefined') {
        resolve(null);
        return;
      }
      EXIF.getData(file, function () {
        const lat = EXIF.getTag(this, 'GPSLatitude');
        const latRef = EXIF.getTag(this, 'GPSLatitudeRef');
        const lon = EXIF.getTag(this, 'GPSLongitude');
        const lonRef = EXIF.getTag(this, 'GPSLongitudeRef');
        if (!lat || !lon) {
          resolve(null);
          return;
        }
        const latitude = dmsToDecimal(lat, latRef);
        const longitude = dmsToDecimal(lon, lonRef);
        if (latitude === null || longitude === null || isNaN(latitude) || isNaN(longitude)) {
          resolve(null);
          return;
        }
        resolve([longitude, latitude]);
      });
    });
  }

  function readAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function (e) { resolve(e.target.result); };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  let nextPhotoId = 1;
  const photos = []; // { id, overlay, element, coordinate, dataUrl, fileName }

  let photoMenu = null;
  let activePhotoId = null;

  function createPhotoMenu() {
    const menu = document.createElement('div');
    menu.id = 'photo-menu';
    menu.className = 'photo-menu';
    menu.innerHTML =
      '<button type="button" data-action="zoom">Powiększ zdjęcie</button>' +
      '<div class="photo-menu-divider"></div>' +
      '<button type="button" data-action="remove-one">Usuń zdjęcie</button>' +
      '<div class="photo-menu-divider"></div>' +
      '<button type="button" data-action="remove-all">Usuń wszystkie zdjęcia</button>';
    document.body.appendChild(menu);
    return menu;
  }

  function closePhotoMenu() {
    photoMenu.classList.remove('open');
    activePhotoId = null;
  }

  function openPhotoMenu(photoId, clientX, clientY) {
    activePhotoId = photoId;
    photoMenu.style.left = clientX + 'px';
    photoMenu.style.top = clientY + 'px';
    photoMenu.classList.add('open');
  }

  function removePhoto(id) {
    const index = photos.findIndex(function (p) { return p.id === id; });
    if (index === -1) return;
    mapRef.removeOverlay(photos[index].overlay);
    photos.splice(index, 1);
    if (lightboxPhotoId === id) {
      closePhotoLightbox();
    }
  }

  function removeAllPhotos() {
    photos.forEach(function (p) { mapRef.removeOverlay(p.overlay); });
    photos.length = 0;
    closePhotoLightbox();
  }

  function fitToAllPhotos() {
    if (photos.length === 0) return;
    if (photos.length === 1) {
      mapRef.getView().animate({ center: photos[0].coordinate, zoom: 15, duration: 400 });
      return;
    }
    const coords = photos.map(function (p) { return p.coordinate; });
    const extent = ol.extent.boundingExtent(coords);
    mapRef.getView().fit(extent, {
      padding: [80, 80, 80, 80],
      maxZoom: 16,
      duration: 400
    });
  }

  function addPhotoMarker(coordinate, dataUrl, fileName) {
    const el = document.createElement('div');
    el.className = 'photo-marker';
    el.style.backgroundImage = 'url(' + dataUrl + ')';
    el.title = fileName;

    const id = nextPhotoId++;

    const overlay = new ol.Overlay({
      element: el,
      position: coordinate,
      positioning: 'bottom-center',
      offset: [0, -4],
      stopEvent: true
    });

    el.addEventListener('click', function (e) {
      e.stopPropagation();
      openPhotoMenu(id, e.clientX, e.clientY);
    });

    mapRef.addOverlay(overlay);
    photos.push({
      id: id,
      overlay: overlay,
      element: el,
      coordinate: coordinate,
      dataUrl: dataUrl,
      fileName: fileName
    });
  }

  // ===== Podgląd powiększonego zdjęcia (lightbox) =====
  let photoLightbox, photoLightboxImg, photoLightboxClose;
  let lightboxPhotoId = null;

  function openPhotoLightbox(id) {
    const photo = photos.find(function (p) { return p.id === id; });
    if (!photo) return;
    lightboxPhotoId = id;
    photoLightboxImg.src = photo.dataUrl;
    photoLightboxImg.alt = photo.fileName;
    photoLightbox.classList.add('open');
  }

  function closePhotoLightbox() {
    photoLightbox.classList.remove('open');
    photoLightboxImg.src = '';
    lightboxPhotoId = null;
  }

  async function handleDroppedFiles(fileList) {
    const files = Array.prototype.filter.call(fileList, function (f) {
      return /\.jpe?g$/i.test(f.name) || f.type === 'image/jpeg';
    });

    if (files.length === 0) return;

    for (const file of files) {
      try {
        const coords4326 = await readExifCoords(file);
        if (!coords4326) {
          showToast('Zdjęcie "' + file.name + '" nie zawiera danych GPS (EXIF).', true);
          continue;
        }
        const dataUrl = await readAsDataURL(file);
        const coordinate = ol.proj.fromLonLat(coords4326);
        addPhotoMarker(coordinate, dataUrl, file.name);
      } catch (err) {
        showToast('Nie udało się odczytać zdjęcia "' + file.name + '".', true);
      }
    }

    fitToAllPhotos();
  }

  function initDragAndDrop() {
    const dropOverlay = document.getElementById('drop-overlay');
    let dragCounter = 0;

    // dragenter/dragleave na okno łapią cały obszar aplikacji (nie tylko #map),
    // zgodnie z prośbą o upuszczenie "na okno mapy" bez wymogu pikselowej precyzji.
    window.addEventListener('dragenter', function (e) {
      if (!e.dataTransfer || !Array.prototype.includes.call(e.dataTransfer.types || [], 'Files')) return;
      e.preventDefault();
      dragCounter++;
      dropOverlay.classList.add('active');
    });

    window.addEventListener('dragover', function (e) {
      if (!e.dataTransfer || !Array.prototype.includes.call(e.dataTransfer.types || [], 'Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', function () {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) {
        dropOverlay.classList.remove('active');
      }
    });

    window.addEventListener('drop', function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      dragCounter = 0;
      dropOverlay.classList.remove('active');
      const files = Array.prototype.slice.call(e.dataTransfer.files);
      const dataFiles = files.filter(function (file) {
        return /\.(csv|geojson|gpx)$/i.test(file.name);
      });
      const photos = files.filter(function (file) {
        return dataFiles.indexOf(file) === -1 && (/\.jpe?g$/i.test(file.name) || file.type === 'image/jpeg');
      });
      const unsupported = files.filter(function (file) {
        return photos.indexOf(file) === -1 && dataFiles.indexOf(file) === -1;
      });
      handleDroppedFiles(photos);
      if (dataFiles.length && window.App.DataImport) {
        window.App.DataImport.handleFiles(dataFiles);
      }
      if (unsupported.length) {
        showToast('Pominięto nieobsługiwane pliki: ' + unsupported.map(function (file) { return file.name; }).join(', '), true);
      }
    });
  }

  function init(map) {
    mapRef = map;

    photoMenu = document.getElementById('photo-menu') || createPhotoMenu();

    photoMenu.addEventListener('click', function (e) {
      const action = e.target.dataset.action;
      if (!action) return;
      if (action === 'zoom' && activePhotoId !== null) {
        openPhotoLightbox(activePhotoId);
      } else if (action === 'remove-one' && activePhotoId !== null) {
        removePhoto(activePhotoId);
      } else if (action === 'remove-all') {
        removeAllPhotos();
      }
      closePhotoMenu();
    });

    document.addEventListener('click', function (e) {
      if (photoMenu.classList.contains('open') && !photoMenu.contains(e.target)) {
        closePhotoMenu();
      }
    });

    photoLightbox = document.getElementById('photo-lightbox');
    photoLightboxImg = document.getElementById('photo-lightbox-img');
    photoLightboxClose = document.getElementById('photo-lightbox-close');

    photoLightboxClose.addEventListener('click', closePhotoLightbox);

    // Zamknięcie po kliknięciu w tło (poza samym obrazkiem)
    photoLightbox.addEventListener('click', function (e) {
      if (e.target === photoLightbox) {
        closePhotoLightbox();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && photoLightbox.classList.contains('open')) {
        closePhotoLightbox();
      }
    });

    initDragAndDrop();
  }

  return {
    init: init
  };
})();
