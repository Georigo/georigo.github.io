// Moduł: wyszukiwanie adresu przez darmowe API Nominatim (OpenStreetMap).
// Udostępnia App.Search z metodą init(map).
window.App = window.App || {};

window.App.Search = (function () {
  const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
  const SEARCH_DEBOUNCE_MS = 400;
  const SEARCH_MIN_CHARS = 3;
  const SEARCH_LIMIT = 5;

  let mapRef = null;
  let searchWidget, searchToggle, searchInput, searchResultsEl;

  let searchResults = [];
  let searchHighlightIndex = -1;
  let searchDebounceTimer = null;
  let searchAbortController = null;

  function closeSearchPanel() {
    searchWidget.classList.remove('open');
    searchToggle.setAttribute('aria-expanded', 'false');
    searchResultsEl.innerHTML = '';
    searchResults = [];
    searchHighlightIndex = -1;
    if (searchAbortController) {
      searchAbortController.abort();
      searchAbortController = null;
    }
  }

  function openSearchPanel() {
    searchWidget.classList.add('open');
    searchToggle.setAttribute('aria-expanded', 'true');
    searchInput.value = '';
    searchResultsEl.innerHTML = '';
    requestAnimationFrame(function () { searchInput.focus(); });
  }

  function renderSearchState(state, text) {
    searchResultsEl.innerHTML = '';
    const li = document.createElement('li');
    li.className = state === 'loading' ? 'search-result-loading' : 'search-result-empty';
    li.textContent = text;
    searchResultsEl.appendChild(li);
  }

  function renderSearchResults(results) {
    searchResults = results;
    searchHighlightIndex = -1;
    searchResultsEl.innerHTML = '';

    if (results.length === 0) {
      renderSearchState('empty', 'Nie znaleziono adresu.');
      return;
    }

    results.forEach(function (result, index) {
      const li = document.createElement('li');
      li.className = 'search-result-item';
      li.textContent = result.display_name;
      li.addEventListener('click', function () {
        selectSearchResult(index);
      });
      searchResultsEl.appendChild(li);
    });
  }

  function updateHighlight() {
    const items = searchResultsEl.querySelectorAll('.search-result-item');
    items.forEach(function (item, index) {
      item.classList.toggle('highlighted', index === searchHighlightIndex);
    });
  }

  function selectSearchResult(index) {
    const result = searchResults[index];
    if (!result) return;
    const lon = parseFloat(result.lon);
    const lat = parseFloat(result.lat);
    if (isNaN(lon) || isNaN(lat)) return;

    const coordinate = ol.proj.fromLonLat([lon, lat]);
    mapRef.getView().animate({ center: coordinate, zoom: 16, duration: 500 });
    closeSearchPanel();
  }

  async function runSearch(query) {
    if (searchAbortController) {
      searchAbortController.abort();
    }
    searchAbortController = new AbortController();
    renderSearchState('loading', 'Szukanie...');

    const url = NOMINATIM_URL + '?format=json&addressdetails=0&limit=' + SEARCH_LIMIT +
      '&q=' + encodeURIComponent(query);

    try {
      const response = await fetch(url, {
        signal: searchAbortController.signal,
        headers: { 'Accept-Language': 'pl' }
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      renderSearchResults(Array.isArray(data) ? data : []);
    } catch (err) {
      if (err.name === 'AbortError') return;
      renderSearchState('empty', 'Błąd wyszukiwania adresu.');
    }
  }

  function init(map) {
    mapRef = map;

    searchWidget = document.getElementById('search-widget');
    searchToggle = document.getElementById('search-toggle');
    searchInput = document.getElementById('search-input');
    searchResultsEl = document.getElementById('search-results');

    searchToggle.addEventListener('click', function () {
      if (searchWidget.classList.contains('open')) {
        closeSearchPanel();
      } else {
        openSearchPanel();
      }
    });

    document.addEventListener('click', function (e) {
      if (searchWidget.classList.contains('open') && !searchWidget.contains(e.target)) {
        closeSearchPanel();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && searchWidget.classList.contains('open')) {
        closeSearchPanel();
      }
    });

    searchInput.addEventListener('input', function () {
      const query = searchInput.value.trim();
      clearTimeout(searchDebounceTimer);

      if (query.length < SEARCH_MIN_CHARS) {
        searchResultsEl.innerHTML = '';
        searchResults = [];
        searchHighlightIndex = -1;
        return;
      }

      searchDebounceTimer = setTimeout(function () {
        runSearch(query);
      }, SEARCH_DEBOUNCE_MS);
    });

    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') {
        if (searchResults.length === 0) return;
        e.preventDefault();
        searchHighlightIndex = Math.min(searchHighlightIndex + 1, searchResults.length - 1);
        updateHighlight();
      } else if (e.key === 'ArrowUp') {
        if (searchResults.length === 0) return;
        e.preventDefault();
        searchHighlightIndex = Math.max(searchHighlightIndex - 1, 0);
        updateHighlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (searchHighlightIndex >= 0) {
          selectSearchResult(searchHighlightIndex);
        } else if (searchResults.length > 0) {
          selectSearchResult(0);
        }
      }
    });
  }

  return {
    init: init
  };
})();
