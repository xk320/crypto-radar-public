import { RadarScreen } from '../components/pages/HighFidelityScreens';
import { fetchOpportunities, fetchProjectCandidates, fetchProjects } from '../lib/api';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const [projects, opportunities, candidates] = await Promise.all([fetchProjects(), fetchOpportunities(), fetchProjectCandidates()]);
  return (
    <RadarScreen
      projects={projects.items}
      opportunities={opportunities.items}
      candidatesTotal={candidates.total}
      candidateStatusCounts={candidates.statusCounts}
      apiError={projects.error || opportunities.error || candidates.error}
    />
  );
}
