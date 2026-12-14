import county from "./milestones-loudoun.json";
import type { ImpactSeries, ProjectMilestone } from "./types.ts";

export const buildingImpact: ImpactSeries[] = [{
  id: "loudoun-built", place: "loudoun", topic: "buildings", label: "Buildings completed by year",
  scope: "Loudoun County · September 1, 2026 inventory", unit: "buildings", kind: "observed",
  source: "Loudoun County · Data center dashboard", url: "https://www.loudoun.gov/6439/Data-Center-Dashboard",
  note: "The county assigns a year from the final building or occupancy permit. Of 199 built data center buildings, 197 have a year. Another 50 were under construction. The last year is partial. Completion does not establish when servers began running.",
  points: Object.entries(county.years).map(([period, value]) => ({ period, value })),
}];

const metaReport = "https://sustainability.atmeta.com/wp-content/uploads/2026/08/Meta-2026-Sustainability-Report.pdf";
const campuses = [
  ["19153", "Altoona, IA", [950705, 1043606, 1243306, 1585392, 2124570], [37, 53, 46, 64, 54]],
  ["49049", "Eagle Mountain, UT", [229946, 504049, 787740, 1115619, 1303626], [15, 24, 23, 35, 43]],
  ["51087", "Henrico, VA", [515270, 701003, 805061, 948859, 1222949], [21, 15, 11, 24, 27]],
  ["35061", "Los Lunas, NM", [717932, 929488, 1110100, 1143067, 1402163], [40, 43, 75, 67, 83]],
  ["04013", "Mesa, AZ", [null, null, null, 24657, 304213], [null, null, null, 15, 81]],
  ["39089", "New Albany, OH", [511414, 702694, 793063, 521217, 626717], [32, 23, 19, 23, 13]],
] as const;

export const campusImpact: ImpactSeries[] = campuses.flatMap(([place, location, energy, water]) =>
  (["electricity", "water"] as const).map((topic): ImpactSeries => {
    const power = topic === "electricity";
    return {
      id: `meta-${topic}-${place}`, place, topic, kind: "observed",
      label: power ? "Campus electricity use" : "Campus water withdrawals",
      scope: "Meta · " + location, unit: power ? "MWh" : "million gal",
      source: "Meta · 2026 Sustainability Report", url: metaReport + (power ? "#page=74" : "#page=75"),
      note: "Annual company figures for this campus only. " + (power
        ? "Electricity use can include work before the public opening."
        : "Withdrawals include water returned after use. Meta rounds to whole millions of gallons."),
      points: (power ? energy : water).flatMap((value, i) =>
        value === null ? [] : [{ period: String(2021 + i), value }]),
    };
  })
);

// Local permit points are evidence for the mapped building. The county does
// not establish operator identity or the commissioning date. Keep this list
// separate from the status and power fields of the facility catalog.
function permits(): ProjectMilestone[] {
  const events: ProjectMilestone[] = [];
  for (const { site, address, issued, final, permit } of county.permits) {
    const url = county.layer + "/query?where=PERMIT_NUM%3D%27" + encodeURIComponent(permit) +
      "%27&outFields=AM_BASE_ADDRESS,PERMIT_NUM,BP_ISSUE_DT,BP_FINAL_DT,YEAR_BUILT,BUILT_STATUS&returnGeometry=false&f=html";
    const citation = { site, url, topic: "development", kind: "observed", source: "Loudoun County · " + permit } as const;
    events.push({
      ...citation, event: "permitted", date: issued,
      text: `The county issued a building permit at ${address}. The county point falls inside this building outline. The permit does not identify the current operator.`,
    });
    if (final) events.push({
      ...citation, event: "completed", date: final,
      text: `The county recorded a final permit at ${address} inside this outline. The start of operations is unconfirmed.`,
    });
  }
  return events;
}

const googleIowa = "https://datacenters.google/locations/iowa/";
const googleOregon = "https://datacenters.google/locations/oregon/";
const googleWater = "https://sustainability.google/files/1699a2e19277e478b38a659f00cb38398a836e8c/download-1699a2e1.pdf#page=97";
const washington = "https://www.commerce.wa.gov/wp-content/uploads/2018/01/Commerce-Data-Center-Study-and-appendices-2017.pdf#page=23";
const councilBluffs = "https://www.kios.org/business/2012-11-18/google-increasing-its-investment-in-council-bluffs";
const henrico = "https://www.vedp.org/success-story/meta-friends-virginia";
const mesa = "https://datacenters.atmeta.com/2025/01/mesa-we-are-online/";
const kuna = "https://datacenters.atmeta.com/2026/09/kuna-we-are-online/";
const sail = "https://cowetacoga.api.civicclerk.com/v1/Meetings/GetMeetingFileStream(fileId=3332,plainText=false)";
const sailFiling = "https://apps.dca.ga.gov/DRI/AdditionalForm.aspx?driid=4361";
const louisiana = "meta-richland-parish-hyperion";
const coweta = "prologis-project-sail-coweta";
const compass = "im3-va-compass-iad-ie";

