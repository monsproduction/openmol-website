// OpenMol-Website: kleines Laufzeit-Skript für die Seiten, die aus den Entwürfen (.dc.html) gebaut werden.
// Es ersetzt die Laufzeit des Design-Canvas durch das Nötigste und läuft an zwei Orten mit demselben Code:
//   - beim Bauen in Node (werkzeug/website-bauen_v1.mjs): Vorlage + Anfangswerte -> fertiges HTML in der Seite
//   - im Browser: bei jedem Klick o. Ä. wird die Vorlage neu ausgewertet und nur das Geänderte in die Seite übernommen
// Unterstützt genau das, was die Entwürfe benutzen: {{ pfad }} in Text und Attributen, <sc-if value>, <sc-for list as>,
// Ereignisse wie onClick="{{ pfad }}" und eine Klasse „Component extends DCLogic“ mit renderVals() und setState().
// Dazu zwei Helfer der Website: Download-Knöpfe auf das neueste Release (GitHub) und die vorbereitete E-Mail.
;(function (root) {
  'use strict'

  // ---------- Vorlage lesen ----------

  /** Vorlage in einen Baum aus Text und <sc-if>/<sc-for> zerlegen */
  function parse(tpl) {
    const re = /<(\/?)(sc-if|sc-for)\b([^>]*)>/g
    const top = { kids: [] }
    const stack = [top]
    let last = 0
    let m
    while ((m = re.exec(tpl))) {
      const cur = stack[stack.length - 1]
      if (m.index > last) cur.kids.push(tpl.slice(last, m.index))
      last = re.lastIndex
      if (m[1]) {
        if (stack.length > 1) stack.pop()
      } else {
        const node = { tag: m[2], attrs: attrsOf(m[3]), kids: [] }
        cur.kids.push(node)
        stack.push(node)
      }
    }
    if (last < tpl.length) top.kids.push(tpl.slice(last))
    return top.kids
  }

  function attrsOf(text) {
    const out = {}
    const re = /([^\s"'<>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
    let m
    while ((m = re.exec(text))) out[m[1]] = m[2] !== undefined ? m[2] : m[3]
    return out
  }

  // ---------- Werte nachschlagen ----------

  const WHOLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/
  const HOLE = /\{\{\s*([^{}]+?)\s*\}\}/g

  /** scope: { vals, vars: { name: { value, path } } } – Pfad wie „faq.h1“, „t.label“, „$index“, true/false/Zahl */
  function lookup(scope, path) {
    if (path === 'true') return true
    if (path === 'false') return false
    if (path === 'null') return null
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path)
    const parts = path.split('.')
    let v
    if (Object.prototype.hasOwnProperty.call(scope.vars, parts[0])) v = scope.vars[parts[0]].value
    else v = scope.vals == null ? undefined : scope.vals[parts[0]]
    for (let i = 1; i < parts.length && v != null; i++) v = v[parts[i]]
    return v
  }

  /** Pfad ohne Schleifen-Namen: „t.pick“ in <sc-for list="{{ tabs }}" as="t"> beim 3. Eintrag -> „tabs.2.pick“ */
  function resolve(scope, path) {
    const parts = path.split('.')
    if (Object.prototype.hasOwnProperty.call(scope.vars, parts[0]) && scope.vars[parts[0]].path) return [scope.vars[parts[0]].path].concat(parts.slice(1)).join('.')
    return path
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const text = (v) => (v == null || v === false || v === true ? '' : esc(v))

  // ---------- Vorlage auswerten ----------

  const BOOL = { hidden: 1, disabled: 1, checked: 1, selected: 1, required: 1, readonly: 1, open: 1, multiple: 1, autofocus: 1 }
  const TAG = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g
  const ATTR = /\s+([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g

  function renderAttrs(src, scope) {
    return src.replace(ATTR, (all, name, dq, sq) => {
      const val = dq !== undefined ? dq : sq
      if (name.indexOf('hint-') === 0) return ''
      if (val === undefined || val.indexOf('{{') < 0) return all
      const whole = WHOLE.exec(val)
      if (/^on[A-Z]/.test(name)) return whole ? ' data-dc-on-' + name.slice(2).toLowerCase() + '="' + esc(resolve(scope, whole[1])) + '"' : ''
      if (whole) {
        const v = lookup(scope, whole[1])
        if (BOOL[name]) return v ? ' ' + name + '=""' : ''
        if (v == null) return ''
        return ' ' + name + '="' + esc(v) + '"'
      }
      return ' ' + name + '="' + val.replace(HOLE, (h, p) => text(lookup(scope, p))) + '"'
    })
  }

  function renderText(chunk, scope) {
    let out = ''
    let last = 0
    let m
    TAG.lastIndex = 0
    while ((m = TAG.exec(chunk))) {
      out += chunk.slice(last, m.index).replace(HOLE, (h, p) => text(lookup(scope, p)))
      out += '<' + m[1] + renderAttrs(m[2], scope) + (m[3] ? ' /' : '') + '>'
      last = TAG.lastIndex
    }
    return out + chunk.slice(last).replace(HOLE, (h, p) => text(lookup(scope, p)))
  }

  function renderNodes(nodes, scope) {
    let out = ''
    for (const n of nodes) {
      if (typeof n === 'string') out += renderText(n, scope)
      else if (n.tag === 'sc-if') {
        const w = WHOLE.exec(n.attrs.value || '')
        if (w ? lookup(scope, w[1]) : n.attrs.value) out += renderNodes(n.kids, scope)
      } else {
        const w = WHOLE.exec(n.attrs.list || '')
        const list = w ? lookup(scope, w[1]) : null
        const name = n.attrs.as || 'item'
        if (Array.isArray(list)) {
          const base = resolve(scope, w[1])
          list.forEach((item, i) => {
            const vars = Object.assign({}, scope.vars)
            vars[name] = { value: item, path: base + '.' + i }
            vars.$index = { value: i, path: '' }
            out += renderNodes(n.kids, { vals: scope.vals, vars })
          })
        }
      }
    }
    return out
  }

  /** Vorlage (Text oder schon zerlegt) mit den Werten aus renderVals() zu HTML */
  function render(tpl, vals) {
    return renderNodes(typeof tpl === 'string' ? parse(tpl) : tpl, { vals: vals || {}, vars: {} })
  }

  // ---------- Klasse, von der die Seiten-Logik erbt ----------

  class DCLogic {
    constructor(props) {
      this.props = props || {}
    }
    setState(patch) {
      this.state = Object.assign({}, this.state, typeof patch === 'function' ? patch(this.state || {}) : patch)
      if (this.__update) this.__update()
    }
    forceUpdate() {
      if (this.__update) this.__update()
    }
  }

  // ---------- Browser: Änderungen in die Seite übernehmen ----------

  function syncAttrs(o, n) {
    for (const a of Array.from(o.attributes)) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name)
    for (const a of Array.from(n.attributes)) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value)
  }

  /** Kinder von „alt“ an „neu“ angleichen, ohne unveränderte Elemente auszutauschen (Fokus, Zeiger-Fang, Bilder bleiben) */
  function morph(alt, neu) {
    let o = alt.firstChild
    let n = neu.firstChild
    while (n) {
      const nextN = n.nextSibling
      if (!o) alt.appendChild(n)
      else if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) {
        const nextO = o.nextSibling
        alt.replaceChild(n, o)
        o = nextO
      } else {
        if (o.nodeType === 1) {
          // Bereiche, die ein anderes Skript füllt (Testformular, Download-Angaben, vorbereitete Mail), bleiben unberührt
          if (!o.matches(KEEP)) {
            syncAttrs(o, n)
            morph(o, n)
          }
        } else if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue
        o = o.nextSibling
      }
      n = nextN
    }
    while (o) {
      const nextO = o.nextSibling
      alt.removeChild(o)
      o = nextO
    }
  }

  const KEEP = '[data-dc-static],[data-om-download],[data-om-release],[data-om-mailto]'
  const EVENTS = ['click', 'keydown', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'change', 'input']

  /** Seite starten: Logik-Klasse, Vorlage (Text) und das Element, in dem der vorab gebaute Inhalt steht */
  function mount(Component, tplText, el) {
    const tpl = parse(tplText)
    const inst = new Component({})
    let vals = {}
    const bound = new WeakMap()
    const bind = () => {
      for (const type of EVENTS) {
        for (const node of el.querySelectorAll('[data-dc-on-' + type + ']')) {
          const seen = bound.get(node) || {}
          if (seen[type]) continue
          seen[type] = true
          bound.set(node, seen)
          node.addEventListener(type, (e) => {
            const path = node.getAttribute('data-dc-on-' + type)
            const fn = path ? lookup({ vals, vars: {} }, path) : null
            if (typeof fn === 'function') fn(e)
          })
        }
      }
    }
    const update = () => {
      vals = inst.renderVals() || {}
      const box = document.createElement('template')
      box.innerHTML = render(tpl, vals)
      morph(el, box.content)
      bind()
    }
    inst.__update = update
    update()
    if (typeof inst.componentDidMount === 'function') inst.componentDidMount()
    return inst
  }

  // ---------- Website-Helfer ----------

  /** Download-Knöpfe: neuestes Release bei GitHub nachschlagen; ohne Antwort bleibt der Verweis auf die Release-Seite */
  function releases(repo) {
    const links = document.querySelectorAll('[data-om-download]')
    const notes = document.querySelectorAll('[data-om-release]')
    if (!links.length && !notes.length) return
    const en = (document.documentElement.lang || 'de').indexOf('en') === 0
    fetch('https://api.github.com/repos/' + repo + '/releases/latest', { headers: { accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((rel) => {
        if (!rel || !Array.isArray(rel.assets)) return
        const find = (ext) => rel.assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith(ext) && /^https:\/\/github\.com\//.test(a.browser_download_url || ''))
        const files = { mac: find('.dmg'), win: find('.exe') }
        const version = String(rel.tag_name || '').replace(/^v/, '')
        const size = (a) => Math.round(a.size / 1048576) + ' MB'
        for (const a of links) {
          const f = files[a.getAttribute('data-om-download')]
          if (f) a.setAttribute('href', f.browser_download_url)
        }
        for (const s of notes) {
          const kind = s.getAttribute('data-om-release')
          const f = files[kind]
          if (!f || !/^[\w.-]+$/.test(version)) continue
          const sys = kind === 'mac' ? (en ? 'for Macs with Apple silicon (M1 or newer)' : 'für Macs mit Apple-Chip (M1 und neuer)') : en ? 'for Windows' : 'für Windows'
          s.textContent = 'Version ' + version + ' · ' + size(f) + ' · ' + sys
        }
      })
      .catch(() => {})
  }

  /** „E-Mail vorbereiten“: Felder des Abschnitts in eine Mail an die Adresse des Verweises übernehmen */
  function mailto() {
    for (const a of document.querySelectorAll('[data-om-mailto]')) {
      a.addEventListener('click', () => {
        const box = a.closest('section') || document
        const val = (id) => (box.querySelector('#' + id) || {}).value || ''
        const en = (document.documentElement.lang || 'de').indexOf('en') === 0
        const yes = (box.querySelector('#f-test') || {}).checked
        const lines = en
          ? ['Institution: ' + val('f-hs'), 'Name: ' + val('f-name'), 'E-mail: ' + val('f-mail'), 'Number of seats: ' + val('f-n'), 'Trial version wanted: ' + (yes ? 'yes' : 'no')]
          : ['Einrichtung: ' + val('f-hs'), 'Name: ' + val('f-name'), 'E-Mail: ' + val('f-mail'), 'Anzahl Arbeitsplätze: ' + val('f-n'), 'Testversion gewünscht: ' + (yes ? 'ja' : 'nein')]
        const to = (a.getAttribute('href') || '').replace(/^mailto:/, '').split('?')[0]
        const subject = en ? 'OpenMol Plus: licence enquiry' : 'OpenMol Plus: Lizenz vormerken'
        a.setAttribute('href', 'mailto:' + to + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(lines.join('\n')))
      })
    }
  }

  root.DCLogic = DCLogic
  root.OpenMolSeite = { parse, render, mount, releases, mailto, DCLogic }
})(typeof globalThis !== 'undefined' ? globalThis : this)
