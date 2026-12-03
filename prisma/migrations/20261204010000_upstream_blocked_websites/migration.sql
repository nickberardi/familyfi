-- Websites a rule blocking a category blocks too, because the gateway's category misses them.
CREATE TABLE "UpstreamBlockedWebsite" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "source" "UpstreamSource" NOT NULL,
    "removedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UpstreamBlockedWebsite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UpstreamBlockedWebsite_categoryId_domain_key" ON "UpstreamBlockedWebsite"("categoryId", "domain");
CREATE INDEX "UpstreamBlockedWebsite_categoryId_idx" ON "UpstreamBlockedWebsite"("categoryId");

ALTER TABLE "UpstreamBlockedWebsite" ADD CONSTRAINT "UpstreamBlockedWebsite_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "UpstreamCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
