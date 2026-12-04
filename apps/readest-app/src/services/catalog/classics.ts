/**
 * A short list of well-loved books in the public domain, offered from Project
 * Gutenberg's official mirrors, so a first library needs no search. The ids were
 * checked against the mirror's own records. Most-downloaded first.
 */
export interface Classic {
  /** Project Gutenberg ebook number. */
  id: number;
  title: string;
  author: string;
  /** The edition without pictures: some illustrated files are huge. */
  plain?: boolean;
}

export const CLASSICS: Classic[] = [
  { id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen', plain: true },
  { id: 84, title: 'Frankenstein', author: 'Mary Wollstonecraft Shelley' },
  { id: 2701, title: 'Moby Dick', author: 'Herman Melville' },
  { id: 11, title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll' },
  { id: 1661, title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle' },
  { id: 345, title: 'Dracula', author: 'Bram Stoker' },
  { id: 98, title: 'A Tale of Two Cities', author: 'Charles Dickens' },
  { id: 43, title: 'The Strange Case of Dr Jekyll and Mr Hyde', author: 'Robert Louis Stevenson' },
  { id: 174, title: 'The Picture of Dorian Gray', author: 'Oscar Wilde' },
  { id: 2554, title: 'Crime and Punishment', author: 'Fyodor Dostoevsky' },
  { id: 1260, title: 'Jane Eyre', author: 'Charlotte Bront\u00eb' },
  { id: 1184, title: 'The Count of Monte Cristo', author: 'Alexandre Dumas', plain: true },
  { id: 5200, title: 'Metamorphosis', author: 'Franz Kafka' },
  { id: 2680, title: 'Meditations', author: 'Marcus Aurelius' },
  { id: 64317, title: 'The Great Gatsby', author: 'F. Scott Fitzgerald' },
  { id: 2600, title: 'War and Peace', author: 'Leo Tolstoy' },
  { id: 1952, title: 'The Yellow Wallpaper', author: 'Charlotte Perkins Gilman' },
  { id: 1727, title: 'The Odyssey', author: 'Homer' },
  { id: 1232, title: 'The Prince', author: 'Niccol\u00f2 Machiavelli' },
  { id: 74, title: 'The Adventures of Tom Sawyer', author: 'Mark Twain', plain: true },
  { id: 1400, title: 'Great Expectations', author: 'Charles Dickens', plain: true },
  { id: 4300, title: 'Ulysses', author: 'James Joyce' },
  { id: 161, title: 'Sense and Sensibility', author: 'Jane Austen' },
  { id: 76, title: 'Adventures of Huckleberry Finn', author: 'Mark Twain', plain: true },
  { id: 768, title: 'Wuthering Heights', author: 'Emily Bront\u00eb' },
  { id: 28054, title: 'The Brothers Karamazov', author: 'Fyodor Dostoevsky' },
  { id: 205, title: 'Walden', author: 'Henry David Thoreau' },
  { id: 2542, title: "A Doll's House", author: 'Henrik Ibsen' },
  { id: 844, title: 'The Importance of Being Earnest', author: 'Oscar Wilde' },
  { id: 120, title: 'Treasure Island', author: 'Robert Louis Stevenson', plain: true },
  { id: 46, title: 'A Christmas Carol in Prose', author: 'Charles Dickens' },
  { id: 1998, title: 'Thus Spake Zarathustra', author: 'Friedrich Wilhelm Nietzsche' },
  { id: 35, title: 'The Time Machine', author: 'H. G. Wells' },
  { id: 1497, title: 'The Republic', author: 'Plato' },
  { id: 2852, title: 'The Hound of the Baskervilles', author: 'Arthur Conan Doyle' },
  { id: 863, title: 'The Mysterious Affair at Styles', author: 'Agatha Christie' },
  { id: 158, title: 'Emma', author: 'Jane Austen' },
  { id: 514, title: 'Little Women', author: 'Louisa May Alcott' },
  { id: 219, title: 'Heart of Darkness', author: 'Joseph Conrad' },
  { id: 2814, title: 'Dubliners', author: 'James Joyce' },
  { id: 730, title: 'Oliver Twist', author: 'Charles Dickens' },
  { id: 132, title: 'The Art of War', author: 'Sun Tzu' },
  { id: 1399, title: 'Anna Karenina', author: 'Leo Tolstoy' },
  { id: 135, title: 'Les Mis\u00e9rables', author: 'Victor Hugo', plain: true },
  { id: 996, title: 'Don Quixote', author: 'Miguel de Cervantes', plain: true },
  { id: 6130, title: 'The Iliad', author: 'Homer' },
  { id: 19942, title: 'Candide', author: 'Voltaire' },
  { id: 215, title: 'The Call of the Wild', author: 'Jack London' },
  { id: 36, title: 'The War of the Worlds', author: 'H. G. Wells' },
  { id: 105, title: 'Persuasion', author: 'Jane Austen' },
  { id: 2500, title: 'Siddhartha', author: 'Hermann Hesse' },
  { id: 113, title: 'The Secret Garden', author: 'Frances Hodgson Burnett' },
];

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');

/** Books whose title or author holds every word typed, accents and case aside. */
export const searchClassics = (query: string, books: readonly Classic[] = CLASSICS) => {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return books.filter((c) => {
    const text = fold(`${c.title} ${c.author}`);
    return words.every((w) => text.includes(w));
  });
};

/** Project Gutenberg's official mirrors, tried in this order. */
export const CLASSICS_MIRRORS = ['https://gutenberg.pglaf.org', 'https://aleph.pglaf.org'] as const;

export const classicEpubUrl = (c: Classic, mirror: string = CLASSICS_MIRRORS[0]) =>
  `${mirror}/cache/epub/${c.id}/pg${c.id}${c.plain ? '' : '-images'}.epub`;

export const classicCoverUrl = (c: Classic, mirror: string = CLASSICS_MIRRORS[0]) =>
  `${mirror}/cache/epub/${c.id}/pg${c.id}.cover.medium.jpg`;

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(the|a|an) /, '')
    .trim();

/** Whether a book with this title is already in the library, so it is not added twice. */
export const inLibrary = (c: Classic, library: { title: string; deletedAt?: number | null }[]) => {
  const wanted = normalize(c.title);
  return library.some((b) => {
    if (b.deletedAt) return false;
    // "Moby Dick; Or, The Whale" is Moby Dick; "Dracula’s Guest and Other Stories" is not Dracula.
    return normalize(b.title) === wanted || normalize(b.title.split(/[;:]/)[0] ?? '') === wanted;
  });
};
