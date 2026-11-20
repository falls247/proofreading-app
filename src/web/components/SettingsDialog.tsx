import { useEffect, useMemo, useState } from "react";
import { compilePatterns } from "../../shared/hameln";
import type { Character, Settings, SettingsResponse, WorkProfile } from "../../shared/schema";
import { singleCharTerms } from "../../shared/terms";
import { saveSettings } from "../api";

interface CharacterDraft extends Omit<Character, "aliases"> {
  aliasesText: string;
}
interface WorkDraft extends Omit<WorkProfile, "characters"> {
  characters: CharacterDraft[];
}
interface Draft {
  proofreadingPrompt: string;
  works: WorkDraft[];
  activeWorkId: string | null;
  knownTagsText: string;
  allowTagArgs: boolean;
  patternsText: string;
}

type Tab = "prompt" | "works" | "markup";

const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

const workToDraft = (w: WorkProfile): WorkDraft => ({
  ...w,
  characters: w.characters.map(({ aliases, ...rest }) => ({ ...rest, aliasesText: aliases.join("、") })),
});

const draftToWork = (w: WorkDraft): WorkProfile => ({
  ...w,
  characters: w.characters
    .filter((c) => c.name.trim())
    .map(({ aliasesText, ...rest }) => ({
      ...rest,
      name: rest.name.trim(),
      aliases: aliasesText
        .split(/[、,，\n]/)
        .map((a) => a.trim())
        .filter(Boolean),
    })),
});

function toDraft(s: Settings): Draft {
  return {
    proofreadingPrompt: s.proofreadingPrompt,
    works: s.works.map(workToDraft),
    activeWorkId: s.activeWorkId,
    knownTagsText: s.markup.knownTags.join("\n"),
    allowTagArgs: s.markup.allowTagArgs,
    patternsText: s.markup.extraProtectedPatterns.join("\n"),
  };
}

function fromDraft(d: Draft, base: Settings): Settings {
  return {
    ...base,
    proofreadingPrompt: d.proofreadingPrompt,
    works: d.works.map(draftToWork),
    activeWorkId: d.activeWorkId,
    markup: { knownTags: lines(d.knownTagsText), allowTagArgs: d.allowTagArgs, extraProtectedPatterns: lines(d.patternsText) },
  };
}

const emptyCharacter = (): CharacterDraft => ({
  name: "",
  reading: "",
  aliasesText: "",
  firstPerson: "",
  speech: "",
  addressing: "",
  notes: "",
});

interface Props {
  data: SettingsResponse;
  onClose: () => void;
  onSaved: (settings: Settings) => void;
}

