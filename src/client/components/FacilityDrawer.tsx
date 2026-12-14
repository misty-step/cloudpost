import { areaOf, placeName } from "@shared/query";
import { useCallback } from "react";
import { ArrowUpRight, BookOpen, Building2, CloudSun, Droplets, FileCheck2, Gauge, MapPin, MessagesSquare, Zap } from "lucide-react";
import type { FacilityDetailApiResponse, FacilityIndexItem, FacilityRecord, MetricValue } from "@shared/types";
import { isProposalFacilityItem } from "@shared/fleet";
import { fetchFacilityDetail } from "../lib/api";
import {
  RATING_LABEL, COOLING_LABELS, EPISTEMIC_LABELS, formatDischargeCfs, formatTempPair, INTERCONNECTION_LABELS,
  TENANT_ROLE_LABELS, WATERSHED_STRESS_LABELS,
} from "../lib/format";
import { amount, annualPeriod, asOf, GridFacts, metricAmount, operator, ReadingTime, Refresh, siteStage, Source, useReading } from "./Evidence";

function Citation({ record, id }: { record: FacilityRecord; id: string }) {
  const source = record.sources.find(s => s.id === id);
  return source && <Source url={source.url}>{source.publisher}</Source>;
}

function Metric({ label, value, record }: { label: string; value: MetricValue; record: FacilityRecord }) {
  const confirmation = value.sourceId?.startsWith("nightly-") ?
    record.sources.find(s=>s.id===value.sourceId?.replace("nightly-", "confirmation-")) : undefined;
  const annual = value.unit === "MWh" || value.unit === "MGY";
  return <details className="cp-metric">
    <summary>
      <span>{label}{annual && value.value !== null && !value.projection && <small>{annualPeriod(value.asOf)}</small>}</span>
      {metricAmount(value)}
    </summary>
    <p>{value.basis}</p>
    <small><Citation record={record} id={value.sourceId} /> · {asOf(value.asOf)}
      {confirmation && <><br/><Source url={confirmation.url}>{confirmation.title}</Source></>}
    </small>
  </details>;
}

function Conditions({ telemetry: { weather, hydrology }, gridSnapshot }: FacilityDetailApiResponse) {
  return <details>
    <summary><CloudSun size={18} aria-hidden />Nearby conditions</summary>
    <p>These readings describe the region. Site use can differ.</p>
    <h4>Weather</h4>
    <Source url={weather.sourceUrl}>NWS · {weather.stationId}</Source>
    <ReadingTime reading={weather} />
    <dl>
      <dt>Air temperature</dt><dd>{formatTempPair(weather.tempF, weather.tempC)}</dd>
      <dt>Relative humidity</dt><dd>{amount(weather.relativeHumidityPct, "%")}</dd>
      <dt>Wet-bulb estimate</dt><dd>{formatTempPair(weather.wetBulbF, weather.wetBulbC)}</dd>
    </dl>
    <h4>River</h4>
    <Source url={hydrology.sourceUrl}>{hydrology.siteName || "USGS " + hydrology.siteId}</Source>
    <ReadingTime reading={hydrology} />
    <dl><dt>Flow</dt><dd>{formatDischargeCfs(hydrology.dischargeCfs)}</dd></dl>
    <h4>Regional power grid</h4>
    {gridSnapshot ? <GridFacts grid={gridSnapshot} /> : "Unavailable"}
  </details>;
}

