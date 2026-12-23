/** The 3x5x2 grading used by UK police for intelligence reports: how reliable the source is, how the information is known, and who may have it. */
export const grading = {
  source: [["1", "1: Reliable"], ["2", "2: Untested"], ["3", "3: Not reliable"]],
  information: [["A", "A: Known directly to the source"], ["B", "B: Known indirectly, but corroborated"], ["C", "C: Known indirectly"], ["D", "D: Not known"], ["E", "E: Suspected to be false"]],
  handling: [["P", "P: May be shared lawfully"], ["C", "C: May be shared, with conditions"]],
} as const;
/** The declaration a written statement needs under section 9 of the Criminal Justice Act 1967, in the form the Health and Safety Executive prints on its statement form. */
export const statementDeclaration = "This statement is true to the best of my knowledge and belief and I make it knowing that, if it is tendered in evidence, I shall be liable to prosecution if I have wilfully stated in it anything which I know to be false or do not believe to be true.";
