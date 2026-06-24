import { InsightsScreen } from '../../components/pages/HighFidelityScreens';
import { fetchOpportunities, fetchProjects } from '../../lib/api';

export default async function InsightsPage() {
  const [projects, opportunities] = await Promise.all([fetchProjects(), fetchOpportunities()]);
  return (
    <InsightsScreen
      projects={projects.items}
      opportunities={opportunities.items}
      apiError={projects.error || opportunities.error}
    />
  );
}