export function SettingsDialog({ data, onClose, onSaved }: Props) {
  const initial = useMemo(() => toDraft(data.settings), [data.settings]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [tab, setTab] = useState<Tab>("prompt");
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(data.settings.activeWorkId ?? data.settings.works[0]?.id ?? null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  const close = () => {
    if (dirty && !confirm("保存していない変更があります。破棄して閉じますか？")) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function save() {
    setSaving(true);
    setErrors([]);
    const result = await saveSettings(fromDraft(draft, data.settings)).catch((e: Error) => ({ ok: false as const, errors: [e.message] }));
    setSaving(false);
    if (result.ok) onSaved(result.settings);
    else setErrors(result.errors);
  }

  const work = draft.works.find((w) => w.id === selectedWorkId) ?? null;
  const updateWork = (patch: Partial<WorkDraft>) =>
    setDraft((d) => ({ ...d, works: d.works.map((w) => (w.id === selectedWorkId ? { ...w, ...patch } : w)) }));
  const updateCharacter = (index: number, patch: Partial<CharacterDraft>) =>
    work && updateWork({ characters: work.characters.map((c, i) => (i === index ? { ...c, ...patch } : c)) });

  const addWork = (source?: WorkDraft) => {
    const id = `work-${Date.now().toString(36)}`;
    const next: WorkDraft = source
      ? { ...structuredClone(source), id, title: `${source.title}（コピー）`, seedId: null }
      : { id, title: "新しい作品", seedId: null, notes: "", glossary: "", characters: [] };
    setDraft((d) => ({ ...d, works: [...d.works, next] }));
    setSelectedWorkId(id);
  };
  const deleteWork = () => {
    if (!work || !confirm(`作品「${work.title}」を削除しますか？`)) return;
    setDraft((d) => ({
      ...d,
      works: d.works.filter((w) => w.id !== work.id),
      activeWorkId: d.activeWorkId === work.id ? null : d.activeWorkId,
    }));
    setSelectedWorkId(draft.works.find((w) => w.id !== work.id)?.id ?? null);
  };
  const resetWork = () => {
    if (!work?.seedId) return;
    const seed = data.defaults.works.find((w) => w.seedId === work.seedId);
    if (!seed || !confirm(`作品「${work.title}」を既定の内容に戻しますか？`)) return;
    updateWork({ ...workToDraft(seed), id: work.id });
  };

  const singleChars = work ? singleCharTerms(draftToWork(work)) : [];
  const patternErrors = compilePatterns(lines(draft.patternsText)).errors;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="設定">
        <div className="modal-header">
          <h2>設定</h2>
          <div className="tabs">
            <button className={tab === "prompt" ? "active" : ""} onClick={() => setTab("prompt")}>
              校正方針
            </button>
            <button className={tab === "works" ? "active" : ""} onClick={() => setTab("works")}>
              作品
            </button>
            <button className={tab === "markup" ? "active" : ""} onClick={() => setTab("markup")}>
              記法
            </button>
          </div>
        </div>

        <div className="modal-body">
          {tab === "prompt" && (
            <>
              <label className="field">
                <span>校正方針（システムプロンプト本体・全作品共通）{draft.proofreadingPrompt.length.toLocaleString()}字</span>
                <textarea
                  rows={22}
                  value={draft.proofreadingPrompt}
                  onChange={(e) => setDraft({ ...draft, proofreadingPrompt: e.target.value })}
                />
              </label>
              <div className="actions">
                <button
                  onClick={() =>
                    confirm("校正方針を既定の内容に戻しますか？") &&
                    setDraft({ ...draft, proofreadingPrompt: data.defaults.proofreadingPrompt })
                  }
                >
                  既定に戻す
                </button>
              </div>
              <div className="field">
                <span>出力ルール（システム固定・編集不可）: 位置の特定とハーメルン記法の保護のため、校正方針の後ろに常に付与されます。</span>
                <pre className="fixed-rules">{data.fixedRules}</pre>
              </div>
            </>
          )}

          {tab === "works" && (
            <div className="works-layout">
              <div className="work-list">
                {draft.works.map((w) => (
                  <button key={w.id} className={w.id === selectedWorkId ? "active" : ""} onClick={() => setSelectedWorkId(w.id)}>
                    {w.title}
                    {w.id === draft.activeWorkId && <span className="muted">（選択中）</span>}
                  </button>
                ))}
                <div className="actions">
                  <button className="small" onClick={() => addWork()}>
                    新規作成
                  </button>
                  <button className="small" disabled={!work} onClick={() => work && addWork(work)}>
                    複製
                  </button>
                  <button className="small danger" disabled={!work} onClick={deleteWork}>
                    削除
                  </button>
                </div>
              </div>

              {work ? (
                <div className="field" style={{ gap: 10 }}>
                  <label className="field">
                    <span>作品名</span>
                    <input type="text" value={work.title} onChange={(e) => updateWork({ title: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>作品メモ（原作名、地の文の特徴など）</span>
                    <textarea rows={3} value={work.notes} onChange={(e) => updateWork({ notes: e.target.value })} />
                  </label>
                  <div className="field">
                    <span>
                      登場人物（名前と別名・愛称は誤字扱いされず、書き換える提案も自動で除外されます。別名は「、」区切り）
                    </span>
                    <div className="char-table-wrap">
                      <table className="char-table">
                        <thead>
                          <tr>
                            <th style={{ width: "10%" }}>名前</th>
                            <th style={{ width: "10%" }}>読み</th>
                            <th style={{ width: "16%" }}>別名・愛称</th>
                            <th style={{ width: "6%" }}>一人称</th>
                            <th style={{ width: "18%" }}>口調・口癖</th>
                            <th style={{ width: "20%" }}>他キャラの呼び方</th>
                            <th style={{ width: "16%" }}>メモ</th>
                            <th style={{ width: "4%" }} />
                          </tr>
                        </thead>
                        <tbody>
                          {work.characters.map((ch, i) => (
                            <tr key={i}>
                              <td>
                                <input type="text" value={ch.name} onChange={(e) => updateCharacter(i, { name: e.target.value })} />
                              </td>
                              <td>
                                <input type="text" value={ch.reading} onChange={(e) => updateCharacter(i, { reading: e.target.value })} />
                              </td>
                              <td>
                                <textarea value={ch.aliasesText} onChange={(e) => updateCharacter(i, { aliasesText: e.target.value })} />
                              </td>
                              <td>
                                <input
                                  type="text"
                                  value={ch.firstPerson}
                                  onChange={(e) => updateCharacter(i, { firstPerson: e.target.value })}
                                />
                              </td>
                              <td>
                                <textarea value={ch.speech} onChange={(e) => updateCharacter(i, { speech: e.target.value })} />
                              </td>
                              <td>
                                <textarea value={ch.addressing} onChange={(e) => updateCharacter(i, { addressing: e.target.value })} />
                              </td>
                              <td>
                                <textarea value={ch.notes} onChange={(e) => updateCharacter(i, { notes: e.target.value })} />
                              </td>
                              <td>
                                <button
                                  className="small danger"
                                  title="削除"
                                  onClick={() => updateWork({ characters: work.characters.filter((_, j) => j !== i) })}
                                >
                                  ✕
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="actions">
                      <button className="small" onClick={() => updateWork({ characters: [...work.characters, emptyCharacter()] })}>
                        登場人物を追加
                      </button>
                    </div>
                  </div>
                  <label className="field">
                    <span>用語集（1行1語。「語: メモ」の形式も可。登録語は誤字扱いされません）</span>
                    <textarea rows={8} value={work.glossary} onChange={(e) => updateWork({ glossary: e.target.value })} />
                  </label>
                  {singleChars.length > 0 && (
                    <div className="warn">
                      1文字の語は誤検出を避けるため保護対象から除外されます: {singleChars.join("、")}
                    </div>
                  )}
                  {work.seedId && (
                    <div className="actions">
                      <button onClick={resetWork}>この作品を既定に戻す</button>
                      <span className="muted">既定値の一部（メモに「推定」とある項目）は未確認の推定です。必要に応じて修正してください。</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="muted">作品がありません。「新規作成」で追加できます。</div>
              )}
            </div>
          )}

          {tab === "markup" && (
            <>
              <div className="muted">
                ハーメルン記法の記号（| 《 》 《《 》》 《タグ》）は校正対象外として保護され、構文エラーは記法チェックとして通知されます。
                公式仕様を確認できていない部分は、ここで調整してください。
              </div>
              <label className="field">
                <span>既知の特殊タグ名（1行1つ。閉じタグが不要なタグは末尾に「/」を付ける。例: br/）</span>
                <textarea rows={6} value={draft.knownTagsText} onChange={(e) => setDraft({ ...draft, knownTagsText: e.target.value })} />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={draft.allowTagArgs}
                  onChange={(e) => setDraft({ ...draft, allowTagArgs: e.target.checked })}
                />{" "}
                引数付きタグ（例: 《text:s1.5》）を許可する
              </label>
              <label className="field">
                <span>追加で保護する記法（正規表現、1行1つ。例: 【挿絵表示】）</span>
                <textarea rows={5} value={draft.patternsText} onChange={(e) => setDraft({ ...draft, patternsText: e.target.value })} />
              </label>
              {patternErrors.length > 0 && <div className="errors">{patternErrors.join("\n")}</div>}
              <div className="actions">
                <button
                  onClick={() =>
                    confirm("記法の設定を既定に戻しますか？") &&
                    setDraft({
                      ...draft,
                      knownTagsText: data.defaults.markup.knownTags.join("\n"),
                      allowTagArgs: data.defaults.markup.allowTagArgs,
                      patternsText: data.defaults.markup.extraProtectedPatterns.join("\n"),
                    })
                  }
                >
                  既定に戻す
                </button>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          {errors.length > 0 && (
            <div className="errors" style={{ marginRight: "auto" }}>
              {errors.join("\n")}
            </div>
          )}
          <span className="muted">保存すると次の校正から反映されます</span>
          <button onClick={close}>{dirty ? "破棄して閉じる" : "閉じる"}</button>
          <button className="primary" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
