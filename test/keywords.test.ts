import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findNegativeKeywords } from '../src/util.js';

// Real song titles that only contain a keyword inside a longer word, or use a
// keyword as an ordinary word of the title. None of them should be flagged.
const SONG_TITLES = [
  'Total Eclipse of the Heart',
  'Chain Reaction',
  'Recapture',
  'Qatar',
  'Countdown',
  'Clipped Wings',
  'Interviewer',
  'Preview of a Dream',
  'The Making of Me',
  'Chain Reaction (Official Video)',
  'Total Eclipse of the Heart (Remastered)',
];

for (const title of SONG_TITLES) {
  test(`not flagged: ${title}`, () => {
    assert.deepEqual(findNegativeKeywords(title), []);
  });
}

const FLAGGED: [string, string][] = [
  ['New Song (Official Teaser)', 'teaser'],
  ['TEASER', 'teaser'],
  ['Album Trailer', 'trailer'],
  ['Behind-the-Scenes: Making the Record', 'behind the scenes'],
  ['Q&A with the band', 'q&a'],
  ['Live Stream from the studio', 'live stream'],
  ['Livestream', 'livestream'],
  ['Song [Clip officiel]', 'clip'],
  ['Réaction vidéo', 'reaction'],
  ['Countdown to the Album', 'countdown'],
  ['New single - Snippet', 'snippet'],
  ['Interviews', 'interview'],
  ['Studio Diary #3', 'studio diary'],
  ['Tour-Diary, part 2', 'tour diary'],
  ['Song (Preview)', 'preview'],
  ['Album announcement', 'announcement'],
];

for (const [title, keyword] of FLAGGED) {
  test(`flagged: ${title} -> ${keyword}`, () => {
    assert.ok(findNegativeKeywords(title).includes(keyword), `got ${JSON.stringify(findNegativeKeywords(title))}`);
  });
}
