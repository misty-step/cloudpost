export const feedbackOptions = [
  {id:"idea", label:"Idea"},
  {id:"correction", label:"Correction"},
  {id:"help", label:"Help"},
] as const;
export type FeedbackKind = typeof feedbackOptions[number]["id"];
export const messageLimit = 4000;

// Never attach search text, campaign parameters, coordinates or a full referrer.
export function feedbackPage(search: string) {
  const params = new URLSearchParams(search);
  const page = new URLSearchParams();
  for (const key of ["impact","topic","view","story","deal","jurisdiction","status","map","facility","id"]) {
    const value = params.get(key);
    if (value && /^[a-z0-9.:_-]{1,250}$/i.test(value)) page.set(key, value);
  }
  return page.size ? "/?" + page : "/";
}
