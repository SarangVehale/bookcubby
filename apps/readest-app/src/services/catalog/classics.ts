/**
 * A short list of free books across many subjects, so a first library needs no
 * search: public-domain classics from Project Gutenberg's official mirrors (the
 * ids were checked against the mirror's own records), and newer books their
 * authors give away, fetched from where they publish them. Young readers use the
 * app too, so nothing with explicit scenes belongs here.
 */
export const GENRES = [
  'Fiction',
  'Romance',
  'Fantasy',
  'Science fiction',
  'Dystopian',
  'Horror',
  'Mystery and thriller',
  'Historical fiction',
  'Adventure',
  'Western',
  'Young adult',
  'Children',
  'Humour',
  'Short stories',
  'Poetry and drama',
  'Self-help',
  'Science',
  'Philosophy',
  'History and biography',
  'Memoir',
  'Travel',
  'Money and society',
  'Business',
  'Essays',
  'Religion and spirituality',
  'Food and drink',
  'Gardening',
  'Comics',
] as const;

export type Genre = (typeof GENRES)[number];

export interface Classic {
  /** Project Gutenberg ebook number; numbers from 9000000 are books from elsewhere. */
  id: number;
  title: string;
  author: string;
  /** Fiction when not said. */
  genre?: Genre;
  /** The edition without pictures: some illustrated files are huge. */
  plain?: boolean;
  /** A book not on Project Gutenberg, from the place that gives it away. */
  source?: { url: string; format: 'epub' | 'pdf' | 'cbz'; licence: string; megabytes: number };
}

