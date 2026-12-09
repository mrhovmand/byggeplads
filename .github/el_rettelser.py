# Henter rettelser til eltegninger (streger og bemærkninger fra appen) ud af delingen og skriver el/rettelser.json.
# Koden til delingen ligger som hemmelighed (SP2_KODE) i GitHub og står ikke i filerne.
import json, os, re, sys, urllib.request, datetime
cfg = open("config.js", encoding="utf-8").read()
url = re.search(r'url:\s*"([^"]*)"', cfg).group(1); key = re.search(r'key:\s*"([^"]*)"', cfg).group(1); email = re.search(r'email:\s*"([^"]*)"', cfg).group(1)
kode = os.environ.get("KODE", "")
if not kode: sys.exit("Hemmeligheden SP2_KODE mangler (Settings > Secrets and variables > Actions).")
def call(path, data=None, token=None):
    h = {"apikey": key, "Content-Type": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url + path, data=json.dumps(data).encode() if data is not None else None, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r: return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"Fejl {e.code} fra delingen ({path.split('?')[0]}). Er koden i SP2_KODE rigtig?")
tok = call("/auth/v1/token?grant_type=password", {"email": email, "password": kode})["access_token"]
rows = call("/rest/v1/materials?select=id,data,deleted,updated_at&id=like.el%3A*", token=tok)
navn = {"ny": "ny føring", "vaek": "fjernes", "pil": "pil (tilgang)", "txt": "tekst"}
out = {"format": "sp2-el-rettelser", "hentet": datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z", "units": {}, "status": {}}
for row in sorted(rows, key=lambda r: r["id"]):
    d = row["data"]
    if row.get("deleted") or d.get("kind") != "el": continue
    dr, pub = d.get("draft"), d.get("pub")
    out["status"][d["unit"]] = {"kladde": dr and dr.get("rev"), "godkendt": pub and pub.get("rev")}
    marks, note = d.get("marks") or [], (d.get("note") or "").strip()
    if not dr or not (marks or note): continue
    out["units"][d["unit"]] = {"rev": dr["rev"], "note": note, "ark_pt": [dr.get("ptw"), dr.get("pth")], "aendret": row["updated_at"],
        "rettelser": [{"nr": i + 1, "type": navn.get(m["t"], m["t"]), **({"tekst": m["s"]} if m.get("s") else {}),
                       "punkter_pt": [[round(u * dr["ptw"], 1), round(v * dr["pth"], 1)] for u, v in m["p"]]} for i, m in enumerate(marks)]}
os.makedirs("el", exist_ok=True)
json.dump(out, open("el/rettelser.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"{len(out['units'])} bolig(er) med rettelser:", ", ".join(out["units"]) or "ingen")
