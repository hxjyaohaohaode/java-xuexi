import { createPortal } from 'react-dom';
import { ChoiceRail } from '../components/Interaction';
import { lazy, Suspense, useEffect, useRef, useState, useMemo, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckSquare,
  ChevronRight,
  FlaskConical,
  GitBranch,
  Route,
  List,
  MessageCircle,
  NotebookPen,
  PanelRightClose,
  RotateCcw,
  Search,
  Workflow,
  X,
} from 'lucide-react';
import { api } from '../api';
import { WorkspaceContext, useWorkspace, type ClassroomScene } from '../context';
import { useMutation, useResource, useSessionDraft } from '../hooks';
import { Dialog, Confirmed, Empty, ErrorNotice, EvidenceList, Loading } from '../components/ui';
import { ConceptMap } from '../components/ConceptMap';
import { ClassroomExport } from '../components/ClassroomExport';
import { CoursewareExperiment, type ExperimentLink } from '../components/CoursewareExperiment';
import { PersonalLesson } from '../components/PersonalLesson';
import { CourseExamples } from '../components/CourseExamples';
import { LessonPractice } from '../components/LessonPractice';
import { LessonNotes } from '../components/LessonNotes';
import { ConversationPanel } from './Tutor';
import { Lab } from './Lab';
import { ProgressPage } from './Progress';
import { GoalsPanel } from './Personal';
import type { Concept, Evidence } from '../types';

const LessonPlayer = lazy(() => import('../components/MaicLessonPlayer'));
const Workshop = lazy(() => import('./Agents').then(({ Agents }) => ({ default: Agents })));
const scenes = [
  ['read', '本节学练', BookOpen],
  ['practice', '本节题库', CheckSquare],
  ['lab', '代码实验', FlaskConical],
  ['review', '本节复盘', RotateCcw],
  ['workshop', '协作创作', Workflow],
] as const;

import { writeSaved } from '../state';
import { RouteControls } from '../components/RouteControls';
import {
  openStep,
  projectFor,
  stepLabel,
  type PathStep,
  type LearningPath,
} from '../learningRoute';

