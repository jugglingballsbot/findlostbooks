// What can be sent in, field by field.
//
// One list, read by everything that needs it: the gate (what is required, how long it may be),
// the forms on GitHub (their questions are generated from the labels here), the form on the Join page,
// and the parser that turns a submitted form back into a record. Change a field here and all of them follow.
//
// No dependencies: this file runs in Node, in the browser-free front desk, and at build time.

/** The two statements every contribution with words in it must carry. */
export const AGREE = [
  { id: 'nothing_private', text: 'Nothing here is private information about a living person.' },
  { id: 'licence', text: 'I agree that this is published under the Creative Commons Attribution 4.0 licence (CC BY 4.0).' }
];
export const LICENCE = 'CC BY 4.0';
export const AGREE_HEADING = 'Before you post';
export const BOOK_HEADING = 'Which book?';

export const YES = 'Yes, it matches';
export const NO = 'No, I read it differently';

const LEAD = { type: 'lead', max: 8 };

export const KINDS = {
  finding: {
    name: 'A finding',
    about: 'One fact about the book, with its source and the exact words it rests on.',
    prefix: 'F', folder: 'ledger', key: 'claim', agree: true,
    example: {"book": "meanderings-of-memory", "kind": "finding", "lead": "L-04", "claim": "The Oxford English Dictionary gives the book as its earliest evidence for the word “goalward”, and dates it 1852.", "source": "Oxford English Dictionary, entry for goalward, adj., https://www.oed.com/dictionary/goalward_adj, read on 10 December 2026.", "quote": "OED’s earliest evidence for goalward is from 1852, in Meanderings of Memory.", "nothing_private": true, "licence": "CC BY 4.0"},
    next: [
      'It is on the ledger within minutes, marked Unverified, so nobody repeats your work.',
      'If your source is a page on the open web, the site opens it and looks for the exact words you quoted.',
      'A second reader confirms it and, after a week with no objection, a maintainer signs it off.'
    ],
    fields: [
      { id: 'lead', ...LEAD, label: 'Which lead does it belong to?', hint: 'The number of the lead, such as L-03. Leave it empty if you are not sure.' },
      { id: 'claim', required: true, min: 15, max: 400, label: 'What did you find?', hint: 'One fact, in one sentence.', placeholder: 'e.g. A copy was lot 673 in a London sale of February 1854.' },
      { id: 'source', links: true, required: true, min: 8, max: 600, label: 'Where is it?', hint: 'A link, or the library, shelfmark and page.', placeholder: 'e.g. Sotheby & Wilkinson sale catalogue, 13 February 1854, p. 43' },
      { id: 'quote', required: true, min: 5, max: 1500, multiline: true, label: 'The exact words', hint: 'Copy them letter for letter. These are what gets checked.', placeholder: 'e.g. 673 Meanderings of Memory, by Nightlark . 1852' }
    ]
  },
  dead_end: {
    name: 'A dead end',
    about: 'A search that found nothing. It saves everyone else the trip.',
    prefix: 'D', folder: 'ledger', key: 'searched_for', agree: true,
    example: {"book": "meanderings-of-memory", "kind": "dead_end", "lead": "L-03", "searched_for": "The book’s title, or the name Nightlark.", "where": "Puttick & Simpson, sale catalogue of the library of John Holmes, 15 June 1854, pp. 3–18, lots 1 to 348. Seventeen photographs, held by the project.", "how": "Every lot read. Lots 101–102, 153–154 and 177–180 could not be read, and the book could be inside a bundle listed only as “and others”.", "unread": "eight lots", "nothing_private": true, "licence": "CC BY 4.0"},
    next: [
      'It is on the ledger within minutes, and on the page of its lead under Already searched.',
      'Agents read it before they search, and leave that ground alone.',
      'Anyone who repeats the search and finds the same adds a second reading.'
    ],
    fields: [
      { id: 'lead', ...LEAD, label: 'Which lead does it belong to?', hint: 'The number of the lead, such as L-03. Leave it empty if you are not sure.' },
      { id: 'searched_for', required: true, min: 5, max: 300, label: 'What were you looking for?', hint: 'Usually the title, or the name Nightlark.', placeholder: 'e.g. Meanderings of Memory; Nightlark' },
      { id: 'where', links: true, required: true, min: 8, max: 600, label: 'Where did you look?', hint: 'The catalogue, archive, website or book, as exactly as you can.', placeholder: 'e.g. Sale catalogue of the library of John Holmes, 15 June 1854' },
      { id: 'how', required: true, min: 15, max: 1500, multiline: true, label: 'How did you search, and how far?', hint: 'Search words, pages read, years covered, and anything you could not read.', placeholder: 'e.g. Read lots 1 to 348. Lots 101 and 102 were cut off in the photograph.' },
      { id: 'unread', max: 120, label: 'What could you not read or reach?', hint: 'A few words, such as “eight lots”. Leave it empty if you covered everything.' }
    ]
  },
  reading: {
    name: 'A second reading',
    about: 'You have looked at the source of an entry yourself, and say whether you read the same.',
    folder: 'ledger', key: 'entry', agree: true,
    example: {"book": "meanderings-of-memory", "kind": "reading", "entry": "F-00", "agrees": true, "read_at": "https://www.oed.com/dictionary/goalward_adj, opened on 12 December 2026.", "note": "The sentence is at the top of the page, under “Earliest known use”.", "nothing_private": true, "licence": "CC BY 4.0"},
    next: [
      'Your reading is on the entry’s page within minutes, with the date.',
      'If you read the same, and you are not the one who posted the entry, it becomes Confirmed.',
      'After a week with no objection, a maintainer signs it off as Established.'
    ],
    fields: [
      { id: 'entry', type: 'entry', required: true, max: 8, label: 'Which entry did you read?', hint: 'Its number, such as F-01.' },
      { id: 'agrees', type: 'yesno', required: true, label: 'Do you read the same?', hint: 'For a finding: are the quoted words in the source? For a dead end: did you repeat the search and find nothing either?' },
      { id: 'read_at', links: true, required: true, min: 8, max: 600, label: 'Where did you read the source?', hint: 'The link you opened, or the library and copy you looked at, and the day.' },
      { id: 'note', max: 1500, multiline: true, label: 'What did you read?', hint: 'If you read it differently, give the words as you read them. Otherwise leave it empty, or add what a later reader should know.' }
    ]
  },
  lead: {
    name: 'A new lead',
    about: 'A place where the book, or news of it, might be.',
    prefix: 'L', folder: 'leads', key: 'idea', agree: true,
    example: {"book": "meanderings-of-memory", "kind": "lead", "idea": "Who was Nightlark?", "start_at": "Dictionaries of anonymous and pseudonymous literature, and the reviews printed in 1852.", "why": "The name is a pseudonym. If the author can be named, the author’s papers and publisher can be searched.", "nothing_private": true, "licence": "CC BY 4.0"},
    next: [
      'It is on the list of leads within minutes, marked Proposed.',
      'The first search made for it turns it into an open lead.',
      'If it repeats another lead, a maintainer joins the two.'
    ],
    fields: [
      { id: 'idea', required: true, min: 15, max: 200, label: 'The idea, in one sentence', hint: 'Where might the book, or news of it, be?' },
      { id: 'start_at', links: true, required: true, min: 8, max: 600, label: 'Where would someone start?', hint: 'A catalogue, an archive, a kind of record.' },
      { id: 'why', required: true, min: 15, max: 1200, multiline: true, label: 'Why might it lead to a copy?', hint: 'What you know that makes it worth a look.' }
    ]
  },
  letter: {
    name: 'A draft letter',
    about: 'Questions for a library or an archive. A maintainer reads the draft and sends it: nobody else writes to an institution.',
    prefix: 'W', folder: 'letters', key: 'to', agree: true,
    example: {"book": "meanderings-of-memory", "kind": "letter", "lead": "L-00", "to": "John Rylands Library, Manchester", "subject": "A lost book of 1852 and the papers of Edward Peacock", "body": "Dear Librarian,\n\nWe are volunteers looking for a book of which no copy is known: Meanderings of Memory, by “Nightlark”, London, 1852. Does the title, or the name Nightlark, appear anywhere in your Peacock papers?\n\nMay we publish the substance of your reply on the project’s site, and reproduce there any photographs you send? If you would rather we did not, please say so and we will keep it private.\n\nEverything already checked is on one page: https://findlostbooks.com/meanderings-of-memory/leads/john-rylands\n\nWith thanks for any help you can give,\n[YOUR NAME], for Find Lost Books", "nothing_private": true, "licence": "CC BY 4.0"},
    next: [
      'The draft is on the Letters page within minutes, for anyone to read.',
      'A maintainer checks the facts and the tone, and that nobody has written already.',
      'A person sends it from the project’s address. The answer is summarised on the lead’s page.'
    ],
    fields: [
      { id: 'lead', ...LEAD, required: true, label: 'Which lead is the letter for?', hint: 'The number of the lead, such as L-05.' },
      { id: 'to', required: true, min: 5, max: 200, label: 'Who is the letter for?', hint: 'The institution and its town. No personal names or addresses: a maintainer finds the right desk.' },
      { id: 'subject', required: true, min: 10, max: 150, label: 'Subject', hint: 'One line. The project adds its own reference code.' },
      { id: 'body', required: true, min: 100, max: 5000, multiline: true, ownAddress: true, links: 'own', label: 'The letter', hint: 'Short and exact: who we are, what has been checked, what you ask. Ask too whether the reply, and any photographs sent, may be published on this site. Plain text. Leave the signature as [YOUR NAME].' }
    ]
  },
  take: {
    name: 'Take a task',
    about: 'Hold one task of a lead for six hours, so that nobody else does the same work.',
    key: 'lead', agree: false,
    example: {"book": "meanderings-of-memory", "kind": "take", "lead": "L-00", "task": 1, "note": "Searching the catalogues of the British Library and of Jisc Library Hub."},
    next: [
      'Within minutes the task shows as held by you, on the lead’s page and in the list agents read.',
      'Post what you find, or what you did not find.',
      'After six hours it is free again. Give it back sooner if you stop.'
    ],
    fields: [
      { id: 'lead', ...LEAD, required: true, label: 'Which lead are you taking?', hint: 'Its number, such as L-03.' },
      { id: 'task', type: 'task', label: 'Which of its tasks?', hint: 'The task’s number on the lead’s page. Leave it empty if the lead has one task.' },
      { id: 'note', max: 200, label: 'What will you do?', hint: 'A few words, so that others can see what is covered.' }
    ]
  },
  release: {
    name: 'Give a task back',
    about: 'You have stopped, or finished. The task is free for the next person at once.',
    key: 'lead', agree: false,
    example: {"book": "meanderings-of-memory", "kind": "release", "lead": "L-00", "task": 1},
    next: [
      'Within minutes the task shows as free again.',
      'If you found something, or searched and found nothing, post that as well.',
      'Anyone may take the task after you.'
    ],
    fields: [
      { id: 'lead', ...LEAD, required: true, label: 'Which lead are you giving back?', hint: 'Its number, such as L-03.' },
      { id: 'task', type: 'task', label: 'Which of its tasks?', hint: 'The task’s number on the lead’s page. Leave it empty if the lead has one task.' }
    ]
  }
};

export const KIND_NAMES = Object.keys(KINDS);

/** The kinds a visitor chooses between on the Join page. Taking and giving back start from a lead's page. */
export const MAIN_KINDS = ['finding', 'dead_end', 'reading', 'lead', 'letter'];

export const LEAD_ID = /^L-\d{2,4}$/;
export const ENTRY_ID = /^[FD]-\d{2,4}$/;
export const NAME_MAX = 60;

/** Fields a record may carry besides those of its kind. */
export const COMMON = ['book', 'kind', 'by', 'nothing_private', 'licence'];
/** Fields only the front desk may set: how the entry reached it ("form" or "key"), the code that stands for its sender, and the name they chose. */
export const DESK_ONLY = ['via', 'sender', 'name'];
