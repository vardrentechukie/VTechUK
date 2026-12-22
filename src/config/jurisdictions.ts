/**
 * Legal jurisdictions. Statement wording, signing rules and terminology follow the
 * jurisdiction of the site where the statement is taken.
 *
 * ALL WORDING HERE IS PLACEHOLDER TEXT FOR THE PROTOTYPE. It has not been legally
 * reviewed and must be approved by a solicitor (or the organisation's legal adviser)
 * for each jurisdiction before use.
 */
export type JurisdictionId = "scotland" | "england" | "wales" | "northern-ireland";

/** Facts used to prefill the opening of a statement. */
export type OpeningContext = {
  kind: "witness" | "officer";
  /** e.g. "Security Officer" or the witness occupation. */
  employment: string;
  /** e.g. "Queensgate Shopping Centre, Glasgow". */
  place: string;
  date: string;
  time: string;
};

export type Jurisdiction = {
  id: JurisdictionId;
  name: string;
  police: string;
  prosecutor: string;
  prosecutorShort: string;
  /** The person an offence was committed against. */
  victimTerm: "Victim" | "Complainer";
  /** Items referred to in the statement. */
  exhibitTerm: "Exhibit" | "Production";
  /** Statutory basis shown to admins. */
  basis: string;
  /** Text read to the maker before the account is taken. */
  declarationTitle: string;
  declaration: (pages: number) => string;
  /** Standard opening paragraphs prefilled into the account, if the jurisdiction uses one. */
  opening?: (c: OpeningContext) => string;
  /** Short code for the status line. */
  code: string;
  /** Whether the witness must sign / initial each page. */
  witnessSignature: "required" | "optional";
  pageInitials: "required" | "optional";
  signatureNote: string;
  courtQuestion: string;
  shareQuestion: string;
  careNotes: string[];
  victimStatement?: string;
};

/** England and Wales share the section 9 declaration. Kept as separate options so wording can diverge later. Wording supplied by Kyle (6 Dec 2026). */
function englandWales(id: "england" | "wales", name: string, code: string): Jurisdiction {
  return {
    id,
    name,
    code,
    police: "the police",
    prosecutor: "Crown Prosecution Service",
    prosecutorShort: "CPS",
    victimTerm: "Victim",
    exhibitTerm: "Exhibit",
    basis: "Section 9 Criminal Justice Act 1967 (written statements admissible if the declaration is made and no objection is raised).",
    declarationTitle: "Declaration",
    declaration: (pages) =>
      `This statement (consisting of ${pages} page${pages === 1 ? "" : "s"} each signed by me) is true to the best of my knowledge and belief and I make it knowing that, if it is tendered in evidence, I shall be liable to prosecution if I have wilfully stated in it anything which I know to be false or do not believe to be true.`,
    witnessSignature: "required",
    pageInitials: "required",
    signatureNote: "The witness signs the declaration and each page.",
    courtQuestion: "Willing to give evidence in court if needed?",
    shareQuestion: "Agrees to the statement being shared with the police and CPS?",
    careNotes: ["Offer the opportunity to make a Victim Personal Statement where they are a victim.", "Record any dates to avoid for the witness care unit."],
    victimStatement: "Victim Personal Statement offered",
  };
}

export const jurisdictions: Record<JurisdictionId, Jurisdiction> = {
  scotland: {
    id: "scotland",
    name: "Scotland",
    police: "Police Scotland",
    prosecutor: "Crown Office and Procurator Fiscal Service",
    prosecutorShort: "Procurator Fiscal",
    victimTerm: "Complainer",
    exhibitTerm: "Production",
    basis: "Scots law. No section 9 equivalent: written statements are not normally admitted in place of oral evidence (see Criminal Procedure (Scotland) Act 1995, sections 259–262).",
    code: "SCO",
    // Wording supplied by Kyle (6 Dec 2026).
    opening: (c) =>
      [
        `I am the above-named person and reside at the address provided to Police Scotland.${c.employment ? ` I am employed as ${/^[aeiou]/i.test(c.employment) ? "an" : "a"} ${c.employment}${c.kind === "officer" ? ` at ${c.place}` : ""}.` : ""}`,
        `I make this statement in relation to an incident which occurred on ${c.date} at ${c.place}.`,
        c.kind === "officer"
          ? `At approximately ${c.time} on said date, I was on duty in full security uniform when I observed `
          : `At approximately ${c.time} on said date, I was at ${c.place} when I observed `,
      ].join("\n\n"),
    declarationTitle: "Information for the witness",
    declaration: () =>
      "This is a written record of what you tell me, in your own words. You will be asked to read it and say whether it is accurate. It may be given to Police Scotland and the Procurator Fiscal. If the case goes to court you may be cited to attend as a witness, and the Procurator Fiscal or the defence may ask to interview you (precognition).",
    witnessSignature: "optional",
    pageInitials: "optional",
    signatureNote: "In Scotland a witness signature is not normally required. Record whether the witness has read the statement and agrees it is accurate.",
    courtQuestion: "Available to be cited as a witness if needed?",
    shareQuestion: "Agrees to the statement being shared with Police Scotland and the Procurator Fiscal?",
    careNotes: [
      "Explain that they may be contacted for precognition by the Procurator Fiscal or the defence.",
      "Witnesses under 18 are vulnerable witnesses and are entitled to standard special measures.",
      "Victim Information and Advice (VIA, part of COPFS) and Victim Support Scotland can give support.",
    ],
  },
  england: englandWales("england", "England", "ENG"),
  wales: englandWales("wales", "Wales", "WAL"),
  "northern-ireland": {
    id: "northern-ireland",
    code: "NI",
    name: "Northern Ireland",
    police: "PSNI",
    prosecutor: "Public Prosecution Service for Northern Ireland",
    prosecutorShort: "PPS",
    victimTerm: "Victim",
    exhibitTerm: "Exhibit",
    basis: "Section 1 Criminal Justice (Miscellaneous Provisions) Act (Northern Ireland) 1968; false statements under Article 4 Perjury (NI) Order 1979.",
    declarationTitle: "Declaration",
    declaration: (pages) =>
      `This statement, consisting of ${pages} page${pages === 1 ? "" : "s"} each signed by me, is true to the best of my knowledge and belief and I make it knowing that, if it is tendered in evidence, I shall be liable to prosecution if I have wilfully stated in it anything which I know to be false or do not believe to be true.`,
    witnessSignature: "required",
    pageInitials: "required",
    signatureNote: "The witness signs the declaration and each page.",
    courtQuestion: "Willing to give evidence in court if needed?",
    shareQuestion: "Agrees to the statement being shared with PSNI and the PPS?",
    careNotes: ["Offer the opportunity to make a Victim Personal Statement where they are a victim.", "Victim and Witness Care Unit (PSNI and PPS) may make contact."],
    victimStatement: "Victim Personal Statement offered",
  },
};

export const LEGAL_REVIEW_NOTE = "Placeholder wording for the prototype. Not legally reviewed. Your organisation's legal adviser must approve the wording for each jurisdiction before use.";
