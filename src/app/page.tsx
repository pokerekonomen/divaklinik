import type { Metadata } from "next";
import { HomeView } from "@/components/home-view";
import { getSite } from "@/lib/cms";

export async function generateMetadata(): Promise<Metadata> {
  const { home } = await getSite();
  return {
    title: { absolute: "Tandläkare Göteborg | Privat tandklinik i Annedal | Diva" },
    description: home.lead,
    alternates: { canonical: "/" },
  };
}

export default function HomePage() {
  return <HomeView />;
}