function RecordSections({ record: f }: { record: FacilityRecord }) {
  const { stakeholders, power, waterAndCooling: water, parcel, regulatory, perspectives, registryMetadata: meta } = f;
  const registry = f.catalogTier === "registry";
  return <>
    {!registry && <details>
      <summary><Gauge size={18} aria-hidden />Power and cooling</summary>
      <dl>
        <dt>Utility</dt><dd>{power.utilityProvider}</dd>
        <dt>Grid connection</dt><dd>{INTERCONNECTION_LABELS[power.interconnectionStatus]}</dd>
        <dt>Substation</dt><dd>{power.substationVoltage}</dd>
        <dt>Cooling</dt><dd>{COOLING_LABELS[water.coolingArchitecture]}</dd>
        <dt>Supply</dt><dd>{water.waterSource}</dd>
        <dt>Watershed</dt><dd>{water.watershedName}</dd>
        <dt>Water stress</dt><dd>{WATERSHED_STRESS_LABELS[water.watershedStress]}</dd>
        {power.backupGeneratorsPermitted !== null && <><dt>Generators permitted</dt><dd>{power.backupGeneratorsPermitted}</dd></>}
      </dl>
      <p>{power.backupFuelNote}</p>
      <p>{power.cleanPowerAndTariffSummary}</p>
      <Metric label="Efficiency benchmark (PUE)" value={water.pue} record={f} />
    </details>}

    <details>
      <summary><Building2 size={18} aria-hidden />Site and operators</summary>
      {!registry && <p>{f.summary}</p>}
      <p>{parcel.parcelNote}</p>
      <dl>
        <dt>Location</dt><dd>{f.coordinates[1].toFixed(5)}, {f.coordinates[0].toFixed(5)}</dd>
        <dt>Map</dt><dd>{f.footprintCoverage === "verified_polygons" ? "Traced outline" : "Location only"}</dd>
        {!registry && <>
          <dt>Developer</dt><dd>{stakeholders.developer}</dd>
          <dt>Operator</dt><dd>{stakeholders.operator}</dd>
          <dt>Zoning</dt><dd>{parcel.zoningDesignation}</dd>
          {parcel.dataHallCount !== null && <><dt>Data halls</dt><dd>{parcel.dataHallCount}</dd></>}
        </>}
        {stakeholders.anchorTenants.map(t => <div key={t.name}>
          <dt>{TENANT_ROLE_LABELS[t.role]}</dt>
          <dd>{t.name}<small>{EPISTEMIC_LABELS[t.epistemic]} · <Citation record={f} id={t.sourceId} /></small></dd>
        </div>)}
        {meta?.peeringDbFacId && <><dt>PeeringDB</dt><dd>{meta.peeringDbFacId}</dd></>}
        {meta?.netCount != null && <><dt>Networks</dt><dd>{meta.netCount}</dd></>}
        {meta?.ixCount != null && <><dt>Exchanges</dt><dd>{meta.ixCount}</dd></>}
        {meta?.carrierCount != null && <><dt>Carriers</dt><dd>{meta.carrierCount}</dd></>}
        {meta?.clli && <><dt>Location code</dt><dd>{meta.clli}</dd></>}
        {meta?.epaRegistryId && <><dt>EPA registry</dt><dd>{meta.epaRegistryId}</dd></>}
        {meta?.airIds && <><dt>Air permits</dt><dd>{meta.airIds}</dd></>}
        {meta?.npdesIds && <><dt>Discharge permits</dt><dd>{meta.npdesIds}</dd></>}
      </dl>
      {!registry && <Metric label="Land" value={parcel.acreage} record={f} />}
      <Metric label={registry ? "Footprint" : "Floor area"} value={parcel.grossSqFt} record={f} />
    </details>

    {(!registry || regulatory.permits.length > 0) && <details>
      <summary><FileCheck2 size={18} aria-hidden />Permits and decisions</summary>
      {!registry && <><strong>{regulatory.permittingStage}</strong><p>{regulatory.communityAndLegalSummary}</p></>}
      {regulatory.permits.map(permit => <p className="cp-reference" key={permit.docketOrPermitId + permit.title}>
        <Source url={permit.url}>{permit.title}</Source>
        <small>{permit.agency} · {permit.docketOrPermitId}</small>
        <small>{permit.status} · {asOf(permit.date)}</small>
      </p>)}
    </details>}

    {(perspectives.proponent.length > 0 || perspectives.critic.length > 0) && <details>
      <summary><MessagesSquare size={18} aria-hidden />Arguments for and against</summary>
      {(["proponent", "critic"] as const).map(side => <section key={side}>
        <h4>{side === "proponent" ? "In favor" : "Concerns"}</h4>
        {perspectives[side].map(p => <p key={p.claim}>
          <strong>{p.claim}</strong><br />{p.evidence} <Citation record={f} id={p.sourceId} />
        </p>)}
      </section>)}
    </details>}
    <details>
      <summary><BookOpen size={18} aria-hidden />Sources <span className="cp-count">{f.sources.length}</span></summary>
      {f.sources.map(s => <p className="cp-reference" key={s.id}>
        <Source url={s.url}>{s.title}</Source>
        <small>{s.publisher} · {asOf(s.date)}</small>
      </p>)}
    </details>
  </>;
}

export function FacilityDrawer({ facility }: { facility: FacilityIndexItem }) {
  return <Site key={facility.id} site={facility} />;
}

