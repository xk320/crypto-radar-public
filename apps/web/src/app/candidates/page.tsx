import { CandidateReviewScreen } from '../../components/pages/HighFidelityScreens';
import { fetchProjectCandidates } from '../../lib/api';

export const dynamic = 'force-dynamic';

export default async function CandidatesPage() {
  const candidates = await fetchProjectCandidates();
  return (
    <CandidateReviewScreen
      candidates={candidates.items}
      candidatesTotal={candidates.total}
      candidateStatusCounts={candidates.statusCounts}
      apiError={candidates.error}
    />
  );
}
