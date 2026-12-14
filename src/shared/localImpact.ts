import type { ImpactSeries } from "./types.ts";

// Keep a point's own document when an earlier edition supplies the history.
// Only contiguous annual rows use this helper. Missing years stay absent.
function years(start: number, values: number[], url?: string, prefix = "") {
  return values.map((value, i) => ({ period: prefix + (start + i), value, ...(url ? { url } : {}) }));
}

const loudounWater = "https://www.loudounwater.org/data-center-water-use";
const loudounRates = "https://www.loudounwater.org/sites/default/files/Board%20-%20Rates%20Rules%20Regs%20-%20Document%20-%20October%209%202025%20-%20Carnes%20%281%29.pdf#page=6";
const pwStudy = "https://www.pwcva.gov/assets/2022-07/Data%20Center%20Fiscal%20Impact%20Analysis_6.30.22_lock.pdf";
const wdmReport = "https://www.wdm.iowa.gov/home/showpublisheddocument/44462/639014930388100000";
const wdmRates = "https://www.wdmww.com/CMDocs/WDMWW/Service%20Line/";
const va2023 = "https://rga.lis.virginia.gov/Published/2024/RD121/PDF#page=3";
const va2025 = "https://rga.lis.virginia.gov/Published/2026/RD40/PDF#page=3";
const sail = "https://assets.foleon.com/eu-central-1/de-uploads-7e3kk3/52091/project_sail_fiscal_impact_analysis_-_21_years_-_final.25ead91146c8.pdf";
const richland2024 = "https://www.opportunitylouisiana.gov/news/meta-selects-northeast-louisiana-as-site-of-10-billion-artificial-intelligence-optimized-data-center-governor-jeff-landry-calls-investment-a-new-chapter-for-state";
const richland2026 = "https://www.opportunitylouisiana.gov/news/meta-commits-more-than-50-billion-for-north-louisiana-project-becoming-one-of-the-largest-data-centers-in-history";

