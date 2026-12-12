import { useState } from 'react';
import { BookmarkPlus, Check, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import { useWorkspace } from '../context';
import { useMutation } from '../hooks';
import { modes, saveRoute, type Settings, type Bookmark } from '../learningRoute';
import type { Concept } from '../types';
import { Dialog, ErrorNotice } from './ui';
import { ApiError } from '../api';

export function RouteControls({
  settings,
  items,
  position,
  onReload,
}: {
  settings: Settings;
  items: Concept[];
  position?: Bookmark;
  onReload: () => void;
}) {
  const { workspace, refresh } = useWorkspace();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [notice, setNotice] = useState('');
  const mutation = useMutation();
  const save = (next: Settings, message: string) => {
    setNotice('');
    void mutation.run(
      () => saveRoute(workspace.id, next),
      () => {
        setDraft(null);
        setNotice(message);
        refresh();
      },
    );
  };
  const conflict = mutation.error instanceof ApiError && mutation.error.status === 409;
  const error = conflict ? (
    <div role="alert">
      另一处已修改路线。你的选择仍保留，可先读取最新设置。
      <button
        type="button"
        onClick={() => {
          onReload();
          mutation.clearError();
          setNotice('已请求最新路线，请对照后再保存。');
        }}
      >
        重新读取
      </button>
    </div>
  ) : (
    <ErrorNotice error={mutation.error} />
  );
  const bookmark = settings.bookmark;
  const here =
    position &&
    bookmark &&
    position.conceptId === bookmark.conceptId &&
    position.scene === bookmark.scene &&
    position.exerciseId === bookmark.exerciseId;
  return (
    <>
      <button
        type="button"
        className="route-settings"
        onClick={() => {
          mutation.clearError();
          setNotice('');
          setDraft(settings);
        }}
      >
        <SlidersHorizontal size={15} />
        {modes[settings.mode][0]}
        <ChevronRight size={13} />
      </button>
      {position && (
        <button
          type="button"
          className="route-pin"
          disabled={mutation.busy || !!here}
          onClick={() =>
            save({ ...settings, bookmark: position }, '已保存到首页，可在其他设备继续。')
          }
        >
          {here ? <Check size={15} /> : <BookmarkPlus size={15} />}
          {here ? '已设续学点' : '设为续学点'}
        </button>
      )}
      {!draft && (
        <>
          {notice && (
            <span className="route-notice" role="status">
              {notice}
            </span>
          )}
          {error}
        </>
      )}
      {draft && (
        <Dialog
          title="调整学习路线"
          onClose={() => {
            if (!mutation.busy) setDraft(null);
          }}
        >
          <div className="dialog-heading">
            <h2>调整学习路线</h2>
            <button
              className="icon-button"
              disabled={mutation.busy}
              aria-label="关闭路线设置"
              onClick={() => setDraft(null)}
            >
              <X size={18} />
            </button>
          </div>
          <div className="route-editor">
            <fieldset disabled={mutation.busy}>
              <legend>怎么学</legend>
              <div className="route-modes">
                {(Object.keys(modes) as Settings['mode'][]).map((mode) => (
                  <button
                    type="button"
                    aria-pressed={draft.mode === mode}
                    key={mode}
                    onClick={() => setDraft({ ...draft, mode })}
                  >
                    <strong>{modes[mode][0]}</strong>
                    <small>{modes[mode][1]}</small>
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset disabled={mutation.busy}>
              <legend>按想学的顺序选择章节</legend>
              <p>
                {draft.targetIds.length
                  ? draft.targetIds.map((id) => items.find((c) => c.id === id)?.title).join(' → ')
                  : '留空时根据已保存的学习目标与作答安排。'}
              </p>
              <div className="route-topics">
                {items.map((item) => {
                  const index = draft.targetIds.indexOf(item.id);
                  return (
                    <button
                      type="button"
                      key={item.id}
                      aria-pressed={index >= 0}
                      disabled={index < 0 && draft.targetIds.length >= 16}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          targetIds:
                            index < 0
                              ? [...draft.targetIds, item.id]
                              : draft.targetIds.filter((id) => id !== item.id),
                        })
                      }
                    >
                      <span>{index >= 0 ? index + 1 : item.code}</span>
                      {item.title}
                    </button>
                  );
                })}
              </div>
              <button
                className="text-button"
                type="button"
                onClick={() => setDraft({ ...draft, targetIds: [] })}
              >
                清空选章
              </button>
              {draft.bookmark && (
                <button
                  className="text-button"
                  type="button"
                  onClick={() => setDraft({ ...draft, bookmark: null })}
                >
                  移除续学点
                </button>
              )}
            </fieldset>
            {error}
            {notice && <p role="status">{notice}</p>}
            {draft.revision !== settings.revision && (
              <div role="alert">
                最新路线为{modes[settings.mode][0]} ·{' '}
                {settings.targetIds.map((id) => items.find((c) => c.id === id)?.title).join('、') ||
                  '自动选章'}
                <button type="button" onClick={() => setDraft(settings)}>
                  采用最新设置
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({ ...draft, revision: settings.revision, bookmark: settings.bookmark })
                  }
                >
                  保留我的选章和方式
                </button>
              </div>
            )}
            <button
              type="button"
              disabled={mutation.busy || settings.revision !== draft.revision}
              className="primary"
              onClick={() => save(draft, '学习路线已更新')}
            >
              {mutation.busy ? '保存中…' : '保存路线'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
