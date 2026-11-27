// Moduł: przełącznik warstw (warstwy podkładowe OSM/OpenTopoMap + własne WMS).
// Udostępnia App.Layers z metodami:
//   - init(map): tworzy warstwy bazowe, listę w panelu, obsługę WMS i zwijania paneli
//   - addExtraLayer(layer): rejestruje warstwę, która ma być zawsze POD warstwą "top"
//     (np. warstwa pomiaru odległości), ale NAD warstwami bazowymi/WMS
//   - setTopLayer(layer): ustawia warstwę, która ma być zawsze na samej górze
//     (używane przez moduł rysowania linii)
window.App = window.App || {};

window.App.Layers = (function () {
  // Darmowe warstwy podkładowe oparte na danych OpenStreetMap
  const BASE_LAYERS = [
    {
      id: 'osm',
      name: 'OSM Standard',
      source: new ol.source.OSM()
    },
    {
      id: 'topo',
      name: 'OpenTopoMap (topograficzna)',
      source: new ol.source.XYZ({
        urls: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
               'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
               'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'],
        attributions: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)',
        maxZoom: 17
      })
    }
  ];

  let mapRef = null;
  let entries = [];
  let importedLayers = [];
  let nextImportId = 1;
  let nextWmsId = 1;
  const WMS_STORAGE_KEY = 'ol-app-wms-layers';
  const extraLayers = []; // warstwy "pośrednie" (np. pomiar), zawsze nad entries
  let topLayer = null;    // warstwa zawsze na samej górze (np. linie)

  let layerList = null;
  let importLayerList = null;
  let importLayerEmpty = null;
  let dragId = null;
  let importDragId = null;

  function createWmsLayer(url, layersParam, visible) {
    return new ol.layer.Image({
      source: new ol.source.ImageWMS({
        url: url,
        projection: 'EPSG:3857',
        params: {
          LAYERS: layersParam,
          VERSION: '1.3.0',
          FORMAT: 'image/png',
          TRANSPARENT: true
        }
      }),
      visible: visible
    });
  }

  function saveWmsLayers() {
    try {
      const savedLayers = entries.map(function (entry, index) {
        if (!entry.isWms) return null;
        return {
          id: entry.id,
          name: entry.name,
          url: entry.url,
          layers: entry.layers,
          visible: entry.layer.getVisible(),
          index: index
        };
      }).filter(Boolean);
      localStorage.setItem(WMS_STORAGE_KEY, JSON.stringify(savedLayers));
    } catch (err) {
      // Brak dostępu do localStorage nie powinien blokować obsługi warstw.
    }
  }

  function restoreWmsLayers() {
    let savedLayers;
    try {
      savedLayers = JSON.parse(localStorage.getItem(WMS_STORAGE_KEY) || '[]');
    } catch (err) {
      return;
    }
    if (!Array.isArray(savedLayers)) return;

    savedLayers.forEach(function (saved) {
      if (!saved || typeof saved.url !== 'string' || typeof saved.layers !== 'string' ||
          !saved.url || !saved.layers || typeof saved.name !== 'string') return;
      let url;
      try {
        url = new URL(saved.url);
      } catch (err) {
        return;
      }

      const id = typeof saved.id === 'string' && saved.id.indexOf('wms-') === 0
        ? saved.id
        : 'wms-' + nextWmsId;
      const numericId = Number(id.slice(4));
      if (Number.isInteger(numericId)) nextWmsId = Math.max(nextWmsId, numericId + 1);
      const index = Number.isInteger(saved.index)
        ? Math.max(0, Math.min(saved.index, entries.length))
        : entries.length;
      entries.splice(index, 0, {
        id: id,
        name: saved.name,
        url: url.href,
        layers: saved.layers,
        layer: createWmsLayer(url.href, saved.layers, saved.visible !== false),
        isWms: true
      });
    });
  }

  // Synchronizacja kolejności warstw w mapie z listą. Kolejność końcowa:
  // entries (base+WMS) -> importedLayers -> extraLayers -> topLayer.
  function syncMapOrder() {
    if (!mapRef) return;
    const collection = mapRef.getLayers();
    collection.clear();
    for (let i = entries.length - 1; i >= 0; i--) {
      collection.push(entries[i].layer);
    }
    for (let i = importedLayers.length - 1; i >= 0; i--) {
      collection.push(importedLayers[i].layer);
    }
    extraLayers.forEach(function (l) { collection.push(l); });
    if (topLayer) collection.push(topLayer);
  }

  function clearDragClasses() {
    layerList.querySelectorAll('.dragging, .drop-before, .drop-after').forEach(function (el) {
      el.classList.remove('dragging', 'drop-before', 'drop-after');
    });
    dragId = null;
  }

  function clearImportDragClasses() {
    importLayerList.querySelectorAll('.dragging, .drop-before, .drop-after').forEach(function (el) {
      el.classList.remove('dragging', 'drop-before', 'drop-after');
    });
    importDragId = null;
  }

  function moveEntry(srcId, targetId, before) {
    const from = entries.findIndex(function (e) { return e.id === srcId; });
    if (from === -1) return;
    const item = entries.splice(from, 1)[0];
    let to = entries.findIndex(function (e) { return e.id === targetId; });
    if (to === -1) return;
    if (!before) to++;
    entries.splice(to, 0, item);
    saveWmsLayers();
  }

  function removeEntry(id) {
    const index = entries.findIndex(function (e) { return e.id === id; });
    if (index === -1) return;
    entries.splice(index, 1);
    saveWmsLayers();
    render();
    syncMapOrder();
  }

  function render() {
    layerList.innerHTML = '';

    entries.forEach(function (entry) {
      const li = document.createElement('li');
      li.className = 'layer-row';
      li.draggable = true;
      li.dataset.id = entry.id;

      const handle = document.createElement('span');
      handle.className = 'drag-handle';
      handle.title = 'Przeciągnij, aby zmienić kolejność';
      handle.textContent = '\u2261';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = entry.layer.getVisible();
      checkbox.addEventListener('change', function () {
        entry.layer.setVisible(checkbox.checked);
        if (entry.isWms) saveWmsLayers();
      });

      const name = document.createElement('span');
      name.className = 'layer-name';
      name.textContent = entry.name;
      name.title = entry.name;

      li.appendChild(handle);
      li.appendChild(checkbox);
      li.appendChild(name);

      if (entry.isWms) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'layer-remove';
        remove.title = 'Usuń warstwę';
        remove.textContent = '\u00d7';
        remove.addEventListener('click', function () { removeEntry(entry.id); });
        li.appendChild(remove);
      }

      li.addEventListener('dragstart', function (e) {
        dragId = entry.id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', entry.id);
        li.classList.add('dragging');
      });

      li.addEventListener('dragover', function (e) {
        if (dragId === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = li.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        li.classList.toggle('drop-before', before);
        li.classList.toggle('drop-after', !before);
      });

      li.addEventListener('dragleave', function () {
        li.classList.remove('drop-before', 'drop-after');
      });

      li.addEventListener('drop', function (e) {
        e.preventDefault();
        const before = li.classList.contains('drop-before');
        const srcId = dragId;
        clearDragClasses();
        if (srcId !== null && srcId !== entry.id) {
          moveEntry(srcId, entry.id, before);
          render();
          syncMapOrder();
        }
      });

      li.addEventListener('dragend', clearDragClasses);

      layerList.appendChild(li);
    });
  }

  function renderImportedLayers() {
    importLayerList.innerHTML = '';
    importLayerEmpty.hidden = importedLayers.length > 0;
    importedLayers.forEach(function (entry) {
      const li = document.createElement('li');
      li.className = 'layer-row import-layer-row';
      li.draggable = true;
      li.dataset.id = entry.id;
      const colors = Object.keys(entry.colors || {}).map(function (family) { return entry.colors[family]; });
      if (colors.length === 1) {
        li.style.setProperty('--import-layer-background', colors[0] + 'FF');
      } else if (colors.length > 1) {
        const stops = colors.map(function (color, index) {
          return color + 'FF' + (index * 100 / colors.length) + '% ' + ((index + 1) * 100 / colors.length) + '%';
        });
        li.style.setProperty('--import-layer-background', 'linear-gradient(110deg, ' + stops.join(', ') + ')');
      }

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = entry.layer.getVisible();
      checkbox.setAttribute('aria-label', 'Widoczność: ' + entry.name);
      checkbox.addEventListener('change', function () {
        entry.layer.setVisible(checkbox.checked);
      });

      const name = document.createElement('span');
      name.className = 'layer-name';
      name.textContent = entry.name;
      name.title = entry.name;

      const handle = document.createElement('span');
      handle.className = 'drag-handle';
      handle.title = 'Przeciągnij, aby zmienić kolejność';
      handle.textContent = '\u2261';

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'layer-remove';
      remove.title = 'Usuń warstwę';
      remove.setAttribute('aria-label', 'Usuń warstwę ' + entry.name);
      remove.textContent = '\u00d7';
      remove.addEventListener('click', function () { removeImportedLayer(entry.id); });

      li.appendChild(checkbox);
      li.appendChild(name);
      li.appendChild(handle);
      li.appendChild(remove);

      li.addEventListener('dragstart', function (e) {
        importDragId = entry.id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', entry.id);
        li.classList.add('dragging');
      });

      li.addEventListener('dragover', function (e) {
        if (importDragId === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = li.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        li.classList.toggle('drop-before', before);
        li.classList.toggle('drop-after', !before);
      });

      li.addEventListener('dragleave', function () {
        li.classList.remove('drop-before', 'drop-after');
      });

      li.addEventListener('drop', function (e) {
        e.preventDefault();
        const before = li.classList.contains('drop-before');
        const sourceId = importDragId;
        clearImportDragClasses();
        if (sourceId !== null && sourceId !== entry.id) {
          moveImportedLayer(sourceId, entry.id, before);
        }
      });

      li.addEventListener('dragend', clearImportDragClasses);
      importLayerList.appendChild(li);
    });
  }

  function moveImportedLayer(srcId, targetId, before) {
    const from = importedLayers.findIndex(function (entry) { return entry.id === srcId; });
    if (from === -1) return;
    const item = importedLayers.splice(from, 1)[0];
    let to = importedLayers.findIndex(function (entry) { return entry.id === targetId; });
    if (to === -1) return;
    if (!before) to++;
    importedLayers.splice(to, 0, item);
    renderImportedLayers();
    syncMapOrder();
  }

  function addImportedLayer(name, layer, colors) {
    const id = 'import-' + nextImportId++;
    importedLayers.unshift({ id: id, name: name, layer: layer, colors: colors || {} });
    renderImportedLayers();
    syncMapOrder();
    return id;
  }

  function removeImportedLayer(id) {
    const index = importedLayers.findIndex(function (entry) { return entry.id === id; });
    if (index === -1) return;
    importedLayers.splice(index, 1);
    renderImportedLayers();
    syncMapOrder();
  }

  function parseWmsCapabilities(xml) {
    const parserError = xml.querySelector('parsererror');
    if (parserError) throw new Error('Odpowiedź usługi nie jest poprawnym dokumentem XML.');

    const exception = Array.from(xml.getElementsByTagName('*')).find(function (element) {
      return element.localName === 'ServiceException' || element.localName === 'ExceptionText';
    });
    if (exception) throw new Error(exception.textContent.trim() || 'Usługa WMS zwróciła błąd.');

    const layers = Array.from(xml.getElementsByTagName('*'))
      .filter(function (element) { return element.localName === 'Layer'; })
      .map(function (layer) {
        const name = Array.from(layer.children).find(function (child) { return child.localName === 'Name'; });
        if (!name || !name.textContent.trim()) return null;
        const title = Array.from(layer.children).find(function (child) { return child.localName === 'Title'; });
        return { name: name.textContent.trim(), title: title ? title.textContent.trim() : '' };
      }).filter(Boolean);

    if (!layers.length) throw new Error('Usługa nie udostępnia nazwanych warstw.');
    return layers;
  }

  function initWmsForm() {
    const wmsForm = document.getElementById('wms-form');
    const wmsError = document.getElementById('wms-error');
    const wmsUrl = document.getElementById('wms-url');
    const wmsLayers = document.getElementById('wms-layers');
    const wmsName = document.getElementById('wms-name');
    const wmsLayerSelect = document.getElementById('wms-layer-select');
    const wmsLayerSelectField = document.getElementById('wms-layer-select-field');
    const loadLayersButton = document.getElementById('wms-load-layers');
    let generatedWmsName = '';

    function clearWmsLayerOptions() {
      wmsLayerSelect.replaceChildren();
      wmsLayerSelectField.hidden = true;
    }

    function getSelectedWmsLayers() {
      return Array.from(wmsLayerSelect.selectedOptions).map(function (option) {
        return { name: option.value, title: option.dataset.title || option.value };
      });
    }

    function updateSelectedWmsLayers() {
      const selected = getSelectedWmsLayers();
      wmsLayers.value = selected.map(function (layer) { return layer.name; }).join(',');
      if (!wmsName.value.trim() || wmsName.value.trim() === generatedWmsName) {
        generatedWmsName = selected.map(function (layer) { return layer.title; }).join(', ');
        wmsName.value = generatedWmsName;
      }
    }

    wmsUrl.addEventListener('input', function () {
      clearWmsLayerOptions();
      wmsLayers.value = '';
      if (wmsName.value.trim() === generatedWmsName) wmsName.value = '';
      generatedWmsName = '';
    });

    wmsLayers.addEventListener('input', function () {
      if (!wmsLayerSelect.selectedOptions.length) return;
      Array.from(wmsLayerSelect.selectedOptions).forEach(function (option) { option.selected = false; });
      if (wmsName.value.trim() === generatedWmsName) wmsName.value = '';
      generatedWmsName = '';
    });

    loadLayersButton.addEventListener('click', async function () {
      wmsError.textContent = '';
      let capabilitiesUrl;
      try {
        capabilitiesUrl = new URL(wmsUrl.value.trim());
      } catch (err) {
        wmsError.textContent = 'Podaj prawidłowy adres usługi WMS.';
        return;
      }

      capabilitiesUrl.searchParams.set('SERVICE', 'WMS');
      capabilitiesUrl.searchParams.set('REQUEST', 'GetCapabilities');
      const requestedUrl = wmsUrl.value.trim();
      loadLayersButton.disabled = true;
      loadLayersButton.textContent = 'Pobieranie...';
      try {
        const response = await fetch(capabilitiesUrl.toString());
        if (!response.ok) throw new Error('Błąd HTTP ' + response.status + '.');
        const xml = new DOMParser().parseFromString(await response.text(), 'text/xml');
        const layers = parseWmsCapabilities(xml);
        if (wmsUrl.value.trim() !== requestedUrl) return;
        wmsLayerSelect.replaceChildren();
        layers.forEach(function (layer) {
          const label = layer.title && layer.title !== layer.name
            ? layer.title + ' (' + layer.name + ')'
            : layer.name;
          const option = new Option(label, layer.name);
          option.dataset.title = layer.title || layer.name;
          wmsLayerSelect.add(option);
        });
        wmsLayerSelectField.hidden = false;
        wmsError.textContent = 'Pobrano warstwy: ' + layers.length + '.';
      } catch (err) {
        if (wmsUrl.value.trim() !== requestedUrl) return;
        clearWmsLayerOptions();
        wmsError.textContent = 'Nie udało się pobrać listy warstw. ' + err.message +
          ' Sprawdź adres, dostępność CORS i uprawnienia usługi.';
      } finally {
        loadLayersButton.disabled = false;
        loadLayersButton.textContent = 'Pobierz listę warstw';
      }
    });

    wmsLayerSelect.addEventListener('change', updateSelectedWmsLayers);

    wmsForm.addEventListener('submit', function (e) {
      e.preventDefault();
      wmsError.textContent = '';

      const url = wmsUrl.value.trim();
      const selectedLayers = getSelectedWmsLayers();
      const layerNames = selectedLayers.length
        ? selectedLayers.map(function (layer) { return layer.name; })
        : wmsLayers.value.split(',').map(function (name) { return name.trim(); }).filter(Boolean);
      const layersParam = layerNames.join(',');
      const displayName = wmsName.value.trim() || layerNames.join(', ');

      if (!url || !layersParam) {
        wmsError.textContent = 'Podaj adres usługi WMS oraz nazwę warstwy.';
        return;
      }
      try {
        new URL(url);
      } catch (err) {
        wmsError.textContent = 'Nieprawidłowy adres URL.';
        return;
      }

      entries.unshift({
        id: 'wms-' + nextWmsId++,
        name: displayName,
        url: url,
        layers: layersParam,
        layer: createWmsLayer(url, layersParam, true),
        isWms: true
      });

      saveWmsLayers();
      render();
      syncMapOrder();
      wmsForm.reset();
      clearWmsLayerOptions();
      generatedWmsName = '';
    });
  }

  function initPanelToggles() {
    // Panel warstw jest domyślnie zwinięty, aby nie zasłaniać mapy
    const layerSwitcher = document.getElementById('layer-switcher');
    const layerToggle = document.getElementById('layer-toggle');
    layerToggle.addEventListener('click', function () {
      const isOpen = layerSwitcher.classList.toggle('open');
      layerToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });

    // Sekcja "Dodaj warstwę WMS" zwijana osobnym trójkącikiem, domyślnie zwinięta
    const wmsSectionToggle = document.getElementById('wms-section-toggle');
    const wmsSection = wmsSectionToggle.closest('.panel-section-collapsible');
    wmsSectionToggle.addEventListener('click', function () {
      const isOpen = wmsSection.classList.toggle('open');
      wmsSectionToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
  }

  function init(map) {
    mapRef = map;
    entries = BASE_LAYERS.map(function (def, index) {
      return {
        id: 'base-' + def.id,
        name: def.name,
        layer: new ol.layer.Tile({ source: def.source, visible: index === 0 }),
        isWms: false
      };
    });
    restoreWmsLayers();

    layerList = document.getElementById('layer-list');
    importLayerList = document.getElementById('import-layer-list');
    importLayerEmpty = document.getElementById('import-layer-empty');

    render();
    renderImportedLayers();
    syncMapOrder();

    initWmsForm();
    initPanelToggles();
  }

  function addExtraLayer(layer) {
    extraLayers.push(layer);
    syncMapOrder();
  }

  function setTopLayer(layer) {
    topLayer = layer;
    syncMapOrder();
  }

  return {
    init: init,
    addExtraLayer: addExtraLayer,
    setTopLayer: setTopLayer,
    addImportedLayer: addImportedLayer,
    removeImportedLayer: removeImportedLayer
  };
})();
