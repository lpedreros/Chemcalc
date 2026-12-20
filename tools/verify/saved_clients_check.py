"""Saved clients and boats in the Pro estimator: the REAL testing/auth.js, estimate.js, materials_library.js, clients.js and
global-account-modal.js run in headless Chrome/Edge against a fake Supabase client that keeps the clients and client_boats tables
in memory and records every call. Nothing touches a live database; nobody signs in.

    python tools/verify/saved_clients_check.py                       checks (exit 1 on any failure)
    python tools/verify/saved_clients_check.py --only NAME            runs one scenario function (for example scenario_estimate_links)
    python tools/verify/saved_clients_check.py --baseline TREE       also compares the save requests made with the tables missing against another tree (the site as it was before)

Covers: the field and the list are absent for a guest and a free user and present for Pro; finding a client by company, name,
phone and email; choosing a client fills the five client fields; one boat fills by itself, several show in the list; saving an
estimate creates a client and a boat, then updates them (never a second copy), a client matched by the rule is updated, a client
save that fails leaves the estimate saved and shows the failure line; New Estimate clears the ids and loading an estimate restores
them; the Saved Clients section adds, edits and deletes clients and boats; with the tables missing or unreachable all of it is
hidden and saving an estimate sends the same requests as before. DevTools port 9381.
"""
import sys
sys.dont_write_bytecode = True
import http.server, json, re, sys, threading, time

import save_in_place_check as sip
from batch_1212_check import BLOCK
from common import SITE

sip.PORT = 9381

FAKE = r"""
(() => {
  const cfg = %s;
  const st = window.__mock = { user: cfg.user, profile: cfg.profile, clients: cfg.clients, boats: cfg.boats, estimates: [], calls: [], next: 1, mode: cfg.mode, failClients: false, failBoats: false, hold: null };
  if (cfg.hold) st.hold = new Promise(r => { st.release = r; });
  window.__errs = []; window.__alerts = [];
  window.addEventListener('error', e => window.__errs.push('error: ' + e.message));
  window.addEventListener('unhandledrejection', e => window.__errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  const ce = console.error; console.error = function () { window.__errs.push('console.error: ' + Array.from(arguments).join(' ')); return ce.apply(console, arguments); };
  window.alert = m => { window.__alerts.push(String(m)); };
  window.__confirms = []; window.confirm = m => { window.__confirms.push(String(m)); return true; };
  const session = () => st.user ? { user: st.user, access_token: 't', expires_at: 4102444800 } : null;
  const stamp = () => new Date(Date.UTC(2026, 5, 1, 0, 0, st.next++)).toISOString();
  function query(table) {
    const q = { table, op: 'select', filters: [], payload: null, single: false };
    const api = {
      select() { return api; }, eq(k, v) { q.filters.push([k, v]); return api; }, order() { return api; }, limit() { return api; }, not() { return api; },
      single() { q.single = true; return api; },
      insert(p) { q.op = 'insert'; q.payload = p; return api; }, update(p) { q.op = 'update'; q.payload = p; return api; }, delete() { q.op = 'delete'; return api; },
      then(res, rej) { return Promise.resolve().then(() => (st.hold && q.table === 'clients' && q.op === 'select') ? st.hold.then(() => run(q)) : run(q)).then(res, rej); }
    };
    return api;
  }
  const copy = o => JSON.parse(JSON.stringify(o));
  function run(q) {
    st.calls.push({ table: q.table, op: q.op, payload: q.payload ? copy(q.payload) : null, filters: q.filters.slice(), single: q.single });
    const f = k => { const x = q.filters.find(a => a[0] === k); return x ? x[1] : undefined; };
    if (q.table === 'profiles') return { data: st.profile, error: null };
    if (q.table === 'clients' || q.table === 'client_boats') {
      if (st.mode === 'missing') return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public." + q.table + "' in the schema cache" } };
      if (st.mode === 'network') throw new TypeError('Failed to fetch');
      const rows = q.table === 'clients' ? st.clients : st.boats;
      if (q.op === 'select') return { data: rows.map(copy), error: null };
      if ((st.failClients || (st.failBoats && q.table === 'client_boats')) && q.op !== 'delete') return { data: null, error: { message: 'boom: write failed' } };
      if (q.op === 'insert') {
        const row = Object.assign({ id: (q.table === 'clients' ? 'c' : 'b') + (st.next++), user_id: st.user.id, created_at: stamp(), updated_at: stamp() }, q.payload);
        rows.push(row);
        return { data: q.single ? copy(row) : [copy(row)], error: null };
      }
      if (q.op === 'update') {
        const row = rows.find(r => r.id === f('id'));
        if (!row) return { data: null, error: { message: 'no row' } };
        Object.assign(row, q.payload, { updated_at: stamp() });
        return { data: copy(row), error: null };
      }
      if (q.op === 'delete') {
        const i = rows.findIndex(r => r.id === f('id'));
        if (i > -1) rows.splice(i, 1);
        if (q.table === 'clients') for (let k = st.boats.length - 1; k >= 0; k--) if (st.boats[k].client_id === f('id')) st.boats.splice(k, 1);
        return { data: null, error: null };
      }
    }
    if ((q.table === 'custom_materials' || q.table === 'user_task_templates') && q.op === 'insert') {
      const row = Object.assign({ id: 'm' + (st.next++) }, q.payload); return { data: q.single ? row : [row], error: null };
    }
    if (q.table === 'estimates') {
      if (q.op === 'insert') { const row = Object.assign({ id: 'E' + (st.next++) }, q.payload); st.estimates.push(row); return { data: q.single ? row : [row], error: null }; }
      if (q.op === 'update') {
        const hits = st.estimates.filter(r => q.filters.every(([k, v]) => k === 'estimate_data->>loggedAt' ? (r.estimate_data || {}).loggedAt === v : r[k] === v));
        if (q.filters.some(a => a[0] === 'estimate_data->>loggedAt')) { hits.forEach(r => Object.assign(r, copy(q.payload))); return { data: hits.map(copy), error: null }; }
        const row = st.estimates.find(r => r.id === f('id'));
        if (row) { Object.assign(row, copy(q.payload)); return { data: [copy(row)], error: null }; }
        return { data: [Object.assign({ id: f('id') }, q.payload)], error: null };
      }
      return { data: q.single ? null : [], error: null };
    }
    return { data: q.single ? null : [], error: null };
  }
  const client = {
    auth: { getSession: async () => ({ data: { session: session() }, error: null }), getUser: async () => ({ data: { user: st.user }, error: null }),
            onAuthStateChange: cb => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({ error: null }) },
    from: query,
    functions: { invoke: async () => ({ data: {}, error: null }) },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) }
  };
  Object.defineProperty(window, 'supabase', { configurable: true, get() { return { createClient: () => client }; }, set() {} });
})();
"""

USER = sip.USER
CLIENTS = [
    {"id": "c-smith", "user_id": USER["id"], "company": "Smith Marine", "first_name": "Jane", "last_name": "Smith", "phone": "(555) 111-2222", "email": "jane@smith.test", "created_at": "2026-01-01T00:00:01Z"},
    {"id": "c-lee", "user_id": USER["id"], "company": None, "first_name": "Tom", "last_name": "Lee", "phone": "(555) 222-3333", "email": "tom@lee.test", "created_at": "2026-01-01T00:00:02Z"},
    {"id": "c-harbor", "user_id": USER["id"], "company": "Harbor Yachts", "first_name": None, "last_name": None, "phone": None, "email": None, "created_at": "2026-01-01T00:00:03Z"},
]
BOATS = [
    {"id": "b-aqua", "client_id": "c-smith", "user_id": USER["id"], "name": "Aqua", "make": "Sea Ray", "model": "320", "number": "S1", "year": "2019", "hin": "ABC123", "created_at": "2026-01-01T00:00:04Z"},
    {"id": "b-wave", "client_id": "c-lee", "user_id": USER["id"], "name": "Wave", "make": "Boston Whaler", "model": "270", "number": "W2", "year": "2015", "hin": "", "created_at": "2026-01-01T00:00:05Z"},
    {"id": "b-reef", "client_id": "c-lee", "user_id": USER["id"], "name": "Reef", "make": "Grady White", "model": "306", "number": None, "year": None, "hin": "GW306", "created_at": "2026-01-01T00:00:06Z"},
]
FREE = sip.FREE
PRO = sip.PRO
CLIENT_IDS = ["clientCompany", "clientFirst", "clientLast", "clientPhone", "clientEmail"]
BOAT_IDS = ["boatName", "boatMake", "boatModel", "boatNumber", "boatYear", "boatHIN"]

results = []


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + label + ("" if ok or detail == "" else " -- " + str(detail)[:260]))


class Page:
    def __init__(self, base, user=USER, profile=PRO, mode="ok", clients=CLIENTS, boats=BOATS, path="/estimate.html", block=(), hold=False):
        self.br = sip.Browser(width=1280, height=900)
        self.thrown = []
        read = self.br.ws._msg

        def spy():
            m = read()
            if m.get("method") == "Runtime.exceptionThrown":
                d = m["params"]["exceptionDetails"]
                self.thrown.append(((d.get("exception") or {}).get("description") or d.get("text") or "")[:160])
            return m
        self.br.ws._msg = spy
        self.br.ws.call("Network.enable"); self.br.ws.call("Network.setBlockedURLs", {"urls": BLOCK + ["*ipapi.co*", "*cdn.botpress*"] + list(block)})
        cfg = {"user": user, "profile": profile, "mode": mode, "clients": json.loads(json.dumps(clients)), "boats": json.loads(json.dumps(boats)), "hold": hold}
        self.br.open(base + path, FAKE % json.dumps(cfg))
        time.sleep(0.8)

    def ev(self, expr, wait=False):
        return self.br.ev(expr, wait)

    def calls(self, table=None, op=None):
        return [c for c in self.ev("window.__mock.calls") if (table is None or c["table"] == table) and (op is None or c["op"] == op)]

    def clear(self):
        self.ev("window.__mock.calls.length = 0; window.__alerts.length = 0; window.__confirms.length = 0; 1")

    def setf(self, **values):
        for k, v in values.items():
            self.ev("(() => { const e = document.getElementById(%s); e.value = %s; e.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()" % (json.dumps(k), json.dumps(v)))

    def val(self, *ids):
        return self.ev("[%s].map(i => document.getElementById(i).value)" % ",".join(json.dumps(i) for i in ids))

    def find(self, text):
        self.ev("(() => { const e = document.getElementById('savedClientSearch'); e.focus(); e.value = %s; e.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()" % json.dumps(text))
        return self.ev("Array.from(document.querySelectorAll('.saved-client-find .lib-typeahead-item')).filter(l => l.parentNode.style.display === 'block').map(l => l.querySelector('.lib-ta-name').textContent)")

    def pick(self, label):
        self.ev("(() => { const li = Array.from(document.querySelectorAll('.saved-client-find .lib-typeahead-item')).find(l => l.querySelector('.lib-ta-name').textContent === %s); li.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true})); return 1; })()" % json.dumps(label))

    def save(self, wait=1.0):
        self.ev("proSaveDraft(); 1"); time.sleep(wait)

    def status(self):
        return self.ev("(() => { const e = document.getElementById('savedClientStatus'); return e ? [e.textContent, e.className] : null; })()")

    def boat_field(self):
        return self.ev("(() => { const e = document.getElementById('savedBoatSearch'); return e ? { value: e.value, placeholder: e.placeholder } : null; })()")

    def boat_list(self, text=None):
        """Focus the Saved boats field (or type text in it) and return the names listed under it, top to bottom."""
        self.ev("(() => { const e = document.getElementById('savedBoatSearch'); e.value = %s; e.dispatchEvent(new Event(%s, {bubbles: true})); return 1; })()"
                % (json.dumps(text or ""), json.dumps("input" if text else "focus")))
        return self.ev("Array.from(document.querySelectorAll('#savedBoatRow .lib-typeahead-item')).filter(l => l.parentNode.style.display === 'block').map(l => l.querySelector('.lib-ta-name').textContent)")

    def pick_boat(self, label):
        return self.ev("(() => { const li = Array.from(document.querySelectorAll('#savedBoatRow .lib-typeahead-item')).find(l => l.querySelector('.lib-ta-name').textContent === %s); li.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true})); return 1; })()" % json.dumps(label))

    def errors(self):
        self.ev("1")
        # the fake answers task presets and affiliate links with nothing, which the site reports on the console
        return [e for e in self.thrown + (self.ev("window.__errs") or []) if not re.search(r"Failed to load (task presets|affiliate links) from Supabase", e)]

    def close(self):
        self.br.close()


