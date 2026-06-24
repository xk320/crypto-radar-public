import { OpportunitiesScreen } from '../../components/pages/HighFidelityScreens';
import { fetchOpportunities } from '../../lib/api';

export const dynamic = 'force-dynamic';

export default async function OpportunitiesPage() {
  const { items, error } = await fetchOpportunities();
  return <OpportunitiesScreen opportunities={items} apiError={error} />;
}
