'use client';

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronDown,
  ChevronUp,
  FileUp,
  Search,
  Trash2,
} from 'lucide-react';
import {
  Button,
  Card,
  ConfirmDialog,
  Input,
  Textarea,
  buttonClasses,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type {
  KnowledgeChunk,
  KnowledgeSearchResult,
  KnowledgeSource,
} from '@/lib/types';

interface KnowledgeFormProps {
  sourceId?: string;
}

export function KnowledgeForm({ sourceId }: KnowledgeFormProps) {
  const router = useRouter();
  const { isOperator } = useCurrentRole();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [initialName, setInitialName] = useState('');
  const [initialContent, setInitialContent] = useState('');

  const [loading, setLoading] = useState(Boolean(sourceId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const [contentError, setContentError] = useState('');

  // File replacement confirm dialog
  const [pendingFileText, setPendingFileText] = useState<string | null>(null);
  const [replaceConfirmOpen, setReplaceConfirmOpen] = useState(false);
  const [fileError, setFileError] = useState('');

  // Delete confirm dialog
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  // Chunks state
  const [chunks, setChunks] = useState<KnowledgeChunk[]>([]);
  const [chunksOpen, setChunksOpen] = useState(false);
  const [expandedChunks, setExpandedChunks] = useState<Record<string, boolean>>(
    {},
  );

  // Search test state
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<
    KnowledgeSearchResult[] | null
  >(null);
  const [searchError, setSearchError] = useState('');

  const isEdit = Boolean(sourceId);
  const dirty = name !== initialName || content !== initialContent;

  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    setLoading(true);
    setError('');

    Promise.all([
      api.knowledgeSource(sourceId),
      api.knowledgeChunks(sourceId).catch(() => []),
    ])
      .then(([src, ch]) => {
        if (cancelled) return;
        setName(src.name);
        setContent(src.content);
        setInitialName(src.name);
        setInitialContent(src.content);
        setChunks(ch);
      })
      .catch(err => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Не удалось загрузить источник знаний',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sourceId]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    setFileError('');
    const file = e.target.files?.[0];
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.txt') && !lower.endsWith('.md')) {
      setFileError('Поддерживаются только файлы .txt и .md');
      e.target.value = '';
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setFileError('Размер файла не должен превышать 2 МБ');
      e.target.value = '';
      return;
    }

    file
      .text()
      .then(text => {
        if (content.trim()) {
          setPendingFileText(text);
          setReplaceConfirmOpen(true);
        } else {
          setContent(text);
        }
      })
      .catch(() => {
        setFileError('Не удалось прочитать файл');
      })
      .finally(() => {
        e.target.value = '';
      });
  }

  function handleConfirmFileReplace() {
    if (pendingFileText !== null) {
      setContent(pendingFileText);
      setPendingFileText(null);
    }
    setReplaceConfirmOpen(false);
  }

  function validate(): boolean {
    let valid = true;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setNameError('Введите название источника');
      valid = false;
    } else if (trimmedName.length > 120) {
      setNameError('Не более 120 символов');
      valid = false;
    } else {
      setNameError('');
    }

    const trimmedContent = content.trim();
    if (!trimmedContent) {
      setContentError('Введите текст источника');
      valid = false;
    } else if (trimmedContent.length > 200000) {
      setContentError('Не более 200 000 символов');
      valid = false;
    } else {
      setContentError('');
    }

    return valid;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setSaving(true);
    setError('');

    try {
      if (isEdit && sourceId) {
        const updated = await api.updateKnowledgeSource(sourceId, {
          name: name.trim(),
          content: content.trim(),
        });
        setName(updated.name);
        setContent(updated.content);
        setInitialName(updated.name);
        setInitialContent(updated.content);
        // Refresh chunks
        api.knowledgeChunks(sourceId).then(setChunks).catch(() => {});
      } else {
        const created = await api.createKnowledgeSource({
          name: name.trim(),
          content: content.trim(),
        });
        router.replace(
          `/dashboard/knowledge/${encodeURIComponent(created.id)}`,
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось сохранить источник знаний',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!sourceId) return;
    setSaving(true);
    try {
      await api.deleteKnowledgeSource(sourceId);
      router.replace('/dashboard/knowledge');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось удалить источник',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSearchTest(e: FormEvent) {
    e.preventDefault();
    if (!sourceId || !searchQuery.trim()) return;

    setSearching(true);
    setSearchError('');
    setSearchResults(null);

    try {
      const results = await api.knowledgeSearch({
        query: searchQuery.trim(),
        sourceIds: [sourceId],
        topK: 4,
      });
      setSearchResults(results);
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : 'Ошибка при поиске',
      );
    } finally {
      setSearching(false);
    }
  }

  function highlightMatches(text: string, query: string) {
    const words = query
      .trim()
      .split(/\s+/)
      .filter(w => w.length >= 3)
      .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

    if (words.length === 0) return text;
    const regex = new RegExp(`(?<![\\p{L}\\p{N}])(${words.join('|')})`, 'giu');
    const parts = text.split(regex);
    if (parts.length <= 1) return text;

    const wordSet = new Set(
      query
        .trim()
        .split(/\s+/)
        .filter(w => w.length >= 3)
        .map(w => w.toLowerCase()),
    );

    return parts.map((part, i) =>
      wordSet.has(part.toLowerCase()) ? (
        <mark key={i} className="rounded bg-warning px-0.5 font-bold text-ink">
          {part}
        </mark>
      ) : (
        part
      ),
    );
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-[1000px] p-8 text-sm text-secondary">
        Загрузка источника знаний…
      </div>
    );
  }

  const headingClass = 'text-[17px] font-extrabold';
  const labelClass =
    'flex min-w-0 flex-col gap-1.5 text-[13px] font-semibold text-tertiary';
  const hintClass = 'text-xs font-normal leading-relaxed text-secondary';
  const errorClass = 'text-xs text-error-ink';

  return (
    <div className="mx-auto max-w-[1000px] px-4 py-8 md:px-10 md:pb-12">
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <nav
              aria-label="Хлебные крошки"
              className="break-words text-[13px] text-secondary"
            >
              <Link href="/dashboard/knowledge" className="text-accent">
                База знаний
              </Link>{' '}
              / {isEdit ? initialName : 'Новый источник'}
            </nav>
            <h1 className="mt-1 break-words text-[28px] font-extrabold tracking-tight">
              {isEdit ? initialName : 'Новый источник знаний'}
            </h1>
          </div>

          <div className="flex flex-wrap gap-2">
            {isEdit && !isOperator && (
              <Button
                type="button"
                variant="danger"
                disabled={saving}
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 size={16} aria-hidden="true" />
                Удалить
              </Button>
            )}
            {!isOperator && (
              <Button type="submit" disabled={!dirty || saving}>
                {saving ? 'Сохранение…' : 'Сохранить'}
              </Button>
            )}
          </div>
        </header>

        {isOperator && (
          <div className="rounded-control bg-info px-4 py-3 text-sm font-medium text-info-ink">
            Только просмотр — изменять базу знаний могут администраторы
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-control bg-error p-3.5 text-sm text-error-ink"
          >
            {error}
          </div>
        )}

        <fieldset disabled={isOperator} className="contents min-w-0">

        <Card className="flex flex-col gap-[18px]">
          <h2 className={headingClass}>Основное</h2>

          <label className={labelClass}>
            Название источника
            <Input
              value={name}
              placeholder="Например, Условия доставки и возврата"
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'name-error' : undefined}
              onChange={e => {
                setName(e.target.value);
                if (nameError) setNameError('');
              }}
            />
            {nameError && (
              <span id="name-error" role="alert" className={errorClass}>
                {nameError}
              </span>
            )}
          </label>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] font-semibold text-tertiary">
                Текст источника
              </span>
              <div className="flex items-center gap-3">
                <span className={hintClass}>
                  {content.length.toLocaleString('ru-RU')} / 200 000 символов
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md"
                  className="sr-only"
                  onChange={handleFileSelect}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-accent hover:underline"
                >
                  <FileUp size={14} aria-hidden="true" />
                  Загрузить из файла
                </button>
              </div>
            </div>

            {fileError && (
              <p role="alert" className="text-xs text-error-ink">
                {fileError}
              </p>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="sr-only">Текст источника знаний</span>
              <Textarea
                rows={14}
                value={content}
                placeholder="Вставьте сюда текст справочной информации..."
                aria-invalid={Boolean(contentError)}
                aria-describedby={contentError ? 'content-error' : undefined}
                onChange={e => {
                  setContent(e.target.value);
                  if (contentError) setContentError('');
                }}
              />
              {contentError && (
                <span id="content-error" role="alert" className={errorClass}>
                  {contentError}
                </span>
              )}
            </label>

            <p className={hintClass}>
              {'Разделяйте темы пустой строкой и заголовками ' +
                '# Доставка, # Оплата — так поиск точнее.'}
            </p>
          </div>
        </Card>
        </fieldset>
      </form>

      {/* Chunks and Search test for existing source */}
      {isEdit && sourceId && (
        <div className="mt-6 flex flex-col gap-6">
          {/* Chunks Collapsible */}
          <Card className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => setChunksOpen(!chunksOpen)}
              className="flex items-center justify-between text-left"
              aria-expanded={chunksOpen}
            >
              <h2 className={headingClass}>
                Фрагменты ({chunks.length})
              </h2>
              <span className="flex items-center gap-1 text-xs font-semibold text-secondary">
                {chunksOpen ? 'Свернуть' : 'Развернуть'}
                {chunksOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </span>
            </button>

            {chunksOpen && (
              <div className="mt-2 flex flex-col gap-2.5">
                {chunks.length === 0 ? (
                  <p className="text-xs text-secondary">
                    Фрагменты пока не сформированы
                  </p>
                ) : (
                  chunks.map(chunk => {
                    const isExpanded = Boolean(expandedChunks[chunk.id]);
                    const lines = chunk.content.split('\n');
                    const hasMore = lines.length > 3;
                    const previewText = hasMore && !isExpanded
                      ? lines.slice(0, 3).join('\n')
                      : chunk.content;

                    return (
                      <div
                        key={chunk.id}
                        className="rounded-control border border-border bg-background p-3 text-xs"
                      >
                        <div className="flex items-center justify-between text-secondary mb-1">
                          <span className="font-mono font-bold">
                            Фрагмент #{chunk.position}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap font-sans text-ink">
                          {previewText}
                        </p>
                        {hasMore && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedChunks(prev => ({
                                ...prev,
                                [chunk.id]: !isExpanded,
                              }))
                            }
                            className="mt-1 text-[11px] font-semibold text-accent hover:underline"
                          >
                            {isExpanded ? 'Свернуть' : 'Показать целиком'}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </Card>

          {/* Test Search block */}
          <Card className="flex flex-col gap-4">
            <h2 className={headingClass}>Проверить поиск</h2>
            <form onSubmit={handleSearchTest} className="flex gap-2">
              <label className="flex-1">
                <span className="sr-only">Поисковый запрос</span>
                <Input
                  value={searchQuery}
                  placeholder="Например, сколько стоит доставка?"
                  onChange={e => setSearchQuery(e.target.value)}
                />
              </label>
              <Button type="submit" disabled={searching || !searchQuery.trim()}>
                <Search size={16} aria-hidden="true" />
                {searching ? 'Поиск…' : 'Искать'}
              </Button>
            </form>

            {searchError && (
              <p role="alert" className="text-xs text-error-ink">
                {searchError}
              </p>
            )}

            {searchResults !== null && (
              <div className="flex flex-col gap-2.5 pt-2 border-t border-border/60">
                {searchResults.length === 0 ? (
                  <p className="text-xs text-secondary">
                    Ничего не найдено — попробуйте другие слова
                  </p>
                ) : (
                  searchResults.map(res => (
                    <div
                      key={res.chunkId}
                      className="rounded-control border border-border bg-background p-3 text-xs flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between text-secondary">
                        <span className="font-mono font-bold">
                          Фрагмент #{res.position}
                        </span>
                        <span className="font-mono text-[11px]">
                          Ранг: {res.rank.toFixed(2)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap font-sans text-ink">
                        {highlightMatches(res.content, searchQuery)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Confirm dialog for file replacement */}
      <ConfirmDialog
        open={replaceConfirmOpen}
        title="Заменить текст из файла?"
        description={
          'Текущий текст будет полностью заменён ' +
          'содержимым выбранного файла.'
        }
        confirmLabel="Заменить"
        busyLabel="Загрузка…"
        onOpenChange={setReplaceConfirmOpen}
        onConfirm={async () => {
          handleConfirmFileReplace();
        }}
      />

      {/* Confirm dialog for source deletion */}
      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Удалить источник?"
        description="Источник будет удалён из всех агентов."
        confirmLabel="Удалить"
        busyLabel="Удаление…"
        onOpenChange={setDeleteConfirmOpen}
        onConfirm={handleDelete}
      />
    </div>
  );
}