def present(p):
    return p.ev("[!!document.getElementById('savedClientSearch'), !!document.getElementById('savedBoatSearch'), "
                "!(document.getElementById('acctClients') || {classList: {contains: () => true}}).classList.contains('d-none')]")


def scenario_visibility(base):
    for label, kw in (("a guest", dict(user=None, profile=None)), ("a free user", dict(profile=FREE))):
        p = Page(base, **kw)
        try:
            check("%s: no Find a saved client field, no Saved boats field, Saved Clients section hidden" % label, present(p) == [False, False, False], present(p))
            check("%s: no request to the clients tables" % label, not p.calls("clients") and not p.calls("client_boats"), p.calls("clients"))
            check("%s: no errors on the page" % label, not p.errors(), p.errors())
        finally:
            p.close()
    p = Page(base)
    try:
        p.ev("openAccountModal(); 1"); time.sleep(0.4)
        check("a Pro user: the two fields and the Saved Clients section are present", present(p) == [True, True, True], present(p))
        check("a Pro user: the field is labelled and placed above Company Name",
              p.ev("(() => { const l = document.querySelector('label[for=savedClientSearch]'); const c = document.getElementById('clientCompany');"
                   " return l.textContent === 'Find a saved client' && !!(l.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)"
                   " && document.getElementById('savedClientSearch').placeholder === 'Type a name, company, phone or email'; })()"))
        check("a Pro user: the field is labelled Saved boats and has its placeholder and sits inside the Vessel Information card",
              p.ev("(() => { const l = document.querySelector('label[for=savedBoatSearch]'); return l.textContent === 'Saved boats' && !!l.closest('#vesselInfoCard') && document.getElementById('savedBoatSearch').placeholder === 'Type a HIN, name, number, make or model'; })()"))
        check("a Pro user: the Saved Clients heading carries the Pro badge and lists the three clients",
              p.ev("(() => { const h = document.querySelector('#acctClients .acct-section-title'); return h.textContent.trim() === 'Saved Clients Pro' && document.querySelectorAll('#clientsList .client-item').length === 3; })()"))
        p.br.ws.call("Emulation.setEmulatedMedia", {"media": "print"})
        shown = p.ev("['savedClientFindRow', 'savedBoatRow'].map(id => getComputedStyle(document.getElementById(id)).display)")
        p.br.ws.call("Emulation.setEmulatedMedia", {"media": ""})
        check("a Pro user: the Find a saved client row and the Saved boats row do not print", shown == ["none", "none"], shown)
        check("a Pro user: no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def scenario_find_and_fill(base):
    p = Page(base)
    try:
        want = {"smith marine": ["Smith Marine"], "TOM": ["Tom Lee"], "lee": ["Tom Lee"], "2223333": ["Tom Lee"], "(555) 111": ["Smith Marine"],
                "jane smith": ["Smith Marine"], "LEE.test": ["Tom Lee"], "harbor": ["Harbor Yachts"], "zzz": [], "": []}
        got = {q: p.find(q) for q in want}
        check("typing finds a client by company, first name, last name, full name, phone digits and email (and nothing for no match)", got == want, got)
        p.find("jane")
        p.pick("Smith Marine")
        check("choosing a client fills the five client fields", p.val(*CLIENT_IDS) == ["Smith Marine", "Jane", "Smith", "(555) 111-2222", "jane@smith.test"], p.val(*CLIENT_IDS))
        check("a client with one boat: the boat fills in by itself", p.val(*BOAT_IDS) == ["Aqua", "Sea Ray", "320", "S1", "2019", "ABC123"] and p.boat_field()["value"] == "Aqua - Sea Ray 320", [p.val(*BOAT_IDS), p.boat_field()])
        check("the estimate is linked to the client and boat", p.ev("savedClientIds()") == {"clientId": "c-smith", "boatId": "b-aqua"}, p.ev("savedClientIds()"))
        p.find("tom"); p.pick("Tom Lee")
        f = p.boat_field()
        listed = p.boat_list()
        check("a client with two boats: the field is empty, focusing it lists both boats newest first, vessel fields not touched",
              f == {"value": "", "placeholder": "Type a HIN, name, number, make or model"} and listed == ["Reef - Grady White 306", "Wave - Boston Whaler 270"]
              and p.val(*BOAT_IDS) == ["Aqua", "Sea Ray", "320", "S1", "2019", "ABC123"], [f, listed, p.val(*BOAT_IDS)])
        p.pick_boat("Reef - Grady White 306")
        check("choosing a boat fills the six vessel fields and links it", p.val(*BOAT_IDS) == ["Reef", "Grady White", "306", "", "", "GW306"] and p.ev("savedClientIds()") == {"clientId": "c-lee", "boatId": "b-reef"}
              and p.boat_field()["value"] == "Reef - Grady White 306", [p.val(*BOAT_IDS), p.ev("savedClientIds()")])
        p.find("harbor"); p.pick("Harbor Yachts")
        f = p.boat_field()
        check("a client with no boats: the field says 'No saved boats for this client yet' and lists nothing", f == {"value": "", "placeholder": "No saved boats for this client yet"} and p.boat_list() == [], [f, p.boat_list()])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def fill_new(p):
    p.setf(clientCompany="Reed Marine", clientFirst="Dana", clientLast="Reed", clientPhone="5551230000", clientEmail="dana@reed.test",
           boatName="Mist", boatMake="Regal", boatModel="2800", boatNumber="R7", boatYear="2018", boatHIN="HIN77")


def scenario_save(base):
    p = Page(base, clients=[], boats=[])
    try:
        fill_new(p); p.clear(); p.save()
        num = p.ev("document.getElementById('estimateNumber').value")
        check("saving a new estimate: the estimate is inserted once and the existing alert is the only alert", len(p.calls("estimates", "insert")) == 1 and p.ev("window.__alerts") == ["Estimate saved: " + num], p.ev("window.__alerts"))
        ci, bi = p.calls("clients", "insert"), p.calls("client_boats", "insert")
        check("...the client is created with the five details", len(ci) == 1 and ci[0]["payload"] == {"company": "Reed Marine", "first_name": "Dana", "last_name": "Reed", "phone": "(555) 123-0000", "email": "dana@reed.test"}, ci)
        cid = p.ev("window.__mock.clients[0] && window.__mock.clients[0].id")
        check("...the boat is created under that client with the six details", len(bi) == 1 and bi[0]["payload"] == {"name": "Mist", "make": "Regal", "model": "2800", "number": "R7", "year": "2018", "hin": "HIN77", "client_id": cid}, bi)
        check("...the status line says 'Client saved.' and the estimate is linked", p.status()[0] == "Client saved." and "lib-ok" in p.status()[1] and p.ev("savedClientIds().clientId") == cid, [p.status(), p.ev("savedClientIds()")])
        check("...the estimate's estimate_data on this first save has no ids yet", "clientId" not in p.calls("estimates", "insert")[0]["payload"]["estimate_data"])

        p.clear(); p.setf(clientPhone="5559990000"); p.save()
        est = (p.calls("estimates", "update") + p.calls("estimates", "insert"))
        check("the next save after an edit: the same client is updated, not copied", len(p.calls("clients", "insert")) == 0 and len(p.calls("clients", "update")) == 1
              and ["id", cid] in p.calls("clients", "update")[0]["filters"] and p.calls("clients", "update")[0]["payload"]["phone"] == "(555) 999-0000", p.calls("clients"))
        check("...the unchanged boat is not written again", not p.calls("client_boats", "insert") and not p.calls("client_boats", "update"), p.calls("client_boats"))
        check("...the saved estimate carries clientId and boatId inside estimate_data", est and est[0]["payload"]["estimate_data"].get("clientId") == cid and est[0]["payload"]["estimate_data"].get("boatId") == p.ev("savedClientIds().boatId"), est and sorted(est[0]["payload"]["estimate_data"])[:6])
        check("...and only estimate_data gains keys: the estimate row has the same columns as any save", sorted(est[0]["payload"]) == sorted(["company_name", "estimate_number", "estimate_name", "valid_until", "customer_first", "customer_last", "customer_phone", "customer_email", "boat_name", "boat_make", "boat_model", "hin", "materials_total", "paint_total", "labor_total", "grand_total", "hourly_rate", "estimate_data", "notes"]), sorted(est[0]["payload"]))
        p.clear(); p.setf(boatModel="2900"); p.save()
        check("an edited boat is updated in place, the client is not written", len(p.calls("client_boats", "update")) == 1 and not p.calls("client_boats", "insert") and not p.calls("clients", "update") and not p.calls("clients", "insert"), [(c["table"], c["op"]) for c in p.calls()])
        check("one client and one boat in the table after three saves", p.ev("[window.__mock.clients.length, window.__mock.boats.length]") == [1, 1], p.ev("[window.__mock.clients.length, window.__mock.boats.length]"))
        p.ev("restoreSavedClientIds(savedClientIds().clientId, null); 1")
        p.clear(); p.setf(boatName="Mist II", boatModel="3000", boatHIN="HIN78"); p.save()
        check("a second boat for the same client is added under it", len(p.calls("client_boats", "insert")) == 1 and p.ev("window.__mock.boats.length") == 2 and p.ev("window.__mock.boats[1].client_id") == cid, p.calls("client_boats"))
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def scenario_rule_and_failure(base):
    p = Page(base)
    try:
        p.ev("loadDraft(%s, 'E-old')" % json.dumps({"estimateNumber": "TE-1", "estimateDate": "10/07/2026", "estimateValidUntil": "10/17/2026", "hourlyRate": "100", "clientCompany": "Lee Marine",
                                                      "clientFirst": "tom", "clientLast": "LEE", "clientPhone": "555-222-3333", "clientEmail": "", "boatName": "Wave", "boatMake": "boston whaler", "boatModel": "270",
                                                      "boatNumber": "W2", "boatYear": "2015", "boatHIN": "", "materials": [], "tasks": []}))
        check("an estimate with no clientId links to nothing", p.ev("savedClientIds()") == {"clientId": "", "boatId": ""})
        p.clear(); p.save()
        check("a client matched by the rule (names and phone digits) is updated, not duplicated", not p.calls("clients", "insert") and len(p.calls("clients", "update")) == 1 and ["id", "c-lee"] in p.calls("clients", "update")[0]["filters"]
              and p.calls("clients", "update")[0]["payload"]["company"] == "Lee Marine", p.calls("clients"))
        check("...the boat matched by name, make and model is left alone, and the estimate is linked", not p.calls("client_boats", "insert") and p.ev("savedClientIds()") == {"clientId": "c-lee", "boatId": "b-wave"}, [p.calls("client_boats"), p.ev("savedClientIds()")])
        check("...three clients and three boats remain", p.ev("[window.__mock.clients.length, window.__mock.boats.length]") == [3, 3])

        p.ev("window.__mock.failClients = true; 1"); p.clear()
        p.setf(clientFirst="Newcomer", clientLast="Person", clientPhone="5550000000", clientEmail="", clientCompany="")
        p.ev("clearSavedClientIds(); 1"); p.save()
        num = p.ev("document.getElementById('estimateNumber').value")
        check("a client save that fails: the estimate is still saved and the existing alert still shows", len(p.calls("estimates", "update")) == 1 and p.ev("window.__alerts") == ["Estimate saved: " + num], [p.calls("estimates"), p.ev("window.__alerts")])
        check("...the failure line is shown", p.status()[0] == "Estimate saved. The client could not be saved; save again to retry." and "lib-error" in p.status()[1], p.status())
        check("...nothing was added to the tables", p.ev("[window.__mock.clients.length, window.__mock.boats.length]") == [3, 3])
        p.ev("window.__mock.failClients = false; 1"); p.clear(); p.save()
        check("saving again retries and succeeds", len(p.calls("clients", "insert")) == 1 and p.status()[0] == "Client saved.", [p.calls("clients"), p.status()])
        p.clear(); p.ev("clearSavedClientIds(); 1"); p.setf(clientCompany="", clientFirst="", clientLast="", clientPhone="", clientEmail="", boatName="", boatMake="", boatModel="", boatNumber="", boatYear="", boatHIN=""); p.save()
        check("an estimate with nothing in the client card writes no client and no boat", len(p.calls("estimates", "update")) == 1 and not p.calls("clients") and not p.calls("client_boats"), [(c["table"], c["op"]) for c in p.calls()])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def scenario_new_and_load(base):
    p = Page(base)
    try:
        p.find("tom"); p.pick("Tom Lee")
        check("a client is chosen", p.ev("savedClientIds().clientId") == "c-lee" and p.ev("'clientId' in collectEstimateData()"))
        p.ev("newEstimate(); 1")
        check("New Estimate clears the ids and both search fields", p.ev("savedClientIds()") == {"clientId": "", "boatId": ""} and p.ev("document.getElementById('savedClientSearch').value") == ""
              and p.boat_field() == {"value": "", "placeholder": "Type a HIN, name, number, make or model"} and not p.ev("'clientId' in collectEstimateData() || 'boatId' in collectEstimateData()"), [p.ev("savedClientIds()"), p.boat_field()])
        data = {"estimateNumber": "TE-9", "estimateDate": "10/07/2026", "estimateValidUntil": "10/17/2026", "hourlyRate": "100", "clientId": "c-lee", "boatId": "b-reef", "clientCompany": "", "clientFirst": "Tom",
                "clientLast": "Lee", "clientPhone": "(555) 222-3333", "clientEmail": "", "boatName": "Reef", "boatMake": "Grady White", "boatModel": "306", "boatNumber": "", "boatYear": "", "boatHIN": "GW306", "materials": [], "tasks": []}
        p.ev("loadDraft(%s, 'E9'); 1" % json.dumps(data))
        o = p.boat_field()
        check("loading an estimate restores the client and boat ids", p.ev("savedClientIds()") == {"clientId": "c-lee", "boatId": "b-reef"} and p.ev("collectEstimateData().clientId") == "c-lee" and p.ev("collectEstimateData().boatId") == "b-reef", p.ev("savedClientIds()"))
        check("...shows the client and the boat in the controls, and leaves the estimate's own fields as saved",
              p.ev("document.getElementById('savedClientSearch').value") == "Tom Lee" and o["value"] == "Reef - Grady White 306" and p.val(*BOAT_IDS)[:3] == ["Reef", "Grady White", "306"], [p.ev("document.getElementById('savedClientSearch').value"), o, p.val(*BOAT_IDS)])
        p.ev("loadDraft(%s, 'E10'); 1" % json.dumps({k: v for k, v in data.items() if k not in ("clientId", "boatId")}))
        check("loading an estimate saved without ids clears the link", p.ev("savedClientIds()") == {"clientId": "", "boatId": ""})
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


DEALER = [{"id": "c-dealer", "user_id": USER["id"], "company": "Dockside Marine", "first_name": "Cara", "last_name": "Dock", "phone": "(555) 300-0003", "email": "c@d.test", "created_at": "2026-01-01T00:00:01Z", "updated_at": "2026-01-01T00:00:01Z"}]
DEALER_BOATS = [{"id": "b-n2018", "client_id": "c-dealer", "user_id": USER["id"], "name": None, "make": "Regal", "model": "2800", "number": None, "year": "2018", "hin": None,
                 "created_at": "2026-01-01T00:00:02Z", "updated_at": "2026-01-01T00:00:02Z"}]


def scenario_boat_rules(base):
    p = Page(base, clients=DEALER, boats=DEALER_BOATS)
    try:
        p.clear()
        p.setf(clientCompany="dockside marine", boatMake="Regal", boatModel="2800", boatYear="2020")
        p.save()
        check("case 10: a nameless boat typed fresh, with a different year from a saved one, is saved as a new boat under the client found by company",
              len(p.calls("client_boats", "insert")) == 1 and not p.calls("client_boats", "update") and p.calls("client_boats", "insert")[0]["payload"]["client_id"] == "c-dealer"
              and p.calls("client_boats", "insert")[0]["payload"]["year"] == "2020" and p.ev("window.__mock.boats.length") == 2, [p.calls("client_boats"), p.calls("clients")])
        p.clear()
        p.ev("clearSavedClientIds(); 1"); p.setf(clientCompany="DOCKSIDE MARINE", boatMake="regal", boatModel="2800 ", boatYear="2018")
        p.save()
        check("a nameless boat with all six fields equal to a saved one is not saved again", not p.calls("client_boats", "insert") and p.ev("window.__mock.boats.length") == 2, p.calls("client_boats"))
        p.ev("window.__mock.boats.length = 1; window.__mock.boats[0].year = '2018'; 1")
        p.clear(); p.ev("clearSavedClientIds(); 1")
        p.setf(clientCompany="Dockside Marine ", clientFirst="Ann", clientLast="Dock", clientPhone="5553000001", clientEmail="a@d.test", boatMake="", boatModel="", boatYear="")
        p.save()
        c = p.ev("window.__mock.clients")
        check("cases 1 and 2: a dealer with a new contact (same company, other name, phone and email) is still one client, now with the newest contact's details",
              len(c) == 1 and c[0]["id"] == "c-dealer" and [c[0][k] for k in ("first_name", "last_name", "phone", "email", "company")] == ["Ann", "Dock", "(555) 300-0001", "a@d.test", "Dockside Marine"] and not p.calls("clients", "insert"), c)
        p.clear(); p.ev("clearSavedClientIds(); 1")
        p.setf(clientCompany="", clientFirst="Ann", clientLast="Dock", clientPhone="5553000001", clientEmail="a@d.test")
        p.save()
        c = p.ev("window.__mock.clients")
        check("case 11: a later estimate for the same client that leaves the company blank keeps the saved company, and the client is not copied",
              len(c) == 1 and c[0]["company"] == "Dockside Marine" and not p.calls("clients", "insert") and not p.calls("clients", "update"), [c, p.calls("clients")])
        p.clear(); p.ev("clearSavedClientIds(); 1")
        p.setf(clientCompany="Dockside Marine", clientFirst="", clientLast="", clientPhone="", clientEmail="", boatMake="Regal", boatModel="2800", boatYear="2018", boatName="", boatNumber="", boatHIN="")
        p.save()
        b = p.ev("window.__mock.boats[0]")
        check("a boat with all six fields equal to a saved one is not copied, and blank estimate fields never empty a saved client or boat value",
              len(p.ev("window.__mock.boats")) == 1 and p.ev("window.__mock.clients[0].first_name") == "Ann" and p.ev("window.__mock.clients[0].email") == "a@d.test" and not p.calls("clients", "update"), [p.calls("clients"), p.calls("client_boats")])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def dealer_boats():
    boats = []
    for i in range(1, 31):
        b = {"id": "b-%02d" % i, "client_id": "c-dealer", "user_id": USER["id"], "name": None, "make": "Regal", "model": "M%02d" % i, "number": "N%03d" % i, "year": str(2000 + i), "hin": "HIN-%04d" % i,
             "created_at": "2026-02-%02dT00:00:00Z" % i, "updated_at": "2026-03-%02dT00:00:00Z" % i}
        boats.append(b)
    boats[6]["make"] = "Zodiac"
    boats[11]["model"] = "Voyager"
    boats[21]["name"] = "Seabiscuit"
    boats[4]["number"] = "DK-5"
    return boats


def scenario_dealer_boats(base):
    p = Page(base, clients=DEALER, boats=dealer_boats())
    try:
        p.find("dockside"); p.pick("Dockside Marine")
        check("a dealer with 30 boats: choosing the client fills no boat", p.val(*BOAT_IDS) == ["", "", "", "", "", ""] and p.ev("savedClientIds()") == {"clientId": "c-dealer", "boatId": ""}, p.val(*BOAT_IDS))
        listed = p.boat_list()
        names = {b["id"]: b for b in dealer_boats()}
        want = ["Seabiscuit - Regal M22" if i == 22 else ("Regal M%02d" % i if i not in (7, 12) else ("Zodiac M07" if i == 7 else "Regal Voyager")) for i in range(30, 0, -1)]
        check("case 8: focusing the field lists all 30 boats, newest first", listed == want, [len(listed), listed[:3], listed[-2:]])
        found = {q: p.boat_list(q) for q in ("0017", "seabis", "n030", "dk5", "zodiac", "voyager", "xyz")}
        check("case 8: part of a HIN, a name, a boat number (typed with or without its dash), a make and a model each find the right boat, and nothing else",
              found == {"0017": ["Regal M17"], "seabis": ["Seabiscuit - Regal M22"], "n030": ["Regal M30"], "dk5": ["Regal M05"], "zodiac": ["Zodiac M07"], "voyager": ["Regal Voyager"], "xyz": []}, found)
        p.boat_list("0017"); p.pick_boat("Regal M17")
        check("case 8: choosing a boat fills the six vessel fields and links it", p.val(*BOAT_IDS) == ["", "Regal", "M17", "N017", "2017", "HIN-0017"] and p.ev("savedClientIds()") == {"clientId": "c-dealer", "boatId": "b-17"}, [p.val(*BOAT_IDS), p.ev("savedClientIds()")])
        p.clear(); p.setf(boatModel="M17 Sport", boatYear="2018")
        p.save()
        upd = p.calls("client_boats", "update")
        check("case 9: a boat picked from the list, edited and saved again, updates that boat and makes no copy",
              len(upd) == 1 and ["id", "b-17"] in upd[0]["filters"] and upd[0]["payload"]["model"] == "M17 Sport" and upd[0]["payload"]["year"] == "2018" and not p.calls("client_boats", "insert") and len(p.ev("window.__mock.boats")) == 30, [p.calls("client_boats")])
        check("the edited boat is now first in the list", p.boat_list()[0] == "Regal M17 Sport", p.boat_list()[:2])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def client_row(p, cid):
    return p.ev("window.__mock.clients.find(c => c.id === %s)" % json.dumps(cid))


def boat_row(p, bid):
    return p.ev("window.__mock.boats.find(b => b.id === %s)" % json.dumps(bid))


def scenario_unlink(base):
    smith = lambda p: (p.find("smith marine"), p.pick("Smith Marine"), p.clear())
    # (a) only the email changes: the same client is updated
    p = Page(base)
    try:
        smith(p); p.setf(clientEmail="jane@new.test"); p.save()
        cu = p.calls("clients", "update")
        check("case a: a picked client with only the email changed is updated, no new client", len(cu) == 1 and ["id", "c-smith"] in cu[0]["filters"] and cu[0]["payload"]["email"] == "jane@new.test"
              and not p.calls("clients", "insert") and p.ev("window.__mock.clients.length") == 3, p.calls("clients"))
        check("case a: no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()
    # (b) a dealer's contact name, email and phone change, the company stays
    p = Page(base, clients=DEALER, boats=DEALER_BOATS)
    try:
        p.find("dockside"); p.pick("Dockside Marine"); p.clear()
        p.setf(clientFirst="Dana", clientLast="Reyes", clientEmail="dana@d.test", clientPhone="5558880000"); p.save()
        cu = p.calls("clients", "update")
        check("case b: a picked dealer with a new contact name, email and phone (same company) is updated, no new client",
              len(cu) == 1 and ["id", "c-dealer"] in cu[0]["filters"] and cu[0]["payload"]["first_name"] == "Dana" and cu[0]["payload"]["company"] == "Dockside Marine"
              and not p.calls("clients", "insert") and p.ev("window.__mock.clients.length") == 1, p.calls("clients"))
    finally:
        p.close()
    # (c) every field retyped as a different client: a new client, the picked one unchanged
    p = Page(base)
    try:
        smith(p)
        p.setf(clientCompany="Other Co", clientFirst="Zed", clientLast="Zane", clientPhone="5557770000", clientEmail="zed@o.test",
               boatName="Zed Boat", boatMake="Mako", boatModel="1", boatNumber="Z1", boatYear="2000", boatHIN="ZZZ")
        p.save()
        old = client_row(p, "c-smith"); oldb = boat_row(p, "b-aqua")
        ci, bi = p.calls("clients", "insert"), p.calls("client_boats", "insert")
        check("case c: a picked client retyped as a different client is saved as a new client and the picked one is unchanged",
              len(ci) == 1 and ci[0]["payload"]["company"] == "Other Co" and not p.calls("clients", "update") and p.ev("window.__mock.clients.length") == 4
              and [old[k] for k in ("company", "first_name", "last_name", "phone", "email")] == ["Smith Marine", "Jane", "Smith", "(555) 111-2222", "jane@smith.test"], [p.calls("clients"), old])
        check("case c: the retyped boat is saved as a new boat under the new client and the picked boat is unchanged",
              len(bi) == 1 and bi[0]["payload"]["hin"] == "ZZZ" and bi[0]["payload"]["client_id"] != "c-smith" and not p.calls("client_boats", "update")
              and [oldb[k] for k in ("name", "make", "model", "number", "year", "hin")] == ["Aqua", "Sea Ray", "320", "S1", "2019", "ABC123"], [p.calls("client_boats"), oldb])
    finally:
        p.close()
    # (d) (e) (f): boats picked from the Saved boats list of a client with one boat
    for label, edits, want in (
            ("case d: a picked boat with only the year changed is updated, no new boat", {"boatYear": "2020"}, ("update", "year", "2020")),
            ("case f: a picked named boat with a typo fixed in the name (same HIN) is updated, no new boat", {"boatName": "Aquaa"}, ("update", "name", "Aquaa")),
            ("case e: a picked boat whose HIN is changed to a different HIN is saved as a new boat and the picked one is unchanged", {"boatHIN": "XYZ999"}, ("insert", "hin", "XYZ999"))):
        p = Page(base)
        try:
            smith(p); p.setf(**edits); p.save()
            op, field, value = want
            calls = p.calls("client_boats", op)
            other = p.calls("client_boats", "insert" if op == "update" else "update")
            kept = boat_row(p, "b-aqua")
            ok = len(calls) == 1 and calls[0]["payload"][field] == value and not other and not p.calls("clients", "insert")
            if op == "update":
                ok = ok and ["id", "b-aqua"] in calls[0]["filters"] and p.ev("window.__mock.boats.length") == 3
            else:
                ok = ok and calls[0]["payload"]["client_id"] == "c-smith" and kept["hin"] == "ABC123" and p.ev("window.__mock.boats.length") == 4
            check(label, ok, [p.calls("client_boats"), kept])
        finally:
            p.close()
    # (g) a nameless boat with only make and model, year changed
    p = Page(base, clients=DEALER, boats=DEALER_BOATS)
    try:
        p.find("dockside"); p.pick("Dockside Marine"); p.clear()
        p.setf(boatYear="2019"); p.save()
        bu = p.calls("client_boats", "update")
        check("case g: a picked nameless boat with only make and model and a changed year is updated, no new boat",
              len(bu) == 1 and ["id", "b-n2018"] in bu[0]["filters"] and bu[0]["payload"]["year"] == "2019" and not p.calls("client_boats", "insert") and p.ev("window.__mock.boats.length") == 1, p.calls("client_boats"))
    finally:
        p.close()


def scenario_stale_load(base):
    p = Page(base, hold=True)
    try:
        check("a load that has not returned yet shows nothing", present(p) == [False, False, False], present(p))
        p.ev("hideSavedClients(); 1")
        p.ev("window.__mock.release(); 1"); time.sleep(0.6)
        check("a client list that arrives after the section was hidden (sign-out) is dropped", present(p) == [False, False, False] and p.ev("[_clients.length, _clientBoats.length, _clientsAvailable]") == [0, 0, False],
              [present(p), p.ev("[_clients.length, _clientBoats.length, _clientsAvailable]")])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()
    p = Page(base, hold=True)
    try:
        p.ev("currentUser = { id: 'someone-else' }; 1")
        p.ev("window.__mock.release(); 1"); time.sleep(0.6)
        check("a client list that arrives after a different user signed in is dropped", present(p) == [False, False, False] and p.ev("[_clients.length, _clientsAvailable]") == [0, False], [present(p), p.ev("_clients.length")])
    finally:
        p.close()
    p = Page(base)
    try:
        check("the same list is shown when nothing changed in between", present(p)[:2] == [True, True] and p.ev("_clients.length") == 3, present(p))
    finally:
        p.close()


def scenario_outside_hosts(base):
    for host in ("cdn.jsdelivr.net", "code.jquery.com", "stackpath.bootstrapcdn.com", "cdnjs.cloudflare.com"):
        p = Page(base, clients=DEALER, boats=dealer_boats(), block=["*" + host + "*"])
        try:
            p.find("dockside"); p.pick("Dockside Marine")
            listed = p.boat_list("voyager")
            p.pick_boat("Regal Voyager")
            check("estimate page with %s blocked: the Saved boats field lists, filters and fills the six vessel fields" % host,
                  listed == ["Regal Voyager"] and p.val(*BOAT_IDS) == ["", "Regal", "Voyager", "N012", "2012", "HIN-0012"], [listed, p.val(*BOAT_IDS)])
            check("estimate page with %s blocked: no errors thrown by our scripts" % host, not p.errors(), p.errors())
        finally:
            p.close()


def click_in(p, selector, text):
    return p.ev("(() => { const b = Array.from(document.querySelectorAll(%s)).find(x => x.textContent.trim() === %s); if (!b) return false; b.click(); return true; })()" % (json.dumps(selector), json.dumps(text)))


def editor_fill(p, selector, values):
    p.ev("(() => { const ed = document.querySelector(%s); Object.entries(%s).forEach(([f, v]) => { ed.querySelector('[data-field=' + f + ']').value = v; }); return 1; })()" % (json.dumps(selector), json.dumps(values)))


def scenario_account(base):
    p = Page(base)
    try:
        p.ev("openAccountModal(); 1"); time.sleep(0.5)
        p.ev("document.querySelector('[data-panel=acctPanelLibrary]').click(); 1")
        names = lambda: p.ev("Array.from(document.querySelectorAll('#clientsList .client-item .client-head .lib-ta-name')).map(e => e.textContent)")
        check("My Account lists the saved clients with their boats", names() == ["Harbor Yachts", "Smith Marine", "Tom Lee"] and p.ev("document.querySelectorAll('#clientsList .client-boat').length") == 3, names())
        p.ev("(() => { const s = document.getElementById('clientsSearch'); s.value = 'lee'; s.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()")
        check("the search narrows the list", names() == ["Tom Lee"], names())
        p.ev("(() => { const s = document.getElementById('clientsSearch'); s.value = ''; s.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()")

        p.clear()
        check("Add client opens an editor", click_in(p, "#clientsAddBtn", "Add client") and p.ev("!!document.querySelector('#clientsList [data-editor=new-client]')"))
        click_in(p, "#clientsList [data-editor=new-client] .client-act", "Save")
        check("saving an empty editor is refused and writes nothing", not p.calls("clients", "insert") and p.ev("document.getElementById('clientsStatus').textContent") == "Enter at least one detail.", p.ev("document.getElementById('clientsStatus').textContent"))
        editor_fill(p, "#clientsList [data-editor=new-client]", {"company": "Dock Co", "first_name": "Ann", "last_name": "Dock", "phone": "555", "email": "ann@dock.test"})
        click_in(p, "#clientsList [data-editor=new-client] .client-act", "Save")
        check("a new client is added", len(p.calls("clients", "insert")) == 1 and p.calls("clients", "insert")[0]["payload"]["company"] == "Dock Co" and "Dock Co" in names(), [p.calls("clients", "insert"), names()])
        new_id = p.ev("window.__mock.clients[window.__mock.clients.length - 1].id")
        check("...and is found by the estimator's Find field", "Dock Co" in p.find("dock"))

        click_in(p, "#clientsList .client-item[data-client-id=%s] .client-act" % new_id, "Edit")
        editor_fill(p, "#clientsList [data-editor=client]", {"phone": "777", "company": "Dock Co"})
        click_in(p, "#clientsList [data-editor=client] .client-act", "Save")
        check("a client is edited in place", len(p.calls("clients", "update")) == 1 and p.calls("clients", "update")[0]["payload"]["phone"] == "777" and ["id", new_id] in p.calls("clients", "update")[0]["filters"], p.calls("clients", "update"))

        click_in(p, "#clientsList .client-item[data-client-id=%s] .client-act" % new_id, "Add boat")
        editor_fill(p, "#clientsList [data-editor=new-boat]", {"name": "Pier", "make": "Hatteras", "model": "60", "hin": "HAT60"})
        click_in(p, "#clientsList [data-editor=new-boat] .client-act", "Save")
        check("a boat is added to the client", len(p.calls("client_boats", "insert")) == 1 and p.calls("client_boats", "insert")[0]["payload"]["client_id"] == new_id, p.calls("client_boats", "insert"))
        boat_id = p.ev("window.__mock.boats[window.__mock.boats.length - 1].id")
        click_in(p, "#clientsList .client-boat[data-boat-id=%s] .client-act" % boat_id, "Edit")
        editor_fill(p, "#clientsList [data-editor=boat]", {"name": "Pier 2"})
        click_in(p, "#clientsList [data-editor=boat] .client-act", "Save")
        check("a boat is edited in place", len(p.calls("client_boats", "update")) == 1 and p.calls("client_boats", "update")[0]["payload"]["name"] == "Pier 2", p.calls("client_boats", "update"))

        click_in(p, "#clientsList .client-boat[data-boat-id=%s] .client-act" % boat_id, "Delete")
        check("a boat is deleted after the approved confirmation", len(p.calls("client_boats", "delete")) == 1 and p.ev("window.__confirms[window.__confirms.length - 1]") == "Delete Pier 2 - Hatteras 60? Your saved estimates stay as they are." and p.ev("window.__mock.boats.length") == 3, p.ev("window.__confirms"))
        p.clear()
        click_in(p, "#clientsList .client-item[data-client-id=c-lee] .client-act", "Delete")
        check("a client is deleted after the approved confirmation, and its boats go with it", p.ev("window.__confirms") == ["Delete Tom Lee and their saved boats? Your saved estimates stay as they are."]
              and len(p.calls("clients", "delete")) == 1 and p.ev("window.__mock.boats.filter(b => b.client_id === 'c-lee').length") == 0 and "Tom Lee" not in names(), [p.ev("window.__confirms"), names()])
        check("deleting never touches the estimates", not p.calls("estimates"), p.calls("estimates"))

        p.ev("(() => { document.getElementById('clientsList').innerHTML = ''; return 1; })()")
        p.ev("window.__mock.clients.length = 0; window.__mock.boats.length = 0; loadSavedClients(); 1"); time.sleep(0.5)
        check("with no clients the section says so", p.ev("document.getElementById('clientsList').textContent.trim()") == "No saved clients yet. They\u2019re added when you save an estimate.", p.ev("document.getElementById('clientsList').textContent"))
        p.ev("window.__mock.failClients = true; 1")
        click_in(p, "#clientsAddBtn", "Add client"); editor_fill(p, "#clientsList [data-editor=new-client]", {"first_name": "Fail"}); click_in(p, "#clientsList [data-editor=new-client] .client-act", "Save")
        check("a failed save shows the failure line and adds nothing", p.ev("document.getElementById('clientsStatus').textContent") == "Couldn\u2019t save your change. Please try again." and p.ev("window.__mock.clients.length") == 0, p.ev("document.getElementById('clientsStatus').textContent"))
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


CONTRAST_JS = r"""
(() => {
  const parse = c => (c.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const over = (top, under) => { const a = top.length > 3 ? top[3] : 1; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)); };
  function background(el) {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c.length && (c.length < 4 || c[3] > 0)) { layers.push(c); if (c.length < 4 || c[3] === 1) break; }
    }
    return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]);
  }
  const ratio = (fg, bg) => { const a = lum(fg) + 0.05, b = lum(bg) + 0.05; return Math.max(a, b) / Math.min(a, b); };
  return list => list.map(([name, sel, pseudo]) => {
    const el = document.querySelector(sel);
    if (!el) return [name, null];
    const cs = getComputedStyle(el, pseudo || null);
    const bg = background(el);
    const fg = over(parse(cs.color), bg);
    const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight, 10) >= 700;
    const need = (size >= 24 || (size >= 18.66 && bold)) ? 3 : 4.5;
    return [name, Math.round(ratio(fg, bg) * 100) / 100, need];
  });
})()
"""


def scenario_contrast(base):
    for width, dark in ((1280, False), (375, False), (1280, True), (375, True)):
        p = Page(base)
        try:
            if dark:
                p.br.ws.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "dark"}]})
            p.br.ws.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": 900, "deviceScaleFactor": 1, "mobile": width < 500})
            time.sleep(0.4)
            p.find("tom"); p.pick("Tom Lee"); p.boat_list(); p.ev("document.getElementById('savedClientSearch').value = 'tom'; document.getElementById('savedClientSearch').dispatchEvent(new Event('input', {bubbles: true})); 1")
            p.ev("(() => { const e = document.getElementById('savedClientStatus'); e.textContent = 'Client saved.'; e.className = 'lib-status lib-ok'; return 1; })()")
            rows = [("Find label", "label[for=savedClientSearch]", None), ("Find field text", "#savedClientSearch", None), ("Find field placeholder", "#savedClientSearch", "::placeholder"),
                    ("suggestion name", ".saved-client-find .lib-ta-name", None), ("suggestion detail", ".saved-client-find .lib-ta-meta", None),
                    ("status, saved", "#savedClientStatus", None), ("Saved boats label", "label[for=savedBoatSearch]", None), ("Saved boats field text", "#savedBoatSearch", None),
                    ("Saved boats placeholder", "#savedBoatSearch", "::placeholder"), ("boat suggestion name", "#savedBoatRow .lib-ta-name", None), ("boat suggestion detail", "#savedBoatRow .lib-ta-meta", None)]
            out = p.ev("(%s)(%s)" % (CONTRAST_JS.strip(), json.dumps(rows)))
            p.ev("(() => { const e = document.getElementById('savedClientStatus'); e.textContent = 'Estimate saved. The client could not be saved; save again to retry.'; e.className = 'lib-status lib-error'; return 1; })()")
            out += p.ev("(%s)(%s)" % (CONTRAST_JS.strip(), json.dumps([("status, failed", "#savedClientStatus", None)])))
            p.ev("openAccountModal(); 1"); time.sleep(0.4)
            p.ev("document.querySelector('[data-panel=acctPanelLibrary]').click(); 1")
            click_in(p, "#clientsList .client-item", "Edit") or p.ev("document.querySelector('#clientsList [data-act=edit-client]').click(); 1")
            click_in(p, "#clientsAddBtn", "Add client")
            p.ev("(() => { const e = document.getElementById('clientsStatus'); e.textContent = 'Saved.'; e.className = 'lib-status lib-ok'; return 1; })()")
            rows = [("Saved Clients heading", "#acctClients .acct-section-title", None), ("account search field", "#clientsSearch", None), ("account search placeholder", "#clientsSearch", "::placeholder"),
                    ("Add client button", "#clientsAddBtn", None), ("account status", "#clientsStatus", None), ("client name", "#clientsList .client-head .lib-ta-name", None),
                    ("client details", "#clientsList .client-head .lib-ta-meta", None), ("boat name", "#clientsList .client-boat .lib-ta-name", None),
                    ("Edit button", "#clientsList [data-act=edit-client]", None), ("Add boat button", "#clientsList [data-act=add-boat]", None), ("Delete button", "#clientsList [data-act=delete-client]", None),
                    ("editor field", "#clientsList .client-editor .est-input", None), ("editor placeholder", "#clientsList .client-editor .est-input", "::placeholder"),
                    ("editor Save button", "#clientsList .client-editor .btn-modal-primary", None), ("editor Cancel button", "#clientsList .client-editor .btn-modal-secondary", None)]
            out += p.ev("(%s)(%s)" % (CONTRAST_JS.strip(), json.dumps(rows)))
            p.ev("window.__mock.clients.length = 0; window.__mock.boats.length = 0; _clientEditing = null; loadSavedClients(); 1"); time.sleep(0.4)
            out += p.ev("(%s)(%s)" % (CONTRAST_JS.strip(), json.dumps([("empty state", "#clientsList .client-empty", None)])))
            p.ev("closeModal('accountModal'); openModal('upgradeModal'); Array.from(document.querySelectorAll('.plan-features li')).forEach(l => { if (l.textContent.includes('Saved clients and boats')) l.id = 'newProRow'; }); 1")
            out += p.ev("(%s)(%s)" % (CONTRAST_JS.strip(), json.dumps([("upgrade table row", "#newProRow", None)])))
            p.ev("closeModal('upgradeModal'); openModal('helpModal'); 1")
            out += p.ev("(%s)(%s)" % (CONTRAST_JS.strip(), json.dumps([("Pro tools bullet", ".help-modal-bullets li", None)])))
            missing = [o[0] for o in out if o[1] is None]
            low = [(o[0], o[1], o[2]) for o in out if o[1] is not None and o[1] < o[2]]
            check("at %d px wide%s: all %d new texts are on the page" % (width, ", dark colour scheme" if dark else "", len(out)), not missing, missing)
            check("at %d px wide%s: each new text has at least 4.5:1 contrast (3:1 for large text) on its real background" % (width, ", dark colour scheme" if dark else ""), not low, low)
            if "--measure" in sys.argv:
                for o in out:
                    print("   %-28s %s (needs %s)" % (o[0], o[1], o[2] if len(o) > 2 else "-"))
        finally:
            p.close()


