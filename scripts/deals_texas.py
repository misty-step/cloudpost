"""Texas state registrations, local incentive agreements and audited construction outcomes."""
from collections import Counter
import csv
from datetime import date, datetime, timezone
from hashlib import sha256
import io
import json
from pathlib import Path
import re

from bs4 import BeautifulSoup
import requests

COMPTROLLER = "Texas Comptroller of Public Accounts"
PROGRAM = "https://comptroller.texas.gov/taxes/data-centers/"
REGISTER = PROGRAM+"data-center-lists.php"
INDEX = "https://assets.comptroller.texas.gov/open-data-files/ch380.csv"
DETAIL = ("https://comptroller.texas.gov/economy/development/search-tools/ch380-381/"
          "economic-development-agreements-details.php?agreement=")
AUDIT = ("https://www.fortworthtexas.gov/files/assets/public/v/2/internal-audit/documents/"
         "fy2019/2018-10-05-property-tax-abatement-winner-llc.pdf")
# The result columns are a raster image in the original. Verify the complete
# file before using the transcription of PDF p. 7, left column. A changed
# table must never inherit the prior document's determinations.
AUDIT_SHA = "ac9b15e5661b0e72ea84c8b1ec12dcb30c0d217e3dbbc32a63940edfd3f9601d"
WINNER_SHA = "18e487b6e4c9e8ea9b590f764fb35b305db5e964019ea238a6feef72d1ef8542"
SIGNED = "https://assets.comptroller.texas.gov/dat/ch380/0004880/0004880-Fort%20Worth.pdf#page=12"
HEADER = ["Data Center", "Effective Date", "Owner Name", "Owner Registration Number",
          "Occupant Name", "Occupant Registration Number", "Operator Name",
          "Operator Registration Number", "Exemption End Date"]
KEY = "Agreement Number"
COUNTY = "County affected by agreement"
BODY = "Summary of Agreement"
CENTERS = re.compile(r"\bdata[ -]?cent(?:er|re)s?\b", re.I)


def clean(s):
    return " ".join(s.split())


def valid_label(s):
    return 1 <= len(s) <= 680 and not re.search(r"[\x00-\x1f\x7f-\x9f]", s)


def get(url):
    if url not in {INDEX, REGISTER, PROGRAM, AUDIT}:
        raise ValueError("Unknown Texas publication")
    with requests.get(url, stream=True, timeout=(6, 18), allow_redirects=False) as res:
        if res.status_code != 200:
            raise ValueError("Texas publication unavailable")
        data = bytearray()
        for block in res.iter_content(65536):
            data.extend(block)
            if len(data) > (12_000_000 if url==INDEX else 2_000_000):
                raise ValueError("Texas publication too large")
    return bytes(data)


def stamp(s):
    return datetime.strptime(s,"%m/%d/%Y").date()


def registrations(raw, today):
    doc = BeautifulSoup(raw.decode("utf-8"), "html.parser")
    names = {"Registered Qualifying Data Center Projects":"DC",
             "Registered Qualifying Large Data Center Projects":"LD"}
    found = set()
    rows = []
    for block in doc.find_all("details"):
        code = names.get(clean(block.summary.get_text(" "))) if block.summary else None
        if not code:
            continue
        if code in found or [clean(c.get_text(" ")) for c in block.select("thead th")] != HEADER:
            raise ValueError("Changed Texas registration columns")
        found.add(code)
        for tr in block.select("tbody tr"):
            cells = [clean(c.get_text(" ")) for c in tr.find_all(["td","th"], recursive=False)]
            if len(cells)!=9:
                continue
            name, begin, owner, _, occupant, _, operator, _, end = cells
            try:
                day = stamp(begin)
                if not date(2013,9,1)<=day<=today or (end and stamp(end)<day):
                    continue
            except ValueError:
                continue
            # Never join different facilities sharing an owner or occupant.
            # The shared project prefix must agree across every supplied role.
            ids = set()
            for col,role in ((3,"OW"),(5,"OC"),(7,"OP")):
                field = re.sub(r"\s+", "", cells[col].removeprefix("LLC ").removeprefix("LP "))
                if not field and col==3 and not owner:
                    continue
                if not re.fullmatch(rf"(?:{code}\d{{6}}-{role}\d+)+",field):
                    break
                ids.update(re.findall(code+r"\d{6}",field))
            else:
                if len(ids)!=1 or not all(valid_label(v) for v in (name, occupant, operator)) or (owner and not valid_label(owner)):
                    continue
                ref = ids.pop()
                end_text = f" The listed exemption ends {stamp(end).isoformat()}." if end else ""
                role_text = (f"Owner {owner}. " if owner else "")+f"Occupant {occupant}. Operator {operator}."
                label = "large project" if code=="LD" else "data center"
                rows.append(dict(id="tx-reg-"+ref.lower(), medium="government", place="TX",
                    project=name+" · "+ref, date=day.isoformat(), topic="tax", kind="observed",
                    title=f"Texas {label} registration · {ref}", text=role_text+end_text,
                    limit="The effective date concerns sales tax registration. The state omits addresses, actual savings and compliance findings. An end date gives no reason for closure.",
                    value=None, unit=None, source=COMPTROLLER, url=REGISTER,
                    locator=f"Registered qualifying {label} projects · {name} · {ref} · {begin}"))
    if found!=set(names.values()):
        raise ValueError("Missing Texas registration table")
    counts = Counter(r["id"] for r in rows)
    return [r for r in rows if counts[r["id"]]==1]


