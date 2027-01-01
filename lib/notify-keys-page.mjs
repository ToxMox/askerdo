/* This PC's own page for notification keys, served on 127.0.0.1 alone: a key is typed here, sealed by
   the local server and sent on; the board's page has everything else. The editor commands are this PC's too. */
import { esc, literal, shell } from './notify-page.mjs';

const css = () => [
  '.nk-top { background: var(--card); border: 1px solid var(--line); border-radius: var(--r-card); padding: 16px 18px; margin: 0 0 16px; box-shadow: var(--shadow-card); }',
  '.nk-h { font-size: var(--fs-small); font-weight: 700; margin: 0 0 8px; text-transform: uppercase; letter-spacing: 0.16em; color: var(--ink-2); }',
  '.nk-row { display: flex; align-items: center; justify-content: space-between; gap: 8px 14px; flex-wrap: wrap; padding: 10px 0; border-top: 1px solid var(--line); }',
  '.nk-row:first-of-type { border-top: 0; }',
  '.nk-row > span { min-width: 0; overflow-wrap: anywhere; }',
  '.nk-row small, .nk-f small, .nk-note { color: var(--ink-2); font-size: var(--fs-small); }',
  '.nk-row small { display: block; }',
  '.nk-btns { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 14px 0 0; }',
  '.nk-btns a, .nk-row a { text-decoration: none; }',
  '.nk-go { background: var(--teal); border-color: var(--teal); color: #04131d; }',
  '.nk-go:hover { color: #04131d; border-color: var(--teal); filter: brightness(1.08); }',
  '.nf-b:disabled { opacity: 0.6; cursor: default; }',
  '.nk-f { display: flex; flex-direction: column; gap: 5px; margin: 12px 0 0; max-width: 520px; color: var(--ink); font-weight: 600; }',
  '.nk-f small { font-weight: 400; }',
  '.nk-f input, .nk-f textarea { font: inherit; font-weight: 400; width: 100%; box-sizing: border-box; color: var(--ink);'
    + ' background: var(--card-flat); border: 1px solid var(--line-2); border-radius: var(--r-ctl); padding: 7px 10px; }',
  '.nk-f textarea { font-family: var(--font-mono); resize: vertical; }',
  /* a list of headers is masked as a password field is */
  '.nk-f .nk-mask { -webkit-text-security: disc; }',
  '.nk-note { margin: 12px 0 0; max-width: 70ch; }',
  '.nk-changed { margin: 14px 0 0; padding: 12px 14px; border: 1px solid var(--red-line); border-radius: var(--r-tile); max-width: 70ch; }',
  '.nk-changed code { font-family: var(--font-mono); color: var(--ink); }',
  '.nk-changed p { margin: 0 0 8px; }',
].join('\n  ');