function entry(
  site: string, date: string, event: ProjectMilestone["event"], topic: ProjectMilestone["topic"],
  kind: ProjectMilestone["kind"], text: string, source: string, url: string,
): ProjectMilestone {
  return { site, date, event, topic, kind, text, source, url };
}

// Keep the precision of the event dates in the record. A dated update can
// describe an announcement or a reporting period without dating a physical change.
export const milestones: ProjectMilestone[] = [
  entry("google-the-dalles", "2006", "opened", "development", "reported",
    "Google opened its first data center in The Dalles.", "Google · Oregon milestones", googleOregon),
  entry("google-the-dalles", "2015", "construction", "development", "reported",
    "Google began building a fourth data center in The Dalles.", "Google · Oregon milestones", googleOregon),
  entry("google-the-dalles", "2025", "update", "water", "reported",
    "Google reported withdrawing 654.3 million gallons and consuming 469 million across its facilities in The Dalles.",
    "Google · Environmental Report", googleWater),
  entry("microsoft-quincy", "2007", "opened", "development", "reported",
    "Microsoft opened its Quincy data center.", "Washington Department of Commerce · Table 8", washington),
  entry("microsoft-quincy", "2011", "expanded", "development", "reported",
    "The state records a 144,000-square-foot expansion in Quincy.", "Washington Department of Commerce · Table 8", washington),
  entry("google-council-bluffs", "2009", "opened", "jobs", "reported",
    "The first Google facility opened in Council Bluffs. Local reporting attributed 130 jobs to that facility.",
    "KIOS · Omaha Public Radio", councilBluffs),
  entry("google-council-bluffs", "2012", "construction", "development", "reported",
    "Google broke ground on a second Council Bluffs facility.", "KIOS · Omaha Public Radio", councilBluffs),
  entry("google-council-bluffs", "2025", "update", "water", "reported",
    "Google reported 1,746.4 million gallons withdrawn and 1,346 million consumed across its Council Bluffs facilities.",
    "Google · Environmental Report", googleWater),
  entry("google-cedar-rapids-big-cedar", "2025", "proposed", "development", "plan",
    "Google announced plans for a new data center in Cedar Rapids.", "Google · Iowa milestones", googleIowa),
  entry("google-stillwater-oklahoma", "2025", "proposed", "development", "plan",
    "Google announced plans for a data center campus in Stillwater.", "Google · Oklahoma milestones",
    "https://datacenters.google/locations/oklahoma/"),
  entry("meta-altoona", "2013", "construction", "development", "reported",
    "Facebook broke ground on its Altoona campus.", "Meta · Altoona fact sheet",
    "https://datacenters.atmeta.com/wp-content/uploads/2026/09/Meta_s-Altoona-Data-Center.pdf"),
  entry("meta-altoona", "2014-11", "opened", "development", "reported",
    "Facebook announced its Altoona facility was online and used outside air for cooling.", "Facebook",
    "https://about.fb.com/news/2014/11/facebooks-altoona-data-center-is-now-online/"),
  entry("meta-altoona", "2025", "update", "water", "reported",
    "Meta reported 35 million gallons of water consumed in Altoona. The report does not isolate the cooling share.",
    "Meta · Sustainability Report", metaReport + "#page=76"),
  entry("meta-henrico", "2017-10", "proposed", "jobs", "plan",
    "Facebook announced a data center in White Oak with a target of 200 jobs.",
    "Virginia Economic Development Partnership", henrico),
  entry("meta-henrico", "2018-02", "construction", "development", "reported",
    "Site work began at the Henrico campus.", "Virginia Economic Development Partnership", henrico),
  entry("meta-henrico", "2020-08", "opened", "development", "reported",
    "The first phase of the Henrico campus went online.", "Virginia Economic Development Partnership", henrico),
  entry("meta-henrico", "2023", "completed", "development", "reported",
    "The state reports completion of the Henrico campus three years after the first phase began operating.",
    "Virginia Economic Development Partnership", henrico),
  entry("meta-henrico", "2026", "update", "jobs", "reported",
    "Meta’s fact sheet reports 200 or more operational jobs and 1,500 tradespeople at peak construction.",
    "Meta · Henrico fact sheet", "https://datacenters.atmeta.com/wp-content/uploads/2026/09/Meta_s-Henrico-Data-Center.pdf"),
  entry("meta-mesa", "2021", "construction", "development", "reported",
    "Meta broke ground in Mesa.", "Meta · Mesa opening", mesa),
  entry("meta-mesa", "2025-01", "opened", "jobs", "reported",
    "Meta reported over 200 operational jobs when it announced the Mesa facility was serving traffic.", "Meta · Mesa opening", mesa),
  entry("meta-kuna-idaho", "2022", "construction", "development", "reported",
    "Meta broke ground in Kuna.", "Meta · Kuna opening", kuna),
  entry("meta-kuna-idaho", "2025", "update", "water", "reported",
    "Before the public launch, Meta reported about one million gallons withdrawn. This does not establish typical demand in operation.",
    "Meta · Sustainability Report", metaReport + "#page=75"),
  entry("meta-kuna-idaho", "2026-09", "opened", "jobs", "reported",
    "Meta announced the facility was online. It counted 1,600 workers at peak construction, a temporary workforce.",
    "Meta · Kuna opening", kuna),
  entry("meta-temple", "2026-07", "opened", "jobs", "reported",
    "At launch Meta reported nearly 100 roles in operations, compared with 1,200 tradespeople at peak construction.",
    "Meta · Temple opening", "https://datacenters.atmeta.com/2026/07/temple-we-are-online/"),
  entry("microsoft-mount-pleasant", "2026-06", "opened", "development", "reported",
    "Microsoft announced the first facility was fully operational. A second building was still under construction.",
    "Microsoft", "https://news.microsoft.com/source/2026/06/23/microsoft-completes-construction-on-first-datacenter-facility-in-mount-pleasant-wisconsin/"),
  entry(louisiana, "2024-12-04", "proposed", "jobs", "plan",
    "Meta projected more than 500 jobs in operations and more than 5,000 workers at peak construction.",
    "Meta · Initial announcement", "https://datacenters.atmeta.com/2024/12/hello-louisiana/"),
  entry(louisiana, "2024-12", "construction", "development", "reported",
    "Meta reported breaking ground on the Richland Parish campus in December.",
    "Louisiana Economic Development", "https://www.opportunitylouisiana.gov/news/one-year-in-metas-richland-parish-data-center-supports-louisiana-economy-with-875m-in-contracts"),
  entry(louisiana, "2025-08-20", "update", "electricity", "reported",
    "State regulators approved an agreement for three gas power plants and transmission work. The decision concerns supply infrastructure.",
    "Entergy Louisiana", "https://www.entergy.com/news/entergy-louisiana-receives-lpsc-approval-for-major-infrastructure-investments-to-support-metas-data-center-and-improve-reliability"),
  entry(louisiana, "2026-07-13", "update", "jobs", "plan",
    "Meta raised its forecast to 1,000 operational jobs and over 7,500 jobs at peak construction. Actual staffing remains to be verified.",
    "Meta · Revised plan", "https://datacenters.atmeta.com/2026/07/deepening-our-investment-in-richland-parish-louisiana/"),
  entry(coweta, "2024-12", "proposed", "development", "observed",
    "The applicant filed a request to rezone land for Project Sail.", "Coweta County · Commission minutes", sail + "#page=6"),
  entry(coweta, "2025", "update", "water", "plan",
    "The review form updated in January 2025 estimated water demand at 9.1 million gallons a day. It did not specify a peak.",
    "Georgia Department of Community Affairs · DRI 4361", sailFiling),
  entry(coweta, "2025-01-08", "update", "tax", "plan",
    "The application estimated $163 million in annual local taxes. That figure represents a projection of future revenue.",
    "Georgia Department of Community Affairs · DRI 4361", sailFiling),
  entry(coweta, "2026-03-26", "update", "water", "plan",
    "Riverkeeper described a revised peak of 300,000 gallons a day at full build-out. The two forecasts cannot establish actual savings.",
    "Chattahoochee Riverkeeper · Fact sheet", "https://chattahoochee.org/wp-content/uploads/2026/03/Project-Sail-Fact-Sheet-March-2026.pdf#page=2"),
  entry(coweta, "2026-04-07", "update", "noise", "plan",
    "The applicant told commissioners it would meet sound limits during operation. That commitment needs an operational noise study to verify.",
    "Coweta County · Commission minutes", sail + "#page=8"),
  entry(coweta, "2026-04-07", "update", "development", "observed",
    "The commission approved a zoning change 3–2 with a nine-building cap. This vote alone does not establish that construction began.",
    "Coweta County · Commission minutes", sail + "#page=16"),
  entry(coweta, "2026-11-23", "update", "development", "reported",
    "A probate judge cleared the way for a special election on the rezoning and future data center development.",
    "The Citizen", "https://thecitizen.com/2026/11/26/will-coweta-outlaw-all-data-centers/"),
  entry(compass, "2023", "update", "noise", "reported",
    "Residents near the wider True North campus reported a persistent hum. Their accounts predate this building’s completion and do not identify an individual source.",
    "Business Insider · County archive", "https://www.pwcva.gov/assets/2024-09/Data-Center%20Boom%20Leads%20to%20Noise%20Disruptions%20in%20Loudoun%20County%2C%20Virginia%20-%202.pdf#page=4"),
  entry(compass, "2024", "update", "noise", "reported",
    "In its campus report, Compass said it redesigned fan mounts and adjusted software to address the tone. This is the operator’s account of mitigation at True North.",
    "Compass Datacenters · ESG report", "https://www.compassdatacenters.com/wp-content/uploads/2024/11/Compass_Datacenters_2024_ESG_Report.pdf#page=48"),
  ...permits(),
];