EXPECTED_SAVE = [("estimates", "insert"), ("estimates", "select")]


def save_requests(base, mode):
    p = Page(base, mode=mode)
    try:
        probe = [(c["table"], c["op"]) for c in p.calls()]
        found = present(p)
        fill_new(p); p.clear(); p.save()
        calls = [(c["table"], c["op"], None if not c["payload"] else json.dumps(c["payload"], sort_keys=True) if c["table"] != "estimates" else sorted(c["payload"]) + sorted(c["payload"]["estimate_data"])) for c in p.calls()]
        return dict(probe=probe, present=found, calls=calls, alerts=p.ev("window.__alerts"), errors=p.errors(),
                    cc=p.ev("[typeof loadSavedClients]"), status=p.ev("document.getElementById('savedClientStatus')"))
    finally:
        p.close()


def scenario_missing(base, baseline):
    ref = None
    if baseline:
        ref = save_requests(baseline, "ok")
    for mode, label in (("missing", "the tables do not exist (PGRST205)"), ("network", "the tables cannot be reached (network error)")):
        r = save_requests(base, mode)
        check("%s: the field, the list and the Saved Clients section are hidden" % label, r["present"] == [False, False, False] and r["status"] is None, r["present"])
        check("%s: the only request about clients is the one probe, and it stops there" % label, [t for t in r["probe"] if t[0] in ("clients", "client_boats")] == [("clients", "select")], r["probe"])
        check("%s: saving an estimate sends exactly the same two requests as before (the insert, then the history list)" % label, [(t, o) for t, o, _ in r["calls"]] == EXPECTED_SAVE, r["calls"])
        check("%s: the estimate's data has no clientId or boatId, and the only alert is the existing one" % label,
              "clientId" not in r["calls"][0][2] and "boatId" not in r["calls"][0][2] and len(r["alerts"]) == 1 and r["alerts"][0].startswith("Estimate saved: "), [r["alerts"], r["calls"][0][2][-5:]])
        check("%s: no errors on the page" % label, not r["errors"], r["errors"])
        if ref:
            check("%s: the save requests are identical to the site before this feature" % label, r["calls"] == ref["calls"] and r["alerts"][0][:16] == ref["alerts"][0][:16], [r["calls"], ref["calls"]])


