-- When the child's phone was told a parent answered the ask (`ask.answered`), or a parent's yes by
-- the ask's id took it before its write; null until then.
ALTER TABLE "Ask" ADD COLUMN "answerToldAt" TIMESTAMPTZ(3);
