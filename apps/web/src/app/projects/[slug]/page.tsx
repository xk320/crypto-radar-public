import { ProjectDetailScreen } from '../../../components/pages/HighFidelityScreens';
import { fetchProjectDetail } from '../../../lib/api';

export const dynamic = 'force-dynamic';

export default async function ProjectDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const detail = await fetchProjectDetail(slug);
  return <ProjectDetailScreen project={detail.item} apiError={detail.error} />;
}
