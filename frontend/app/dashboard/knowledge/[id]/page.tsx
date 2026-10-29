'use client';

import { useParams } from 'next/navigation';
import { KnowledgeForm } from '@/components/knowledge/knowledge-form';

export default function EditKnowledgeSourcePage() {
  const params = useParams<{ id: string }>();
  return <KnowledgeForm sourceId={params.id} />;
}
