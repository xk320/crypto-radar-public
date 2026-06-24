import { ProjectsScreen } from '../../components/pages/HighFidelityScreens';
import { fetchOpportunities, fetchProjectCandidates, fetchProjects } from '../../lib/api';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const [projects, opportunities, candidates] = await Promise.all([fetchProjects(), fetchOpportunities(), fetchProjectCandidates()]);
  return (
    <ProjectsScreen
      projects={projects.items}
      opportunities={opportunities.items}
      candidates={[]}
      candidatesTotal={candidates.total}
      candidateStatusCounts={candidates.statusCounts}
      apiError={projects.error || opportunities.error || candidates.error}
    />
  );
}