def policy(raw):
    doc = BeautifulSoup(raw.decode("utf-8"),"html.parser")
    thresholds = {"Qualifying Data Centers Overview": ("DC",20,200),
                  "Qualifying Large Data Center Project Overview": ("LD",40,500)}
    for item in doc.select("details summary"):
        if clean(item.get_text(" "))!="Certification Requirements":
            continue
        prior = item.find_previous("h2")
        title = clean(prior.get_text(" ")) if prior else ""
        if title not in thresholds:
            continue
        code,jobs,millions = thresholds.pop(title)
        terms = clean(item.parent.get_text(" "))
        if not all(test in terms for test in (f"creating at least {jobs} qualifying jobs in the county",
                    f"capital investment of at least ${millions} million", "over a five-year period")):
            continue
        for topic,value,unit in [("jobs",jobs,"jobs"),("investment",millions*1_000_000,"USD")]:
            yield dict(id=f"tx-floor-{code.lower()}-{topic}", medium="government", place="TX",
                project=f"Texas sales tax exemption · {code}", topic=topic, kind="policy", scope="program",
                title=f"Texas {code} program minimum · "+(f"{jobs} qualifying jobs" if topic=="jobs" else f"${millions} million"),
                date="2026-12-15", value=value, unit=unit,
                text=f"The program requires a commitment to create {jobs} qualifying jobs in the county and invest at least ${millions} million over five years.",
                limit="Policy reviewed in December 2026. Individual project terms and subsequent performance require separate records.",
                source=COMPTROLLER, url=PROGRAM, locator=f"{title} · Certification Requirements")


# Use individually reviewed terms only while the filing's identity and summary still
# matches. The public CSV also contains contact details. Never publish them.
# Values use the scope and units in the named summary, without aggregating
# phases, summing grants or inferring meter readings from design targets.
TERMS = {
    "0003113": ("cf796fade2b171116caabbfdbc76745c4812bfee72f752b6aaebb31d93e96047", [
        ("jobs",25,"FTEs",None,"25 new full-time equivalents","Dallas County conditioned the five-year, 50% real property abatement on 25 new full-time equivalents and a tax base increase of at least $108 million."),
        ("tax",108_000_000,"USD",None,"$108 million in added tax base","This target concerns taxable value. County tax revenue depends on tax rates and abatements.")]),
    "0006911": ("257a21f89b6e2cc7d85f02ca391ca4d961670e7b7b514c3c4666bed33f201abb", [
        ("investment",80_000_000,"USD","2026-12-31","$80 million in property improvements","Switch agreed to invest in real and personal property by the end of 2026."),
        ("jobs",15,"jobs",None,"At least 15 full-time employees","The filing sets a minimum staffing level at the facility. It does not specify a separate hiring deadline.")]),
    "0009381": ("ebbe5190bc30971105f1207e7a1d86eff4152acaf601fa25e3b368ccaa441c3a", [
        ("buildings",350_000,"sq ft","2027-01-01","A campus of at least 350,000 square feet","The Lancaster agreement also sets a $250 million taxable valuation target."),
        ("tax",250_000_000,"USD","2027-01-01","$250 million in taxable valuation","Lancaster lists a valuation requirement alongside conditional tax rebates of up to 45%.")]),
    "0010527": ("ce20efda7a1d25b997966dd2defafbc586ded0cb02c235d942d2aa16fb81d894", [
        ("tax",40,"%",None,"A conditional 40% rebate","A business personal property valuation threshold triggers a rebate of 40% of the tax paid for the next two years.")]),
    "0011738": ("f8b23f5052fe88c0e2e244c9c1220aa9d5766c5ea2951de1bb0987849e76c7c3", [
        ("tax",18_700_000_000,"USD","Before agreement expiration","$18.7 billion minimum taxable value","Sulphur Springs lists three phases with minimum capacities of 800, 1,200 and 1,000 MW. These are construction requirements. Actual demand is unknown.")]),
    "0014278": ("add853e09ff8849005b48880a16ce12b8a412eaad7d00eac58a73ea884c325b0", [
        ("investment",10_000_000_000,"USD","Within ten years","A combined $10 billion investment target","The owner and tenants intend to invest at least this much across improvements and tangible personal property.")]),
    "0014340": ("919f5822b4c44a3d1688d0b101e48eaaa4b0e14c36410b5db7971bbda6798a57", [
        ("community",1_000_000,"USD","Within 30 days after construction","A $1 million donation to Glenn Heights","The agreement calls for completion by December 31, 2028 and makes the donation a condition of the grant. The filing names Dallas and Ellis counties.")]),
    "0014853": ("416c415c510e021f784995d479563b2483640d003d57316a0b1cf6fa2b98f333", [
        ("jobs",30,"jobs",None,"At least 30 full-time employees","GXMG committed to at least 30 jobs at an average salary of $60,000 to operate and maintain the powered shell."),
        ("tax",130_000_000,"USD","After completion","$130 million in taxable improvements","The agreement calls for taxable real property improvements of at least $130 million as appraised by McLennan County.")]),
}


