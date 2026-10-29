'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Trash2, UserPlus } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Input,
  Select,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type { TeamInvitation, TeamMember, TeamRole } from '@/lib/types';

const roleLabels: Record<TeamRole, string> = {
  OWNER: 'Владелец',
  ADMIN: 'Администратор',
  OPERATOR: 'Оператор',
};

export default function TeamPage() {
  const { role: myRole, isOwner, canManageTeam } = useCurrentRole();

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Invite form state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'ADMIN' | 'OPERATOR'>(
    'OPERATOR',
  );
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState('');
  const [copied, setCopied] = useState(false);

  // Role changing state
  const [changingUserId, setChangingUserId] = useState<string | null>(null);

  // Delete member dialog state
  const [deleteTarget, setDeleteTarget] = useState<TeamMember | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Revoke invitation state
  const [revokingId, setRevokingId] = useState<string | null>(null);

  async function loadData() {
    try {
      setLoading(true);
      setError('');
      const [membersData, invitesData] = await Promise.all([
        api.teamMembers(),
        canManageTeam ? api.teamInvitations().catch(() => []) : [],
      ]);
      setMembers(membersData);
      setInvitations(invitesData);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить данные команды',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [canManageTeam]);

  async function handleRoleChange(
    userId: string,
    newRole: 'ADMIN' | 'OPERATOR',
  ) {
    const prev = members;
    setChangingUserId(userId);
    setMembers(list =>
      list.map(m => (m.userId === userId ? { ...m, role: newRole } : m)),
    );
    try {
      await api.updateMemberRole(userId, newRole);
    } catch (err) {
      setMembers(prev);
      setError(
        err instanceof Error ? err.message : 'Не удалось изменить роль',
      );
    } finally {
      setChangingUserId(null);
    }
  }

  async function handleDeleteMember() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteMember(deleteTarget.userId);
      setMembers(list =>
        list.filter(m => m.userId !== deleteTarget.userId),
      );
      setDeleteTarget(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось удалить участника',
      );
    } finally {
      setDeleting(false);
    }
  }

  async function handleSendInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setInviteError('');
    setGeneratedInviteUrl('');
    setCopied(false);
    try {
      const res = await api.createInvitation(
        inviteEmail.trim(),
        inviteRole,
      );
      setGeneratedInviteUrl(res.inviteUrl);
      setInvitations(prev => [res.invitation, ...prev]);
      setInviteEmail('');
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'Не удалось отправить приглашение',
      );
    } finally {
      setInviting(false);
    }
  }

  async function handleCopyLink() {
    if (!generatedInviteUrl) return;
    try {
      await navigator.clipboard.writeText(generatedInviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      // Fallback if clipboard API is blocked
    }
  }

  async function handleRevokeInvite(id: string) {
    setRevokingId(id);
    try {
      await api.deleteInvitation(id);
      setInvitations(list => list.filter(inv => inv.id !== id));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось отозвать приглашение',
      );
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-4 sm:p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-extrabold text-ink">Команда</h1>
        <p className="text-sm text-secondary">
          Управление участниками организации, ролями и приглашениями.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-control bg-error px-4 py-3 text-sm text-error-dark"
        >
          {error}
        </div>
      )}

      {/* Invite Member Card (OWNER / ADMIN) */}
      {canManageTeam && (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex items-center gap-2 font-bold text-ink">
            <UserPlus size={18} className="text-accent" aria-hidden="true" />
            <h2>Пригласить участника</h2>
          </div>

          <form
            onSubmit={handleSendInvite}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <label className="flex-1 text-xs font-semibold text-secondary">
              Email
              <Input
                type="email"
                required
                placeholder="colleague@example.com"
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                disabled={inviting}
                className="mt-1"
              />
            </label>

            <label className="w-full text-xs font-semibold text-secondary sm:w-48">
              Роль
              <Select
                value={inviteRole}
                onChange={e =>
                  setInviteRole(e.target.value as 'ADMIN' | 'OPERATOR')
                }
                disabled={inviting}
                className="mt-1"
              >
                <option value="OPERATOR">Оператор</option>
                <option value="ADMIN">Администратор</option>
              </Select>
            </label>

            <Button
              type="submit"
              disabled={inviting || !inviteEmail.trim()}
              className="sm:w-auto"
            >
              {inviting ? 'Отправка…' : 'Пригласить'}
            </Button>
          </form>

          {inviteError && (
            <p role="alert" className="text-xs text-error-ink">
              {inviteError}
            </p>
          )}

          {generatedInviteUrl && (
            <div className="rounded-control bg-accent-soft p-4 text-xs">
              <span className="font-semibold text-accent-ink">
                Ссылка для приглашения создана:
              </span>
              <div className="mt-2 flex items-center gap-2">
                <Input
                  readOnly
                  value={generatedInviteUrl}
                  className="bg-surface text-xs font-mono"
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleCopyLink}
                  className="shrink-0 text-xs"
                >
                  {copied ? (
                    <>
                      <Check size={14} className="mr-1 text-accent" />
                      Скопировано
                    </>
                  ) : (
                    <>
                      <Copy size={14} className="mr-1" />
                      Копировать
                    </>
                  )}
                </Button>
              </div>
              {copied && (
                <p role="status" className="mt-1 font-semibold text-accent">
                  Ссылка скопирована
                </p>
              )}
              <p className="mt-1 text-secondary">
                Отправьте ссылку сотруднику — она действует 7 дней.
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Team Members List */}
      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-bold text-ink">
          Участники ({members.length.toLocaleString('ru-RU')})
        </h2>

        {loading ? (
          <p className="text-sm text-secondary">Загрузка участников…</p>
        ) : members.length === 0 ? (
          <p className="text-sm text-secondary">Нет участников в команде.</p>
        ) : (
          <>
            {/* Desktop Table (md+) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-secondary">
                    <th className="pb-3 font-semibold">Пользователь</th>
                    <th className="pb-3 font-semibold">Роль</th>
                    <th className="pb-3 font-semibold">Дата вступления</th>
                    <th className="pb-3 text-right font-semibold">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {members.map(member => {
                    const canChangeRole =
                      isOwner && !member.isMe && member.role !== 'OWNER';
                    const canDelete =
                      !member.isMe &&
                      member.role !== 'OWNER' &&
                      (isOwner || (myRole === 'ADMIN' && member.role === 'OPERATOR'));

                    return (
                      <tr key={member.userId}>
                        <td className="py-3.5 pr-4">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-ink">
                              {member.email}
                            </span>
                            {member.isMe && (
                              <Badge tone="neutral">Вы</Badge>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 pr-4">
                          {canChangeRole ? (
                            <div className="flex items-center gap-1.5">
                              <Select
                                value={member.role}
                                disabled={changingUserId === member.userId}
                                onChange={e =>
                                  void handleRoleChange(
                                    member.userId,
                                    e.target.value as 'ADMIN' | 'OPERATOR',
                                  )
                                }
                                className="w-40 text-xs"
                              >
                                <option value="ADMIN">Администратор</option>
                                <option value="OPERATOR">Оператор</option>
                              </Select>
                              {changingUserId === member.userId && (
                                <span className="text-xs text-secondary">
                                  Сохранение…
                                </span>
                              )}
                            </div>
                          ) : (
                            <Badge
                              tone={
                                member.role === 'OWNER'
                                  ? 'accent'
                                  : member.role === 'ADMIN'
                                  ? 'info'
                                  : 'neutral'
                              }
                            >
                              {roleLabels[member.role] || member.role}
                            </Badge>
                          )}
                        </td>
                        <td className="py-3.5 pr-4 text-xs text-secondary">
                          {new Date(member.joinedAt).toLocaleDateString(
                            'ru-RU',
                          )}
                        </td>
                        <td className="py-3.5 text-right">
                          {canDelete && (
                            <Button
                              type="button"
                              variant="danger"
                              onClick={() => setDeleteTarget(member)}
                              className="min-h-9 px-2 text-xs"
                            >
                              <Trash2 size={14} className="mr-1" />
                              Удалить
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards (<md) */}
            <div className="flex flex-col gap-3 md:hidden">
              {members.map(member => {
                const canChangeRole =
                  isOwner && !member.isMe && member.role !== 'OWNER';
                const canDelete =
                  !member.isMe &&
                  member.role !== 'OWNER' &&
                  (isOwner || (myRole === 'ADMIN' && member.role === 'OPERATOR'));

                return (
                  <div
                    key={member.userId}
                    className="flex flex-col gap-2 rounded-control border border-border p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="break-all font-semibold text-ink">
                        {member.email}
                      </span>
                      {member.isMe && <Badge tone="neutral">Вы</Badge>}
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-secondary">
                        Вступил:{' '}
                        {new Date(member.joinedAt).toLocaleDateString(
                          'ru-RU',
                        )}
                      </span>
                      {!canChangeRole && (
                        <Badge
                          tone={
                            member.role === 'OWNER'
                              ? 'accent'
                              : member.role === 'ADMIN'
                              ? 'info'
                              : 'neutral'
                          }
                        >
                          {roleLabels[member.role] || member.role}
                        </Badge>
                      )}
                    </div>

                    {canChangeRole && (
                      <label className="text-xs font-semibold text-secondary">
                        Роль
                        <Select
                          value={member.role}
                          disabled={changingUserId === member.userId}
                          onChange={e =>
                            void handleRoleChange(
                              member.userId,
                              e.target.value as 'ADMIN' | 'OPERATOR',
                            )
                          }
                          className="mt-1 w-full text-xs"
                        >
                          <option value="ADMIN">Администратор</option>
                          <option value="OPERATOR">Оператор</option>
                        </Select>
                      </label>
                    )}

                    {canDelete && (
                      <div className="mt-1 flex justify-end">
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => setDeleteTarget(member)}
                          className="min-h-9 px-3 text-xs"
                        >
                          <Trash2 size={14} className="mr-1" />
                          Удалить
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>

      {/* Active Invitations List (OWNER / ADMIN) */}
      {canManageTeam && invitations.length > 0 && (
        <Card className="flex flex-col gap-4 p-5">
          <h2 className="font-bold text-ink">
            Активные приглашения (
            {invitations.length.toLocaleString('ru-RU')})
          </h2>

          <div className="flex flex-col gap-2.5">
            {invitations.map(inv => (
              <div
                key={inv.id}
                className="flex flex-col gap-2 rounded-control border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5 text-xs">
                  <span className="font-semibold text-ink">{inv.email}</span>
                  <span className="text-secondary">
                    Роль: {roleLabels[inv.role] || inv.role} · Истекает:{' '}
                    {new Date(inv.expiresAt).toLocaleDateString('ru-RU')}
                  </span>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  disabled={revokingId === inv.id}
                  onClick={() => void handleRevokeInvite(inv.id)}
                  className="self-end text-xs text-error-ink hover:bg-error sm:self-center"
                >
                  {revokingId === inv.id ? 'Отзыв…' : 'Отозвать'}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Confirm Delete Member Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Удалить участника?"
        description={`Удалить ${deleteTarget?.email}? Его диалоги станут без ответственного.`}
        confirmLabel="Удалить"
        busyLabel="Удаление…"
        onOpenChange={open => !open && setDeleteTarget(null)}
        onConfirm={handleDeleteMember}
      />
    </div>
  );
}
