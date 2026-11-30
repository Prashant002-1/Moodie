/**
 * Words that are not shown to other people on Moodie.
 *
 * This is the first of the three things an app with other people's words needs: a filter before something is
 * shown, a way to report what gets through, and a way to block a person. It is deliberately narrow. Films are
 * about violence, sex, cruelty and grief, and people must be able to write about them; so this refuses only a
 * short list of slurs aimed at people for who they are, which have no place in a response to a film. Everything
 * else is for reports and the operator. It is applied to what others will read (a public response, a comment,
 * a bio, a username, a recommendation, a reply, a message) and never to a private diary entry.
 *
 * It will miss things, and it reads only English. It does not look at photos.
 */
// Left out on purpose: words that are also ordinary English (a chink in the armour, a fag break, a dyke by the sea,
// a Maine Coon) or that people use about themselves. Refusing those would get in the way more than it would protect.
const terms = ['nigger', 'nigga', 'faggot', 'kike', 'spic', 'gook', 'wetback', 'tranny', 'retard', 'paki', 'raghead', 'towelhead', 'beaner'];

/** Letters people swap in to get a word past a filter. */
const lookalikes: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '|': 'i' };
// Each letter may be held down ("niiigger"), and a doubled letter must stay at least doubled, so "Niger" is not caught.
const patterns = terms.map(term => new RegExp(`^${[...term].map(letter => `${letter}+`).join('')}(s|z)?$`));

function words(text: string) {
  const plain = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[013457@$!|]/g, mark => lookalikes[mark]);
  const found = plain.split(/[^a-z]+/).filter(Boolean);
  // Letters spaced out to slip through ("f a g g o t") are read together.
  const joined: string[] = []; let run = '';
  for (const word of found) { if (word.length === 1) run += word; else { if (run.length > 2) joined.push(run); run = ''; } }
  if (run.length > 2) joined.push(run);
  return [...found, ...joined];
}

/** True when the text holds a word that is never shown to other people. */
export const objectionable = (text: string | null | undefined) => Boolean(text) && words(text!).some(word => patterns.some(pattern => pattern.test(word)));
/** A username has no spaces to split on, so the word is looked for inside it. */
export const objectionableName = (name: string) => {
  const plain = name.toLowerCase().replace(/[013457]/g, mark => lookalikes[mark]).replace(/[^a-z]/g, '');
  return terms.filter(term => term.length > 3).some(term => plain.includes(term));
};
export const REFUSED = 'That includes a word that is not allowed on Moodie.';
