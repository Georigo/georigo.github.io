// Moduł: rysowanie i edycja linii (tryby Przeglądaj / Rysuj / Edytuj).
// Udostępnia App.Lines z metodami:
//   - init(map): tworzy warstwę linii, interakcje Draw/Modify, obsługę przycisków trybu
//   - getMode() / setMode(mode): odczyt i zmiana aktywnego trybu ('view' | 'draw' | 'edit')
//   - HINTS: mapa tekstów podpowiedzi dla pasków stanu (używana też przez moduł pomiaru,
//     by przywrócić właściwy tekst po wyłączeniu pomiaru)
window.App = window.App || {};

window.App.Lines = (function () {
  const HINTS = {
    view: 'Tryb przeglądania: mapa bez rysowania i edycji.',
    draw: 'Klikaj, aby dodać punkty. Dwuklik kończy linię. Esc anuluje bieżącą linię.',
    edit: 'Przeciągaj pogrubione wierzchołki, aby zmienić kształt linii.'
  };

  let mode = 'view';
  let mapRef = null;
  let drawInteraction = null;
  let modifyInteraction = null;
  let doubleClickZoom = null;

  // Źródło i warstwa linii
  const source = new ol.source.Vector();

  const lineStyle = new ol.style.Style({
    stroke: new ol.style.Stroke({ color: '#1565c0', width: 4 })
  });

  // Czerwona kropla (pinezka) jako symbol punktu załamania; grot kropli wskazuje wierzchołek
  const DROP_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 24 32">' +
    '<path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 20 12 20s12-11 12-20C24 5.4 18.6 0 12 0z" ' +
    'fill="#d32f2f" stroke="#7f0000" stroke-width="1.5"/>' +
    '<circle cx="12" cy="12" r="4.5" fill="#ffffff"/>' +
    '</svg>';

  const dropStyle = new ol.style.Style({
    image: new ol.style.Icon({
      src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(DROP_SVG),
      anchor: [0.5, 1],
      anchorXUnits: 'fraction',
      anchorYUnits: 'fraction',
      scale: 1
    })
  });

  // Styl linii + kropla na każdym wierzchołku (widoczne zawsze, w każdym trybie)
  const lineWithVerticesStyle = [
    lineStyle,
    new ol.style.Style({
      geometry: function (feature) {
        return new ol.geom.MultiPoint(feature.getGeometry().getCoordinates());
      },
      image: dropStyle.getImage()
    })
  ];

  const linesLayer = new ol.layer.Vector({
    source: source,
    style: lineWithVerticesStyle
  });

  function setMode(newMode) {
    mapRef.removeInteraction(drawInteraction);
    mapRef.removeInteraction(modifyInteraction);

    if (newMode === 'draw') {
      mapRef.addInteraction(drawInteraction);
    } else if (newMode === 'edit') {
      mapRef.addInteraction(modifyInteraction);
    }

    if (doubleClickZoom) {
      doubleClickZoom.setActive(newMode !== 'draw');
    }

    mode = newMode;

    document.querySelectorAll('.mode-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.mode === newMode);
    });
    document.getElementById('hint').textContent = HINTS[newMode];
  }

  function getMode() {
    return mode;
  }

  function init(map) {
    mapRef = map;

    // Warstwa linii zawsze na samej górze (nad warstwami tła/WMS/pomiaru)
    window.App.Layers.setTopLayer(linesLayer);

    drawInteraction = new ol.interaction.Draw({
      source: source,
      type: 'LineString'
    });

    // Modify obsługuje wszystkie wierzchołki linii (w tym końcowe) oraz wirtualne punkty
    // w środkach segmentów; przeciągnięcie punktu środkowego dodaje nowy wierzchołek.
    // Uchwyty mają ten sam wygląd co kropla na warstwie, więc pokrywają się wizualnie.
    modifyInteraction = new ol.interaction.Modify({
      source: source,
      // Kropla ma ~32 px wysokości nad wierzchołkiem (grot na wierzchołku), więc tolerancja
      // musi objąć całą widoczną główkę, nie tylko punkt wierzchołka.
      pixelTolerance: 20,
      insertVertexCondition: function () { return true; },
      style: dropStyle
    });

    // Blokada zoomu po dwukliku w trybie rysowania (dwuklik kończy linię)
    doubleClickZoom = map.getInteractions().getArray()
      .find(function (i) { return i instanceof ol.interaction.DoubleClickZoom; });

    document.querySelectorAll('.mode-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        // Wyłącz pomiar odległości, jeśli aktywny, przed zmianą trybu linii
        if (window.App.Measure && window.App.Measure.isActive()) {
          window.App.Measure.setActive(false);
        }
        setMode(btn.dataset.mode);
      });
    });

    // Esc anuluje bieżącą (niedokończoną) linię
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mode === 'draw') {
        drawInteraction.abortDrawing();
      }
    });

    setMode('view');
  }

  return {
    init: init,
    setMode: setMode,
    getMode: getMode,
    HINTS: HINTS
  };
})();
