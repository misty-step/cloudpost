import { AudioLines, BriefcaseBusiness, Droplets, Plus } from "lucide-react";
import { placeName } from "@shared/query";
import type { FacilityIndexItem, ImpactResponse } from "@shared/types";
import { commitmentRows } from "../lib/commitments";
import { asOf, Source } from "./Evidence";
import "../styles/commitments.css";

const icons = { jobs: BriefcaseBusiness, noise: AudioLines, water: Droplets };

function dateLabel(date: string) {
  return date.length === 4 ? date : asOf(date);
}

export function Commitments({ data, sites, place }: {
  data: ImpactResponse; sites: FacilityIndexItem[]; place: string;
}) {
  const rows = commitmentRows(data, sites);
  if (!rows.length) return null;

  return <section className="pledges mb-accordion" data-reveal="dither" aria-labelledby="pledges-heading">
    <h2 id="pledges-heading">Did they deliver?</h2>
    {rows.map(({ site, topic, question, place: area, first, followUp, update, next }) => {
      const Icon = icons[topic];
      return <details key={place + site}>
        <summary>
          <Icon className="pledge-symbol" size={24} strokeWidth={1.6} aria-hidden />
          <span className="pledge-question">
            <small>{placeName(area)}</small>
            {question}
          </span>
          <span className="pledge-path">
            {[first, followUp].map(record =>
              <span key={record.date} data-kind={record.kind}>
                <time dateTime={record.date}>{dateLabel(record.date)}</time>
                {record.label}
              </span>
            )}
          </span>
          <Plus size={20} className="pledge-toggle" aria-hidden />
        </summary>
        <div className="pledge-proof">
          {[first, followUp].map(record =>
            <div key={record.date}>
              <strong>{dateLabel(record.date)} · {record.kind === "plan" ? "Forecast" : "Reported"}</strong>
              <p>{record.text}</p>
              <Source url={record.url}>{record.source}</Source>
              {record === followUp && update && <>
                <p>{update.text}</p>
                <Source url={update.url}>{dateLabel(update.date)} · {update.source}</Source>
              </>}
            </div>
          )}
          <div>
            <strong>What would settle it?</strong>
            <p>{next}</p>
          </div>
        </div>
      </details>;
    })}
  </section>;
}
