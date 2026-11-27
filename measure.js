// Moduł: pomiar odległości na mapie (linijka) w kilometrach.
// Udostępnia App.Measure z metodami:
//   - init(map): tworzy warstwę/interakcję pomiaru i obsługę przycisku
//   - isActive() / setActive(bool): odczyt i zmiana stanu aktywności pomiaru
//     (używane przez moduł linii, by wyłączyć pomiar przy zmianie trybu rysowania)
window.App = window.App || {};

window.App.Measure = (function () {
  let mapRef = null;
  let measureActive = false;
  let doubleClickZoom = null;

  const measureSource = new ol.source.Vector();

  const measureLineStyle = new ol.style.Style({
    stroke: new ol.style.Stroke({
      color: '#f59e0b',
      width: 3,
      lineDash: [8, 6]
    }),
    image: new ol.style.Circle({
      radius: 5,
      fill: new ol.style.Fill({ color: '#f59e0b' }),
      stroke: new ol.style.Stroke({ color: '#92400e', width: 1.5 })
    })
  });

  const measureLayer = new ol.layer.Vector({
    source: measureSource,
    style: measureLineStyle
  });

  const measureInteraction = new ol.interaction.Draw({
    source: measureSource,
    type: 'LineString',
    style: measureLineStyle
  });

  function formatKm(meters) {
    const km = meters / 1000;
    return (km < 10 ? km.toFixed(2) : km.toFixed(1)) + ' km';
  }

  let sketchGeomListenerKey = null;
  let tooltipElement = null;
  let tooltipOverlay = null;

  function createTooltip() {
    tooltipElement = document.createElement('div');
    tooltipElement.className = 'measure-tooltip';
    tooltipOverlay = new ol.Overlay({
      element: tooltipElement,
      offset: [0, -12],
      positioning: 'bottom-center',
      stopEvent: false
    });
    mapRef.addOverlay(tooltipOverlay);
  }

  function clearMeasurements() {
    measureSource.clear();
    mapRef.getOverlays().getArray()
      .filter(function (ov) { return ov.getElement() && ov.getElement().classList.contains('measure-tooltip'); })
      .forEach(function (ov) { mapRef.removeOverlay(ov); });
  }

  function isActive() {
    return measureActive;
  }

  function setActive(active) {
    const measureToggle = document.getElementById('measure-toggle');
    measureActive = active;
    measureToggle.classList.toggle('active', active);
    measureToggle.setAttribute('aria-pressed', active ? 'true' : 'false');

    const Lines = window.App.Lines;

    if (active) {
      // Pomiar wyklucza tryby rysowania/edycji linii
      Lines.setMode('view');
      mapRef.addInteraction(measureInteraction);
      if (doubleClickZoom) doubleClickZoom.setActive(false);
      document.getElementById('hint').textContent =
        'Klikaj, aby mierzyć odległość. Dwuklik kończy pomiar (wynik w km).';
    } else {
      mapRef.removeInteraction(measureInteraction);
      if (sketchGeomListenerKey) {
        ol.Observable.unByKey(sketchGeomListenerKey);
        sketchGeomListenerKey = null;
      }
      if (tooltipOverlay) {
        mapRef.removeOverlay(tooltipOverlay);
        tooltipOverlay = null;
        tooltipElement = null;
      }
      clearMeasurements();
      if (doubleClickZoom) doubleClickZoom.setActive(Lines.getMode() !== 'draw');
      document.getElementById('hint').textContent = Lines.HINTS[Lines.getMode()];
    }
  }

  function init(map) {
    mapRef = map;

    window.App.Layers.addExtraLayer(measureLayer);

    doubleClickZoom = map.getInteractions().getArray()
      .find(function (i) { return i instanceof ol.interaction.DoubleClickZoom; });

    measureInteraction.on('drawstart', function (evt) {
      createTooltip();
      const sketch = evt.feature;
      sketchGeomListenerKey = sketch.getGeometry().on('change', function (geomEvt) {
        const geom = geomEvt.target;
        const length = ol.sphere.getLength(geom, { projection: mapRef.getView().getProjection() });
        tooltipElement.textContent = formatKm(length);
        tooltipOverlay.setPosition(geom.getLastCoordinate());
      });
    });

    measureInteraction.on('drawend', function () {
      tooltipElement.className = 'measure-tooltip measure-tooltip-static';
      tooltipOverlay.setOffset([0, -7]);
      if (sketchGeomListenerKey) {
        ol.Observable.unByKey(sketchGeomListenerKey);
        sketchGeomListenerKey = null;
      }
      tooltipElement = null;
      tooltipOverlay = null;
    });

    document.getElementById('measure-toggle').addEventListener('click', function () {
      setActive(!measureActive);
    });

    // Esc anuluje bieżący, niedokończony pomiar
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && measureActive) {
        measureInteraction.abortDrawing();
      }
    });
  }

  return {
    init: init,
    isActive: isActive,
    setActive: setActive
  };
})();