function Site({ site }: { site: FacilityIndexItem }) {
  const load = useCallback((refresh: boolean, signal: AbortSignal) =>
    fetchFacilityDetail(site.id, refresh, signal), [site.id]);
  const reading = useReading(load);
  const record = reading.data?.facility;
  const planned = isProposalFacilityItem(site) ? "Proposed" : "At full build-out";
  const registryOnly = site.catalogTier === "registry" &&
    [site.ratedMw ?? null, site.annualElectricityMwh ?? null, site.operationalMw, site.totalPlannedMw, site.peakOrAvgWaterMgd, site.annualWaterMgy]
      .every(value => value === null);
  const area = areaOf(site);
  const powerHeading = <h3><Zap size={16} aria-hidden />Power</h3>;
  const waterHeading = <h3 className="cp-water"><Droplets size={16} aria-hidden />Water</h3>;
  return <article className="cp-reader cp-site mb-accordion">
    <div className="cp-place">
      <span><MapPin size={14} aria-hidden />{site.city}, {site.state}</span>
      <small>{siteStage(site)}</small>
    </div>
    <h2>{site.name}</h2>
    {operator(site) !== site.name && <p className="cp-operator">{site.catalogTier === "registry" ? "Listed operator" : "Operator"} · {operator(site)}</p>}
    <a className="cp-community" href={"/?impact=" + area}>Community impact · {placeName(area)} <ArrowUpRight size={14} aria-hidden /></a>
    <div className="cp-metrics mb-accordion">
      {registryOnly ? <details className="cp-metric">
        <summary>Power and water <span className="cp-missing">Undisclosed</span></summary>
        {record ? <>
          <p>{record.power.operationalMw.basis}</p>
          <p>{record.waterAndCooling.peakOrAvgWaterMgd.basis}</p>
          <Citation record={record} id={record.power.operationalMw.sourceId} />
        </> : <p>No figures in the site index.</p>}
      </details> : record ? <>
        {powerHeading}
        {record.power.ratedMw && <Metric label={RATING_LABEL[record.power.ratedMw.scope]} value={record.power.ratedMw} record={record} />}
        {record.power.annualElectricityMwh && <Metric label="Annual electricity" value={record.power.annualElectricityMwh} record={record} />}
        <Metric label="Operating" value={record.power.operationalMw} record={record} />
        <Metric label={planned} value={record.power.totalPlannedMw} record={record} />
        {waterHeading}
        <Metric label="Daily water" value={record.waterAndCooling.peakOrAvgWaterMgd} record={record} />
        <Metric label="Annual water" value={record.waterAndCooling.annualWaterMgy} record={record} />
      </> : <>
        {powerHeading}
        {site.ratedMw != null && site.ratingScope && <div>{RATING_LABEL[site.ratingScope]}{amount(site.ratedMw, "MW", site.ratingEpistemic)}</div>}
        {site.annualElectricityMwh != null && <div><span>Annual electricity{site.electricityAsOf && <small>{annualPeriod(site.electricityAsOf)}</small>}</span>{amount(site.annualElectricityMwh, "MWh", site.electricityEpistemic)}</div>}
        <div>Operating{amount(site.operationalMw, "MW", site.operationalMwEpistemic)}</div>
        <div>{planned}{amount(site.totalPlannedMw, "MW", site.totalPlannedMwEpistemic)}</div>
        {waterHeading}
        <div>Daily water{amount(site.peakOrAvgWaterMgd, "M gal/day", site.waterEpistemic, site.waterProjection)}</div>
        <div><span>Annual water{site.annualWaterAsOf && !site.annualWaterProjection && <small>{annualPeriod(site.annualWaterAsOf)}</small>}</span>{amount(site.annualWaterMgy, "M gal/year", site.annualWaterEpistemic ?? site.waterEpistemic, site.annualWaterProjection)}</div>
      </>}
    </div>
    {site.ratedMw != null && <small>Capacity describes what the site can support. Actual electricity use can differ.</small>}
    {(site.peakOrAvgWaterMgd !== null || site.annualWaterMgy !== null) && <small>Water in millions of gallons. Daily figures can be averages or peak limits.</small>}
    {reading.data && <>
      <Conditions {...reading.data} />
      <RecordSections record={reading.data.facility} />
    </>}
    {!reading.data && <p role="status">{reading.loading ? "Loading sources and readings…" : "Unable to load the full record."}</p>}
    <div className="cp-row">
      <small>Reviewed {asOf(site.lastVerified)}</small>
      <Refresh {...reading} />
    </div>
  </article>;
}
