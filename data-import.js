// Moduł: import warstw CSV z WKT, GeoJSON i GPX metodą drag & drop.
window.App = window.App || {};

window.App.DataImport = (function () {
  const FAMILY_NAMES = { point: 'Punkty', line: 'Linie', polygon: 'Poligony' };
  const PRESETS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#f59e0b'];
  let mapRef = null;
  let importQueue = Promise.resolve();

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
    }, 4500);
  }

  function loadPapaParse() {
    if (window.Papa) return Promise.resolve(window.Papa);
    return new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/papaparse@5.4.1/papaparse.min.js';
      script.onload = function () { resolve(window.Papa); };
      script.onerror = function () { reject(new Error('Nie udało się załadować parsera CSV.')); };
      document.head.appendChild(script);
    });
  }

  function chooseDelimiter(fileName) {
    const dialog = document.getElementById('csv-delimiter-dialog');
    const form = document.getElementById('csv-delimiter-form');
    const cancel = document.getElementById('csv-delimiter-cancel');
    const radios = Array.prototype.slice.call(form.querySelectorAll('input[name="csv-delimiter"]'));
    const customRadio = radios.find(function (radio) { return radio.value === 'custom'; });
    const customInput = document.getElementById('csv-custom-delimiter-value');
    function onCustomInput() {
      customRadio.checked = true;
    }
    document.getElementById('csv-delimiter-title').textContent = 'Separator CSV: ' + fileName;
    radios.forEach(function (radio) { radio.checked = radio.value === ','; });
    customInput.value = '';
    customInput.addEventListener('input', onCustomInput);
    customInput.addEventListener('focus', onCustomInput);

    return new Promise(function (resolve) {
      function cleanup() {
        form.removeEventListener('submit', onSubmit);
        cancel.removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onCancel);
        customInput.removeEventListener('input', onCustomInput);
        customInput.removeEventListener('focus', onCustomInput);
      }
      function onSubmit(event) {
        event.preventDefault();
        const selected = radios.find(function (radio) { return radio.checked; });
        if (!selected) return;
        if (selected.value === 'custom' && !customInput.value) {
          customInput.focus();
          return;
        }
        cleanup();
        dialog.close();
        resolve(selected.value === 'tab' ? '\t' : selected.value === 'custom' ? customInput.value : selected.value);
      }
      function onCancel(event) {
        if (event) event.preventDefault();
        cleanup();
        dialog.close();
        resolve(null);
      }
      form.addEventListener('submit', onSubmit);
      cancel.addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onCancel);
      dialog.showModal();
    });
  }

  function chooseGeometryColumn(headers, fileName) {
    if (!headers.length) throw new Error('Plik CSV nie zawiera wiersza nagłówka.');
    const geomIndexes = [];
    headers.forEach(function (header, index) {
      if (header.trim().toLowerCase() === 'geom') geomIndexes.push(index);
    });
    if (geomIndexes.length === 1) return geomIndexes[0];
    const answer = window.prompt(
      'Plik ' + fileName + ': wybierz numer kolumny WKT:\n' +
      headers.map(function (header, index) { return (index + 1) + ' - ' + header; }).join('\n'),
      ''
    );
    if (answer === null) return null;
    const index = Number(answer) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= headers.length) {
      throw new Error('Nie wybrano prawidłowej kolumny geometrii.');
    }
    return index;
  }

  function familyOf(geometry) {
    const type = geometry.getType();
    if (type === 'Point' || type === 'MultiPoint') return 'point';
    if (type === 'LineString' || type === 'MultiLineString') return 'line';
    if (type === 'Polygon' || type === 'MultiPolygon') return 'polygon';
    throw new Error('Nieobsługiwany typ geometrii: ' + type + '.');
  }

  function validateCoordinates(geometry) {
    const coordinates = geometry.getCoordinates();
    let valid = true;
    let foundCoordinate = false;
    function visit(value) {
      if (!Array.isArray(value)) return;
      if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
        foundCoordinate = true;
        if (!Number.isFinite(value[0]) || !Number.isFinite(value[1]) ||
            value[0] < -180 || value[0] > 180 || value[1] < -90 || value[1] > 90) valid = false;
        return;
      }
      value.forEach(visit);
    }
    visit(coordinates);
    if (!foundCoordinate) throw new Error('Geometria nie zawiera współrzędnych.');
    if (!valid) throw new Error('Współrzędne poza zakresem WGS84.');
  }

  function readGeometryFeature(format, data, properties) {
    const feature = format.readFeature(data, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326'
    });
    const geometry = feature.getGeometry();
    if (!geometry) throw new Error('Brak geometrii.');
    familyOf(geometry);
    validateCoordinates(geometry);
    geometry.transform('EPSG:4326', mapRef.getView().getProjection());
    if (properties) feature.setProperties(properties, true);
    return feature;
  }

  function readGeoJSON(text) {
    let root;
    try {
      root = JSON.parse(text);
    } catch (err) {
      throw new Error('Nieprawidłowy JSON.');
    }
    let inputs;
    if (root && root.type === 'FeatureCollection' && Array.isArray(root.features)) {
      inputs = root.features;
    } else if (root && root.type === 'Feature') {
      inputs = [root];
    } else if (root && ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'].indexOf(root.type) !== -1) {
      inputs = [{ type: 'Feature', properties: {}, geometry: root }];
    } else {
      throw new Error('Oczekiwano FeatureCollection, Feature lub obiektu geometrii GeoJSON.');
    }

    const format = new ol.format.GeoJSON();
    const features = [];
    let skipped = 0;
    inputs.forEach(function (input) {
      try {
        if (!input || input.type !== 'Feature' || !input.geometry || input.geometry.type === 'GeometryCollection') {
          throw new Error('Nieobsługiwana lub pusta geometria.');
        }
        features.push(readGeometryFeature(format, input, null));
      } catch (err) {
        skipped++;
      }
    });
    if (!features.length) throw new Error('Nie znaleziono poprawnych geometrii.');
    return { features: features, skipped: skipped };
  }

  function readGpx(text) {
    const format = new ol.format.GPX();
    const features = format.readFeatures(text, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:4326'
    });
    let skipped = 0;
    const validFeatures = features.filter(function (feature) {
      try {
        const geometry = feature.getGeometry();
        if (!geometry) throw new Error('Brak geometrii.');
        familyOf(geometry);
        validateCoordinates(geometry);
        geometry.transform('EPSG:4326', mapRef.getView().getProjection());
        return true;
      } catch (err) {
        skipped++;
        return false;
      }
    });
    if (!validFeatures.length) throw new Error('Nie znaleziono poprawnych geometrii GPX.');
    return { features: validFeatures, skipped: skipped };
  }

  async function readCsv(file) {
    const delimiter = await chooseDelimiter(file.name);
    if (delimiter === null) return null;
    const Papa = await loadPapaParse();
    const text = await file.text();
    const parsed = Papa.parse(text, { delimiter: delimiter, skipEmptyLines: true });
    const headers = parsed.data.length ? parsed.data[0].map(function (header) { return String(header); }) : [];
    const geometryIndex = chooseGeometryColumn(headers, file.name);
    if (geometryIndex === null) return null;
    const recordCount = parsed.data.slice(1).filter(function (row) {
      return String(row[geometryIndex] || '').trim() !== '';
    }).length;
    if (recordCount > 1000 && !window.confirm(
      'Plik "' + file.name + '" zawiera ' + recordCount + ' rekordów do załadowania. ' +
      'Duży plik może spowolnić działanie mapy. Czy kontynuować?'
    )) return null;
    const format = new ol.format.WKT();
    const features = [];
    let skipped = parsed.errors.length;
    parsed.data.slice(1).forEach(function (row) {
      try {
        const wkt = String(row[geometryIndex] || '').trim();
        if (!wkt) {
          skipped++;
          return;
        }
        const properties = {};
        headers.forEach(function (header, index) {
          if (index !== geometryIndex) properties[header.replace(/^\uFEFF/, '')] = row[index];
        });
        features.push(readGeometryFeature(format, wkt, properties));
      } catch (err) {
        skipped++;
      }
    });
    if (!features.length) throw new Error('Nie znaleziono poprawnych geometrii WKT.');
    return { features: features, skipped: skipped };
  }

  function chooseStyles(families, fileName) {
    const dialog = document.getElementById('import-style-dialog');
    const options = document.getElementById('import-style-options');
    const form = document.getElementById('import-style-form');
    const cancel = document.getElementById('import-style-cancel');
    options.innerHTML = '';
    const colorInputs = {};
    families.forEach(function (family) {
      const field = document.createElement('fieldset');
      field.className = 'import-style-family';
      const legend = document.createElement('legend');
      legend.textContent = FAMILY_NAMES[family];
      field.appendChild(legend);
      const choices = document.createElement('div');
      choices.className = 'import-color-choices';
      PRESETS.forEach(function (color, index) {
        const label = document.createElement('label');
        label.className = 'import-color-choice';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'import-color-' + family;
        radio.value = color;
        radio.checked = index === 0;
        radio.addEventListener('change', function () { custom.checked = false; });
        const swatch = document.createElement('span');
        swatch.style.backgroundColor = color;
        swatch.title = color;
        label.appendChild(radio);
        label.appendChild(swatch);
        choices.appendChild(label);
      });
      const customLabel = document.createElement('label');
      customLabel.className = 'import-custom-color';
      customLabel.textContent = 'Własny';
      const custom = document.createElement('input');
      custom.type = 'color';
      custom.value = PRESETS[0];
      function selectCustomColor() {
        choices.querySelectorAll('input[type="radio"]').forEach(function (radio) { radio.checked = false; });
      }
      custom.addEventListener('click', selectCustomColor);
      custom.addEventListener('input', selectCustomColor);
      colorInputs[family] = { choices: choices, custom: custom };
      customLabel.appendChild(custom);
      choices.appendChild(customLabel);
      field.appendChild(choices);
      options.appendChild(field);
    });

    return new Promise(function (resolve) {
      function cleanup() {
        form.removeEventListener('submit', onSubmit);
        cancel.removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onCancel);
      }
      function onSubmit(event) {
        event.preventDefault();
        const colors = {};
        families.forEach(function (family) {
          const selected = colorInputs[family].choices.querySelector('input[type="radio"]:checked');
          colors[family] = selected ? selected.value : colorInputs[family].custom.value;
        });
        cleanup();
        dialog.close();
        resolve(colors);
      }
      function onCancel(event) {
        if (event) event.preventDefault();
        cleanup();
        dialog.close();
        resolve(null);
      }
      form.addEventListener('submit', onSubmit);
      cancel.addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onCancel);
      dialog.querySelector('.import-style-title').textContent = 'Styl: ' + fileName;
      dialog.showModal();
    });
  }

  function makeStyle(colors) {
    return function (feature) {
      const family = familyOf(feature.getGeometry());
      const color = colors[family];
      if (family === 'point') {
        return new ol.style.Style({
          image: new ol.style.Circle({
            radius: 6,
            fill: new ol.style.Fill({ color: color }),
            stroke: new ol.style.Stroke({ color: '#ffffff', width: 1.5 })
          })
        });
      }
      const rgb = color.match(/[0-9a-f]{2}/gi).map(function (part) { return parseInt(part, 16); });
      return new ol.style.Style({
        stroke: new ol.style.Stroke({ color: color, width: 3 }),
        fill: family === 'polygon' ? new ol.style.Fill({ color: 'rgba(' + rgb.join(',') + ',0.32)' }) : undefined
      });
    };
  }

  function addFileLayer(file, result) {
    const families = Array.from(new Set(result.features.map(function (feature) { return familyOf(feature.getGeometry()); })));
    return chooseStyles(families, file.name).then(function (colors) {
      if (!colors) return;
      const source = new ol.source.Vector({ features: result.features });
      const layer = new ol.layer.Vector({ source: source, style: makeStyle(colors) });
      window.App.Layers.addImportedLayer(file.name, layer, colors);
      mapRef.getView().fit(source.getExtent(), {
        padding: [80, 80, 80, 80],
        maxZoom: 16,
        duration: 400
      });
      const skippedText = result.skipped ? ', pominięto: ' + result.skipped : '';
      showToast('Zaimportowano "' + file.name + '": ' + result.features.length + ' obiektów' + skippedText + '.');
    });
  }

  async function importFile(file) {
    try {
      let result;
      if (/\.csv$/i.test(file.name)) result = await readCsv(file);
      else if (/\.gpx$/i.test(file.name)) result = readGpx(await file.text());
      else result = readGeoJSON(await file.text());
      if (result) await addFileLayer(file, result);
    } catch (err) {
      showToast('Nie udało się zaimportować "' + file.name + '": ' + err.message, true);
    }
  }

  function handleFiles(files) {
    const queuedFiles = Array.prototype.slice.call(files);
    importQueue = importQueue.then(async function () {
      for (const file of queuedFiles) await importFile(file);
    });
  }

  function init(map) {
    mapRef = map;
  }

  return { init: init, handleFiles: handleFiles };
})();