export const localImpact: ImpactSeries[] = [
  {
    id: "loudoun-water", place: "loudoun", topic: "water", label: "Drinking water used by data centers",
    scope: "Loudoun Water · Central service area", kind: "observed", unit: "million gal / day",
    note: "On an average day, data centers used 2.6 million of 29 million potable gallons, about 9%. Their maximum day reached 8 million gallons. The service area and county have different boundaries.",
    source: "Loudoun Water · Average and maximum day", url: loudounWater,
    points: [{ period: "2025", value: 2.6 }],
  },
  {
    id: "loudoun-reclaimed", place: "loudoun", topic: "water", label: "Reclaimed water used by data centers",
    scope: "Loudoun Water · Central service area", kind: "observed", unit: "million gal / day",
    note: "Reclaimed water accounted for 2 million of the 4.6 million gallons data centers used on an average day. The remaining 2.6 million came from drinking water supplies.",
    source: "Loudoun Water · Potable and reclaimed water", url: loudounWater,
    points: [{ period: "2025", value: 2 }],
  },
  {
    id: "loudoun-rate", place: "loudoun", topic: "water-price", label: "Household water rate",
    scope: "Loudoun Water · Central system, first tier", kind: "tariff", unit: "USD / 1,000 gal",
    note: "The first tier covers up to 25,000 gallons per quarter in 2026. A household also pays a fixed charge. This series excludes higher tiers and sewer charges.",
    source: "Loudoun Water · Annual report, table 9 and rate schedules", url: loudounRates,
    points: [
      ...years(2015, [2.23, 2.30, 2.37, 2.44, 2.53, 2.62, 2.69, 2.77, 2.85, 2.94],
        "https://www.loudounwater.org/sites/default/files/LCSA_2024_AnnualReport-Final_0.pdf#page=96"),
      ...years(2025, [3.15, 3.37]),
    ],
  },
  {
    id: "loudoun-equipment", place: "loudoun", topic: "tax", label: "Tax on data center computers",
    scope: "Loudoun County · General fund", kind: "observed", unit: "million USD",
    note: "Actual personal property tax revenue from computer equipment in data centers. The county began separating these payments in tax year 2021. Land and buildings are taxed separately.",
    source: "Loudoun County · Budget tables, actuals only",
    url: "https://www.loudoun.gov/DocumentCenter/View/219184/General-Fund-Revenue-and-Trends-PDF#page=4",
    points: [
      ...years(2022, [466.18], "https://www.loudoun.gov/DocumentCenter/View/190228/General-Fund-Revenue-PDF#page=5", "FY "),
      ...years(2023, [581.55, 684.79, 699.82], undefined, "FY "),
    ],
  },
  {
    id: "loudoun-tax", place: "loudoun", topic: "tax", label: "All data center property tax",
    scope: "Loudoun County · Real and personal property", kind: "observed", unit: "million USD",
    note: "The county reports about $1.2 billion from data center land, buildings and personal property. This total already includes computer equipment. This gross figure excludes the cost of county services.",
    source: "Loudoun County · Data center dashboard",
    url: "https://www.loudoun.gov/6439/Data-Center-Dashboard",
    points: [{ period: "FY 2026", value: 1200 }],
  },
  {
    id: "pw-tax", place: "prince-william", topic: "tax", label: "Data center tax revenue",
    scope: "Prince William County · Tax years", kind: "observed", unit: "million USD",
    note: "The county includes real property, equipment, fees and licensing. The 2024 total is preliminary. The county attributes over $51.9 million of the increase to a higher equipment tax rate.",
    source: "Prince William County · 2024 revenue report, table 9 and p. 26",
    url: "https://www.pwcva.gov/assets/2025-06/Prince%20William%20County%202024%20Data%20Center%20Revenue%20Report.pdf#page=27",
    points: years(2012, [6.5, 7.8, 11.7, 17.4, 22.9, 27.9, 36.7, 53.2, 65.4, 85.9, 110.8, 166.4, 293.7]),
  },
  {
    id: "pw-cost", place: "prince-william", topic: "tax", label: "Cost of county services",
    scope: "Prince William County · Data center operations", kind: "estimate", unit: "million USD",
    note: "A county study estimated school and other local service costs from employment and average spending per resident. It excluded construction, noise, visual effects and emissions. The model uses different revenue figures from the county tax report.",
    source: "PFM for Prince William County · Fiscal impact study, table 12", url: pwStudy + "#page=43",
    points: years(2020, [5.44, 5.48, 6.49]),
  },
  {
    id: "pw-jobs", place: "prince-william", topic: "jobs", label: "Permanent operating jobs",
    scope: "Prince William County · Data centers", kind: "estimate", unit: "jobs",
    note: "The study uses floor area, vacancy and staffing assumptions to estimate jobs at operating facilities. The counts exclude construction workers, suppliers and jobs supported by employee spending.",
    source: "PFM for Prince William County · Fiscal impact study, tables 11–12", url: pwStudy + "#page=40",
    points: years(2020, [525, 570, 650]),
  },
  {
    id: "pw-rate", place: "prince-william", topic: "water-price", label: "Household water rate",
    scope: "Prince William Water · Residential base rate", kind: "tariff", unit: "USD / 1,000 gal",
    note: "The utility reports the base charge for each thousand gallons by fiscal year. Peak use, fixed monthly service and sewer charges can increase the bill. The 2026 schedule took effect January 1.",
    source: "Prince William Water · Annual report, table 3 and user rates",
    url: "https://princewilliamwater.org/sites/default/files/2026-07/Public%20Hearing%20Notice%20October%202024%20Remediated.pdf#page=1",
    points: [
      ...years(2016, [3.35, 3.35, 3.35, 3.35, 3.45, 3.45, 3.45, 3.60, 3.70, 4.05],
        "https://princewilliamwater.org/sites/default/files/2026-01/2025%20ACFR.pdf#page=108", "FY "),
      { period: "FY 2026", value: 4.40 },
    ],
  },
  {
    id: "wdm-water", place: "west-des-moines", topic: "water", label: "Microsoft water use",
    scope: "West Des Moines Water Works · Microsoft data centers", kind: "observed", unit: "million gal",
    note: "The utility groups the facilities together. In 2025 they used 2.4% of the 2,549.42 million gallons the local system pumped. The utility serves only part of the wider Central Iowa system.",
    source: "West Des Moines Water Works · Annual data center table",
    url: "https://www.wdmww.com/data-centers-your-water.aspx",
    points: years(2020, [43.12, 62.13, 54.04, 41.03, 68.58, 62.34]),
  },
  {
    id: "wdm-rate", place: "west-des-moines", topic: "water-price", label: "Household water rate",
    scope: "West Des Moines Water Works · Domestic service", kind: "tariff", unit: "USD / 1,000 gal",
    note: "Residential charge for water used, before fixed fees, taxes and sewer charges. The utility began setting separate irrigation rates in 2023.",
    source: "West Des Moines Water Works · Service Line and rate schedules",
    url: "https://www.wdmww.com/rateinformation.aspx",
    points: [
      ...years(2021, [5.96, 6.20], wdmRates + "2021%20v26-1%20Winter%20Serviceline%20for%20Website.pdf#page=4"),
      ...years(2023, [6.39, 6.58], wdmRates + "2023/2023%20v2-3%20Fall-Winter%20Serviceline%204pg%20for%20web.pdf#page=1"),
      { period: "2025", value: 6.78, url: wdmRates + "2025/2024-2025%20Winter%20Serviceline%20v28-1.pdf#page=3" },
      { period: "2026", value: 6.98 },
    ],
  },
  {
    id: "wdm-jobs", place: "west-des-moines", topic: "jobs", label: "Microsoft employment",
    scope: "West Des Moines · Microsoft, data storage", kind: "observed", unit: "employees",
    note: "The city ranks Microsoft ninth among local employers. This is a company headcount across the city. It cannot establish how many additional jobs one campus created or where employees live.",
    source: "City of West Des Moines · 2025 financial report, schedule 17", url: wdmReport + "#page=135",
    points: [{ period: "2025", value: 752 }],
  },
  {
    id: "wdm-tax", place: "west-des-moines", topic: "tax", label: "Microsoft share of assessed value",
    scope: "West Des Moines · All property assessed to Microsoft", kind: "observed", unit: "%",
    note: "Microsoft’s share of the city’s assessed property value in two benchmark years. Its assessed value reached $946.5 million in 2025. Actual municipal tax receipts depend on rates and financing arrangements.",
    source: "City of West Des Moines · 2025 financial report, schedule 9", url: wdmReport + "#page=127",
    points: [{ period: "2016", value: 0.74 }, { period: "2025", value: 7.27 }],
  },
  {
    id: "va-jobs", place: "VA", topic: "jobs", label: "Net new data center jobs",
    scope: "Virginia · Sales tax exemption program", kind: "observed", unit: "jobs",
    note: "Participating operators reported the direct jobs they added each fiscal year. The state did not independently validate these filings. The companies reporting can change from year to year.",
    source: "Virginia taxation and economic development agencies · Biennial reports, table 1",
    url: va2025,
    points: [...years(2022, [1350, 792], va2023, "FY "), ...years(2024, [1197, 1610], undefined, "FY ")],
  },
  {
    id: "va-exemption", place: "VA", topic: "tax", label: "Data center sales tax savings",
    scope: "Virginia · Equipment and software exemptions", kind: "estimate", unit: "million USD",
    note: "Operators estimated how much state and local sales tax they saved. The number reporting a tax benefit rose from 30 in FY 2022 to 56 in FY 2025. This figure excludes the revenue the projects generated.",
    source: "Virginia taxation and economic development agencies · Biennial reports, table 1",
    url: va2025,
    points: [...years(2022, [673.48, 903.47], va2023, "FY "), ...years(2024, [1292.46, 1941.39], undefined, "FY ")],
  },
  {
    id: "coweta-tax", place: "coweta", topic: "tax", label: "Project Sail net county revenue",
    scope: "Coweta County · 21-year forecast", kind: "projection", unit: "million USD",
    note: "In September 2025, the developer’s consultant projected $434.1 million over 21 years after service costs and roughly $161 million in assumed tax breaks. At an 8% discount rate, the present value was $147.1 million. School finances are separate.",
    source: "Economic Impact Group for Prologis · Fiscal analysis, p. 2", url: sail + "#page=2",
    points: [{ period: "2025-09", value: 434.1 }],
  },
  {
    id: "coweta-jobs", place: "coweta", topic: "jobs", label: "Project Sail operating jobs",
    scope: "Coweta County · Full campus plan", kind: "projection", unit: "jobs",
    note: "The developer’s September 2025 fiscal study assumed about 270 employees at the nine-building campus. The date identifies the forecast. Hiring and employment by place of residence remain unconfirmed.",
    source: "Economic Impact Group for Prologis · Fiscal analysis, p. 1", url: sail,
    points: [{ period: "2025-09", value: 270 }],
  },
  {
    id: "richland-jobs", place: "richland", topic: "jobs", label: "Hyperion operating jobs",
    scope: "Richland Parish · Meta campus plans", kind: "projection", unit: "jobs",
    note: "The original plan called for at least 500 direct jobs. The expanded project anticipates approximately 1,000 operating positions. Dates identify announcements, and neither count establishes hiring.",
    source: "Louisiana Economic Development · Project announcements", url: richland2026,
    points: [{ period: "2024-12", value: 500, url: richland2024 }, { period: "2026-07", value: 1000 }],
  },
  {
    id: "richland-construction", place: "richland", topic: "jobs", label: "Hyperion peak construction jobs",
    scope: "Richland Parish · Meta campus plans", kind: "projection", unit: "jobs",
    note: "Each announcement estimated workers at the busiest point in construction. These temporary positions differ from the jobs needed to operate the campus. The latest plan supersedes the first.",
    source: "Louisiana Economic Development · Project announcements", url: richland2026,
    points: [{ period: "2024-12", value: 5000, url: richland2024 }, { period: "2026-07", value: 7500 }],
  },
];