def fingerprint(row):
    fields = [KEY, "Local Government Name", "Entity Name", "Government Type",
              "Effective Date", "Expiration Date", BODY]
    return sha256("|".join(clean(row[k]) for k in fields).encode()).hexdigest()


def local(raw, today):
    groups = json.loads((Path(__file__).resolve().parents[1]/"src/shared/areas.json").read_text())["groups"]
    counties = {g["name"].removesuffix(" County"):k for k,g in groups.items() if g["state"]=="TX"}
    table = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
    fields = {KEY,COUNTY,BODY,"Government Type","Local Government Name","Agreement status","Entity Name",
              "Agreement Type","Effective Date","Expiration Date","Previous agreement number"}
    if not fields.issubset(table.fieldnames or []):
        raise ValueError("Changed Texas local agreement table")
    rows = list(table)
    counts = Counter(r[KEY] for r in rows)
    prior = {r["Previous agreement number"] for r in rows}
    for row in rows:
        ref = row[KEY]
        if not ref or not re.fullmatch(r"\d{7}",ref) or counts[ref]!=1:
            continue
        # Winner's grant payment schedule was amended after the audit.
        # Keep the original filing for that historical period alone.
        if ref in prior and ref!="0004880":
            continue
        if row["Agreement status"]!="Active" or row["Government Type"] not in {"City","County"}:
            continue
        government,actor,summary = (clean(row[k] or "") for k in ("Local Government Name","Entity Name",BODY))
        if not valid_label(government) or not valid_label(actor) or not summary or not CENTERS.search(actor+" "+summary):
            continue
        try:
            begin = date.fromisoformat(row["Effective Date"])
            end = date.fromisoformat(row["Expiration Date"])
        except (ValueError,TypeError):
            continue
        if not begin<=today<=end:
            continue
        areas = {v.strip() for k,v in row.items() if k and k.startswith(COUNTY) and v and v.strip()}
        if row["Government Type"]=="County":
            areas.add(government)
        place = counties.get(next(iter(areas)),"TX") if len(areas)==1 else "TX"
        key = "tx-380-"+ref
        base = dict(place=place,project=f"{actor} · {government} · {ref}",medium="government",
                    date=begin.isoformat(),source=f"{government} · Texas Comptroller",
                    url=DETAIL+ref,locator=f"Chapters 380–381 · {ref} · Purpose of Agreement")
        digest = fingerprint(row)
        if ref=="0004880":
            if digest!=WINNER_SHA:
                continue
            base["references"] = [SIGNED, DETAIL+"0012683"]
        expected,measures = TERMS.get(ref,(None,[]))
        if digest==expected:
            for topic,value,unit,due,title,text in measures:
                deal = key+"-"+topic
                # Hutto's filed summary describes intent, without specifying
                # an enforceable investment obligation on the tenants.
                stage, kind = ("projected","plan") if ref=="0014278" else ("contracted","contract")
                out = dict(base,id=deal+"-"+stage,deal=deal,stage=stage,kind=kind,
                           topic=topic,title=title,text=text,value=value,unit=unit,
                           limit="The local filing identifies terms. Delivery and actual incentive payments require separate evidence.")
                if due:
                    out["due"] = due
                yield out
        elif ref=="0004880":
            yield dict(base,id=key+"-filing",kind="context",topic="buildings",value=None,unit=None,
                       title="Fort Worth · Original Winner LLC agreement",
                       text="The 2015 filing identifies a Fort Worth data center with a December 2017 construction deadline.",
                       limit="This filing covers the period examined by the city auditor. Amendment 0012683 later addressed grant timing and spending credits.")
        else:
            yield dict(base,id=key+"-filing",kind="context",topic="buildings",value=None,unit=None,
                       title=f"{government} incentive filing · {ref}",
                       text=f"{government} reported a development agreement with {actor} from {begin} to {end}.",
                       limit="The filing names a data center or data center company. Check the signed agreement for project scope and conditions.")


