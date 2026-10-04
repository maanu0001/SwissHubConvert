import type { MetadataRoute } from "next";

// Not meant to be indexed. This is no access control – every page is public by design.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
