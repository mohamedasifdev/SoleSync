import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { AIIntelligence } from "@/components/sections/AIIntelligence";
import { CallToAction } from "@/components/sections/CallToAction";
import { DashboardPreview } from "@/components/sections/DashboardPreview";
import { Features } from "@/components/sections/Features";
import { Hero } from "@/components/sections/Hero";
import { HowItWorks } from "@/components/sections/HowItWorks";
import { SoleScan } from "@/components/sections/SoleScan";
import { TaglineReveal } from "@/components/sections/TaglineReveal";

export default function HomePage() {
  return (
    <>
      <Navbar />
      <main id="main">
        <Hero />
        <DashboardPreview />
        <Features />
        <TaglineReveal />
        <HowItWorks />
        <AIIntelligence />
        <SoleScan />
        <CallToAction />
      </main>
      <Footer />
    </>
  );
}
