CREATE TABLE vault_security (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    configuration TEXT NOT NULL
);
CREATE TABLE vault_records (
    identity TEXT PRIMARY KEY NOT NULL,
    ciphertext TEXT NOT NULL
);
CREATE TABLE vault_inventory (
    identity TEXT PRIMARY KEY NOT NULL
);
