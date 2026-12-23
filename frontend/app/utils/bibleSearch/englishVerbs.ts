/** Principal parts in the King James text. Do not guess by changing vowels (sin/sing, sit/set)
 * or add ambiguous short words such as "was" to every search for "be". */
const parts = [
  'arise arose arisen', 'begin began begun', 'blow blew blown', 'break brake broke broken',
  'bring brought', 'build built', 'buy bought', 'catch caught', 'choose chose chosen',
  'come came', 'drink drank drunk', 'drive drove driven', 'eat ate eaten', 'fall fell fallen',
  'fight fought', 'find found', 'flee fled', 'fly flew flown', 'forget forgot forgotten',
  'forgive forgave forgiven', 'give gave given', 'hear heard', 'hide hid hidden',
  'keep kept', 'know knew known', 'make made', 'ride rode ridden', 'ring rang rung',
  'run ran', 'say said', 'seek sought', 'sell sold', 'send sent', 'sing sang sung',
  'sink sank sunk', 'sit sat', 'sleep slept', 'speak spake spoke spoken', 'stand stood',
  'steal stole stolen', 'swear sware swore sworn', 'take took taken', 'teach taught',
  'tell told', 'think thought', 'throw threw thrown', 'weep wept', 'write wrote written',
];

const byForm = new Map<string, readonly string[]>();
for (const line of parts) {
  const forms = line.split(' ');
  const lemma = forms[0];
  const stem = lemma.replace(/e$/, '');
  // Build from a known verb toward the printed form, never guess a verb from a noun ("rod" → "rode").
  const present = /(?:ch|sh|s|x)$/.test(lemma) ? lemma + 'es' : lemma + 's';
  const participle = lemma.endsWith('ee') ? lemma : /^(?:begin|run|sit)$/.test(lemma) ? lemma + lemma.at(-1) : stem;
  const past = forms[1].replace(/e$/, '');
  forms.push(present, stem + 'eth', stem + 'est', participle + 'ing', past + 'est');
  for (const form of forms) byForm.set(form, forms);
}

export const verbForms = (word: string) => byForm.get(word);
