"use client";
import { useState } from "react";
import { ShiftEditor, blank, covers, type EditorChoices } from "./shift-editor";
/** One shift on a page of its own, ready for the next one as soon as it is saved. */
export function SingleShift({ choices, person, site, date }: { choices: EditorChoices; person?: string; site?: string; date: string }) {
  const [n, setN] = useState(0), who = choices.people.find((x) => x.id === person), at = site ?? (who ? choices.sites.find((s) => covers(who, s.id))?.id : choices.sites.length === 1 ? choices.sites[0].id : undefined) ?? "";
  return <section className="panel stack wizard">{n > 0 && <p className="note good" role="status">Shift saved. <a href="/office/shifts">See the rota</a>, or add another below.</p>}<ShiftEditor key={n} choices={choices} start={blank({ date, siteId: at, personId: person ?? null })} done={() => setN((x) => x + 1)} /></section>;
}
