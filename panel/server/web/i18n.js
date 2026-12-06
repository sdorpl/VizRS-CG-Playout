// Języki interfejsu VizRS – rdzeń wspólny pakietu (źródło: VizRS CG System `source/web/i18n.js`; kopie w VizRS CG Artist
// `web/` i VizRS CG Playout `panel/server/web/` przez synchronizację – nie edytuj w kopii). Plan: sdorpl/VizRS PLAN-i18n.md.
//
// Polski jest językiem źródłowym: teksty w kodzie i HTML zostają po polsku, a słownik aplikacji w danym języku
// (`i18n-<język>.js`, np. `i18n-en.js`: `VizRSI18n.add('en', { 'Polski tekst': 'English text', … })`) podaje przekład.
// Bez przekładu – tekst polski. Języki strony podaje jej znacznik: <script src="/i18n.js" data-langs="pl en"></script>
// (polski zawsze); słownik wybranego języka rdzeń dociąga sam (`/i18n-<język>.js`, przed modułami strony).
// Nowy język = nowy słownik aplikacji + kod w `data-langs` (i trasa w serwerze, jeśli ma listę plików).
//
// Wybór języka (pierwszy, który jest): `?lang=<kod>` w adresie (zapamiętywany; `?lang=auto` kasuje wybór), zapamiętany
// wybór (`localStorage` `vizrs.lang`), automatycznie: pierwszy z języków przeglądarki / systemu
// (`navigator.languages`, np. „de-AT” → „de”), który strona ma; żaden – angielski, jeśli jest (bez informacji o języku
// – polski).
//
//   VizRSI18n.lang                – bieżący język ('pl', 'en', …); .langs – języki strony; .auto – wybór automatyczny
//   VizRSI18n.detected            – język, który dałby wybór automatyczny
//   VizRSI18n.name(kod)           – nazwa języka w nim samym (Polski, English, Deutsch…)
//   VizRSI18n.t(s, p)             – przekład s; {nazwa} w tekście zastępuje p.nazwa (także po polsku)
//   VizRSI18n.tn(n, one, few, many, p) – liczba mnoga: polskie formy (1 plik, 2 pliki, 5 plików); w słowniku klucz
//                                   'plik|pliki|plików', wartość – formy języka w kolejności kategorii CLDR
//                                   (en: 'file|files'; Intl.PluralRules); {n} = n
//   VizRSI18n.set(kod|'auto')     – zapamiętuje wybór ('auto' – kasuje) i przeładowuje stronę
//   VizRSI18n.url(href)           – adres z ?lang= (odnośnik do innej aplikacji pakietu – ten sam język)
//   <select data-lang-select>     – lista wyboru bez kodu strony: „Auto (…)” i języki strony; rdzeń wypełnia ją
//                                   i obsługuje zmianę (dopisana później – VizRSI18n.selects())
//
// W języku innym niż polski teksty w DOM tłumaczą się same (strona statyczna i wszystko dopisane później –
// MutationObserver): węzły tekstowe, atrybuty title / placeholder / aria-label / alt, `value` przycisków, tytuł
// dokumentu, okna alert / confirm / prompt. Klucz z {nazwa} to wzorzec: 'Pobieram {plik}' tłumaczy „Pobieram a.mp4”.
// Pomijane: <script>, <style>, <textarea>, pola edycji (`contenteditable`) i wszystko w `translate="no"` (treść
// użytkownika: nazwy stron, szablonów, plików). Po polsku obserwatora nie ma – strona działa jak bez tego pliku.
// Klasyczny skrypt (nie moduł), ładowany w <head> przed modułami strony; składnia zgodna z Chromium 85 (OBS 27).
(function () {
  'use strict';
  var KEY = 'vizrs.lang';
  // nazwy języków w nich samych (lista wyboru); kod spoza tabeli – sam kod
  var NAMES = {
    pl: 'Polski', en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', pt: 'Português',
    nl: 'Nederlands', cs: 'Čeština', sk: 'Slovenčina', uk: 'Українська', ru: 'Русский', lt: 'Lietuvių',
    lv: 'Latviešu', et: 'Eesti', hu: 'Magyar', ro: 'Română', sv: 'Svenska', da: 'Dansk', nb: 'Norsk', fi: 'Suomi',
    tr: 'Türkçe', ja: '日本語', zh: '中文', ko: '한국어', ar: 'العربية',
  };
  var CODE = /^[a-z]{2,3}$/;

  function own() {
    var el = typeof document !== 'undefined' ? document.currentScript : null;
    var raw = (el && el.getAttribute('data-langs')) || (typeof window !== 'undefined' && window.VIZRS_LANGS) || 'pl en';
    var out = ['pl'];
    String(raw).toLowerCase().split(/[\s,]+/).forEach(function (l) {
      if (CODE.test(l) && out.indexOf(l) < 0) out.push(l);
    });
    return out;
  }
  var LANGS = own();
  var ok = function (l) { return LANGS.indexOf(l) >= 0; };

  function detect() {
    var nav = (typeof navigator !== 'undefined' && (navigator.languages || [navigator.language])) || [];
    var any = false;
    for (var i = 0; i < nav.length; i++) {
      var l = String(nav[i] || '').toLowerCase().split(/[-_]/)[0];
      if (l) any = true;
      if (ok(l)) return l;
    }
    return any && ok('en') ? 'en' : 'pl';
  }

  function stored() {
    try {
      var s = localStorage.getItem(KEY);
      return s && ok(s) ? s : null;
    } catch (e) { return null; }
  }

  function pick() {
    // okno natywne z plików aplikacji (okno połączenia) narzuca język i wstrzykuje słownik (lang.rs, page_script)
    var forced = typeof window !== 'undefined' && window.VIZRS_I18N_INLINE;
    if (forced && ok(forced)) return forced;
    var q = null;
    try { q = new URLSearchParams(location.search).get('lang'); } catch (e) { /* brak location (test) */ }
    q = q && q.toLowerCase();
    try {
      if (q === 'auto') localStorage.removeItem(KEY);
      else if (q && ok(q)) localStorage.setItem(KEY, q);
    } catch (e) { /* brak magazynu */ }
    if (q && ok(q)) return q;
    return stored() || detected;
  }

  var detected = detect();
  var lang = pick();
  var auto = !stored() && lang === detected;
  var exact = new Map();
  // wzorce z {nazwa}: { re, names, out } pogrupowane po pierwszym znaku stałego początku ('' – zaczyna się od {…})
  var pats = new Map();
  var PH = /\{(\w+)\}/g;

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function addPattern(k, v) {
    var names = [];
    var src = '';
    var srcG = ''; // wariant zachłanny – drugi możliwy podział (nawias w wartości: „maska (węzeł) (mask)”)
    var last = 0;
    PH.lastIndex = 0;
    var m;
    while ((m = PH.exec(k))) {
      src += esc(k.slice(last, m.index)) + '([\\s\\S]*?)'; // wstawka bywa pusta (warunkowy dopisek „{x4}”)
      srcG += esc(k.slice(last, m.index)) + '([\\s\\S]*)';
      names.push(m[1]);
      last = m.index + m[0].length;
    }
    src += esc(k.slice(last));
    srcG += esc(k.slice(last));
    var head = k.charAt(0) === '{' ? '' : k.charAt(0);
    if (!pats.has(head)) pats.set(head, []);
    pats.get(head).push({ re: new RegExp('^' + src + '$'), reG: names.length > 1 ? new RegExp('^' + srcG + '$') : null, names: names, out: v });
  }

  function add(l, dict) {
    if (l !== lang || l === 'pl' || !dict) return;
    for (var k in dict) {
      if (!Object.prototype.hasOwnProperty.call(dict, k)) continue;
      var v = dict[k];
      if (typeof v !== 'string' || !k) continue;
      k = k.replace(/\s+/g, ' ').trim();
      if (/\{\w+\}/.test(k)) addPattern(k, v);
      exact.set(k, v);
    }
  }

  function fill(s, p) {
    if (!p) return s;
    return s.replace(PH, function (m, k) {
      return Object.prototype.hasOwnProperty.call(p, k) && p[k] != null ? String(p[k]) : m;
    });
  }

  function t(s, p) {
    s = String(s);
    var v = lang === 'pl' ? s : exact.has(s) ? exact.get(s) : s;
    return fill(v, p);
  }

  // polskie formy: 0 – jedna (1), 1 – kilka (2–4, 22–24…), 2 – wiele (0, 5–21, 25…)
  function plForm(n) {
    n = Math.abs(Math.trunc(Number(n) || 0));
    if (n === 1) return 0;
    var d = n % 10;
    var h = n % 100;
    return d >= 2 && d <= 4 && (h < 12 || h > 14) ? 1 : 2;
  }

  // indeks formy liczby mnogiej w bieżącym języku: kategorie CLDR, które język ma, w kolejności zero one two few many other
  var ORDER = ['zero', 'one', 'two', 'few', 'many', 'other'];
  var rules = null;
  function pluralIndex(n) {
    n = Math.abs(Number(n) || 0);
    try {
      if (!rules) {
        var pr = new Intl.PluralRules(lang);
        var cats = pr.resolvedOptions().pluralCategories.slice().sort(function (a, b) { return ORDER.indexOf(a) - ORDER.indexOf(b); });
        rules = { pr: pr, cats: cats };
      }
      return rules.cats.indexOf(rules.pr.select(n));
    } catch (e) {
      return n === 1 ? 0 : 1;
    }
  }

  function tn(n, one, few, many, p) {
    var q = { n: n };
    for (var k in p || {}) if (Object.prototype.hasOwnProperty.call(p, k)) q[k] = p[k];
    var pl = [one, few, many];
    var key = pl.join('|');
    if (lang !== 'pl' && exact.has(key)) {
      var forms = exact.get(key).split('|');
      return fill(forms[pluralIndex(n)] || forms[forms.length - 1], q);
    }
    return fill(pl[plForm(n)], q);
  }

  // Przekład tekstu z DOM: zachowuje białe znaki dookoła, w środku zwija do spacji (HTML łamie wiersze); dokładny
  // klucz, potem wzorce.
  function inserts(names, r) {
    var p = {};
    var hits = 0;
    for (var x = 0; x < names.length; x++) {
      // wartość wstawki też bywa tekstem UI (np. warunkowe zdanie „ Możesz też…”) – dokładny klucz, bez wzorców
      var val = r[x + 1];
      var vm = /^(\s*)([\s\S]*?)(\s*)$/.exec(val);
      var vk = vm[2].replace(/\s+/g, ' ');
      if (exact.has(vk)) hits++;
      p[names[x]] = exact.has(vk) ? vm[1] + exact.get(vk) + vm[3] : val;
    }
    return { p: p, hits: hits };
  }

  function tr(text) {
    if (lang === 'pl' || !text) return text;
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    var core = m[2].replace(/\s+/g, ' ');
    if (!core) return text;
    if (exact.has(core)) return m[1] + exact.get(core) + m[3];
    var lists = [pats.get(core.charAt(0)), pats.get('')];
    for (var i = 0; i < 2; i++) {
      var list = lists[i];
      if (!list) continue;
      for (var j = 0; j < list.length; j++) {
        var r = list[j].re.exec(core);
        if (!r) continue;
        var a = inserts(list[j].names, r);
        // dwa podziały (najkrótszy i najdłuższy) – wygrywa ten, w którym więcej wstawek ma przekład
        var g = list[j].reG && list[j].reG.exec(core);
        if (g) { var b = inserts(list[j].names, g); if (b.hits > a.hits) a = b; }
        return m[1] + fill(list[j].out, a.p) + m[3];
      }
    }
    return text;
  }

  function set(l) {
    if (l !== 'auto' && !ok(l)) return;
    try {
      if (l === 'auto') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, l);
    } catch (e) { /* brak magazynu */ }
    try {
      var u = new URL(location.href);
      u.searchParams.delete('lang');
      location.replace(u.toString());
    } catch (e) {
      location.reload();
    }
  }

  function url(href) {
    try {
      var u = new URL(href, location.href);
      u.searchParams.set('lang', lang);
      return u.toString();
    } catch (e) {
      return href;
    }
  }

  function name(l) { return NAMES[l] || l; }

  var api = {
    lang: lang, langs: LANGS.slice(), auto: auto, detected: detected, name: name,
    t: t, tn: tn, tr: tr, add: add, set: set, url: url, plForm: plForm,
  };
  if (typeof window !== 'undefined') window.VizRSI18n = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  if (document.documentElement) document.documentElement.lang = lang;

  // słownik wybranego języka: przed modułami strony (parser czeka na skrypt); po wczytaniu strony – zwykłe dołączenie
  if (lang !== 'pl' && !window.VIZRS_I18N_INLINE) {
    var src = '/i18n-' + lang + '.js';
    if (document.readyState === 'loading' && document.currentScript) document.write('<script src="' + src + '"><\/script>');
    else {
      var sc = document.createElement('script');
      sc.src = src;
      document.head.appendChild(sc);
    }
  }

  // lista wyboru: element z `data-lang-select` (<select>); „Auto (…)” kasuje wybór. Strona z niezapisanymi zmianami
  // pyta sama (`beforeunload`).
  function selects() {
    var els = document.querySelectorAll('select[data-lang-select]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.__vizrsLang) continue;
      el.__vizrsLang = true;
      // w oknie natywnym język wybiera menu okna (Widok → Język) i przekazuje stronie ?lang=
      if (window.__vizrsLangMenu || (window.__vizrsShell && window.__vizrsShell.lang)) {
        el.hidden = true;
        continue;
      }
      el.setAttribute('translate', 'no');
      if (!el.title) el.title = 'Język interfejsu · Interface language';
      if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', el.title);
      while (el.firstChild) el.removeChild(el.firstChild);
      var opts = [['auto', '🌐 Auto · ' + name(detected)]].concat(LANGS.map(function (l) { return [l, name(l)]; }));
      for (var j = 0; j < opts.length; j++) {
        var o = document.createElement('option');
        o.value = opts[j][0];
        o.textContent = opts[j][1];
        el.appendChild(o);
      }
      el.value = auto ? 'auto' : lang;
      el.addEventListener('change', function (e) { set(e.target.value); });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', selects);
  else selects();
  api.selects = selects;
  if (lang === 'pl') return;

  // ---- automatyczny przekład DOM (tylko język inny niż polski) ----
  var ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1, CODE: 1, PRE: 1 };
  // treść pola wielowierszowego należy do użytkownika, ale jego atrybuty (placeholder, title, aria-label) to tekst UI
  var OWN_ATTRS = { TEXTAREA: 1 };
  var done = new WeakMap();

  // own: sprawdzane są atrybuty samego el (TEXTAREA – tak, choć jego treść nie)
  function skipped(el, own) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (SKIP[e.tagName] && !(own && e === el && OWN_ATTRS[e.tagName])) return true;
      var tv = e.getAttribute('translate');
      if (tv === 'no') return true;
      if (tv === 'yes') return false;
      if (e.isContentEditable) return true;
    }
    return false;
  }

  function text(node) {
    var v = node.data;
    if (done.get(node) === v || !/[^\s\d.,:;\/\-–+%()·]/.test(v)) return;
    if (!node.parentElement || skipped(node.parentElement)) return;
    var out = tr(v);
    done.set(node, out);
    if (out !== v) node.data = out;
  }

  function attrs(el) {
    for (var i = 0; i < ATTRS.length; i++) {
      var a = el.getAttribute(ATTRS[i]);
      if (a) {
        var o = tr(a);
        if (o !== a) el.setAttribute(ATTRS[i], o);
      }
    }
    if (el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) && el.value) {
      var b = tr(el.value);
      if (b !== el.value) el.value = b;
    }
  }

  function walk(root) {
    if (root.nodeType === 3) return text(root);
    if (root.nodeType !== 1 && root.nodeType !== 11) return;
    if (root.nodeType === 1 && skipped(root, true)) return;
    if (root.nodeType === 1) {
      attrs(root);
      if (SKIP[root.tagName]) return;
    }
    var it = document.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */, {
      acceptNode: function (n) {
        if (n.nodeType === 1) {
          if (n.getAttribute('translate') === 'no' || n.isContentEditable) return 2; // REJECT
          if (SKIP[n.tagName]) {
            if (OWN_ATTRS[n.tagName]) attrs(n);
            return 2;
          }
          return 1;
        }
        return 1;
      },
    });
    var n;
    while ((n = it.nextNode())) {
      if (n.nodeType === 3) text(n);
      else attrs(n);
    }
  }

  var titled = '';
  function title() {
    if (document.title && document.title !== titled) {
      titled = tr(document.title);
      if (titled !== document.title) document.title = titled;
    }
  }

  var obs = new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === 'characterData') text(r.target);
      else if (r.type === 'attributes') {
        if (r.target.nodeType === 1 && !skipped(r.target, true)) attrs(r.target);
      } else {
        for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
      }
    }
    title();
  });

  // obserwator od razu (skrypt w <head>): łapie też węzły dopisywane przez parser, zanim strona się narysuje;
  // skrypt wstrzyknięty przez okno przed dokumentem – gdy pojawi się <html>
  function observe() {
    document.documentElement.lang = lang;
    walk(document.documentElement);
    obs.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS.concat(['value']),
    });
  }
  if (document.documentElement) observe();
  else {
    var early = new MutationObserver(function () {
      if (!document.documentElement) return;
      early.disconnect();
      observe();
    });
    early.observe(document, { childList: true });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      walk(document.documentElement);
      title();
    });
  } else title();

  // okna dialogowe przeglądarki
  ['alert', 'confirm', 'prompt'].forEach(function (k) {
    var orig = window[k];
    if (typeof orig !== 'function') return;
    window[k] = function (msg) {
      var a = Array.prototype.slice.call(arguments);
      if (typeof msg === 'string') a[0] = tr(msg);
      return orig.apply(window, a);
    };
  });
})();