/* Drawn from the board's own table of kinds, so a kind or a field added there needs nothing here. */
const SCRIPT = `(function () {
  /* inside another page's frame a press would not be the user's own */
  if (window.top !== window.self) return;
  var box = document.getElementById("nk");
  var err = document.getElementById("nk-err");
  var q = new URLSearchParams(location.search);
  var state = null;
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = String(text);
    return e;
  }
  function link(words, query, cls) {
    var a = el("a", cls || "nf-b", words);
    a.href = location.pathname + query;
    return a;
  }
  function kindOf(k) { return state.kinds.filter(function (x) { return x.kind === k; })[0] || null; }
  function ask(url, body) {
    return fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { headers: { Accept: "application/json" } })
      .then(function (r) {
        return r.json().then(function (j) { return { ok: r.ok, body: j }; }, function () { return { ok: false, body: {} }; });
      }, function () { return { ok: false, body: { error: "this PC's local server did not answer" } }; });
  }
  function sentence(s) { s = String(s || "it was refused"); return s.charAt(0).toUpperCase() + s.slice(1).replace(/\\.$/, "") + "."; }

  function field(f, has) {
    var lab = el("label", "nk-f");
    lab.appendChild(el("span", "", f.label + (f.required ? "" : " (optional)")));
    var input;
    if (f.type === "headers" || f.type === "template") {
      input = el("textarea");
      input.rows = 3;
      if (f.secret) input.className = "nk-mask";
    } else {
      input = el("input");
      input.type = f.secret ? "password" : "text";
      if (!f.secret) input.value = f.def || "";
    }
    if (f.secret) { input.setAttribute("autocomplete", "new-password"); if (has) input.placeholder = "saved: leave empty to keep it"; }
    input.name = f.key;
    input.spellcheck = false;
    lab.appendChild(input);
    if (f.hint) lab.appendChild(el("small", "", f.hint));
    return lab;
  }
  function headers(text) {
    var h = {};
    text.split(/\\r?\\n/).forEach(function (line) {
      var at = line.indexOf(":");
      if (!line.trim()) return;
      if (at <= 0) throw new Error("each header line is Name: value");
      h[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    });
    return h;
  }

  function form(k, place, only) {
    var f = el("form", "nk-top");
    f.setAttribute("autocomplete", "off");
    f.appendChild(el("h2", "nk-h", place ? "Keys of " + place.name : "Add " + k.label));
    if (!place) {
      var name = field({ key: "name", label: "Name", type: "text", required: true, def: k.label });
      name.querySelector("input").maxLength = 40;
      f.appendChild(name);
    }
    k.fields.forEach(function (x) {
      /* a choice has its default, and the board's page sets it */
      if (x.type === "choice" || (place && !x.secret)) return;
      f.appendChild(field(x, !!(place && place.keys[x.key] && place.keys[x.key].set)));
    });
    f.appendChild(el("p", "nk-note", "This PC encrypts what you type for the board before it sends it. No page shows it again."));
    var changed = el("div");
    f.appendChild(changed);
    var bt = el("div", "nk-btns");
    var go = el("button", "nf-b nk-go", place ? "Save" : "Add " + k.label);
    go.type = "submit";
    bt.appendChild(go);
    bt.appendChild(link("Cancel", ""));
    f.appendChild(bt);
    f.addEventListener("submit", function (ev) { ev.preventDefault(); send(""); });
    function send(accept) {
      err.textContent = "";
      changed.textContent = "";
      var body = place ? { op: "replace", id: place.id, keys: {} } : { op: "add", place: { kind: k.kind, name: f.elements.name.value }, keys: {} };
      if (accept) body.accept = accept;
      try {
        k.fields.forEach(function (x) {
          var i = f.elements[x.key];
          if (!i) return;
          if (!x.secret) { body.place[x.key] = i.value; return; }
          if (i.value.trim()) body.keys[x.key] = x.type === "headers" ? headers(i.value) : i.value;
        });
      } catch (e) { err.textContent = sentence(e.message); return; }
      go.disabled = true;
      ask(NK.api, body).then(function (out) {
        if (out.ok) { location.href = NK.board + "?edit=" + encodeURIComponent(out.body.id); return; }
        go.disabled = false;
        if (out.body.changed) return warn(out.body.changed);
        err.textContent = sentence(out.body.error);
      });
    }
    /* the one thing a listener on the network could not do and someone changing its traffic could */
    function warn(c) {
      var w = el("div", "nk-changed");
      w.setAttribute("role", "alert");
      w.appendChild(el("p", "", "Nothing was sent: the board's own key is not the one this PC knows. That is right if the board was moved or set up again, or if its key setting was changed. If none of that happened, something else may be answering at the board's address."));
      var p = el("p", "", "This PC knows ");
      p.appendChild(el("code", "", c.was));
      p.appendChild(document.createTextNode(", the board now says "));
      p.appendChild(el("code", "", c.now));
      w.appendChild(p);
      var b = el("button", "nf-b", "It is right, send it");
      b.type = "button";
      b.addEventListener("click", function () { send(c.now); });
      w.appendChild(b);
      changed.appendChild(w);
      b.focus();
    }
    box.appendChild(f);
    var first = (only && f.elements[only]) || f.querySelector('input[type="password"]') || f.querySelector("input, textarea");
    if (first) first.focus();
  }

  function list() {
    var s = el("section", "nk-top");
    s.appendChild(el("h2", "nk-h", "Keys"));
    if (state.problem) s.appendChild(el("p", "lab-err", sentence("the board cannot use keys now: " + state.problem)));
    if (!state.places.length) s.appendChild(el("p", "nk-note", "The board has no places yet, so notifications reach the popup alone."));
    state.places.forEach(function (p) {
      var k = kindOf(p.kind);
      if (!k) return;
      var r = el("div", "nk-row");
      var n = el("span", "", p.name);
      n.appendChild(el("small", "", k.fields.filter(function (f) { return f.secret; }).map(function (f) {
        var has = p.keys[f.key] || {};
        return f.label + (has.again ? " must be entered again" : has.set ? " saved" : " not set");
      }).join(", ")));
      r.appendChild(n);
      r.appendChild(link("Enter or replace", "?place=" + encodeURIComponent(p.id)));
      s.appendChild(r);
    });
    var add = el("div", "nk-btns");
    add.appendChild(el("span", "nk-note", "Add a place"));
    add.lastChild.style.margin = "0";
    state.kinds.forEach(function (k) { add.appendChild(link(k.label, "?add=" + encodeURIComponent(k.kind))); });
    s.appendChild(add);
    box.appendChild(s);
  }

  function draw(out) {
    box.textContent = "";
    if (!out.ok) {
      err.textContent = sentence(out.body.error || "the board did not answer");
      return;
    }
    state = out.body;
    var k = kindOf(q.get("add"));
    var p = state.places.filter(function (x) { return x.id === q.get("place"); })[0];
    if (p && kindOf(p.kind)) return form(kindOf(p.kind), p, q.get("field"));
    if (k) return form(k, null, "");
    return list();
  }
  ask(NK.api).then(draw);

  /* the editor commands, this PC's own: one save per field, painted from the answer */
  var file = document.getElementById("nk-ed-file");
  var folder = document.getElementById("nk-ed-folder");
  var said = document.getElementById("nk-ed-said");
  function paint(s) {
    var ed = (s && s.editor) || {};
    file.value = typeof ed.file === "string" ? ed.file : "";
    folder.value = typeof ed.folder === "string" ? ed.folder : "";
    if (s && typeof s.alertsMuted === "boolean") document.getElementById("nk-mute").hidden = !s.alertsMuted;
  }
  function save(editor) {
    ask(NK.api + "/pc", { editor: editor }).then(function (out) {
      said.textContent = out.ok ? "Saved." : sentence(out.body.error);
      if (out.ok) paint(out.body);
    });
  }
  file.addEventListener("change", function () { save({ file: file.value }); });
  folder.addEventListener("change", function () { save({ folder: folder.value }); });
  ask(NK.api + "/pc").then(function (out) { if (out.ok) paint(out.body); });
}());`;

