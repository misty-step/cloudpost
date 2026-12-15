"""Build the portable edition. Only data crosses the boundary to SQLite."""
import json
import sqlite3
from pathlib import Path

def build(folder, series):
    edition = json.loads((folder / "archive.json").read_bytes())
    book = json.loads((folder / "book.json").read_bytes())
    pilot = json.loads((folder / "pilot.json").read_bytes())
    places = json.loads(Path("src/shared/areas.json").read_bytes())["groups"]
    db = sqlite3.connect(folder / "cloudpost.sqlite")
    db.executescript("""
        PRAGMA foreign_keys=ON;
        CREATE TABLE edition(day TEXT, run TEXT, annual TEXT, local TEXT, story_run TEXT);
        CREATE TABLE sources(id INTEGER PRIMARY KEY, url TEXT, publisher TEXT, medium TEXT, UNIQUE(url,publisher,medium));
        CREATE TABLE places(id TEXT PRIMARY KEY, name TEXT, state TEXT, fips TEXT);
        CREATE TABLE records(
            id TEXT PRIMARY KEY, place TEXT REFERENCES places, project TEXT, site TEXT, topic TEXT,
            kind TEXT, date TEXT, title TEXT, text TEXT, caveat TEXT, value REAL, unit TEXT,
            source_id INTEGER REFERENCES sources, locator TEXT, due TEXT, deal TEXT, stage TEXT,
            outcome TEXT, pilot INTEGER, checked TEXT, collection TEXT, dataset TEXT, scope TEXT,
            CHECK ((value IS NULL)=(unit IS NULL)));
        CREATE TABLE citations(record TEXT REFERENCES records, url TEXT NOT NULL, PRIMARY KEY(record,url));
        CREATE TABLE targets(id TEXT PRIMARY KEY,state TEXT,place TEXT REFERENCES places,project TEXT,topic TEXT,scope TEXT,status TEXT);
        CREATE TABLE target_evidence(target TEXT REFERENCES targets,record TEXT REFERENCES records,PRIMARY KEY(target,record));
        CREATE TABLE geography(record TEXT REFERENCES records, place TEXT REFERENCES places, PRIMARY KEY(record,place));
        CREATE TABLE observations(record TEXT REFERENCES records, period TEXT, value REAL NOT NULL, source_id INTEGER REFERENCES sources, PRIMARY KEY(record,period));
        CREATE TABLE pilot(id INTEGER PRIMARY KEY, state TEXT, actor TEXT, award TEXT, status TEXT);
        CREATE INDEX by_topic ON records(topic,place);
        CREATE INDEX by_deal ON records(deal,stage);
        CREATE INDEX by_place ON geography(place);
        CREATE VIEW evidence AS SELECT records.*, sources.publisher, sources.url, sources.medium FROM records JOIN sources ON records.source_id=sources.id;
        CREATE VIEW history AS SELECT records.project,records.place,records.topic,observations.period,observations.value,records.unit,sources.publisher,sources.url,observations.record
          FROM observations JOIN records ON records.id=observations.record JOIN sources ON observations.source_id=sources.id;
    """)
    db.execute("INSERT INTO edition VALUES(:day,:run,:annual,:local,:storyRun)",pilot)
    db.executemany("INSERT INTO pilot VALUES(:pilot,:state,:actor,:award,:status)",pilot["projects"])
    db.executemany("INSERT INTO places VALUES(?,?,?,?)",
                   [(k,g["name"],g["state"],g["fips"]) for k,g in places.items()])
    db.executemany("INSERT INTO places VALUES(?,?,?,NULL)",[(s,s,s) for s in sorted({"US"} | {p["state"] for p in places.values()})])
    urls={}
    def ref(url, rec):
        key=url,rec["source"],rec["medium"]
        if key not in urls:
            urls[key]=db.execute("INSERT INTO sources(url,publisher,medium) VALUES(?,?,?)",key).lastrowid
        return urls[key]
    records={r["id"]:r for r in edition["records"]}
    for key,r in records.items():
        row=[r.get(k) for k in ("id","place","project","site","topic","kind","date","title","text","limit","value","unit")]
        row+=[ref(r["url"],r)]+[r.get(k) for k in ("locator","due","deal","stage","outcome","pilot","checked","collection","dataset","scope")]
        db.execute("INSERT INTO records VALUES("+",".join(["?"]*len(row))+")",row)
        for url in dict.fromkeys(r.get("references", [])):
            db.execute("INSERT INTO citations VALUES(?,?)",(key,url))
        for place in [r["place"],*r.get("places",[])]:
            db.execute("INSERT INTO geography VALUES(?,?)",(key,place))
    register=json.loads((folder / "coverage.json").read_bytes())
    for t in register["targets"]:
        db.execute("INSERT INTO targets VALUES(:id,:state,:place,:project,:topic,:scope,:status)",t)
        db.executemany("INSERT INTO target_evidence VALUES(?,?)",[(t["id"],r) for r in t["records"]])
    for point in json.loads(series.read_bytes()):
        key=point["id"]
        db.execute("INSERT INTO observations VALUES(?,?,?,?)",(key,point["period"],point["value"],ref(point["url"],records[key])))
    db.commit()
    def count(table):
        return db.execute("SELECT count(*) FROM "+table).fetchone()[0]
    if (db.execute("PRAGMA integrity_check").fetchone()[0]!="ok" or db.execute("PRAGMA foreign_key_check").fetchall()
        or count("targets")!=pilot["trackedTargets"] or count("history")!=pilot["observations"] or count("evidence")!=pilot["records"] or count("pilot")!=10
        or any(records[r["id"]]!=r for r in book["records"])):
        raise ValueError("Inconsistent exports")
    print("Verified",count("evidence"),"records,",count("history"),"observations,",count("sources"),"attributions")
    db.close()

if __name__=="__main__":
    build(Path("publication"),Path("series.json"))