export const CLASSICS: Classic[] = [
  { id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen', genre: 'Romance', plain: true },
  {
    id: 84,
    title: 'Frankenstein',
    author: 'Mary Wollstonecraft Shelley',
    genre: 'Science fiction',
  },
  { id: 2701, title: 'Moby Dick', author: 'Herman Melville' },
  { id: 11, title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll', genre: 'Fantasy' },
  {
    id: 1661,
    title: 'The Adventures of Sherlock Holmes',
    author: 'Arthur Conan Doyle',
    genre: 'Mystery and thriller',
  },
  { id: 345, title: 'Dracula', author: 'Bram Stoker', genre: 'Horror' },
  { id: 98, title: 'A Tale of Two Cities', author: 'Charles Dickens', genre: 'Historical fiction' },
  {
    id: 43,
    title: 'The Strange Case of Dr Jekyll and Mr Hyde',
    author: 'Robert Louis Stevenson',
    genre: 'Horror',
  },
  { id: 174, title: 'The Picture of Dorian Gray', author: 'Oscar Wilde' },
  { id: 2554, title: 'Crime and Punishment', author: 'Fyodor Dostoevsky' },
  { id: 1260, title: 'Jane Eyre', author: 'Charlotte Bront\u00eb' },
  {
    id: 1184,
    title: 'The Count of Monte Cristo',
    author: 'Alexandre Dumas',
    genre: 'Adventure',
    plain: true,
  },
  { id: 5200, title: 'Metamorphosis', author: 'Franz Kafka' },
  { id: 2680, title: 'Meditations', author: 'Marcus Aurelius', genre: 'Philosophy' },
  { id: 64317, title: 'The Great Gatsby', author: 'F. Scott Fitzgerald' },
  { id: 2600, title: 'War and Peace', author: 'Leo Tolstoy', genre: 'Historical fiction' },
  {
    id: 1952,
    title: 'The Yellow Wallpaper',
    author: 'Charlotte Perkins Gilman',
    genre: 'Short stories',
  },
  { id: 1727, title: 'The Odyssey', author: 'Homer', genre: 'Poetry and drama' },
  { id: 1232, title: 'The Prince', author: 'Niccol\u00f2 Machiavelli', genre: 'Money and society' },
  {
    id: 74,
    title: 'The Adventures of Tom Sawyer',
    author: 'Mark Twain',
    genre: 'Children',
    plain: true,
  },
  { id: 1400, title: 'Great Expectations', author: 'Charles Dickens', plain: true },
  { id: 161, title: 'Sense and Sensibility', author: 'Jane Austen', genre: 'Romance' },
  { id: 76, title: 'Adventures of Huckleberry Finn', author: 'Mark Twain', plain: true },
  { id: 768, title: 'Wuthering Heights', author: 'Emily Bront\u00eb', genre: 'Romance' },
  { id: 28054, title: 'The Brothers Karamazov', author: 'Fyodor Dostoevsky' },
  { id: 205, title: 'Walden', author: 'Henry David Thoreau', genre: 'Philosophy' },
  { id: 2542, title: "A Doll's House", author: 'Henrik Ibsen', genre: 'Poetry and drama' },
  {
    id: 844,
    title: 'The Importance of Being Earnest',
    author: 'Oscar Wilde',
    genre: 'Poetry and drama',
  },
  {
    id: 120,
    title: 'Treasure Island',
    author: 'Robert Louis Stevenson',
    genre: 'Adventure',
    plain: true,
  },
  { id: 46, title: 'A Christmas Carol in Prose', author: 'Charles Dickens' },
  {
    id: 1998,
    title: 'Thus Spake Zarathustra',
    author: 'Friedrich Wilhelm Nietzsche',
    genre: 'Philosophy',
  },
  { id: 35, title: 'The Time Machine', author: 'H. G. Wells', genre: 'Science fiction' },
  { id: 1497, title: 'The Republic', author: 'Plato', genre: 'Philosophy' },
  {
    id: 2852,
    title: 'The Hound of the Baskervilles',
    author: 'Arthur Conan Doyle',
    genre: 'Mystery and thriller',
  },
  {
    id: 863,
    title: 'The Mysterious Affair at Styles',
    author: 'Agatha Christie',
    genre: 'Mystery and thriller',
  },
  { id: 158, title: 'Emma', author: 'Jane Austen', genre: 'Romance' },
  { id: 514, title: 'Little Women', author: 'Louisa May Alcott', genre: 'Children' },
  { id: 219, title: 'Heart of Darkness', author: 'Joseph Conrad' },
  { id: 2814, title: 'Dubliners', author: 'James Joyce', genre: 'Short stories' },
  { id: 730, title: 'Oliver Twist', author: 'Charles Dickens' },
  { id: 132, title: 'The Art of War', author: 'Sun Tzu', genre: 'History and biography' },
  { id: 1399, title: 'Anna Karenina', author: 'Leo Tolstoy' },
  {
    id: 135,
    title: 'Les Mis\u00e9rables',
    author: 'Victor Hugo',
    genre: 'Historical fiction',
    plain: true,
  },
  { id: 996, title: 'Don Quixote', author: 'Miguel de Cervantes', plain: true },
  { id: 6130, title: 'The Iliad', author: 'Homer', genre: 'Poetry and drama' },
  { id: 215, title: 'The Call of the Wild', author: 'Jack London', genre: 'Adventure' },
  { id: 36, title: 'The War of the Worlds', author: 'H. G. Wells', genre: 'Science fiction' },
  { id: 105, title: 'Persuasion', author: 'Jane Austen', genre: 'Romance' },
  { id: 2500, title: 'Siddhartha', author: 'Hermann Hesse' },
  { id: 113, title: 'The Secret Garden', author: 'Frances Hodgson Burnett', genre: 'Children' },
  {
    id: 2274,
    title: 'How to Live on 24 Hours a Day',
    author: 'Arnold Bennett',
    genre: 'Self-help',
  },
  { id: 4507, title: 'As a Man Thinketh', author: 'James Allen', genre: 'Self-help' },
  {
    id: 30155,
    title: 'Relativity: The Special and General Theory',
    author: 'Albert Einstein',
    genre: 'Science',
  },
  {
    id: 1228,
    title: 'On the Origin of Species By Means of Natural Selection',
    author: 'Charles Darwin',
    genre: 'Science',
  },
  {
    id: 20203,
    title: 'Autobiography of Benjamin Franklin',
    author: 'Benjamin Franklin',
    genre: 'History and biography',
  },
  {
    id: 2707,
    title: 'The History of Herodotus, Volume 1',
    author: 'Herodotus',
    genre: 'History and biography',
  },
  { id: 3300, title: 'The Wealth of Nations', author: 'Adam Smith', genre: 'Money and society' },
  { id: 58585, title: 'The Prophet', author: 'Kahlil Gibran', genre: 'Poetry and drama' },
  { id: 155, title: 'The Moonstone', author: 'Wilkie Collins', genre: 'Mystery and thriller' },
  { id: 5199, title: 'South', author: 'Ernest Shackleton', genre: 'Adventure' },
  { id: 308, title: 'Three Men in a Boat', author: 'Jerome K. Jerome', genre: 'Humour' },
  {
    id: 9000002,
    title: 'Focus',
    author: 'Leo Babauta',
    genre: 'Self-help',
    source: {
      format: 'pdf',
      licence: 'Uncopyrighted',
      megabytes: 1,
      url: 'https://focusmanifesto.s3.amazonaws.com/FocusFree.pdf',
    },
  },
  {
    id: 9000013,
    title: 'Pepper and Carrot, episode 38',
    author: 'David Revoy',
    genre: 'Comics',
    source: {
      format: 'cbz',
      licence: 'CC BY-SA 4.0',
      megabytes: 5,
      url: 'https://archive.org/download/peppercarrot/peppercarrot38.cbz',
    },
  },
  { id: 55, title: 'The Wonderful Wizard of Oz', author: 'L. Frank Baum', genre: 'Fantasy' },
  { id: 16, title: 'Peter Pan', author: 'J. M. Barrie', genre: 'Children' },
  { id: 289, title: 'The Wind in the Willows', author: 'Kenneth Grahame', genre: 'Children' },
  { id: 558, title: 'The Thirty-Nine Steps', author: 'John Buchan', genre: 'Mystery and thriller' },
  { id: 1300, title: 'Riders of the Purple Sage', author: 'Zane Grey', genre: 'Western' },
  { id: 1164, title: 'The Iron Heel', author: 'Jack London', genre: 'Dystopian' },
  {
    id: 23,
    title: 'Narrative of the Life of Frederick Douglass',
    author: 'Frederick Douglass',
    genre: 'Memoir',
  },
  { id: 3176, title: 'The Innocents Abroad', author: 'Mark Twain', genre: 'Travel' },
  { id: 2776, title: 'The Four Million', author: 'O. Henry', genre: 'Short stories' },
  { id: 103, title: 'Around the World in Eighty Days', author: 'Jules Verne', genre: 'Adventure' },
  { id: 45, title: 'Anne of Green Gables', author: 'L. M. Montgomery', genre: 'Young adult' },
  {
    id: 5434,
    title: 'The Physiology of Taste',
    author: 'Brillat-Savarin',
    genre: 'Food and drink',
  },
  {
    id: 1327,
    title: 'Elizabeth and Her German Garden',
    author: 'Elizabeth von Arnim',
    genre: 'Gardening',
  },
  { id: 2944, title: 'Essays, First Series', author: 'Ralph Waldo Emerson', genre: 'Essays' },
  {
    id: 131,
    title: "The Pilgrim's Progress from this world to that which is to come",
    author: 'John Bunyan',
    genre: 'Religion and spirituality',
  },
  {
    id: 216,
    title: 'The Tao Teh King, or the Tao and its Characteristics',
    author: 'Laozi',
    genre: 'Religion and spirituality',
  },
  { id: 8581, title: 'The Art of Money Getting', author: 'P. T. Barnum', genre: 'Business' },
  { id: 145, title: 'Middlemarch', author: 'George Eliot' },
  { id: 766, title: 'David Copperfield', author: 'Charles Dickens', plain: true },
  { id: 33, title: 'The Scarlet Letter', author: 'Nathaniel Hawthorne' },
  { id: 550, title: 'Silas Marner', author: 'George Eliot' },
  { id: 599, title: 'Vanity Fair', author: 'William Makepeace Thackeray' },
  { id: 242, title: 'My \u00c1ntonia', author: 'Willa Cather' },
  { id: 121, title: 'Northanger Abbey', author: 'Jane Austen', genre: 'Romance' },
  { id: 141, title: 'Mansfield Park', author: 'Jane Austen', genre: 'Romance' },
  { id: 4276, title: 'North and South', author: 'Elizabeth Gaskell', genre: 'Romance' },
  { id: 27, title: 'Far from the Madding Crowd', author: 'Thomas Hardy', genre: 'Romance' },
  { id: 2641, title: 'A Room with a View', author: 'E. M. Forster', genre: 'Romance' },
  { id: 12, title: 'Through the Looking-Glass', author: 'Lewis Carroll', genre: 'Fantasy' },
  { id: 325, title: 'Phantastes', author: 'George MacDonald', genre: 'Fantasy' },
  { id: 3055, title: 'The Wood Beyond the World', author: 'William Morris', genre: 'Fantasy' },
  { id: 5230, title: 'The Invisible Man', author: 'H. G. Wells', genre: 'Science fiction' },
  {
    id: 18857,
    title: 'A Journey to the Centre of the Earth',
    author: 'Jules Verne',
    genre: 'Science fiction',
  },
  {
    id: 164,
    title: 'Twenty Thousand Leagues under the Sea',
    author: 'Jules Verne',
    genre: 'Science fiction',
  },
  { id: 62, title: 'A Princess of Mars', author: 'Edgar Rice Burroughs', genre: 'Science fiction' },
  { id: 97, title: 'Flatland', author: 'Edwin A. Abbott', genre: 'Science fiction' },
  { id: 139, title: 'The Lost World', author: 'Arthur Conan Doyle', genre: 'Science fiction' },
  { id: 1906, title: 'Erewhon', author: 'Samuel Butler', genre: 'Dystopian' },
  { id: 775, title: 'When the Sleeper Wakes', author: 'H. G. Wells', genre: 'Dystopian' },
  { id: 209, title: 'The Turn of the Screw', author: 'Henry James', genre: 'Horror' },
  { id: 10007, title: 'Carmilla', author: 'Joseph Sheridan Le Fanu', genre: 'Horror' },
  { id: 41, title: 'The Legend of Sleepy Hollow', author: 'Washington Irving', genre: 'Horror' },
  { id: 8486, title: 'Ghost Stories of an Antiquary', author: 'M. R. James', genre: 'Horror' },
  {
    id: 244,
    title: 'A Study in Scarlet',
    author: 'Arthur Conan Doyle',
    genre: 'Mystery and thriller',
  },
  {
    id: 2097,
    title: 'The Sign of the Four',
    author: 'Arthur Conan Doyle',
    genre: 'Mystery and thriller',
  },
  { id: 583, title: 'The Woman in White', author: 'Wilkie Collins', genre: 'Mystery and thriller' },
  {
    id: 1155,
    title: 'The Secret Adversary',
    author: 'Agatha Christie',
    genre: 'Mystery and thriller',
  },
  {
    id: 1695,
    title: 'The Man Who Was Thursday',
    author: 'G. K. Chesterton',
    genre: 'Mystery and thriller',
  },
  {
    id: 204,
    title: 'The Innocence of Father Brown',
    author: 'G. K. Chesterton',
    genre: 'Mystery and thriller',
  },
  { id: 82, title: 'Ivanhoe', author: 'Walter Scott', genre: 'Historical fiction' },
  {
    id: 940,
    title: 'The Last of the Mohicans',
    author: 'James Fenimore Cooper',
    genre: 'Historical fiction',
  },
  { id: 60, title: 'The Scarlet Pimpernel', author: 'Baroness Orczy', genre: 'Historical fiction' },
  { id: 521, title: 'Robinson Crusoe', author: 'Daniel Defoe', genre: 'Adventure' },
  { id: 2166, title: "King Solomon's Mines", author: 'H. Rider Haggard', genre: 'Adventure' },
  {
    id: 421,
    title: 'Kidnapped',
    author: 'Robert Louis Stevenson',
    genre: 'Adventure',
    plain: true,
  },
  { id: 1257, title: 'The Three Musketeers', author: 'Alexandre Dumas', genre: 'Adventure' },
  { id: 910, title: 'White Fang', author: 'Jack London', genre: 'Adventure' },
  { id: 95, title: 'The Prisoner of Zenda', author: 'Anthony Hope', genre: 'Adventure' },
  { id: 1298, title: 'The Virginian', author: 'Owen Wister', genre: 'Western' },
  { id: 1027, title: 'The Lone Star Ranger', author: 'Zane Grey', genre: 'Western' },
  { id: 38234, title: 'Hopalong Cassidy', author: 'Clarence E. Mulford', genre: 'Western' },
  { id: 47, title: 'Anne of Avonlea', author: 'L. M. Montgomery', genre: 'Young adult' },
  { id: 157, title: 'Daddy-Long-Legs', author: 'Jean Webster', genre: 'Young adult' },
  { id: 1450, title: 'Pollyanna', author: 'Eleanor H. Porter', genre: 'Young adult' },
  {
    id: 498,
    title: 'Rebecca of Sunnybrook Farm',
    author: 'Kate Douglas Wiggin',
    genre: 'Young adult',
  },
  { id: 271, title: 'Black Beauty', author: 'Anna Sewell', genre: 'Children' },
  { id: 1448, title: 'Heidi', author: 'Johanna Spyri', genre: 'Children' },
  { id: 236, title: 'The Jungle Book', author: 'Rudyard Kipling', genre: 'Children', plain: true },
  { id: 146, title: 'A Little Princess', author: 'Frances Hodgson Burnett', genre: 'Children' },
  { id: 2591, title: "Grimms' Fairy Tales", author: 'Brothers Grimm', genre: 'Children' },
  { id: 1874, title: 'The Railway Children', author: 'E. Nesbit', genre: 'Children' },
  { id: 500, title: 'The Adventures of Pinocchio', author: 'Carlo Collodi', genre: 'Children' },
  { id: 11757, title: 'The Velveteen Rabbit', author: 'Margery Williams', genre: 'Children' },
  { id: 14304, title: 'The Tale of Peter Rabbit', author: 'Beatrix Potter', genre: 'Children' },
  {
    id: 1026,
    title: 'The Diary of a Nobody',
    author: 'George and Weedon Grossmith',
    genre: 'Humour',
  },
  { id: 8164, title: 'My Man Jeeves', author: 'P. G. Wodehouse', genre: 'Humour' },
  { id: 10554, title: 'Right Ho, Jeeves', author: 'P. G. Wodehouse', genre: 'Humour' },
  {
    id: 849,
    title: 'Idle Thoughts of an Idle Fellow',
    author: 'Jerome K. Jerome',
    genre: 'Humour',
  },
  { id: 3688, title: 'The Chronicles of Clovis', author: 'Saki', genre: 'Short stories' },
  { id: 1429, title: 'The Garden Party', author: 'Katherine Mansfield', genre: 'Short stories' },
  {
    id: 13415,
    title: 'The Lady with the Dog and Other Stories',
    author: 'Anton Chekhov',
    genre: 'Short stories',
  },
  { id: 1122, title: 'Hamlet', author: 'William Shakespeare', genre: 'Poetry and drama' },
  {
    id: 1113,
    title: "A Midsummer Night's Dream",
    author: 'William Shakespeare',
    genre: 'Poetry and drama',
  },
  { id: 3825, title: 'Pygmalion', author: 'George Bernard Shaw', genre: 'Poetry and drama' },
  {
    id: 981,
    title: 'Beowulf',
    author: 'Francis B. Gummere (translator)',
    genre: 'Poetry and drama',
  },
  { id: 1254, title: 'Cyrano de Bergerac', author: 'Edmond Rostand', genre: 'Poetry and drama' },
  { id: 935, title: 'Self Help', author: 'Samuel Smiles', genre: 'Self-help' },
  { id: 23347, title: 'Mental Efficiency', author: 'Arnold Bennett', genre: 'Self-help' },
  { id: 12811, title: 'The Human Machine', author: 'Arnold Bennett', genre: 'Self-help' },
  { id: 7514, title: 'A Guide to Stoicism', author: 'St. George Stock', genre: 'Self-help' },
  {
    id: 14474,
    title: 'The Chemical History of a Candle',
    author: 'Michael Faraday',
    genre: 'Science',
  },
  { id: 1887, title: 'The Life of the Spider', author: 'Jean-Henri Fabre', genre: 'Science' },
  { id: 2130, title: 'Utopia', author: 'Thomas More', genre: 'Philosophy' },
  { id: 34901, title: 'On Liberty', author: 'John Stuart Mill', genre: 'Philosophy' },
  { id: 1656, title: 'Apology', author: 'Plato', genre: 'Philosophy' },
  {
    id: 2447,
    title: 'Eminent Victorians',
    author: 'Lytton Strachey',
    genre: 'History and biography',
  },
  { id: 2397, title: 'The Story of My Life', author: 'Helen Keller', genre: 'Memoir' },
  { id: 2376, title: 'Up from Slavery', author: 'Booker T. Washington', genre: 'Memoir' },
  { id: 45631, title: 'Twelve Years a Slave', author: 'Solomon Northup', genre: 'Memoir' },
  { id: 944, title: 'The Voyage of the Beagle', author: 'Charles Darwin', genre: 'Travel' },
  {
    id: 535,
    title: 'Travels with a Donkey in the Cevennes',
    author: 'Robert Louis Stevenson',
    genre: 'Travel',
  },
  {
    id: 408,
    title: 'The Souls of Black Folk',
    author: 'W. E. B. Du Bois',
    genre: 'Money and society',
  },
  { id: 34258, title: 'Acres of Diamonds', author: 'Russell H. Conwell', genre: 'Business' },
  {
    id: 59844,
    title: 'The Science of Getting Rich',
    author: 'Wallace D. Wattles',
    genre: 'Business',
  },
  { id: 575, title: 'Essays of Francis Bacon', author: 'Francis Bacon', genre: 'Essays' },
  {
    id: 1653,
    title: 'The Imitation of Christ',
    author: 'Thomas \u00e0 Kempis',
    genre: 'Religion and spirituality',
  },
  {
    id: 3296,
    title: 'The Confessions of St. Augustine',
    author: 'Saint Augustine',
    genre: 'Religion and spirituality',
  },
  {
    id: 2388,
    title: 'The Song Celestial',
    author: 'Edwin Arnold (translator)',
    genre: 'Religion and spirituality',
  },
  {
    id: 2017,
    title: 'Dhammapada',
    author: 'F. Max M\u00fcller (translator)',
    genre: 'Religion and spirituality',
  },
  {
    id: 65061,
    title: 'The Boston Cooking-School Cook Book',
    author: 'Fannie Merritt Farmer',
    genre: 'Food and drink',
    plain: true,
  },
  { id: 5991, title: 'The Solitary Summer', author: 'Elizabeth von Arnim', genre: 'Gardening' },
  { id: 3135, title: 'My Summer in a Garden', author: 'Charles Dudley Warner', genre: 'Gardening' },
  { id: 769, title: 'The Book of Tea', author: 'Kakuzo Okakura', genre: 'Food and drink' },
  { id: 8092, title: 'Tremendous Trifles', author: 'G. K. Chesterton', genre: 'Essays' },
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

export const genreOf = (c: Classic): Genre => c.genre ?? 'Fiction';

/** The books with the subjects taking turns, so the top of the list is not all one kind. */
export const mixedByGenre = (books: readonly Classic[] = CLASSICS) => {
  const queues = GENRES.map((genre) => books.filter((c) => genreOf(c) === genre));
  const mixed: Classic[] = [];
  for (let i = 0; mixed.length < books.length; i++) {
    for (const queue of queues) if (queue[i]) mixed.push(queue[i]!);
  }
  return mixed;
};

/** Where to try fetching a book from, in order. */
export const classicDownloads = (c: Classic) =>
  c.source ? [c.source.url] : CLASSICS_MIRRORS.map((mirror) => classicEpubUrl(c, mirror));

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
    return normalize(b.title) === wanted || normalize(b.title.split(/[;:/]/)[0] ?? '') === wanted;
  });
};
