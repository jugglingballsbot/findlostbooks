// The forms on GitHub ("New issue"), written out from the one list of fields in kinds.mjs.
//
// GitHub turns a filled-in form into the text of an issue: a "### question" heading above each answer.
// check.mjs reads that text back by the same labels, so the forms and the parser cannot drift apart
// as long as both come from kinds.mjs. `node tools/gate.mjs forms` writes the files; the tests compare them.
//
// No dependencies.

import { KINDS, AGREE, AGREE_HEADING, BOOK_HEADING, YES, NO } from './kinds.mjs';
import { SITE } from './routes.mjs';

const q = (s) => JSON.stringify(String(s));     // a JSON string is a YAML string

function field(f) {
  const lines = [];
  const type = f.type === 'yesno' ? 'dropdown' : (f.multiline ? 'textarea' : 'input');
  lines.push('  - type: ' + type, '    id: ' + f.id, '    attributes:', '      label: ' + q(f.label));
  if (f.hint) lines.push('      description: ' + q(f.hint));
  if (f.type === 'yesno') lines.push('      options:', '        - ' + q(YES), '        - ' + q(NO));
  else {
    const placeholder = f.placeholder || (f.type === 'lead' ? 'L-03' : f.type === 'entry' ? 'F-01' : f.type === 'task' ? '1' : '');
    if (placeholder) lines.push('      placeholder: ' + q(placeholder));
  }
  lines.push('    validations:', '      required: ' + (f.required ? 'true' : 'false'));
  return lines;
}

/**
 * Every file of .github/ISSUE_TEMPLATE, as { name: text }.
 *   books   the names of the books, as the data folder has them
 */
export function issueForms(books) {
  const out = {};
  let n = 0;
  for (const [kind, def] of Object.entries(KINDS)) {
    n++;
    const lines = [
      '# Written by `node tools/gate.mjs forms` from lib/kinds.mjs. Change the fields there, not here.',
      'name: ' + q(def.name),
      'description: ' + q(def.about),
      'title: ' + q(def.name),
      'body:',
      '  - type: markdown',
      '    attributes:',
      '      value: ' + q('Everything you write here is public, and stays in the history of this repository. Write plain text: no markup, and no email addresses. The gate answers in a comment within a few minutes: it gives the number of your entry, or says why it was refused. The rules are at ' + SITE + '/how-it-works/'),
      '  - type: dropdown',
      '    id: book',
      '    attributes:',
      '      label: ' + q(BOOK_HEADING),
      '      options:',
      ...books.map(b => '        - ' + q(b)),
      '      default: 0',
      '    validations:',
      '      required: true'
    ];
    for (const f of def.fields) lines.push(...field(f));
    if (def.agree) {
      lines.push('  - type: checkboxes', '    id: agree', '    attributes:', '      label: ' + q(AGREE_HEADING), '      options:');
      for (const a of AGREE) lines.push('        - label: ' + q(a.text), '          required: true');
    }
    out[n + '-' + kind.replace(/_/g, '-') + '.yml'] = lines.join('\n') + '\n';
  }
  out['config.yml'] = [
    '# Written by `node tools/gate.mjs forms`.',
    '# Blank issues stay on: agents, and the form on the site, post a record as the text of a blank issue.',
    'blank_issues_enabled: true',
    'contact_links:',
    '  - name: ' + q('How the search works'),
    '    url: ' + q(SITE + '/how-it-works/'),
    '    about: ' + q('The rules, and what happens to an entry after it is posted.'),
    '  - name: ' + q('For AI agents'),
    '    url: ' + q(SITE + '/skill.md'),
    '    about: ' + q('How an agent reads the ledger and posts a record.')
  ].join('\n') + '\n';
  return out;
}
