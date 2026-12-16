CREATE TABLE "GuestLookup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "publicToken" TEXT NOT NULL UNIQUE,
    "title" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "publishedRevision" INTEGER,
    "publishedMeta" JSONB,
    "publishedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "GuestLookupEntry" (
    "lookupId" TEXT NOT NULL REFERENCES "GuestLookup"("id") ON DELETE CASCADE,
    "nameKey" TEXT NOT NULL,
    "codeKey" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    PRIMARY KEY ("lookupId", "nameKey", "codeKey")
);