function useNarrowScreen(width: number) {
  const query = `(max-width:${width}px)`;
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

export function Learning() {
  const context = useWorkspace();
  const { workspace, session, tick, refresh, selection, can } = context;
  const scope = `${session.userId}.${workspace.id}.${workspace.releaseId}`;
  const concepts = useResource<{ items: Concept[] }>(`/concepts?releaseId=${workspace.releaseId}`);
  const readings = useResource<{ items: { conceptId: string; completed: boolean }[] }>(
    can('READING_HISTORY') ? `/workspaces/${workspace.id}/readings` : null,
    tick,
  );
  const path = useResource<LearningPath>(
    can('LEARNING_PATH') ? `/workspaces/${workspace.id}/learning-path` : null,
    tick,
  );
  const [experimentLink, setExperimentLink] = useSessionDraft<ExperimentLink | null>(
    'tf.lesson-experiment.' + scope,
    null,
  );
  const [resumeExperiment, setResumeExperiment] = useState<ExperimentLink | null>(null);
  const [lastConcept, remember] = useSessionDraft('tf.classroom.last.' + scope, '');
  const [helperOpen, setHelper] = useSessionDraft('tf.classroom.tutor.' + scope, true);
  const [width, setWidth] = useSessionDraft('tf.classroom.width.' + scope, 32);
  const [directory, setDirectory] = useState(false);
  const [helperTab, setHelperTab] = useState<'tutor' | 'notes' | 'sources'>('tutor');
  const [phonePanel, setPhonePanel] = useState<'lesson' | 'directory' | 'notes' | 'tutor'>(
    'lesson',
  );
  const singlePane = useNarrowScreen(1040);
  const phone = useNarrowScreen(760);
  const helperVisible =
    helperOpen && (!singlePane || phonePanel === 'tutor' || phonePanel === 'notes');
  const lastLessonScroll = useRef(0);
  const lastPanel = useRef(phonePanel);
  useEffect(() => {
    if (lastPanel.current === phonePanel) return;
    const before = lastPanel.current;
    lastPanel.current = phonePanel;
    if (!singlePane || phonePanel === 'directory' || before === 'directory') return;
    if (before === 'lesson') lastLessonScroll.current = window.scrollY;
    window.scrollTo({
      top: phonePanel === 'lesson' ? lastLessonScroll.current : 0,
      behavior: 'instant',
    });
  }, [phonePanel, singlePane]);
  const [surface, setSurface] = useState<{
    id: string;
    view: 'personal' | 'source' | 'public';
  } | null>(null);
  const [refreshAttempt, setRefreshAttempt] = useState<{ conceptId: string; id: string } | null>(
    null,
  );
  const [requestedRefresh, requestRefresh] = useState<string>();
  const [discussion, setDiscussion] = useState<{
    lessonId: string;
    text: string;
    attemptId?: string;
    id: string;
  } | null>(null);
  const [recommendations, setRecommendations] = useState(false);
  const [confirmedIds, setConfirmed] = useState<string[]>([]);
  const [lastAttempt, setAttempt] = useState<{ conceptId: string; id: string } | null>(null);
  const [query, setQuery] = useSessionDraft('tf.search.' + scope, '');
  const [submitted, setSubmitted] = useState('');
  const search = useResource<{ items: Evidence[] }>(
    submitted
      ? `/knowledge/search?releaseId=${workspace.releaseId}&q=${encodeURIComponent(submitted)}&topK=8`
      : null,
  );
  const mutation = useMutation();
  const archive = useMutation();
  const tutorButton = useRef<HTMLButtonElement>(null);
  const discussionOrigin = useRef<HTMLElement | null>(null);
  const helperHeading = useRef<HTMLHeadingElement>(null);
  const helperFocused = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const scene = context.classroomScene || 'read';
  const items = concepts.data?.items || [];
  const courseEvidence = useMemo(
    () => concepts.data?.items.flatMap((c) => c.evidence) || [],
    [concepts.data],
  );
  const listed = selection
    ? items.find((c) => c.id === selection)
    : items.find((c) => c.id === lastConcept) || items[0];
  // The directory includes bounded excerpts. Fetch complete content only for a potentially clipped lesson.
  const needsDetail = listed?.evidence.some((e) => e.fullText == null && e.excerpt.length >= 2999);
  const detail = useResource<Concept>(
    needsDetail && listed ? `/concepts/${listed.id}?releaseId=${workspace.releaseId}` : null,
  );
  const chosen = needsDetail ? detail.data : listed;
  const view =
    surface?.id === chosen?.id && surface
      ? surface.view
      : can('PERSONAL_COURSEWARE')
        ? 'personal'
        : 'source';
  const discuss = (text: string, attempt?: string) => {
    if (!chosen) return;
    discussionOrigin.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (attempt) setAttempt({ conceptId: chosen.id, id: attempt });
    setDiscussion({ lessonId: chosen.id, text, attemptId: attempt, id: crypto.randomUUID() });
    setHelper(true);
    setHelperTab('tutor');
    setPhonePanel('tutor');
  };
  const activePath =
    path.data?.workspaceId === workspace.id && path.data.releaseId === workspace.releaseId
      ? path.data
      : null;
  const ordered = activePath?.steps || [];
  const next = ordered[0];
  const current = ordered.find((step) => step.conceptId === chosen?.id);
  const read = [
    ...new Set([
      ...confirmedIds,
      ...(readings.data?.items.filter((r) => r.completed).map((r) => r.conceptId) || []),
      ...ordered.filter((s) => s.readCompleted).map((s) => s.conceptId),
    ]),
  ];
  const [practiceSelection, setPracticeSelection] = useState<{
    conceptId: string;
    exerciseId: string;
  } | null>(null);
  const position = chosen
    ? {
        conceptId: chosen.id,
        scene,
        exerciseId:
          scene === 'practice'
            ? practiceSelection?.conceptId === chosen.id
              ? practiceSelection.exerciseId
              : context.classroomExercise || null
            : null,
      }
    : null;
  useEffect(() => {
    if (position) writeSaved('tf.classroom.return.' + scope, position);
  }, [scope, position?.conceptId, position?.scene, position?.exerciseId]);
  const idx = items.findIndex((c) => c.id === chosen?.id);
  const attemptId =
    lastAttempt && lastAttempt.conceptId === chosen?.id
      ? lastAttempt.id
      : current?.attemptId || undefined;
  const studyAttempt = current?.action === 'REPAIR' ? current.attemptId || undefined : undefined;
  useEffect(() => {
    if (chosen && selection && selection !== lastConcept) remember(chosen.id);
  }, [selection, chosen?.id]);
  useEffect(() => {
    if (helperVisible && helperFocused.current) {
      helperHeading.current?.focus();
      helperFocused.current = false;
    }
  }, [helperVisible]);
  const open = (id: string, nextScene: ClassroomScene = 'read', exerciseId?: string) => {
    lastLessonScroll.current = 0;
    const returningFromHelper =
      phonePanel !== 'lesson' || !!document.activeElement?.closest('.classroom-helper');
    requestAnimationFrame(() => {
      const tab = stage.current?.querySelector<HTMLElement>(
        '.classroom-scenes [aria-current="page"]',
      );
      if (!tab) return;
      if (returningFromHelper) tab.focus({ preventScroll: true });
      const rect = tab.getBoundingClientRect();
      if (
        rect.top < 64 ||
        rect.bottom > window.innerHeight - 72 ||
        rect.right > window.innerWidth ||
        rect.left < 0
      )
        tab.scrollIntoView?.({ block: 'start', inline: 'nearest' });
    });
    setPhonePanel('lesson');
    setPracticeSelection(null);
    setSubmitted('');
    setDirectory(false);
    setRecommendations(false);
    if (context.openClassroom) context.openClassroom(id, nextScene, exerciseId);
    else context.navigate('learn', id);
  };
  const closeHelper = () => {
    setHelper(false);
    setPhonePanel('lesson');
    const origin = discussionOrigin.current;
    (origin?.isConnected ? origin : tutorButton.current)?.focus();
    discussionOrigin.current = null;
  };
  const follow = (step: PathStep) => openStep(open, step);
  const recordRead = (id: string) =>
    mutation.run(
      () =>
        api.request(
          '/learning-events',
          'POST',
          {
            workspaceId: workspace.id,
            releaseId: workspace.releaseId,
            conceptId: id,
            eventType: 'READ_COMPLETED',
          },
          { idempotent: true },
        ),
      () => {
        setConfirmed((prev) => [...new Set([...prev, id])]);
        refresh();
      },
    );
  const effectiveWidth = Math.min(48, Math.max(27, Number(width) || 36));
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useEffect(() => setBar(document.getElementById('lesson-toolbar')), []);
  const header = (
    <header className="classroom-header">
      <h1 tabIndex={-1}>
        {phone ? (
          <span className="phone-title" title={chosen?.title}>
            {chosen?.title || '课堂'}
          </span>
        ) : (
          <span className="course-title">泛型与类型安全</span>
        )}
      </h1>
      {chosen && phone && (
        <div className="phone-actions">
          <button
            className="text-button mobile-route"
            aria-expanded={recommendations}
            onClick={() => setRecommendations(!recommendations)}
          >
            学习路线
          </button>
          <button
            className="text-button"
            title="概念路径"
            aria-label="概念路径"
            aria-pressed={scene === 'map'}
            onClick={() => open(chosen.id, 'map')}
          >
            <GitBranch size={17} />
          </button>
        </div>
      )}
      {chosen && !phone && (
        <div className="classroom-tools">
          {next && (
            <section aria-label="个性化学习路径">
              <button
                className="route-toggle"
                onClick={() => setRecommendations(true)}
                aria-label="查看完整学习路径"
                aria-expanded={recommendations}
                title="学习路线"
              >
                <Route size={16} />
                <span>路线</span>
              </button>
            </section>
          )}
          <button
            className="desk-directory"
            aria-label="课程目录"
            title="课程目录"
            aria-expanded={directory}
            aria-controls="classroom-directory"
            onClick={() => {
              setDirectory(!directory);
              setPhonePanel(directory ? 'lesson' : 'directory');
            }}
          >
            <List size={17} />
            <span>目录</span>
          </button>
          <button
            className="desk-tutor"
            aria-label={helperVisible ? '收起导师' : '课堂导师'}
            title={helperVisible ? '收起导师' : '课堂导师'}
            ref={tutorButton}
            aria-expanded={helperVisible}
            aria-controls="classroom-tutor"
            onClick={() => {
              if (helperVisible) closeHelper();
              else {
                helperFocused.current = true;
                setHelper(true);
                setHelperTab('tutor');
                setPhonePanel('tutor');
              }
            }}
          >
            <MessageCircle size={17} />
            <span>{helperVisible ? '收起导师' : '课堂导师'}</span>
          </button>
        </div>
      )}
    </header>
  );
  const resize = (clientX: number) => {
    const rect = stage.current?.getBoundingClientRect();
    if (rect?.width)
      setWidth(Math.round(Math.min(48, Math.max(27, (100 * (rect.right - clientX)) / rect.width))));
  };
  return (
    <section
      className={'classroom' + (helperOpen ? ' has-helper' : '')}
      data-phone-panel={phonePanel}
      aria-label="互动课堂"
    >
      {bar ? createPortal(header, bar) : header}
      <ErrorNotice error={concepts.error} retry={concepts.reload} />
      <ErrorNotice error={readings.error} retry={readings.reload} />
      <ErrorNotice error={path.error} retry={path.reload} />
      <ErrorNotice error={detail.error} retry={detail.reload} />
      {(concepts.loading && !concepts.data) || (needsDetail && detail.loading) ? (
        <Loading />
      ) : !chosen ? (
        !concepts.error &&
        !detail.error && (
          <Empty title={selection ? '这个概念不在当前课程版本中' : '课程目录暂时为空'}>
            {selection && items[0] && (
              <button onClick={() => open(items[0].id)}>回到当前课程</button>
            )}
          </Empty>
        )
      ) : (
        <>
          {recommendations && (
            <Dialog title="学习路线" onClose={() => setRecommendations(false)}>
              <div id="classroom-route">
                <div className="row spread route-heading">
                  <h2>学习路线</h2>
                  <button
                    className="close-route icon-button"
                    aria-label="收起路线"
                    onClick={() => setRecommendations(false)}
                  >
                    <X size={17} />
                  </button>
                </div>
                {next && (
                  <section className="classroom-next" aria-label="个性化学习路径">
                    <div>
                      <span className="classroom-kicker">
                        {next.due ? '到期复习' : '建议下一步'}
                      </span>
                      <strong>{next.title}</strong>
                      <p>{next.reason}</p>
                    </div>
                    <div className="classroom-tools">
                      <button
                        className="text-button"
                        aria-label={
                          next.destination === 'lab' || next.destination === 'workshop'
                            ? '建议' + stepLabel(next)
                            : undefined
                        }
                        onClick={() => {
                          if (
                            next.conceptId === chosen.id &&
                            next.destination === scene &&
                            scene === 'read'
                          ) {
                            setRecommendations(false);
                            const heading = phone
                              ? bar?.querySelector('h1')
                              : stage.current?.querySelector<HTMLElement>('.classroom-stage h2');
                            heading?.focus({ preventScroll: true });
                            stage.current?.scrollIntoView?.({ block: 'start' });
                          } else follow(next);
                        }}
                      >
                        {stepLabel(next)} <ArrowRight size={16} />
                      </button>
                    </div>
                  </section>
                )}
                {activePath?.settings && (
                  <div className="route-tools">
                    <RouteControls
                      settings={activePath.settings}
                      items={items}
                      position={position || undefined}
                      onReload={path.reload}
                    />
                  </div>
                )}
                <details className="classroom-goals">
                  <summary>调整学习目标</summary>
                  <GoalsPanel />
                </details>
                <ol className="classroom-route">
                  {ordered.map((step) => (
                    <li key={step.conceptId}>
                      <button onClick={() => follow(step)} title={step.reason}>
                        <span>
                          {step.code} · {step.title}
                          {step.focus === 'TARGET' && <em>目标</em>}
                          {step.focus === 'FOUNDATION' && <em>前置</em>}
                          {step.reviewDueAt && (
                            <em>
                              {step.due
                                ? '已到期'
                                : new Date(step.reviewDueAt).toLocaleDateString('zh-CN') + ' 复习'}
                            </em>
                          )}
                          <small className="sr-only">{step.reason}</small>
                        </span>
                        <strong>
                          {stepLabel(step)} <ChevronRight size={14} />
                        </strong>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            </Dialog>
          )}
          {directory && (
            <Dialog
              title="选择章节"
              onClose={() => {
                setDirectory(false);
                setPhonePanel('lesson');
              }}
            >
              <section
                className="classroom-directory"
                id="classroom-directory"
                aria-label="课程目录"
              >
                <div className="row spread">
                  <h2>课程目录</h2>
                  <button
                    className="icon-button"
                    aria-label="关闭课程目录"
                    onClick={() => {
                      setDirectory(false);
                      setPhonePanel('lesson');
                    }}
                  >
                    <X size={17} />
                  </button>
                </div>
                <form
                  className="search-form"
                  role="search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setSubmitted(query.trim());
                  }}
                >
                  <Search size={16} />
                  <input
                    aria-label="搜索知识"
                    placeholder="检索课程原文与来源"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    maxLength={500}
                  />
                  <button disabled={!query.trim() || search.loading}>检索</button>
                  {submitted && (
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitted('');
                        setQuery('');
                      }}
                    >
                      返回课程
                    </button>
                  )}
                </form>
                {submitted ? (
                  search.loading ? (
                    <Loading />
                  ) : search.error ? (
                    <ErrorNotice error={search.error} retry={search.reload} />
                  ) : search.data?.items.length ? (
                    <div className="classroom-results">
                      {search.data.items.map((item) => (
                        <div key={item.chunkId}>
                          <EvidenceList compact items={[item]} />
                          <button className="text-button" onClick={() => open(item.conceptId)}>
                            打开所在概念 <ArrowRight size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <Empty title="当前课程中没有匹配证据">试试更具体的术语。</Empty>
                  )
                ) : (
                  <div className="classroom-index">
                    {items.map((c) => (
                      <button
                        key={c.id}
                        aria-current={chosen.id === c.id ? 'step' : undefined}
                        onClick={() => open(c.id)}
                      >
                        <small>{c.code}</small>
                        <span>{c.title}</span>
                        {read.includes(c.id) && <Check aria-label="已读" size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </Dialog>
          )}
          <div
            className={'classroom-panes' + (helperOpen ? ' with-tutor' : '')}
            ref={stage}
            style={{ '--tutor-width': effectiveWidth + '%' } as CSSProperties}
          >
            <div className="classroom-stage">
              <header className="classroom-lesson">
                <div>
                  <span className="classroom-kicker">{chosen.code}</span>
                  <h2 tabIndex={-1}>{chosen.title}</h2>
                </div>
                <div className="classroom-tools">
                  <button
                    className="text-button"
                    title="概念路径"
                    aria-label="概念路径"
                    aria-pressed={scene === 'map'}
                    onClick={() => open(chosen.id, 'map')}
                  >
                    <GitBranch size={16} />
                    <span>概念路径</span>
                  </button>
                </div>
              </header>
              <ChoiceRail nav className="classroom-scenes" label="本节学习活动">
                {scenes
                  .filter(([id]) => id !== 'workshop' || can('STUDY_WORKFLOW'))
                  .map(([id, label, Icon]) => (
                    <button
                      key={id}
                      aria-label={label}
                      aria-current={scene === id ? 'page' : undefined}
                      onClick={() => open(chosen.id, id)}
                    >
                      <Icon size={16} />
                      <span>
                        {
                          {
                            read: '学练',
                            practice: '练习',
                            lab: '代码',
                            review: '复盘',
                            workshop: '创作',
                          }[id]
                        }
                      </span>
                    </button>
                  ))}
              </ChoiceRail>
              <WorkspaceContext.Provider
                value={{
                  ...context,
                  learningPath: activePath || undefined,
                  openClassroom: open,
                  selection: chosen.id,
                  navigate: (route, id) => {
                    if (route === 'learn') open(id || chosen.id);
                    else if (route === 'practice') open(id || chosen.id, 'practice');
                    else if (route === 'progress' || route === 'lab')
                      open(chosen.id, route === 'lab' ? 'lab' : 'review');
                    else context.navigate(route, id);
                  },
                }}
              >
                <div className={'classroom-activity scene-' + scene} key={chosen.id + ':' + scene}>
                  {scene === 'read' && (
                    <>
                      <ChoiceRail className="segments classroom-reading-modes" label="本节学习方式">
                        {can('PERSONAL_COURSEWARE') && (
                          <button
                            aria-pressed={view === 'personal'}
                            onClick={() => setSurface({ id: chosen.id, view: 'personal' })}
                          >
                            我的课件
                          </button>
                        )}
                        <button
                          aria-pressed={view === 'source'}
                          onClick={() => setSurface({ id: chosen.id, view: 'source' })}
                        >
                          阅读原文
                        </button>
                        <button
                          aria-pressed={view === 'public'}
                          onClick={() => setSurface({ id: chosen.id, view: 'public' })}
                        >
                          公共课件
                        </button>
                      </ChoiceRail>
                      {view === 'personal' ? (
                        <PersonalLesson
                          key={scope + '.' + chosen.id}
                          courseEvidence={courseEvidence}
                          concept={chosen}
                          scope={scope}
                          onDiscuss={discuss}
                          onAttempt={(attempt) =>
                            setAttempt({ conceptId: chosen.id, id: attempt.id })
                          }
                          onExperiment={(planId, sceneKey) => {
                            setExperimentLink({ conceptId: chosen.id, planId, sceneKey });
                            setResumeExperiment(null);
                            open(chosen.id, 'lab');
                          }}
                          onActivityResumed={() => setResumeExperiment(null)}
                          resumeActivity={
                            resumeExperiment?.conceptId === chosen.id
                              ? resumeExperiment.sceneKey
                              : undefined
                          }
                          refreshAfterAttempt={
                            refreshAttempt?.conceptId === chosen.id &&
                            refreshAttempt.id === requestedRefresh
                              ? requestedRefresh
                              : undefined
                          }
                          onRefreshed={() => {
                            requestRefresh(undefined);
                            setRefreshAttempt(null);
                          }}
                          onActivity={(activity) => {
                            if (activity.kind === 'READ') {
                              const origin =
                                courseEvidence.find(
                                  (card) =>
                                    card.chunkId === activity.chunkId &&
                                    card.revision === activity.chunkRevision,
                                )?.conceptId || chosen.id;
                              setSurface({ id: origin, view: 'source' });
                              if (origin !== chosen.id) open(origin, 'read');
                            }
                            if (activity.kind === 'PRACTICE' && activity.exerciseId)
                              open(chosen.id, 'practice', activity.exerciseId);
                            if (activity.kind === 'REFLECT') open(chosen.id, 'review');
                          }}
                        />
                      ) : view === 'public' ? (
                        <Suspense fallback={<Loading label="正在打开课堂课件…" />}>
                          <LessonPlayer
                            key={chosen.id}
                            concept={chosen}
                            scope={scope}
                            discussionEnabled={can('TUTOR_EVIDENCE_ONLY')}
                            onDiscuss={discuss}
                          />
                        </Suspense>
                      ) : (
                        <>
                          <EvidenceList items={chosen.evidence} />
                          <CourseExamples concept={chosen} />
                        </>
                      )}
                      {chosen.prerequisiteIds.length > 0 && (
                        <div className="prerequisites">
                          <span>建议先读</span>
                          {chosen.prerequisiteIds.map((id) => (
                            <button key={id} className="text-button" onClick={() => open(id)}>
                              {items.find((c) => c.id === id)?.title || id}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="classroom-read-actions">
                        <button
                          onClick={() => void recordRead(chosen.id)}
                          disabled={
                            !can('READING_EVENTS') || mutation.busy || read.includes(chosen.id)
                          }
                        >
                          {read.includes(chosen.id) ? '已记录阅读' : '记录已读'}
                        </button>
                        {view !== 'personal' && (
                          <button className="primary" onClick={() => open(chosen.id, 'practice')}>
                            练习这一概念 <ArrowRight size={16} />
                          </button>
                        )}
                      </div>
                      <ErrorNotice error={mutation.error} />
                      {read.includes(chosen.id) && <Confirmed>已读完本节。</Confirmed>}
                    </>
                  )}
                  {scene === 'map' && (
                    <ConceptMap
                      concepts={items}
                      selectedId={chosen.id}
                      completed={read}
                      onRead={(id) => open(id)}
                    />
                  )}
                  {scene === 'practice' && (
                    <>
                      <LessonPractice
                        key={context.classroomExercise || chosen.id}
                        concept={chosen}
                        requestedId={context.classroomExercise}
                        onSelected={(exerciseId) =>
                          setPracticeSelection({ conceptId: chosen.id, exerciseId })
                        }
                        onDiscuss={can('TUTOR_EVIDENCE_ONLY') ? discuss : undefined}
                        onAttempt={(a) => {
                          setAttempt({ conceptId: chosen.id, id: a.id });
                          if (a.status === 'GRADED')
                            setRefreshAttempt({ conceptId: chosen.id, id: a.id });
                        }}
                      />
                      {can('PERSONAL_COURSEWARE') && refreshAttempt?.conceptId === chosen.id && (
                        <button
                          onClick={() => {
                            requestRefresh(refreshAttempt.id);
                            setSurface({ id: chosen.id, view: 'personal' });
                            open(chosen.id, 'read');
                          }}
                        >
                          依据这次反馈更新课件
                        </button>
                      )}
                    </>
                  )}
                  {scene === 'lab' &&
                    (experimentLink?.conceptId === chosen.id ? (
                      <CoursewareExperiment
                        link={experimentLink}
                        workspaceId={workspace.id}
                        concept={chosen}
                        onDiscuss={can('TUTOR_EVIDENCE_ONLY') ? discuss : undefined}
                        onReturn={() => {
                          setResumeExperiment(experimentLink);
                          setSurface({ id: chosen.id, view: 'personal' });
                          open(chosen.id, 'read');
                        }}
                        onOpenLab={() => setExperimentLink(null)}
                      />
                    ) : (
                      <Lab initialConceptCode={chosen.code} onDiscuss={discuss} />
                    ))}
                  {scene === 'review' && <ProgressPage lesson={chosen} />}
                  {scene === 'workshop' && (
                    <Suspense fallback={<Loading />}>
                      <Workshop lesson={chosen} associatedAttempt={studyAttempt} />
                    </Suspense>
                  )}
                </div>
              </WorkspaceContext.Provider>
              {current && (
                <nav className="lesson-forward" aria-label="本节后续活动">
                  {current.exerciseId && scene !== 'practice' && (
                    <button
                      type="button"
                      onClick={() => open(chosen.id, 'practice', current.exerciseId || undefined)}
                    >
                      {current.freshExercise ? '独立试一题' : '再练本节'}
                    </button>
                  )}
                  {projectFor(chosen.code) && (
                    <button
                      type="button"
                      onClick={() => context.navigate('projects', projectFor(chosen.code))}
                    >
                      做本节项目
                    </button>
                  )}
                  {scene !== 'review' && (
                    <button type="button" onClick={() => open(chosen.id, 'review')}>
                      回顾作答
                    </button>
                  )}
                  {ordered
                    .filter((s) => s.conceptId !== chosen.id && s.action !== 'REVISIT')
                    .slice(0, 1)
                    .map((s) => (
                      <button type="button" key={s.conceptId} onClick={() => follow(s)}>
                        接着学 · {s.title}
                        <ArrowRight size={14} />
                      </button>
                    ))}
                  {ordered.every((s) => s.action === 'REVISIT') && (
                    <button type="button" onClick={() => context.navigate('progress')}>
                      查看学习成果
                    </button>
                  )}
                </nav>
              )}
              <details className="classroom-export">
                <summary>导出本节课堂</summary>
                <p className="muted small">Harness 资料包含当前学习建议。</p>
                <button
                  disabled={archive.busy}
                  onClick={() =>
                    void archive.run(async () => {
                      const { downloadMaicArchive } = await import('../openmaic');
                      downloadMaicArchive(chosen);
                    })
                  }
                >
                  {archive.busy ? '正在打包…' : '下载 OpenMAIC 课堂'}
                </button>
                <ErrorNotice error={archive.error} />
                <ClassroomExport topic={chosen} path={activePath} />
              </details>
              <nav className="reading-pagination" aria-label="相邻概念">
                <button
                  className="text-button"
                  disabled={idx === 0}
                  onClick={() => open(items[idx - 1].id)}
                >
                  <ArrowLeft size={16} />
                  上一个概念
                </button>
                <button
                  className="text-button"
                  disabled={idx === items.length - 1}
                  onClick={() => open(items[idx + 1].id)}
                >
                  下一个概念
                  <ArrowRight size={16} />
                </button>
              </nav>
            </div>
            {helperOpen && (
              <>
                <div
                  role="separator"
                  aria-label="调整导师窗格宽度"
                  aria-orientation="vertical"
                  aria-valuemin={27}
                  aria-valuemax={48}
                  aria-valuenow={effectiveWidth}
                  aria-valuetext={effectiveWidth + '%'}
                  tabIndex={0}
                  className="classroom-resize"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX);
                  }}
                  onDoubleClick={() => setWidth(32)}
                  onKeyDown={(e) => {
                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                      e.preventDefault();
                      setWidth(
                        e.key === 'Home'
                          ? 27
                          : e.key === 'End'
                            ? 48
                            : Math.min(
                                48,
                                Math.max(27, effectiveWidth + (e.key === 'ArrowLeft' ? 2 : -2)),
                              ),
                      );
                    }
                  }}
                />
                <aside
                  data-tool={helperTab}
                  className="classroom-helper"
                  id="classroom-tutor"
                  aria-label="课堂导师"
                >
                  <div className="classroom-helper-head">
                    <div>
                      <h2 ref={helperHeading} tabIndex={-1}>
                        {helperTab === 'notes'
                          ? '课堂笔记'
                          : helperTab === 'sources'
                            ? '课程来源'
                            : '课堂导师'}
                      </h2>
                    </div>
                    <button className="icon-button" aria-label="关闭课堂导师" onClick={closeHelper}>
                      <PanelRightClose size={18} />
                    </button>
                  </div>
                  <ChoiceRail className="classroom-tool-tabs" label="课堂工具">
                    <button
                      aria-pressed={helperTab === 'tutor'}
                      onClick={() => setHelperTab('tutor')}
                    >
                      <MessageCircle size={14} />
                      导师
                    </button>
                    <button
                      aria-pressed={helperTab === 'notes'}
                      onClick={() => setHelperTab('notes')}
                    >
                      <NotebookPen size={14} />
                      笔记
                    </button>
                    <button
                      aria-pressed={helperTab === 'sources'}
                      onClick={() => setHelperTab('sources')}
                    >
                      <BookOpen size={14} />
                      来源
                    </button>
                  </ChoiceRail>
                  {helperTab === 'notes' ? (
                    <LessonNotes key={chosen.id} concept={chosen} />
                  ) : helperTab === 'sources' ? (
                    <>
                      <EvidenceList items={chosen.evidence} />
                      <button className="text-button" onClick={() => context.navigate('library')}>
                        打开我的资料库 <ArrowRight size={14} />
                      </button>
                    </>
                  ) : null}
                  <div className="helper-conversation" hidden={helperTab !== 'tutor'}>
                    <ConversationPanel
                      key={chosen.id}
                      lesson={chosen}
                      step={current}
                      openActivity={(activity) =>
                        open(
                          chosen.id,
                          activity,
                          activity === 'practice' ? current?.exerciseId || undefined : undefined,
                        )
                      }
                      attemptId={
                        discussion?.lessonId === chosen.id && discussion.attemptId
                          ? discussion.attemptId
                          : attemptId
                      }
                      discussion={discussion?.lessonId === chosen.id ? discussion : undefined}
                      onDiscussionLoaded={() => setDiscussion(null)}
                    />
                  </div>
                </aside>
              </>
            )}
          </div>
        </>
      )}
      <nav className="classroom-phone-tabs" aria-label="手机课堂面板">
        {(
          [
            ['lesson', '课堂', BookOpen],
            ['directory', '目录', List],
            ['notes', '笔记', NotebookPen],
            ['tutor', '导师', MessageCircle],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            disabled={!chosen}
            aria-pressed={phonePanel === id}
            onClick={() => {
              setPhonePanel(id);
              setRecommendations(false);
              setDirectory(id === 'directory');
              if (id === 'notes' || id === 'tutor') {
                setHelper(true);
                setHelperTab(id);
              }
            }}
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
      </nav>
    </section>
  );
}
