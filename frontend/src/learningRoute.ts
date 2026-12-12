import { api } from './api';
import type { ClassroomScene } from './context';
import type { Concept } from './types';

export type PathStep = {
  conceptId: string;
  code: string;
  title: string;
  action: 'READ' | 'PRACTICE' | 'REPAIR' | 'REVISIT';
  reason: string;
  exerciseId: string | null;
  attemptId: string | null;
  readCompleted: boolean;
  gradedAttempts: number;
  independentCorrectFamilies: number;
  freshExercise: boolean;
  focus: 'TARGET' | 'FOUNDATION' | 'OTHER';
  missingPrerequisiteIds: string[];
  reviewDueAt: string | null;
  due: boolean;
  destination: ClassroomScene;
};
export type Bookmark = { conceptId: string; scene: ClassroomScene; exerciseId: string | null };
export const modes = {
  GUIDED: ['循序学习', '先补前置，再读讲义、做练习'],
  DIAGNOSE: ['先测再学', '先做目标章节的新题，再查缺补漏'],
  APPLY: ['动手应用', '先改代码，再验证和整理作品'],
  REVIEW: ['复习巩固', '优先订正、回忆和变式练习'],
} as const;
export type Settings = {
  revision: number;
  mode: keyof typeof modes;
  targetIds: string[];
  bookmark: Bookmark | null;
};
export type LearningPath = {
  workspaceId: string;
  releaseId: string;
  steps: PathStep[];
  settings: Settings;
};
export const sceneNames: Record<ClassroomScene, string> = {
  read: '讲义',
  practice: '练习',
  review: '复盘',
  map: '概念路径',
  lab: '代码实验',
  workshop: '协作创作',
};
export function destination(step: PathStep): ClassroomScene {
  return (
    step.destination ||
    (step.action === 'PRACTICE' || step.action === 'REPAIR' ? 'practice' : 'read')
  );
}
export function stepLabel(step: PathStep) {
  const scene = destination(step);
  if (scene === 'practice') return step.action === 'REPAIR' ? '复练这个概念' : '做一道练习';
  if (scene === 'read') return step.action === 'REVISIT' ? '回看课程' : '开始阅读';
  return sceneNames[scene];
}
export function openStep(
  open: (id: string, scene: ClassroomScene, exercise?: string) => void,
  step: PathStep,
) {
  const scene = destination(step);
  open(step.conceptId, scene, scene === 'practice' ? step.exerciseId || undefined : undefined);
}
export function saveRoute(workspace: string, settings: Settings) {
  return api.request<Settings>('/workspaces/' + workspace + '/learning-path', 'PUT', settings);
}

// Suggest terms only for their matching Java chapters. A different publication may use the same codes.
const aliases: Record<string, RegExp> = {
  类型安全动机: /类型安全|type safety/i,
  泛型类: /generic class|box<t>/i,
  泛型接口: /generic interface/i,
  泛型方法: /generic method|方法泛型/i,
  类型推断: /推断|菱形语法|type inference/i,
  泛型不变性: /不变性|协变|invariance|list<integer>.*list<number>/i,
  类型参数上界: /类型参数.*上界|<t\s+extends\s+\w+\s*>/i,
  多重边界: /多重上界|多重界限|多重边界|intersection bounds|extends\s+\w+\s*&/i,
  无界通配符: /<\s*\?\s*>|无界通配|unbounded wildcard/i,
  上界通配符: /\?\s*extends\b|上界通配|upper.bounded/i,
  下界通配符: /\?\s*super\b|下界通配|lower.bounded/i,
  PECS: /\bpecs\b|生产者.*消费者|\bextends\b.*\bsuper\b|\bsuper\b.*\bextends\b|producer extends/i,
  通配符捕获: /捕获|wildcard capture/i,
  擦除与桥接: /擦除|桥接|erasure|bridge method/i,
  可具体化类型与数组: /可具体化|泛型数组|instanceof|reifiable/i,
  'raw、堆污染与可变参数': /堆污染|\braw\b|原始类型|可变参数|safevarargs|unchecked/i,
};
export function suggestTopics(text: string, items: Concept[]) {
  const normalized = text.normalize('NFKC').toLowerCase();
  const result: Concept[] = [];
  for (const clause of normalized.split(/[，,。；;！!\n]|(?:而是|只想|改学|instead)/)) {
    if (
      /不想|不要|暂不|不学|跳过|略过|先别|不用|别讲|已有掌握|已掌握|without|skip\b|avoid\b/.test(
        clause,
      )
    )
      continue;
    const matches = items.flatMap((topic) => {
      const code = topic.code.toLowerCase();
      const title = topic.title.toLowerCase();
      const id = code && clause.split(/[^a-z0-9]+/).includes(code) ? clause.indexOf(code) : -1;
      const exact = title ? clause.indexOf(title) : -1;
      const alias = Object.hasOwn(aliases, topic.title)
        ? (aliases[topic.title].exec(clause)?.index ?? -1)
        : -1;
      const pos = id >= 0 ? id : exact >= 0 ? exact : alias;
      return pos < 0
        ? []
        : [{ topic, pos, weight: id >= 0 ? 0 : exact >= 0 ? 1 : topic.title === 'PECS' ? 2 : 3 }];
    });
    for (const { topic } of matches.sort((a, b) => a.weight - b.weight || a.pos - b.pos))
      if (!result.some((item) => item.id === topic.id)) result.push(topic);
  }
  return result.slice(0, 16);
}

export const projectFor = (code: string) =>
  (({ G02: 'box', G06: 'roster', G12: 'transfer' }) as Record<string, string>)[code];
