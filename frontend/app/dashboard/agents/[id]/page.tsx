'use client';

import { useParams } from 'next/navigation';
import { AgentForm } from '@/components/agents/agent-form';

export default function EditAgentPage() {
  const params = useParams<{ id: string }>();
  return <AgentForm agentId={params.id} />;
}
