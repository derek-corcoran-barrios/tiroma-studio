CREATE TABLE IF NOT EXISTS documents (
    universe TEXT NOT NULL,
    id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    checksum TEXT NOT NULL,
    PRIMARY KEY (universe, id)
);
CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
    universe UNINDEXED, id UNINDEXED, title, body, terms,
    tokenize = 'unicode61 remove_diacritics 2'
);
PRAGMA user_version = 1;