# The local filing supplies the county, effective date and actor. The city's
# independent audit supplies both sides of each comparison. Use only its
# Chapter 380 column. The same construction appears in the tax abatement column.
MEASURES = [
    ("construction","investment","Total construction",125_000_000,784_208_081,"USD",
     "Construction costs exclude the separate personal property requirement."),
    ("area","buildings","Commercial floor area",100_000,466_810,"sq ft",
     "The minimum differs from the approximate area in the state filing. The city reviewed occupancy records."),
    ("local","investment","Fort Worth construction spending",50_000_000,74_215_330,"USD",
     "This local spending contributes to total construction. The target determines a spending credit."),
    ("mwbe","investment","Spending with minority- and women-owned firms certified by Fort Worth",25_000_000,1_209_061,"USD",
     "The city listed $2,420 of $50,000 in eligible spending credit. Missing this target does not establish default on the agreement."),
]


def audited(raw, filings):
    filing = next((r for r in filings if r["id"]=="tx-380-0004880-filing"),None)
    if not filing or filing["place"]!="48439" or filing["date"]!="2015-07-13" or \
            filing["project"]!="Winner, LLC · Fort Worth · 0004880":
        raise ValueError("Missing Winner LLC agreement")
    if not raw.startswith(b"%PDF-") or sha256(raw).hexdigest()!=AUDIT_SHA:
        raise ValueError("Changed Fort Worth audit")
    for suffix,topic,label,required,actual,unit,limit in MEASURES:
        deal = "tx-380-0004880-"+suffix
        base = dict(place="48439",project="Winner LLC (Facebook) · "+label,topic=topic,
                    medium="government",deal=deal,unit=unit,due="2017-12-31",source="Fort Worth Department of Internal Audit",
                    url=AUDIT+"#page=7",locator="Audit 2018.082 AC · PDF p. 7 · Chapter 380, year 1 · "+label,
                    references=[filing["url"], SIGNED],
                    limit=limit+" The audit covers the initial construction period only.")
        subject=label[0].lower()+label[1:] if not label.startswith("Fort Worth") else label
        def amount(n):
            return f"${n:,}" if unit=="USD" else f"{n:,} square feet"
        yield dict(base,id=deal+"-contracted",kind="contract",stage="contracted",value=required,date=filing["date"],
                   title=f"{label} · {amount(required)} target",
                   text=f"Fort Worth’s first-year audit lists a {subject} target of {amount(required)} under the 2015 agreement.")
        yield dict(base,id=deal+"-final",kind="observed",stage="final",value=actual,date="2018-10-05",
                   title=f"{label} · {amount(actual)} recorded",
                   text=f"The city audited 2015–2017 and recorded {amount(actual)} for {subject}, against {amount(required)}.",
                   outcome="met" if actual>=required else "missed")


def collect(load=get):
    today = datetime.now(timezone.utc).date()
    records = []
    for url,reader in [(INDEX,lambda raw:local(raw,today)),(AUDIT,lambda raw:audited(raw,records)),
                       (REGISTER,lambda raw:registrations(raw,today)),(PROGRAM,policy)]:
        try:
            batch = list(reader(load(url)))
            records.extend(batch)
        except (requests.RequestException,ValueError,csv.Error) as exc:
            print("Texas source unavailable",url,type(exc).__name__,flush=True)
    print(len(records),"Texas records,",sum("outcome" in r for r in records),"audited measures",flush=True)
    return records