class Site(http.server.SimpleHTTPRequestHandler):
    root = str(SITE)

    def __init__(self, *a, **k):
        super().__init__(*a, directory=self.root, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


QA_CLIENT = [{"id": "c-qa", "user_id": USER["id"], "company": "QA Dealer", "first_name": "Quinn", "last_name": "Adams", "phone": "(555) 400-0004", "email": "q@a.test", "created_at": "2026-01-01T00:00:01Z", "updated_at": "2026-01-01T00:00:01Z"}]
QA_BOATS = [{"id": "b-qa1", "client_id": "c-qa", "user_id": USER["id"], "name": "Alpha", "make": "QAMake", "model": "QA 230", "number": None, "year": "2020", "hin": "QA230AAA",
             "created_at": "2026-01-01T00:00:02Z", "updated_at": "2026-01-01T00:00:02Z"}]


def stored(p, n=0):
    return p.ev("window.__mock.estimates[%d] && window.__mock.estimates[%d].estimate_data" % (n, n)) or {}


def scenario_estimate_links(base):
    p = Page(base, clients=[], boats=[])
    try:
        fill_new(p); p.clear(); p.save(1.5)
        cid, bid = p.ev("window.__mock.clients[0].id"), p.ev("window.__mock.boats[0].id")
        d = stored(p)
        check("a brand-new client and boat on the first save: the saved estimate stores both ids", d.get("clientId") == cid and d.get("boatId") == bid and cid and bid, [d.get("clientId"), d.get("boatId"), cid, bid])
        check("...the estimate was saved once, then linked once with a request that only changes estimate_data and only matches this save",
              len(p.calls("estimates", "insert")) == 1 and len(p.calls("estimates", "update")) == 1 and sorted(p.calls("estimates", "update")[0]["payload"]) == ["estimate_data"]
              and ["estimate_data->>loggedAt", d.get("loggedAt")] in p.calls("estimates", "update")[0]["filters"] and d.get("loggedAt"), p.calls("estimates", "update"))
        check("...no other estimate field changed and the only alert is the existing one", len(p.ev("window.__alerts")) == 1 and p.ev("window.__alerts")[0].startswith("Estimate saved: "), p.ev("window.__alerts"))
        p.clear(); p.save(1.0)
        check("saving it again writes no extra link request", len(p.calls("estimates", "update")) == 1, p.calls("estimates", "update"))
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()

    p = Page(base, clients=QA_CLIENT, boats=QA_BOATS)
    try:
        p.find("qa dealer"); p.pick("QA Dealer")
        check("picking the dealer fills its one boat", p.val(*BOAT_IDS)[1:3] == ["QAMake", "QA 230"] and p.ev("savedClientIds()") == {"clientId": "c-qa", "boatId": "b-qa1"}, p.ev("savedClientIds()"))
        p.setf(boatName="Bravo", boatHIN="QA230ZZZ"); p.clear(); p.save(1.5)
        nb = p.ev("window.__mock.boats.map(b => b.id)")
        new_id = [b for b in nb if b != "b-qa1"]
        d = stored(p)
        check("a different HIN on a picked dealer: a new boat is created and the saved estimate stores the new boat and the dealer", len(new_id) == 1 and d.get("boatId") == new_id[0] and d.get("clientId") == "c-qa", [nb, d.get("clientId"), d.get("boatId")])
        p.ev("newEstimate(); 1")
        p.ev("loadDraft(window.__mock.estimates[0].estimate_data, window.__mock.estimates[0].id); 1")
        check("...reloading it shows the new boat in Saved boats, matching the vessel card", p.boat_field()["value"] == "Bravo - QAMake QA 230" and p.val("boatName", "boatHIN") == ["Bravo", "QA230ZZZ"] and p.ev("savedClientIds()") == {"clientId": "c-qa", "boatId": new_id[0]}, [p.boat_field(), p.ev("savedClientIds()")])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()

    p = Page(base)
    try:
        p.find("jane"); p.pick("Smith Marine")
        p.setf(clientCompany="Reed Marine", clientFirst="Dana", clientLast="Reed", clientPhone="5551230000", clientEmail="dana@reed.test"); p.clear(); p.save(1.5)
        reed = p.ev("window.__mock.clients.find(c => c.company === 'Reed Marine').id")
        d = stored(p)
        check("a picked client retyped as a different client: the saved estimate stores the new client", d.get("clientId") == reed and d.get("clientId") != "c-smith", [d.get("clientId"), reed])
        p.ev("newEstimate(); 1")
        p.ev("loadDraft(window.__mock.estimates[0].estimate_data, window.__mock.estimates[0].id); 1")
        check("...reloading it shows the new client in Find a saved client, matching the client card", p.ev("document.getElementById('savedClientSearch').value") == "Reed Marine" and p.val("clientCompany")[0] == "Reed Marine", p.ev("document.getElementById('savedClientSearch').value"))
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()

    p = Page(base)
    try:
        p.find("tom"); p.pick("Tom Lee"); p.ev("window.__mock.failClients = true; 1"); p.setf(clientFirst="Tomas"); p.clear(); p.save(1.5)
        check("a client save that fails: the estimate is saved, no link request is made and the failure line shows",
              len(p.calls("estimates", "update")) + len(p.calls("estimates", "insert")) == 1 and p.status()[0] == "Estimate saved. The client could not be saved; save again to retry." and "lib-error" in p.status()[1], [p.calls("estimates"), p.status()])
        check("...the stored estimate keeps the ids it was saved with", stored(p).get("clientId") == "c-lee", stored(p).get("clientId"))
    finally:
        p.close()

    p = Page(base, clients=[], boats=[])
    try:
        fill_new(p); p.ev("window.__mock.failBoats = true; 1"); p.clear(); p.save(1.5)
        cid = p.ev("window.__mock.clients[0] && window.__mock.clients[0].id")
        d = stored(p)
        check("a save that stores the client but not its boat: the estimate is saved and linked to the client, with no boat", cid and d.get("clientId") == cid and "boatId" not in d, [cid, d.get("clientId"), d.get("boatId")])
        check("...the failure line is shown and the only alert is the existing one", p.status()[0] == "Estimate saved. The client could not be saved; save again to retry." and "lib-error" in p.status()[1]
              and len(p.ev("window.__alerts")) == 1 and p.ev("window.__mock.boats.length") == 0, [p.status(), p.ev("window.__alerts")])
        p.ev("window.__mock.failBoats = false; 1"); p.clear(); p.save(1.5)
        d = stored(p)
        check("...saving again adds the boat and links it", d.get("clientId") == cid and d.get("boatId") == p.ev("window.__mock.boats[0].id") and len(p.ev("window.__mock.clients")) == 1, [d.get("boatId"), p.ev("window.__mock.boats")])
    finally:
        p.close()

    p = Page(base, clients=[], boats=[])
    try:
        fill_new(p); p.ev("window.__f = collectEstimateData(); 1"); p.clear(); p.ev("window.__mock.estimates.push({ id: 'E-new', user_id: currentUser.id, estimate_data: { loggedAt: 'a-newer-save', estimateName: 'newer' } }); 1")
        p.ev("saveClientsAfterEstimate(window.__f, 'E-new'); 1"); time.sleep(1.0)
        e = p.ev("window.__mock.estimates.find(r => r.id === 'E-new').estimate_data")
        check("a client save that finishes after a newer save of the same estimate does not overwrite it", e == {"loggedAt": "a-newer-save", "estimateName": "newer"} and len(p.calls("clients", "insert")) == 1 and len(p.calls("estimates", "update")) == 1, [e, p.calls("estimates", "update")])
    finally:
        p.close()

    p = Page(base)
    try:
        def load(extra):
            data = {"estimateNumber": "TE-7", "estimateDate": "10/07/2026", "estimateValidUntil": "10/17/2026", "hourlyRate": "100", "clientCompany": "", "clientFirst": "", "clientLast": "", "clientPhone": "", "clientEmail": "",
                    "boatName": "", "boatMake": "", "boatModel": "", "boatNumber": "", "boatYear": "", "boatHIN": "", "materials": [], "tasks": []}
            data.update(extra)
            p.ev("loadDraft(%s, 'E7'); 1" % json.dumps(data))
            return [p.ev("savedClientIds()"), p.ev("document.getElementById('savedClientSearch').value"), p.boat_field()["value"]]
        r = load({"clientId": "c-lee", "boatId": "b-reef", "clientCompany": "Smith Marine", "clientFirst": "Jane", "clientLast": "Smith", "clientPhone": "(555) 111-2222", "clientEmail": "jane@smith.test", "boatName": "Aqua", "boatMake": "Sea Ray", "boatModel": "320", "boatNumber": "S1", "boatYear": "2019", "boatHIN": "ABC123"})
        check("loading an estimate whose stored ids point at another client and boat shows the saved client and boat the cards describe", r == [{"clientId": "c-smith", "boatId": "b-aqua"}, "Smith Marine", "Aqua - Sea Ray 320"], r)
        r = load({"clientId": "c-lee", "boatId": "b-reef", "clientCompany": "Nobody Co", "boatName": "Ghost", "boatMake": "None", "boatModel": "0", "boatHIN": "NOPE1"})
        check("...with no saved record that matches the cards, neither field shows a record", r == [{"clientId": "", "boatId": ""}, "", ""], r)
        r = load({"clientId": "c-lee", "boatId": "b-reef", "clientFirst": "Tom", "clientLast": "Lee", "clientPhone": "(555) 222-3333", "boatName": "Estimate Boat", "boatMake": "Mako", "boatModel": "1"})
        check("...a matching client with a boat that no longer matches shows the client and no boat", r == [{"clientId": "c-lee", "boatId": ""}, "Tom Lee", ""], r)
        r = load({"clientId": "c-lee", "boatId": "b-reef"})
        check("...cards left blank show no record", r == [{"clientId": "", "boatId": ""}, "", ""], r)
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()

    p = Page(base)
    try:
        p.setf(estimateName="Old job"); p.ev("newEstimate(); 1")
        check("New Estimate empties the Estimate Name", p.val("estimateName") == [""] and p.ev("collectEstimateData().estimateName") == "" and p.ev("document.getElementById('printEstNameBlock').style.display") == "none", [p.val("estimateName"), p.ev("document.getElementById('printEstNameBlock').style.display")])
        p.ev("(() => { const t = document.getElementById('depositToggle'); t.checked = true; const s = document.getElementById('depositPct'); s.value = 'custom'; const c = document.getElementById('depositCustomPct'); c.value = '12'; document.getElementById('hourlyRate').value = '135'; updateDeposit(); return 1; })()")
        on = p.ev("!document.getElementById('depositSummaryBlock').classList.contains('d-none')")
        p.ev("newEstimate(); 1")
        st = p.ev("({ on: document.getElementById('depositToggle').checked, pct: document.getElementById('depositPct').value, custom: document.getElementById('depositCustomPct').value, customShown: !document.getElementById('depositCustomPct').classList.contains('d-none'), summary: !document.getElementById('depositSummaryBlock').classList.contains('d-none'), rate: document.getElementById('hourlyRate').value })")
        check("New Estimate turns Require Deposit off, back to 50% with no custom percent, hides the deposit lines, and keeps the hourly rate", on and st == {"on": False, "pct": "50", "custom": "", "customShown": False, "summary": False, "rate": "135"}, [on, st])
    finally:
        p.close()


def key(p, name):
    codes = {"ArrowDown": 40, "ArrowUp": 38, "Enter": 13, "Escape": 27}
    for kind in ("keyDown", "keyUp"):
        p.br.ws.call("Input.dispatchKeyEvent", {"type": kind, "key": name, "code": name, "windowsVirtualKeyCode": codes[name], "nativeVirtualKeyCode": codes[name]})
    time.sleep(0.15)


def active(p, row):
    return p.ev("Array.from(document.querySelectorAll('%s .lib-typeahead-item')).map(l => l.classList.contains('active'))" % row)


def scenario_keyboard(base):
    p = Page(base)
    try:
        p.find("e")
        check("the Find list holds the two clients with an e, none highlighted", p.ev("Array.from(document.querySelectorAll('.saved-client-find .lib-typeahead-item')).length") == 2 and active(p, ".saved-client-find") == [False, False], active(p, ".saved-client-find"))
        seq = []
        for k in ("ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"):
            key(p, k); seq.append(active(p, ".saved-client-find"))
        check("Find a saved client: ArrowDown moves down and wraps to the top, ArrowUp moves up and wraps to the bottom",
              seq == [[True, False], [False, True], [True, False], [False, True], [True, False]], seq)
        key(p, "ArrowDown"); key(p, "Enter")
        check("Enter chooses the highlighted client and fills the five client fields", p.val(*CLIENT_IDS) == ["", "Tom", "Lee", "(555) 222-3333", "tom@lee.test"] and p.ev("savedClientIds().clientId") == "c-lee", [p.val(*CLIENT_IDS), p.ev("savedClientIds()")])
        check("...and closes the list", p.ev("document.querySelector('.saved-client-find .lib-typeahead-dropdown').style.display") == "none")
        p.find("e"); key(p, "ArrowDown")
        key(p, "Escape")
        check("Escape closes the Find list", p.ev("document.querySelector('.saved-client-find .lib-typeahead-dropdown').style.display") == "none", p.ev("document.querySelector('.saved-client-find .lib-typeahead-dropdown').style.display"))
        p.boat_list(); p.ev("document.getElementById('savedBoatSearch').focus(); 1"); key(p, "ArrowDown"); key(p, "Enter")
        check("Saved boats: ArrowDown and Enter choose a boat", p.ev("savedClientIds().boatId") == "b-reef" and p.val("boatName")[0] == "Reef", [p.ev("savedClientIds()"), p.val("boatName")])
        p.ev("window.typeaheadKeydown = undefined; 1"); p.find("e")
        for k in ("ArrowDown", "Enter", "Escape"):
            key(p, k)
        check("with the shared list helper missing: the keys do nothing and throw nothing, and typing and clicking still choose", not p.errors() and p.find("tom") == ["Tom Lee"], p.errors())
        p.pick("Tom Lee")
        check("...the click chose the client", p.ev("savedClientIds().clientId") == "c-lee")
    finally:
        p.close()
    p = Page(base)
    try:
        p.ev("addRow('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials', null, true); 1")
        p.ev("_matLib.push({ id: 'm1', name: 'Epoxy A', source: 'custom', unit: 'each', cost: 10 }, { id: 'm2', name: 'Epoxy B', source: 'custom', unit: 'each', cost: 12 }); 1")
        p.ev("(() => { const i = document.querySelector('#materialsBody .item-name-input'); i.focus(); i.value = 'epoxy'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1; })()")
        act = lambda: p.ev("Array.from(document.querySelectorAll('#materialsBody .lib-typeahead-item')).map(l => l.classList.contains('active'))")
        key(p, "ArrowDown"); a1 = act(); key(p, "ArrowDown"); a2 = act(); key(p, "ArrowDown"); a3 = act(); key(p, "ArrowUp"); a4 = act()
        check("the materials list: ArrowDown and ArrowUp move and wrap", [a1, a2, a3, a4] == [[True, False], [False, True], [True, False], [False, True]], [a1, a2, a3, a4])
        key(p, "Escape")
        check("...Escape closes it", p.ev("document.querySelector('#materialsBody .lib-typeahead-dropdown').style.display") == "none")
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


M1 = "<script>window.__pwn=(window.__pwn||0)+1</script>"
M2 = "<img src=x onerror=\"window.__pwn=(window.__pwn||0)+1\">"
M3 = "<svg onload=\"window.__pwn=(window.__pwn||0)+1\"></svg>"
M4 = "\"><img src=x onerror=\"window.__pwn=(window.__pwn||0)+1\">"
HOSTILE_CLIENT = [{"id": "c-evil", "user_id": USER["id"], "company": M1, "first_name": M2, "last_name": M3, "phone": M4, "email": M1 + M2, "created_at": "2026-01-01T00:00:01Z", "updated_at": "2026-01-01T00:00:01Z"}]
HOSTILE_BOATS = [
    {"id": "b-evil1", "client_id": "c-evil", "user_id": USER["id"], "name": M1, "make": M2, "model": M3, "number": M4, "year": M1, "hin": M2, "created_at": "2026-01-01T00:00:02Z", "updated_at": "2026-01-01T00:00:02Z"},
    {"id": "b-evil2", "client_id": "c-evil", "user_id": USER["id"], "name": M3, "make": M4, "model": M1, "number": M2, "year": M3, "hin": M4, "created_at": "2026-01-01T00:00:03Z", "updated_at": "2026-01-01T00:00:03Z"},
]
RAN = "({ pwn: window.__pwn === undefined ? 0 : window.__pwn, added: document.querySelectorAll('img[onerror], svg[onload], #savedClientFindRow script, #savedBoatRow script, #clientsList script, #clientsList img, #clientsList svg, .lib-typeahead-dropdown img, .lib-typeahead-dropdown svg').length, scripts: Array.from(document.scripts).filter(s => s.textContent.indexOf('__pwn') !== -1).length })"


def scenario_hostile(base):
    p = Page(base, clients=HOSTILE_CLIENT, boats=HOSTILE_BOATS)
    try:
        none = p.ev(RAN)
        check("the page starts with nothing run", none["pwn"] == 0 and none["scripts"] == 0, none)
        listed = p.find("script")
        check("a client whose every field holds markup is listed in Find a saved client as text, and nothing ran or was added", listed == [M1] and p.ev(RAN) == none, [listed, p.ev(RAN)])
        p.pick(M1)
        boats = p.boat_list()
        check("...its two boats are listed in Saved boats as text, and nothing ran or was added", len(boats) == 2 and any(M3 in b for b in boats) and p.ev(RAN) == none, [boats, p.ev(RAN)])
        check("...the client fields hold the markup as typed text", [p.val(*CLIENT_IDS)[i] for i in (0, 1, 2, 4)] == [M1, M2, M3, M1 + M2], p.val(*CLIENT_IDS))
        p.ev("openAccountModal(); 1"); time.sleep(0.5)
        p.ev("document.querySelector('[data-panel=acctPanelLibrary]').click(); 1")
        txt = p.ev("document.getElementById('clientsList').textContent")
        check("My Account shows the client and both boats as text, and nothing ran or was added", M1 in txt and M3 in txt and p.ev(RAN) == none, [txt[:120], p.ev(RAN)])
        click_in(p, "#clientsList .client-item[data-client-id=c-evil] .client-act", "Edit")
        values = p.ev("Array.from(document.querySelectorAll('#clientsList [data-editor=client] [data-field]')).map(e => e.value)")
        check("the client editor holds every field exactly as saved, and nothing ran or was added", values == [M1, M2, M3, M4, M1 + M2] and p.ev(RAN) == none, [values, p.ev(RAN)])
        click_in(p, "#clientsList [data-editor=client] .client-act", "Cancel")
        click_in(p, "#clientsList .client-boat[data-boat-id=b-evil2] .client-act", "Edit")
        values = p.ev("Array.from(document.querySelectorAll('#clientsList [data-editor=boat] [data-field]')).map(e => e.value)")
        check("the boat editor holds every field exactly as saved, and nothing ran or was added", sorted(values) == sorted([M3, M4, M1, M2, M3, M4]) and p.ev(RAN) == none, [values, p.ev(RAN)])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


DEP = "({ on: document.getElementById('depositToggle').checked, pct: document.getElementById('depositPct').value, custom: document.getElementById('depositCustomPct').value, customShown: !document.getElementById('depositCustomPct').classList.contains('d-none'), summary: !document.getElementById('depositSummaryBlock').classList.contains('d-none'), label: document.getElementById('depositLabel').textContent })"
OFF = {"on": False, "pct": "50", "custom": "", "customShown": False, "summary": False}


def deposit_state(p):
    d = p.ev(DEP)
    d.pop("label")
    return d


def scenario_deposit(base):
    p = Page(base)
    try:
        p.ev("(() => { document.getElementById('depositToggle').checked = true; const s = document.getElementById('depositPct'); s.value = 'custom'; document.getElementById('depositCustomPct').value = '12'; updateDeposit(); return 1; })()")
        p.clear(); p.save(1.2)
        d = stored(p)
        check("a saved estimate stores its three deposit settings", [d.get("depositRequired"), d.get("depositPct"), d.get("depositCustomPct")] == [True, "custom", "12"], [d.get("depositRequired"), d.get("depositPct"), d.get("depositCustomPct")])
        eid = p.ev("window.__mock.estimates[0].id")
        p.ev("newEstimate(); 1")
        check("New Estimate turns the deposit off", deposit_state(p) == OFF, deposit_state(p))
        p.clear()
        p.ev("loadDraft(window.__mock.estimates[0].estimate_data, window.__mock.estimates[0].id); 1")
        got = p.ev(DEP)
        check("loading it restores the tick, the custom percent and the deposit lines on the page", got["on"] and got["pct"] == "custom" and got["custom"] == "12" and got["customShown"] and got["summary"] and got["label"] == "Deposit Required (12%)", got)
        pdf = p.ev("(() => { const c = _snapCloneLive('summary'); const b = c.querySelector('#depositSummaryBlock'); return { shown: !!b && !b.classList.contains('d-none'), label: (c.querySelector('#depositLabel') || {}).textContent }; })()")
        check("...and the Trello PDF copy of the page shows the restored deposit", pdf == {"shown": True, "label": "Deposit Required (12%)"}, pdf)
        check("...loading writes nothing and saves nothing", not p.calls("estimates") and not p.calls("clients", "insert") and not p.calls("clients", "update"), [(c["table"], c["op"]) for c in p.calls()])
        old = {k: v for k, v in stored(p).items() if not k.startswith("deposit")}
        p.ev("loadDraft(%s, 'E-old'); 1" % json.dumps(old))
        check("an estimate saved before deposits were stored opens with the deposit off, the default percent and no custom percent, even after one with a deposit", deposit_state(p) == OFF, deposit_state(p))
        p.ev("(() => { document.getElementById('depositToggle').checked = true; document.getElementById('depositPct').value = '25'; updateDeposit(); return 1; })()")
        p.ev("loadDraft(window.__mock.estimates[0].estimate_data, 'E-new'); 1")
        got = p.ev(DEP)
        check("loading another estimate replaces what the screen had", got["on"] and got["pct"] == "custom" and got["custom"] == "12", got)
        p.ev("loadDraft(%s, 'E-odd'); 1" % json.dumps(dict(old, depositRequired=True, depositPct="77", depositCustomPct=None)))
        check("a stored percent that is not one of the choices opens at the default percent", p.ev(DEP)["pct"] == "50" and p.ev(DEP)["on"] is True, p.ev(DEP))
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()
    p = Page(base, profile=FREE)
    try:
        check("a free user still sees no deposit controls", p.ev("document.getElementById('depositCalcBlock').classList.contains('d-none')"))
    finally:
        p.close()


def scenario_boat_link(base):
    p = Page(base, clients=QA_CLIENT, boats=QA_BOATS)
    try:
        p.find("qa dealer"); p.pick("QA Dealer")
        p.clear(); p.save(1.2)
        check("a picked client and boat are saved once with both ids", stored(p).get("clientId") == "c-qa" and stored(p).get("boatId") == "b-qa1", [stored(p).get("clientId"), stored(p).get("boatId")])
        p.setf(boatYear="2021"); p.ev("window.__mock.failBoats = true; 1"); p.clear(); p.save(1.5)
        d = stored(p)
        check("a failed update of the picked boat: the stored estimate keeps the client and that boat", d.get("clientId") == "c-qa" and d.get("boatId") == "b-qa1", [d.get("clientId"), d.get("boatId")])
        check("...the failure line is shown, there is one alert and one estimate", p.status()[0] == "Estimate saved. The client could not be saved; save again to retry." and "lib-error" in p.status()[1]
              and len(p.ev("window.__alerts")) == 1 and p.ev("window.__mock.estimates.length") == 1 and p.ev("window.__mock.boats[0].year") == "2020", [p.status(), p.ev("window.__alerts"), p.ev("window.__mock.estimates.length")])
        p.ev("window.__mock.failBoats = false; 1"); p.clear(); p.save(1.5)
        check("...after boat writes recover, one more save gives the boat the new year and there is still one estimate", p.ev("window.__mock.boats[0].year") == "2021" and p.ev("window.__mock.estimates.length") == 1
              and stored(p).get("boatId") == "b-qa1", [p.ev("window.__mock.boats[0].year"), p.ev("window.__mock.estimates.length")])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def scenario_missing_helpers(base):
    p = Page(base, clients=CLIENTS + HOSTILE_CLIENT, boats=BOATS + HOSTILE_BOATS, block=("*materials_library.js*",))
    try:
        none = p.ev(RAN)
        gone = p.ev("[typeof _libEscHtml, typeof showLibStatus, typeof typeaheadKeydown]")
        names = p.find("tom")
        key(p, "ArrowDown"); key(p, "Enter")
        keyed = p.ev("savedClientIds().clientId")
        p.find("tom"); p.pick("Tom Lee")
        picked = p.ev("savedClientIds().clientId")
        listed = p.find("script")
        p.pick(M1)
        boats = p.boat_list()
        key(p, "ArrowDown"); key(p, "Enter")
        fill_new(p); p.clear(); p.save(1.2)
        status = p.status()
        p.ev("openAccountModal(); 1"); time.sleep(0.4)
        p.ev("document.querySelector('[data-panel=acctPanelLibrary]').click(); 1")
        txt = p.ev("document.getElementById('clientsList').textContent")
        check("with materials_library.js not loaded at all, its helpers are gone", gone == ["undefined", "undefined", "undefined"], gone)
        check("...typing in Find, the arrow keys and Enter throw nothing (the keys choose nothing), and clicking still chooses the client", names == ["Tom Lee"] and keyed == "" and picked == "c-lee" and not p.errors(), [names, keyed, picked, p.errors()])
        check("...a saved client shows 'Client saved.' as the status message", status[0] == "Client saved." and "lib-ok" in status[1], status)
        check("...hostile client and boat names are shown as text, and nothing ran or was added", listed == [M1] and len(boats) == 2 and M1 in txt and p.ev(RAN) == none, [listed, boats, p.ev(RAN), none])
        check("...no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


CLOCK = """(() => { let now = 0, id = 1000, q = []; window.setTimeout = (fn, ms) => { q.push({ id: ++id, at: now + (ms || 0), fn }); return id; };
  window.clearTimeout = i => { q = q.filter(t => t.id !== i); };
  window.__tick = ms => { const end = now + ms; for (;;) { const due = q.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; q = q.filter(t => t !== due); now = due.at; due.fn(); } now = end; return 1; }; return 1; })()"""


def tick(p, ms):
    p.ev("window.__tick(%d)" % ms)


def scenario_deposit_tier(base):
    p = Page(base)
    try:
        p.ev("(() => { document.getElementById('depositToggle').checked = true; const s = document.getElementById('depositPct'); s.value = 'custom'; document.getElementById('depositCustomPct').value = '12'; updateDeposit(); return 1; })()")
        p.clear(); p.save(1.2)
        data = stored(p)
        p.ev("newEstimate(); 1"); p.ev("loadDraft(%s, 'E-pro'); 1" % json.dumps(data))
        p.br.ws.call("Emulation.setEmulatedMedia", {"media": "print"})
        shown = p.ev("getComputedStyle(document.getElementById('depositSummaryBlock')).display")
        p.br.ws.call("Emulation.setEmulatedMedia", {"media": ""})
        check("a Pro user loading an estimate with a deposit still sees the deposit lines, on screen and in print", p.ev(DEP)["summary"] and shown != "none", [p.ev(DEP), shown])
    finally:
        p.close()
    p = Page(base, profile=FREE)
    try:
        p.clear(); p.ev("loadDraft(%s, 'E-free'); 1" % json.dumps(data))
        p.br.ws.call("Emulation.setEmulatedMedia", {"media": "print"})
        print_display = p.ev("getComputedStyle(document.getElementById('depositSummaryBlock')).display")
        p.br.ws.call("Emulation.setEmulatedMedia", {"media": ""})
        screen = p.ev("getComputedStyle(document.getElementById('depositSummaryBlock')).display")
        pdf = p.ev("(() => { const b = _snapCloneLive('summary').querySelector('#depositSummaryBlock'); return !b || b.classList.contains('d-none'); })()")
        check("a user who is not Pro loading an estimate that stores a deposit sees no deposit lines: not on screen, not in print, not in the Trello PDF copy", screen == "none" and print_display == "none" and pdf, [screen, print_display, pdf])
        d = p.ev("collectEstimateData()")
        check("...the stored deposit settings are unchanged (the tick, the custom percent and the amount are still held), and nothing is written", [d["depositRequired"], d["depositPct"], d["depositCustomPct"]] == [True, "custom", "12"] and not p.calls("estimates"), [d["depositRequired"], d["depositPct"], d["depositCustomPct"], [(c["table"], c["op"]) for c in p.calls()]])
        p.ev("setUserTier('free'); updateSummary(); 1")
        d = p.ev("collectEstimateData()")
        check("...a later tier update does not clear them", d["depositRequired"] is True and d["depositPct"] == "custom" and d["depositCustomPct"] == "12" and p.ev("getComputedStyle(document.getElementById('depositSummaryBlock')).display") == "none", [d["depositRequired"], d["depositPct"], d["depositCustomPct"]])
        check("...no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()


def scenario_status_timers(base):
    p = Page(base)
    try:
        p.ev(CLOCK)
        p.ev("showLibStatus('First', 'ok', 'savedClientStatus'); 1"); tick(p, 2000)
        p.ev("showLibStatus('Second', 'ok', 'savedClientStatus'); 1"); tick(p, 1500)
        mid = p.ev("document.getElementById('savedClientStatus').textContent")
        tick(p, 1600)
        check("a library status message: a second message shown 2 s after the first is still there when the first one's time is up, and clears after its own", mid == "Second" and p.ev("document.getElementById('savedClientStatus').textContent") == "", mid)
        p.ev("(() => { const i = document.getElementById('clientEmail'); i.value = 'x'; validateEmail(i); return 1; })()"); tick(p, 2000)
        p.ev("(() => { const i = document.getElementById('clientEmail'); i.value = 'y'; validateEmail(i); return 1; })()"); tick(p, 1500)
        shown = p.ev("document.getElementById('clientEmailError').style.display")
        tick(p, 1600)
        check("the invalid email line: the same, a second message keeps its full time", shown == "" and p.ev("document.getElementById('clientEmailError').style.display") == "none", shown)
        p.ev("""(() => { const t = document.createElement('table'); t.innerHTML = '<tbody><tr><td><input class="item-name-input"><input class="cost-input" value="2"><input class="markup-row-input" value="40"><button id="zBtn">save</button></td></tr></tbody>'; document.body.appendChild(t);
                  window.__row = n => { const tr = t.querySelector('tr'); tr.querySelector('.item-name-input').value = n; return saveRowToLibrary(document.getElementById('zBtn')); }; return 1; })()""")
        p.ev("window.__row('Item A').then(() => 1)", wait=True); tick(p, 1500)
        p.ev("window.__row('Item B').then(() => 1)", wait=True); tick(p, 1000)
        mid = p.ev("document.getElementById('zBtn').style.color")
        tick(p, 1100)
        check("the Save to My Library button: a second save keeps its mark for its full time", mid != "" and p.ev("document.getElementById('zBtn').style.color") == "" and p.ev("document.getElementById('zBtn').title") == "Save to My Library", mid)
        p.ev("addRepairTask('Fairing', []); 1")
        card = p.ev("(() => { const c = document.querySelector('.btn-save-template').closest('[id^=repairCard]'); return c.id.replace('repairCard', ''); })()")
        p.ev("""(() => { const id = %s; window.__tpl = n => { document.getElementById('repairCard' + id).querySelector('.repair-name-input').value = n; return saveTaskAsTemplate(id); }; return 1; })()""" % json.dumps(card))
        before = p.ev("document.querySelector('.btn-save-template').innerHTML")
        p.ev("window.__tpl('Tpl A').then(() => 1)", wait=True); tick(p, 1500)
        p.ev("window.__tpl('Tpl B').then(() => 1)", wait=True); tick(p, 1000)
        mid = p.ev("document.querySelector('.btn-save-template').innerHTML")
        tick(p, 1100)
        after = p.ev("document.querySelector('.btn-save-template').innerHTML")
        check("the Save as Template button: a second save keeps its mark for its full time, and the button goes back to its own label", "Saved" in mid and after == before, [before, mid, after])
        check("no errors on the page", not p.errors(), p.errors())
    finally:
        p.close()
    p = Page(base, block=("*materials_library.js*",))
    try:
        p.ev(CLOCK)
        p.ev("scStatus('First', 'ok', 'savedClientStatus'); 1"); tick(p, 2000)
        p.ev("scStatus('Second', 'ok', 'savedClientStatus'); 1"); tick(p, 1500)
        mid = p.ev("document.getElementById('savedClientStatus').textContent")
        tick(p, 1600)
        check("the saved-client status message without the library script: a second message keeps its full time", mid == "Second" and p.ev("document.getElementById('savedClientStatus').textContent") == "", mid)
    finally:
        p.close()
    p = Page(base, path="/alexseal.html")
    try:
        p.ev(CLOCK)
        p.ev("""(() => { document.getElementById('feedbackDescription').value = 'hello'; document.getElementById('feedbackModal').style.display = 'flex'; return 1; })()""")
        send = "document.getElementById('feedbackForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); 1"
        p.ev(send); time.sleep(0.4); tick(p, 1000)
        p.ev("document.getElementById('feedbackDescription').value = 'again'; 1")
        p.ev(send); time.sleep(0.4); tick(p, 600)
        msg = p.ev("[document.getElementById('feedbackMsg').style.display, document.getElementById('feedbackModal').style.display]")
        tick(p, 1500)
        check("the feedback thank-you line: a second send 1 s after the first keeps its message and the form open for its full time", msg == ["block", "flex"] and p.ev("document.getElementById('feedbackMsg').style.display") == "none", msg)
    finally:
        p.close()


def serve(root):
    handler = type("S", (Site,), {"root": str(root)})
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, "http://127.0.0.1:%d" % srv.server_address[1]


def main():
    baseline = sys.argv[sys.argv.index("--baseline") + 1] if "--baseline" in sys.argv else None
    srv, base = serve(SITE)
    bsrv = bbase = None
    if baseline:
        bsrv, bbase = serve(baseline)
    try:
        only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
        for f in [x for x in (scenario_visibility, scenario_find_and_fill, scenario_save, scenario_rule_and_failure, scenario_new_and_load, scenario_boat_rules, scenario_dealer_boats, scenario_outside_hosts, scenario_unlink, scenario_stale_load, scenario_estimate_links, scenario_keyboard, scenario_hostile, scenario_deposit, scenario_deposit_tier, scenario_status_timers, scenario_boat_link, scenario_missing_helpers, scenario_account, scenario_contrast) if not only or x.__name__ == only]:
            try:
                f(base)
            except Exception as e:
                check(f.__name__ + " ran", False, e)
        try:
            if not only:
                scenario_missing(base, bbase)
        except Exception as e:
            check("scenario_missing ran", False, e)
    finally:
        srv.shutdown()
        if bsrv:
            bsrv.shutdown()
    print("%d of %d checks passed" % (sum(results), len(results)))
    sys.exit(0 if results and all(results) else 1)


if __name__ == "__main__":
    import retry_once
    retry_once.guard(__file__)
    main()