/* meta: { base, boardPage, mac, version }. base is /keys/<key>, where the page, its api (keysRoutes) and its
   assets are; boardPage is the board's own address of its Notifications page. No key and no place reaches this renderer. */
export function renderNotifyKeys(meta) {
  const m = meta || {};
  const board = String(m.boardPage || '');
  const base = String(m.base || '');
  const script = 'var NK = ' + literal({ api: base + '/api', board }) + ';\n' + SCRIPT;
  return shell(base + '/assets', 'AskerDo keys and editor', css())
    + '<header class="board-head">\n<h1>keys and editor</h1>\n'
    + '<p class="lede">The keys your board sends notifications with are typed here, on your own PC, and go to the board encrypted. '
    + 'Everything else about notifications is on the board\'s page.</p>\n'
    + '<p class="lab-ctl"><a href="' + esc(board) + '">Open the board\'s Notifications page</a></p>\n</header>\n'
    + '<main class="lab-main">\n<p class="lab-err" id="nk-err" role="alert"></p>\n'
    + '<p class="nf-mute" id="nk-mute" role="status" hidden>This Mac\'s alert volume is at zero, so no popup makes a sound. Turn it up in System Settings, Sound, under Sound Effects.</p>\n'
    + '<div id="nk"></div>\n'
    + '<section class="nk-top">\n<h2 class="nk-h">Editor on this PC</h2>\n<div class="nf-ed">'
    + '<label>a file <input type="text" id="nk-ed-file" spellcheck="false" autocomplete="off" autocapitalize="off"></label>'
    + '<label>a folder <input type="text" id="nk-ed-folder" spellcheck="false" autocomplete="off" autocapitalize="off"></label></div>\n'
    + '<p class="nk-note">What a linked file or folder opens in: a web-style address or a command line. {path}, {line} and {col} are filled in. '
    + 'The defaults are <code>vscode://file/{path}:{line}:{col}</code> and <code>vscode://file/{path}/</code>. A command line names its program in full, as in '
    + (m.mac ? '<code>"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" {path}</code>' : '<code>"C:/Program Files/Microsoft VS Code/Code.exe" {path}</code>')
    + '. Empty means no editor opens. <span id="nk-ed-said" role="status"></span></p>\n</section>\n</main>\n'
    + (m.version ? '<p class="nf-foot">AskerDo ' + esc(m.version) + '</p>\n' : '')
    + '<script>\n' + script + '\n</script>\n</body></html>\n';
}
