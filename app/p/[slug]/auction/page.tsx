import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalcuttaAuctionPage } from "@/components/calcutta/CalcuttaPages";
import { poolFormat } from "@/lib/formats";
import { getPoolContext } from "@/lib/pool";

export const metadata: Metadata = { title: "Auction" };

/** A Calcutta's auction: every lot, its buyers and price. The commissioner records sales here. */
export default async function AuctionPage({ params }: PageProps<"/p/[slug]/auction">) {
  const { slug } = await params;
  const ctx = await getPoolContext(slug);
  if (poolFormat(ctx.pool.settings) !== "calcutta") redirect(`/p/${slug}`);
  return <CalcuttaAuctionPage ctx={ctx} slug={slug} />;
}
