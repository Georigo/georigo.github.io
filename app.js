// Główny plik aplikacji: inicjalizuje mapę OpenLayers, ciemny motyw i spina
// poszczególne moduły funkcjonalności (każdy w osobnym pliku):
//   - layers.js  -> App.Layers  (przełącznik warstw: podkładowe + WMS)
//   - lines.js   -> App.Lines   (rysowanie i edycja linii)
//   - measure.js -> App.Measure (pomiar odległości / linijka)
//   - search.js  -> App.Search  (wyszukiwanie adresu przez Nominatim)
//   - photos.js  -> App.Photos  (zdjęcia JPG i routing drag & drop)
//   - data-import.js -> App.DataImport (import CSV WKT i GeoJSON)
(function () {
  // ===== Ciemny motyw =====
  const THEME_STORAGE_KEY = 'ol-app-theme';
  const themeToggle = document.getElementById('theme-toggle');
  const themeToggleIcon = themeToggle.querySelector('.theme-toggle-icon');

  function applyTheme(isDark) {
    document.body.classList.toggle('dark-theme', isDark);
    themeToggleIcon.textContent = isDark ? '\u2600\uFE0F' : '\uD83C\uDF19';
    themeToggle.title = isDark ? 'Przełącz na jasny motyw' : 'Przełącz na ciemny motyw';
    themeToggle.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch (e) {
      // localStorage niedostępny (np. tryb prywatny) - pomijamy zapis
    }
  }

  const savedTheme = (function () {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY);
    } catch (e) {
      return null;
    }
  })();
  applyTheme(savedTheme === 'dark');

  themeToggle.addEventListener('click', function () {
    applyTheme(!document.body.classList.contains('dark-theme'));
  });

  // ===== Mapa OpenLayers =====
  const map = new ol.Map({
    target: 'map',
    layers: [],
    view: new ol.View({
      center: ol.proj.fromLonLat([19.94, 50.06]),
      zoom: 12
    })
  });

  // Kolejność inicjalizacji ma znaczenie:
  // Layers musi wystartować jako pierwszy, bo tworzy kontener kolejności warstw
  // (entries -> extraLayers -> topLayer), z którego korzystają Lines (setTopLayer)
  // i Measure (addExtraLayer).
  window.App.Layers.init(map);
  window.App.DataImport.init(map);
  window.App.Lines.init(map);
  window.App.Measure.init(map);
  window.App.Search.init(map);
  window.App.Photos.init(map);
})();
